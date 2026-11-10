// Cache sementara untuk media pesan sekali lihat.
// Media disimpan di memori agar bisa dikirim ulang lewat command .vv
// setelah pesan aslinya dibuka atau kedaluwarsa.

const MAX_ITEMS = 50
const MAX_TOTAL_BYTES = 100 * 1024 * 1024
const TTL_MS = 6 * 60 * 60 * 1000

const cache = new Map()
const pending = new Map()

function getEntrySize(entry) {
  return entry?.buffer?.length || 0
}

function cleanup() {
  const now = Date.now()

  for (const [id, entry] of cache) {
    if (now - entry.createdAt > TTL_MS) {
      cache.delete(id)
    }
  }

  while (cache.size > MAX_ITEMS) {
    const oldestId = cache.keys().next().value
    cache.delete(oldestId)
  }

  let totalBytes = 0
  for (const entry of cache.values()) {
    totalBytes += getEntrySize(entry)
  }

  while (totalBytes > MAX_TOTAL_BYTES && cache.size > 0) {
    const oldestId = cache.keys().next().value
    const entry = cache.get(oldestId)
    totalBytes -= getEntrySize(entry)
    cache.delete(oldestId)
  }
}

/**
 * Menyimpan media view-once berdasarkan ID pesan.
 *
 * @param {string} id - ID pesan view-once (msg.key.id)
 * @param {{ buffer: Buffer, type: string, mimetype?: string, caption?: string }} data
 */
function save(id, data) {
  if (!id || !Buffer.isBuffer(data?.buffer) || data.buffer.length === 0) return

  cleanup()

  cache.delete(id)
  cache.set(id, {
    buffer: data.buffer,
    type: data.type,
    mimetype: data.mimetype,
    caption: data.caption || "",
    createdAt: Date.now(),
  })

  cleanup()
}

/**
 * Mengambil media view-once tanpa menghapusnya dari cache.
 *
 * @param {string} id
 * @returns {{ buffer: Buffer, type: string, mimetype?: string, caption: string, createdAt: number } | null}
 */
function get(id) {
  if (!id) return null

  const entry = cache.get(id)
  if (!entry) return null

  if (Date.now() - entry.createdAt > TTL_MS) {
    cache.delete(id)
    return null
  }

  // Perbarui urutan agar item yang baru diakses tidak cepat terhapus.
  cache.delete(id)
  cache.set(id, entry)

  return entry
}

/**
 * Menghapus media view-once dari cache.
 * @param {string} id
 */
function remove(id) {
  if (!id) return
  cache.delete(id)
}

/**
 * Mencatat proses download yang sedang berjalan untuk ID tertentu.
 * Berguna agar command .vv bisa menunggu download yang belum selesai.
 *
 * @param {string} id
 * @param {Promise<void>} promise
 */
function setPending(id, promise) {
  if (!id || !promise || typeof promise.then !== "function") return

  pending.set(id, promise)
  promise
    .finally(() => {
      if (pending.get(id) === promise) {
        pending.delete(id)
      }
    })
    .catch(() => {})
}

/**
 * Mengambil proses download yang sedang berjalan untuk ID tertentu.
 * @param {string} id
 * @returns {Promise<void> | null}
 */
function getPending(id) {
  if (!id) return null
  return pending.get(id) || null
}

module.exports = { save, get, remove, setPending, getPending }
