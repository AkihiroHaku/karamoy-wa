const {
  default: makeWASocket,
  Browsers,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys")
const P = require("pino")
const qrcode = require("qrcode-terminal")
const { getMessageText, getDirectViewOnceSource } = require("./utils/message")
const { isOwner } = require("./utils/roles")
const { initBlocklist, isMessageBlocked } = require("./utils/blocklist")
const { downloadMessageBuffer } = require("./media/download")
require("./media/soundStickerProto")
const viewOnceCache = require("./media/viewonceCache")
const { handleCommand } = require("./commands")
const fs = require("fs")
const { SESSION_PATH, PHONE_NUMBER } = require("./config")

/**
 * Memulai bot WhatsApp:
 * - Load/buat session Baileys
 * - Setup event connection, QR/pairing, dan pesan masuk
 */
// Waktu bot mulai (detik Unix) — untuk filter pesan lama saat reconnect
const BOT_START_TIME = Math.floor(Date.now() / 1000)

const VIEW_ONCE_COMMANDS = [".vv", ".viewonce"]

/**
 * Cek apakah teks adalah command untuk membuka view-once.
 * @param {string} text
 * @returns {boolean}
 */
function isViewOnceCommandText(text) {
  return VIEW_ONCE_COMMANDS.includes((text || "").toLowerCase())
}

/**
 * Mengunduh media view-once langsung dan menyimpannya ke cache sementara.
 * Tidak mengirim pesan apa pun.
 *
 * @param {object} sock
 * @param {object} msg
 * @param {object} source - Hasil getDirectViewOnceSource
 */
async function cacheViewOnceMedia(sock, msg, source) {
  const task = (async () => {
    try {
      const buffer = await downloadMessageBuffer(msg, sock)
      viewOnceCache.save(msg.key.id, {
        buffer,
        type: source.type,
        mimetype: source.mimetype,
        caption: source.caption,
      })
      console.log(
        `[view-once] Media disimpan sementara: ${msg.key.id} (${source.type}, ${buffer.length} byte)`
      )
    } catch (error) {
      console.error(`[view-once] Gagal mengunduh media ${msg.key.id}:`, error.message)
    }
  })()

  viewOnceCache.setPending(msg.key.id, task)
  await task
}

async function startBot() {
  await initBlocklist()

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_PATH)

  const { version, isLatest } = await fetchLatestBaileysVersion()
  console.log(
    `Memakai WhatsApp Web version ${version.join(".")} ${isLatest ? "(latest)" : ""}`
  )

  const sock = makeWASocket({
    auth: state,
    version,
    logger: P({ level: "silent" }),
    browser: Browsers.ubuntu("Chrome"),
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    markOnlineOnConnect: false,
    printQRInTerminal: false,

    // ── Skip sinkronisasi history agar bot langsung siap menerima pesan ──
    syncFullHistory: false,
    // Jangan fetch ulang pesan lama saat reconnect
    getMessage: async () => undefined,

    // ── Abaikan status (story) dan saluran (newsletter/channel) ──────────
    // Mencegah Baileys memproses ribuan event status/channel saat startup
    // yang bisa memblokir event loop dan membuat bot tidak responsif.
    shouldIgnoreJid: (jid) => {
      if (jid === "status@broadcast") return true  // Status WA
      if (jid.endsWith("@newsletter")) return true // Newsletter / saluran
      return false
    },
  })

  let pairingCodeRequested = false

  sock.ev.on("creds.update", saveCreds)

  // ── Koneksi ──────────────────────────────────────────────────────────────
  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      if (PHONE_NUMBER && !pairingCodeRequested && !sock.authState.creds.registered) {
        pairingCodeRequested = true
        const code = await sock.requestPairingCode(PHONE_NUMBER)
        console.log(`Kode pairing untuk ${PHONE_NUMBER}: ${code}`)
        console.log("Buka WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon.")
        return
      }

      console.log("Scan QR ini pakai WhatsApp:")
      qrcode.generate(qr, { small: true })
    }

    if (connection === "open") {
      console.log("Bot WhatsApp berhasil tersambung. ✅")
    }

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode
      const errorMessage = lastDisconnect?.error?.message
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut

      console.log(
        "Koneksi terputus.",
        statusCode ? `Kode: ${statusCode}.` : "",
        errorMessage ? `Error: ${errorMessage}.` : "",
        shouldReconnect ? "Mencoba menyambung ulang..." : "Session logout, membersihkan session lama untuk scan QR ulang..."
      )

      if (shouldReconnect) {
        startBot()
      } else {
        try {
          fs.rmSync(SESSION_PATH, { recursive: true, force: true })
          console.log("Folder session lama telah dibersihkan. Membuka login baru...")
        } catch (e) {
          console.warn("Gagal membersihkan session:", e.message)
        }
        startBot()
      }
    }
  })

  // ── Pesan Masuk ───────────────────────────────────────────────────────────
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (!Array.isArray(messages)) return

    for (const msg of messages) {
      if (!msg?.message) continue

      // Abaikan status (story) dan newsletter/saluran
      const remoteJid = msg.key.remoteJid || ""
      if (remoteJid === "status@broadcast") continue
      if (remoteJid.endsWith("@newsletter")) continue

      // Abaikan pesan lama yang di-replay WhatsApp saat reconnect
      const msgTimestamp = Number(msg.messageTimestamp)
      if (msgTimestamp && msgTimestamp < BOT_START_TIME) continue

      // Abaikan pesan dari user/grup yang diblokir.
      // Owner tetap diproses agar bisa membuka blokir.
      if (!isOwner(msg) && isMessageBlocked(msg)) continue

      const text = getMessageText(msg).trim()
      const isViewOnceCommand = msg.key.fromMe && isViewOnceCommandText(text)

      // Simpan media view-once agar bisa dikirim ulang lewat .vv.
      // Download dilakukan sekarang karena media bisa hilang setelah dibuka.
      const viewOnceSource = getDirectViewOnceSource(msg)
      if (viewOnceSource) {
        await cacheViewOnceMedia(sock, msg, viewOnceSource)
      }

      // Pesan dari akun sendiri hanya diproses untuk command view-once.
      if (msg.key.fromMe && !isViewOnceCommand) continue

      if (!text) continue

      const senderJid = msg.key.participant || msg.key.remoteJid
      const ownerStatus = isOwner(msg) ? "✅ OWNER" : "👤 user"
      console.log(`[Pesan] ${ownerStatus} | JID: ${senderJid} | Isi: "${text}"`)

      try {
        await handleCommand(sock, msg, text)
      } catch (err) {
        console.error("[Bot] Error saat menangani command:", err.message)
      }
    }
  })
}

module.exports = { startBot }
