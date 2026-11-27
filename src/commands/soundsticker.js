const { getSoundStickerSource } = require("../utils/message")
const { getMediaDownloadErrorMessage } = require("../utils/error")
const {
  createSoundStickerMedia,
  sendSoundSticker,
} = require("../media/soundSticker")
const { SOUND_STICKER_MAX_SECONDS } = require("../config")

/**
 * Pesan bantuan cara membuat sound sticker.
 * @returns {string}
 */
function buildHelpText() {
  return [
    "🔊 *Sound Sticker*",
    "",
    "Buat stiker yang bisa berbunyi (maks " +
      `${SOUND_STICKER_MAX_SECONDS} detik).`,
    "",
    "▸ *Video + caption .ss*",
    "  └ Stiker animasi + audio asli video",
    "",
    "▸ *Gambar + caption .ss*",
    "  └ Reply ke audio/voice note untuk suaranya",
    "",
    "▸ *Reply video dengan .ss*",
    "  └ Stiker animasi + audio video tersebut",
    "",
    "_Audio otomatis dipotong ke " +
      `${SOUND_STICKER_MAX_SECONDS} detik pertama._`,
  ].join("\n")
}

/**
 * Command: .ss / .sound / .soundsticker
 * Mengubah gambar/video + audio menjadi sound sticker WhatsApp.
 */
module.exports = {
  commands: [".ss", ".sound", ".soundsticker"],

  async handle(sock, msg) {
    const jid = msg.key.remoteJid
    const source = getSoundStickerSource(msg)

    console.log(
      "[soundsticker] source:",
      JSON.stringify(
        source
          ? {
              visual: source.visual.type,
              audio: source.audio.type,
            }
          : null
      )
    )

    if (!source) {
      await sock.sendMessage(jid, { text: buildHelpText() }, { quoted: msg })
      return
    }

    try {
      await sock.sendMessage(
        jid,
        { text: "Bentar, sound sticker-nya lagi dibuat... 🔊" },
        { quoted: msg }
      )

      const media = await createSoundStickerMedia(source, sock)
      await sendSoundSticker(sock, jid, { ...media, quoted: msg })
    } catch (error) {
      console.error("Gagal membuat sound sticker:", error.message)
      const text = error.userMessage ?? getMediaDownloadErrorMessage(error)
      await sock.sendMessage(jid, { text }, { quoted: msg })
    }
  },
}
