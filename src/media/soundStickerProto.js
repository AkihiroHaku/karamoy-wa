const { proto } = require("@whiskeysockets/baileys")
const { Reader, Writer } = require("protobufjs/minimal")

// Sound sticker dikirim WhatsApp sebagai field top-level Message nomor 134:
//   134 { 1: Message { 26: StickerMessage { ..., 24, 25, 26: AudioMessage } } }
// Baileys 7.0.0-rc13 belum mengenal field ini, jadi encode/decode dipatch
// secara runtime tanpa mengubah node_modules.
const SOUND_STICKER_FIELD = 134
const AUDIO_STICKER_MESSAGE_FIELD = 1
const STICKER_MESSAGE_FIELD = 26
const STICKER_PREMIUM_FIELD = 24
const STICKER_EMOJI_FIELD = 25
const STICKER_AUDIO_FIELD = 26

function isSoundStickerMessage(message) {
  return Boolean(message?.stickerMessage?.audioMessage)
}

/**
 * Mencari field length-delimited (wire type 2) pada buffer protobuf.
 * @param {Uint8Array} raw
 * @param {number} targetField
 * @returns {Uint8Array | null}
 */
function findLengthDelimitedField(raw, targetField) {
  const reader = Reader.create(raw)

  while (reader.pos < reader.len) {
    const tag = reader.uint32()
    const field = tag >>> 3
    const wire = tag & 7

    if (wire === 2) {
      const length = reader.uint32()
      const start = reader.pos

      if (field === targetField) {
        return raw.subarray(start, start + length)
      }

      reader.pos = start + length
      continue
    }

    reader.skipType(wire)
  }

  return null
}

/**
 * Mengekstrak StickerMessage bersuara dari wrapper field 134.
 * @param {Uint8Array} raw - Byte pesan Message
 * @returns {object | null}
 */
function decodeSoundSticker(raw) {
  const wrapper = findLengthDelimitedField(raw, SOUND_STICKER_FIELD)
  if (!wrapper) return null

  const inner = findLengthDelimitedField(wrapper, AUDIO_STICKER_MESSAGE_FIELD)
  if (!inner) return null

  const stickerBytes = findLengthDelimitedField(inner, STICKER_MESSAGE_FIELD)
  if (!stickerBytes) return null

  const sticker = proto.Message.StickerMessage.decode(stickerBytes)

  const audioBytes = findLengthDelimitedField(stickerBytes, STICKER_AUDIO_FIELD)
  if (audioBytes) {
    sticker.audioMessage = proto.Message.AudioMessage.decode(audioBytes)
  }

  const emojiBytes = findLengthDelimitedField(stickerBytes, STICKER_EMOJI_FIELD)
  if (emojiBytes && emojiBytes.length) {
    sticker.emojis = Buffer.from(emojiBytes).toString("utf8")
  }

  return sticker
}

function install() {
  if (proto.__soundStickerPatched) return

  const originalMessageEncode = proto.Message.encode
  const originalMessageDecode = proto.Message.decode
  const originalStickerEncode = proto.Message.StickerMessage.encode
  const originalAudioEncode = proto.Message.AudioMessage.encode
  const originalStickerFromObject = proto.Message.StickerMessage.fromObject

  function encodeSoundSticker(message, writer) {
    const w = writer || Writer.create()

    // Encode semua field Message kecuali stickerMessage seperti biasa.
    const outer = Object.assign({}, message)
    delete outer.stickerMessage
    originalMessageEncode(outer, w)

    // Encode StickerMessage beserta field tambahan milik sound sticker.
    const stickerWriter = Writer.create()
    originalStickerEncode(message.stickerMessage, stickerWriter)

    // premium = 0 (selalu 0 pada sample WhatsApp)
    stickerWriter.uint32((STICKER_PREMIUM_FIELD << 3) | 0).uint32(0)

    if (typeof message.stickerMessage.emojis === "string" && message.stickerMessage.emojis) {
      stickerWriter.uint32((STICKER_EMOJI_FIELD << 3) | 2).string(message.stickerMessage.emojis)
    }

    stickerWriter.uint32((STICKER_AUDIO_FIELD << 3) | 2).fork()
    originalAudioEncode(message.stickerMessage.audioMessage, stickerWriter)
    stickerWriter.ldelim()

    const stickerBytes = stickerWriter.finish()

    // inner Message { stickerMessage }
    const innerWriter = Writer.create()
    innerWriter.uint32((STICKER_MESSAGE_FIELD << 3) | 2).bytes(stickerBytes)

    // wrapper { 1: innerMessage }
    const wrapperWriter = Writer.create()
    wrapperWriter.uint32((AUDIO_STICKER_MESSAGE_FIELD << 3) | 2).bytes(innerWriter.finish())

    // Message { 134: wrapper }
    w.uint32((SOUND_STICKER_FIELD << 3) | 2).bytes(wrapperWriter.finish())

    return w
  }

  proto.Message.encode = function encode(message, writer) {
    if (isSoundStickerMessage(message)) {
      return encodeSoundSticker(message, writer)
    }

    return originalMessageEncode(message, writer)
  }

  proto.Message.decode = function decode(reader, length, end) {
    let raw = null

    if (reader instanceof Uint8Array) {
      raw = typeof length === "number" ? reader.subarray(0, length) : reader
    }

    let soundSticker = null
    if (raw) {
      try {
        soundSticker = decodeSoundSticker(raw)
      } catch {
        soundSticker = null
      }
    }

    const message = originalMessageDecode(reader, length, end)

    if (soundSticker) {
      message.stickerMessage = soundSticker
    }

    return message
  }

  // Message.fromObject memakai StickerMessage.fromObject untuk deep-convert.
  // Tanpa patch ini, audioMessage (properti non-standar di rc13) akan hilang.
  proto.Message.StickerMessage.fromObject = function fromObject(d) {
    const sticker = originalStickerFromObject(d)

    if (d && d.audioMessage != null) {
      sticker.audioMessage = d.audioMessage
    }
    if (d && d.emojis != null) {
      sticker.emojis = d.emojis
    }

    return sticker
  }

  proto.__soundStickerPatched = true
}

install()

module.exports = { isSoundStickerMessage }
