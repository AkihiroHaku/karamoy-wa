const { isOwner } = require("../utils/roles")
const {
  getContextInfo,
  getQuotedMessage,
  getQuotedMessageId,
} = require("../utils/message")
const { downloadMessageBuffer } = require("../media/download")
const { getMediaDownloadErrorMessage } = require("../utils/error")
const viewOnceCache = require("../media/viewonceCache")

const VIEW_ONCE_COMMANDS = [".vv", ".viewonce"]

/**
 * Mencegah caption hasil kirim ulang terbaca sebagai command oleh bot sendiri.
 * @param {string} caption
 * @returns {string}
 */
function getSafeCaption(caption) {
  const normalized = (caption || "").trim().toLowerCase()
  return VIEW_ONCE_COMMANDS.includes(normalized) ? "" : caption || ""
}

/**
 * Cek apakah objek message (mentah maupun sudah diekstrak) adalah view-once.
 * @param {object} message
 * @returns {boolean}
 */
function isViewOnceContent(message) {
  if (!message) return false

  return Boolean(
    message.viewOnceMessage ||
      message.viewOnceMessageV2 ||
      message.viewOnceMessageV2Extension ||
      message.imageMessage?.viewOnce ||
      message.videoMessage?.viewOnce
  )
}

/**
 * Mengambil metadata media dari konten yang sudah diekstrak.
 * @param {object} content
 * @returns {{ type: string, mimetype: string, caption: string } | null}
 */
function getMediaMeta(content) {
  if (content?.imageMessage) {
    return {
      type: "image",
      mimetype: content.imageMessage.mimetype || "image/jpeg",
      caption: content.imageMessage.caption || "",
    }
  }

  if (content?.videoMessage) {
    return {
      type: "video",
      mimetype: content.videoMessage.mimetype || "video/mp4",
      caption: content.videoMessage.caption || "",
    }
  }

  return null
}

/**
 * Mengirim media sebagai foto/video biasa, tanpa flag view-once.
 * @param {object} sock
 * @param {string} jid
 * @param {{ buffer: Buffer, type: string, mimetype?: string, caption?: string }} media
 * @param {object} quotedMsg
 */
async function sendNormalMedia(sock, jid, media, quotedMsg) {
  const caption = getSafeCaption(media.caption)

  if (media.type === "video") {
    await sock.sendMessage(
      jid,
      {
        video: media.buffer,
        mimetype: media.mimetype || "video/mp4",
        caption,
      },
      { quoted: quotedMsg }
    )
    return
  }

  await sock.sendMessage(
    jid,
    {
      image: media.buffer,
      mimetype: media.mimetype || "image/jpeg",
      caption,
    },
    { quoted: quotedMsg }
  )
}

/**
 * Command: .vv / .viewonce
 * Reply pesan sekali lihat untuk mengirim ulang medianya sebagai foto/video biasa.
 */
module.exports = {
  commands: [".vv", ".viewonce"],

  async handle(sock, msg) {
    const jid = msg.key.remoteJid

    if (!msg.key.fromMe && !isOwner(msg)) {
      await sock.sendMessage(
        jid,
        { text: "Command .vv khusus owner." },
        { quoted: msg }
      )
      return
    }

    const quotedId = getQuotedMessageId(msg)
    if (!quotedId) {
      await sock.sendMessage(
        jid,
        {
          text: "Reply foto sekali lihat dengan .vv untuk mengirim ulang sebagai foto biasa.",
        },
        { quoted: msg }
      )
      return
    }

    let cached = viewOnceCache.get(quotedId)
    if (!cached) {
      const pending = viewOnceCache.getPending(quotedId)
      if (pending) {
        await pending
        cached = viewOnceCache.get(quotedId)
      }
    }

    if (cached) {
      try {
        await sendNormalMedia(sock, jid, cached, msg)
        viewOnceCache.remove(quotedId)
      } catch (error) {
        console.error("[view-once] Gagal mengirim media dari cache:", error.message)
        await sock.sendMessage(
          jid,
          { text: "Gagal mengirim ulang media. Coba lagi." },
          { quoted: msg }
        )
      }
      return
    }

    const quoted = getQuotedMessage(msg)
    const rawQuoted = getContextInfo(msg)?.quotedMessage
    const quotedContent = quoted?.message

    if (
      !quoted ||
      !quotedContent ||
      (!isViewOnceContent(rawQuoted) && !isViewOnceContent(quotedContent))
    ) {
      await sock.sendMessage(
        jid,
        {
          text: "Pesan yang di-reply bukan foto sekali lihat, atau medianya sudah kedaluwarsa.",
        },
        { quoted: msg }
      )
      return
    }

    const meta = getMediaMeta(quotedContent)
    if (!meta) {
      await sock.sendMessage(
        jid,
        { text: "Media sekali lihat ini belum didukung. Saat ini hanya foto dan video." },
        { quoted: msg }
      )
      return
    }

    try {
      const buffer = await downloadMessageBuffer(quoted, sock)
      await sendNormalMedia(sock, jid, { ...meta, buffer }, msg)
    } catch (error) {
      console.error("[view-once] Gagal mengunduh media quoted:", error.message)
      await sock.sendMessage(
        jid,
        { text: getMediaDownloadErrorMessage(error) },
        { quoted: msg }
      )
    }
  },
}
