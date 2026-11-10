const fs = require("fs/promises")
const path = require("path")
const { BLOCKLIST_PATH } = require("../config")
const { getSenderNumber } = require("./roles")

// Lokasi file data. Path relatif dihitung dari root project (dua level di atas src/utils).
const ROOT_DIR = path.join(__dirname, "../..")
const DATA_FILE = path.isAbsolute(BLOCKLIST_PATH)
  ? BLOCKLIST_PATH
  : path.join(ROOT_DIR, BLOCKLIST_PATH)
const DATA_DIR = path.dirname(DATA_FILE)

let data = createEmptyData()
let userIds = new Set()
let groupJids = new Set()
let initialized = false
let initPromise = null
let saveQueue = Promise.resolve()

function createEmptyData() {
  return { version: 1, users: [], groups: [] }
}

function normalizeJid(jid) {
  return (jid || "").trim()
}

function isUserJid(jid) {
  return Boolean(
    jid &&
      !jid.endsWith("@g.us") &&
      !jid.endsWith("@newsletter") &&
      jid !== "status@broadcast" &&
      !jid.endsWith("@broadcast")
  )
}

/**
 * Membangun ulang index in-memory dari data yang tersimpan.
 */
function rebuildIndexes() {
  userIds = new Set()
  for (const user of data.users) {
    for (const id of user.ids) userIds.add(id)
  }
  groupJids = new Set(data.groups.map((group) => group.jid).filter(Boolean))
}

function normalizeUserRecord(record) {
  if (!record) return null
  const ids = Array.isArray(record.ids)
    ? [...new Set(record.ids.map(normalizeJid).filter(Boolean))]
    : []
  if (!ids.length) return null

  return {
    ids,
    label: record.label || ids[0],
    blockedAt: record.blockedAt || new Date().toISOString(),
    blockedBy: record.blockedBy || "",
  }
}

function normalizeGroupRecord(record) {
  const jid = normalizeJid(record?.jid)
  if (!jid) return null

  return {
    jid,
    name: record.name || jid,
    blockedAt: record.blockedAt || new Date().toISOString(),
    blockedBy: record.blockedBy || "",
  }
}

/**
 * Mengumpulkan semua alias identitas user dari pesan atau JID tunggal.
 * Alias diperlukan karena Baileys v7 bisa memakai LID maupun phone-number JID.
 *
 * @param {object|string} msgOrJid
 * @returns {string[]}
 */
function getUserIdentifiers(msgOrJid) {
  const rawJids = []

  if (typeof msgOrJid === "string") {
    rawJids.push(msgOrJid)
  } else if (msgOrJid) {
    const key = msgOrJid.key || msgOrJid
    rawJids.push(
      key.participant,
      key.participantAlt,
      key.participantPn,
      key.senderPn,
      key.senderLid
    )

    // remoteJid/remoteJidAlt hanya relevan sebagai identitas user pada chat private.
    if (isUserJid(key.remoteJid)) {
      rawJids.push(key.remoteJid, key.remoteJidAlt)
    }
  }

  const ids = new Set()
  for (const raw of rawJids) {
    const jid = normalizeJid(raw)
    if (!isUserJid(jid)) continue

    ids.add(jid)
    const number = getSenderNumber(jid)
    if (!number) continue

    ids.add(number)

    // Hanya bentuk nomor telepon yang boleh dibuatkan varian @s.whatsapp.net.
    // LID numerik tidak boleh dianggap sebagai nomor telepon.
    if (jid.endsWith("@s.whatsapp.net") || /^\d+$/.test(jid)) {
      ids.add(`${number}@s.whatsapp.net`)
    }
  }

  return [...ids]
}

async function backupCorruptFile() {
  try {
    const backupPath = `${DATA_FILE}.bak-${Date.now()}`
    await fs.rename(DATA_FILE, backupPath)
    console.warn(`[blocklist] File korup dipindahkan ke ${backupPath}`)
  } catch (error) {
    console.error("[blocklist] Gagal mem-backup file korup:", error.message)
  }
}

async function load() {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf8")
    const parsed = JSON.parse(raw)

    data = {
      version: 1,
      users: Array.isArray(parsed.users)
        ? parsed.users.map(normalizeUserRecord).filter(Boolean)
        : [],
      groups: Array.isArray(parsed.groups)
        ? parsed.groups.map(normalizeGroupRecord).filter(Boolean)
        : [],
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      data = createEmptyData()
    } else {
      console.error(`[blocklist] Gagal membaca ${DATA_FILE}:`, error.message)
      await backupCorruptFile()
      data = createEmptyData()
    }
  }

  rebuildIndexes()
  initialized = true
}

/**
 * Memuat data blocklist dari disk. Aman dipanggil berulang kali.
 * @returns {Promise<void>}
 */
function initBlocklist() {
  if (initialized) return Promise.resolve()
  if (!initPromise) {
    initPromise = load().catch((error) => {
      console.error("[blocklist] Gagal inisialisasi:", error.message)
      data = createEmptyData()
      rebuildIndexes()
      initialized = true
    })
  }
  return initPromise
}

