const { extractMessageContent } = require("@whiskeysockets/baileys")

/**
 * Normalisasi objek message Baileys (membongkar ephemeral, viewOnce, dll).
 * @param {object} msg
 * @returns {object|null}
 */
function getRealMessage(msg) {
  if (!msg) return null
  const m = msg.message || msg
  return extractMessageContent(m) || m
}

/**
 * Mengambil teks dari berbagai tipe pesan WhatsApp.
 * @param {object} msg - Objek pesan dari Baileys
 * @returns {string}
 */
function getMessageText(msg) {
  const message = getRealMessage(msg)
  if (!message) return ""
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    message.documentMessage?.caption ||
    ""
  )
}

/**
 * Mengambil contextInfo dari berbagai tipe pesan (bisa dari text, image, video, sticker, dll).
 * @param {object} msg
 * @returns {object|null}
 */
function getContextInfo(msg) {
  const message = getRealMessage(msg)
  if (!message) return null
  return (
    message.extendedTextMessage?.contextInfo ||
    message.imageMessage?.contextInfo ||
    message.videoMessage?.contextInfo ||
    message.stickerMessage?.contextInfo ||
    message.documentMessage?.contextInfo ||
    null
  )
}

/**
 * Mengambil konten media (gambar/video) dari pesan atau reply-nya.
 * @param {object} message
 */
function getMessageContent(message) {
  const m = getRealMessage(message)
  return (
    m?.imageMessage ||
    m?.videoMessage ||
    m?.stickerMessage ||
    m?.documentMessage
  )
}

/**
 * Mengambil pesan yang di-reply (quoted message).
 * @param {object} msg
 * @returns {{ key: object, message: object } | null}
 */
function getQuotedMessage(msg) {
  const contextInfo = getContextInfo(msg)
  if (!contextInfo?.quotedMessage) return null

  const quotedContent = extractMessageContent(contextInfo.quotedMessage) || contextInfo.quotedMessage

  return {
    key: {
      remoteJid: msg.key?.remoteJid,
      id: contextInfo.stanzaId,
      participant: contextInfo.participant,
    },
    message: quotedContent,
  }
}

/**
 * Mencari sumber media (foto/video) untuk dijadikan stiker.
 * Prioritas: pesan langsung → pesan yang di-reply.
 * @param {object} msg
 * @returns {{ type: string, seconds: number, message: object } | null}
 */
function getStickerSource(msg) {
  const message = getRealMessage(msg)
  const quoted = getQuotedMessage(msg)
  const quotedMessage = getRealMessage(quoted?.message)

  if (message?.imageMessage) {
    return { type: "image", seconds: 0, message: msg }
  }

  if (message?.videoMessage) {
    return {
      type: "video",
      seconds: message.videoMessage.seconds || 0,
      message: msg,
    }
  }

  if (quotedMessage?.imageMessage || quotedMessage?.videoMessage) {
    return {
      type: quotedMessage.imageMessage ? "image" : "video",
      seconds: quotedMessage.videoMessage?.seconds || 0,
      message: quoted,
    }
  }

  const media = getMessageContent(message)
  if (!media) return null

  return {
    type: media.mimetype?.startsWith("video/") ? "video" : "image",
    seconds: media.seconds || 0,
    message: msg,
  }
}

/**
 * Mencari pesan stiker — baik langsung maupun dari reply —
 * untuk dikonversi kembali ke gambar/video.
 * @param {object} msg
 * @returns {object | null}
 */
function getReverseStickerSource(msg) {
  const quoted = getQuotedMessage(msg)
  const quotedMessage = getRealMessage(quoted?.message)
  const message = getRealMessage(msg)

  if (quotedMessage?.stickerMessage) return quoted
  if (message?.stickerMessage) return msg

  return null
}

/**
 * Mencari sumber gambar untuk dianalisis oleh AI (vision).
 * Prioritas: gambar langsung → gambar di pesan yang di-reply.
 *
 * @param {object} msg
 * @returns {{ msg: object, mimetype: string } | null}
 */
function getAIImageSource(msg) {
  const message = getRealMessage(msg)

  // Gambar langsung (user kirim foto dengan caption ".ai ...")
  if (message?.imageMessage) {
    return {
      msg,
      mimetype: message.imageMessage.mimetype || "image/jpeg",
    }
  }

  // Reply ke foto (user reply foto orang lain dengan ".ai ...")
  const quoted = getQuotedMessage(msg)
  const quotedMessage = getRealMessage(quoted?.message)
  if (quotedMessage?.imageMessage) {
    return {
      msg: quoted,
      mimetype: quotedMessage.imageMessage.mimetype || "image/jpeg",
    }
  }

  return null
}

const VIEW_ONCE_WRAPPERS = [
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
]

/**
 * Mengecek apakah pesan langsung (bukan quoted) adalah pesan sekali lihat.
 * @param {object} msg
 * @returns {boolean}
 */
function isDirectViewOnceMessage(msg) {
  const raw = msg?.message
  if (!raw) return false
  if (msg?.key?.isViewOnce) return true
  if (VIEW_ONCE_WRAPPERS.some((key) => Boolean(raw[key]))) return true

  const message = getRealMessage(msg)
  return Boolean(
    message?.imageMessage?.viewOnce ||
      message?.videoMessage?.viewOnce ||
      message?.audioMessage?.viewOnce
  )
}

/**
 * Mengambil sumber media dari pesan sekali lihat langsung.
 * Hanya memeriksa pesan utama, bukan quoted message.
 *
 * @param {object} msg
 * @returns {{ type: string, message: object, mimetype: string, caption: string } | null}
 */
function getDirectViewOnceSource(msg) {
  if (!isDirectViewOnceMessage(msg)) return null

  const message = getRealMessage(msg)
  if (!message) return null

  if (message.imageMessage) {
    return {
      type: "image",
      message: msg,
      mimetype: message.imageMessage.mimetype || "image/jpeg",
      caption: message.imageMessage.caption || "",
    }
  }

  if (message.videoMessage) {
    return {
      type: "video",
      message: msg,
      mimetype: message.videoMessage.mimetype || "video/mp4",
      caption: message.videoMessage.caption || "",
    }
  }

  return null
}

/**
 * Mengambil ID pesan yang di-reply, termasuk ketika isi quotedMessage kosong.
 * @param {object} msg
 * @returns {string}
 */
function getQuotedMessageId(msg) {
  return getContextInfo(msg)?.stanzaId || ""
}

module.exports = {
  getRealMessage,
  getMessageText,
  getMessageContent,
  getContextInfo,
  getQuotedMessage,
  getQuotedMessageId,
  getDirectViewOnceSource,
  getStickerSource,
  getReverseStickerSource,
  getAIImageSource,
}
