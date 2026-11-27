const P = require("pino")
require("./soundStickerProto")
const {
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
} = require("@whiskeysockets/baileys")
const { downloadMessageBuffer } = require("./download")
const { imageToSticker, videoToSticker } = require("./sticker")
const { audioToSoundSticker } = require("./audio")
const { SOUND_STICKER_MIMETYPE } = require("../config")

const logger = P({ level: "silent" })

/**
 * Membuat buffer stiker (visual) dan audio Opus dari sumber sound sticker.
 *
 * @param {{ visual: object, audio: object }} source
 * @param {object} sock
 * @returns {Promise<{ sticker: Buffer, audio: Buffer, isAnimated: boolean }>}
 */
async function createSoundStickerMedia(source, sock) {
  const visualBuffer = await downloadMessageBuffer(source.visual.message, sock)

  // Audio bawaan video: pakai buffer video yang sama agar tidak download ulang.
  const audioBuffer =
    source.audio.type === "embedded"
      ? visualBuffer
      : await downloadMessageBuffer(source.audio.message, sock)

  const [sticker, audio] = await Promise.all([
    source.visual.type === "video"
      ? videoToSticker(visualBuffer)
      : imageToSticker(visualBuffer),
    audioToSoundSticker(audioBuffer, { mimetype: source.audio.mimetype }),
  ])

  return { sticker, audio, isAnimated: source.visual.type === "video" }
}

/**
 * Mengirim sound sticker: upload stiker + audio, bungkus ke format
 * field 134 yang dikenali WhatsApp, lalu relay ke chat.
 *
 * @param {object} sock
 * @param {string} jid
 * @param {{ sticker: Buffer, audio: Buffer, isAnimated?: boolean, quoted?: object }} payload
 * @returns {Promise<object>}
 */
async function sendSoundSticker(sock, jid, payload) {
  const mediaOptions = {
    upload: sock.waUploadToServer,
    logger,
    options: {},
    jid,
  }

  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia(
      { sticker: payload.sticker, isAnimated: payload.isAnimated },
      mediaOptions
    ),
    prepareWAMessageMedia(
      {
        audio: payload.audio,
        mimetype: SOUND_STICKER_MIMETYPE,
        ptt: false,
      },
      mediaOptions
    ),
  ])

  const stickerMessage = stickerMedia.stickerMessage
  stickerMessage.audioMessage = audioMedia.audioMessage
  stickerMessage.isAnimated = Boolean(payload.isAnimated)
  stickerMessage.stickerSentTs = Date.now()

  const content = proto.Message.create({ stickerMessage })

  const fullMsg = generateWAMessageFromContent(jid, content, {
    userJid: sock.user?.id || sock.authState?.creds?.me?.id,
    quoted: payload.quoted,
    logger,
  })

  await sock.relayMessage(jid, fullMsg.message, {
    messageId: fullMsg.key.id,
  })

  return fullMsg
}

module.exports = { createSoundStickerMedia, sendSoundSticker }