async function writeFile() {
  await fs.mkdir(DATA_DIR, { recursive: true })
  const tempPath = `${DATA_FILE}.tmp`
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), "utf8")
  await fs.rename(tempPath, DATA_FILE)
}

/**
 * Menyimpan data secara serial dan atomik.
 * @returns {Promise<void>}
 */
function persist() {
  const task = saveQueue.then(writeFile)
  saveQueue = task.catch(() => {})
  return task
}

/**
 * Cek apakah pesan berasal dari user yang diblokir.
 * @param {object|string} msgOrJid
 * @returns {boolean}
 */
function isUserBlocked(msgOrJid) {
  const candidates = getUserIdentifiers(msgOrJid)
  return candidates.some((id) => userIds.has(id))
}

/**
 * Cek apakah JID grup ada di daftar blokir.
 * @param {string} jid
 * @returns {boolean}
 */
function isGroupBlocked(jid) {
  const normalized = normalizeJid(jid)
  return Boolean(normalized) && groupJids.has(normalized)
}

/**
 * Cek apakah pesan harus diabaikan karena user atau grupnya diblokir.
 * @param {object} msg
 * @returns {boolean}
 */
function isMessageBlocked(msg) {
  if (!msg) return false
  if (isGroupBlocked(msg.key?.remoteJid)) return true
  return isUserBlocked(msg)
}

/**
 * Menambahkan user ke daftar blokir. Jika sudah ada, alias baru digabungkan.
 *
 * @param {{ ids: string[], label?: string, by?: string }} params
 * @returns {Promise<{ added: boolean, record: object }>}
 */
async function blockUser({ ids, label, by }) {
  await initBlocklist()

  const candidateIds = [...new Set((ids || []).map(normalizeJid).filter(Boolean))]
  if (!candidateIds.length) return { added: false, record: null }

  const existing = data.users.find((user) =>
    user.ids.some((id) => candidateIds.includes(id))
  )

  if (existing) {
    const mergedIds = new Set([...existing.ids, ...candidateIds])
    if (mergedIds.size !== existing.ids.length) {
      existing.ids = [...mergedIds]
      rebuildIndexes()
      await persist()
    }
    return { added: false, record: existing }
  }

  const record = {
    ids: candidateIds,
    label: label || candidateIds[0],
    blockedAt: new Date().toISOString(),
    blockedBy: by || "",
  }

  data.users.push(record)
  rebuildIndexes()
  await persist()
  return { added: true, record }
}

/**
 * Menghapus user dari daftar blokir berdasarkan salah satu alias identitasnya.
 *
 * @param {string[]} candidates
 * @returns {Promise<{ removed: boolean, record: object|null }>}
 */
async function unblockUser(candidates) {
  await initBlocklist()

  const ids = new Set((candidates || []).map(normalizeJid).filter(Boolean))
  if (!ids.size) return { removed: false, record: null }

  const index = data.users.findIndex((user) =>
    user.ids.some((id) => ids.has(id))
  )
  if (index === -1) return { removed: false, record: null }

  const [record] = data.users.splice(index, 1)
  rebuildIndexes()
  await persist()
  return { removed: true, record }
}

/**
 * Menambahkan grup ke daftar blokir.
 *
 * @param {{ jid: string, name?: string, by?: string }} params
 * @returns {Promise<{ added: boolean, record: object }>}
 */
async function blockGroup({ jid, name, by }) {
  await initBlocklist()

  const normalized = normalizeJid(jid)
  if (!normalized) return { added: false, record: null }

  const existing = data.groups.find((group) => group.jid === normalized)
  if (existing) {
    if (name && existing.name !== name) {
      existing.name = name
      await persist()
    }
    return { added: false, record: existing }
  }

  const record = {
    jid: normalized,
    name: name || normalized,
    blockedAt: new Date().toISOString(),
    blockedBy: by || "",
  }

  data.groups.push(record)
  rebuildIndexes()
  await persist()
  return { added: true, record }
}

/**
 * Menghapus grup dari daftar blokir.
 *
 * @param {string} jid
 * @returns {Promise<{ removed: boolean, record: object|null }>}
 */
async function unblockGroup(jid) {
  await initBlocklist()

  const normalized = normalizeJid(jid)
  if (!normalized) return { removed: false, record: null }

  const index = data.groups.findIndex((group) => group.jid === normalized)
  if (index === -1) return { removed: false, record: null }

  const [record] = data.groups.splice(index, 1)
  rebuildIndexes()
  await persist()
  return { removed: true, record }
}

/**
 * Mengambil salinan daftar blokir.
 * @returns {Promise<{ users: object[], groups: object[] }>}
 */
async function listBlocked() {
  await initBlocklist()
  return {
    users: data.users.map((user) => ({ ...user, ids: [...user.ids] })),
    groups: data.groups.map((group) => ({ ...group })),
  }
}

module.exports = {
  DATA_FILE,
  initBlocklist,
  getUserIdentifiers,
  isUserBlocked,
  isGroupBlocked,
  isMessageBlocked,
  blockUser,
  unblockUser,
  blockGroup,
  unblockGroup,
  listBlocked,
}
