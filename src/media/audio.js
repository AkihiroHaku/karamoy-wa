const fs = require("fs/promises")
const os = require("os")
const path = require("path")
const { ffmpeg } = require("./ffmpeg")
const { removeTempDir } = require("../utils/fs")
const {
  SOUND_STICKER_MAX_SECONDS,
  SOUND_STICKER_AUDIO_BITRATE,
} = require("../config")

const EXTENSION_BY_MIMETYPE = {
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
}

/**
 * Menentukan ekstensi file input dari mimetype agar ffmpeg lebih mudah
 * mendeteksi container-nya.
 * @param {string} mimetype
 * @returns {string}
 */
function getInputExtension(mimetype = "") {
  const base = mimetype.split(";")[0].trim().toLowerCase()
  return EXTENSION_BY_MIMETYPE[base] || ".bin"
}

/**
 * Mengkonversi audio/video menjadi audio Opus (OGG) yang kompatibel
 * dengan sound sticker WhatsApp.
 *
 * Audio dipotong maksimal SOUND_STICKER_MAX_SECONDS, mono, dan tanpa
 * cover art (Theora) agar WhatsApp mau memutarnya.
 *
 * @param {Buffer} buffer - Buffer sumber audio atau video
 * @param {{ mimetype?: string }} options
 * @returns {Promise<Buffer>}
 */
async function audioToSoundSticker(buffer, options = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "wa-sound-audio-"))
  const inputPath = path.join(tempDir, `input${getInputExtension(options.mimetype)}`)
  const outputPath = path.join(tempDir, "audio.ogg")

  await fs.writeFile(inputPath, buffer)

  try {
    await new Promise((resolve, reject) => {
      ffmpeg(inputPath)
        .outputOptions([
          "-vn",
          "-map", "0:a:0",
          "-c:a", "libopus",
          "-b:a", SOUND_STICKER_AUDIO_BITRATE,
          "-ac", "1",
          "-ar", "48000",
          "-application", "audio",
          "-t", String(SOUND_STICKER_MAX_SECONDS),
          "-f", "ogg",
        ])
        .save(outputPath)
        .on("end", resolve)
        .on("error", reject)
    })

    return await fs.readFile(outputPath)
  } catch (error) {
    const wrapped = new Error(
      `Gagal mengonversi audio sound sticker: ${error.message}`
    )
    wrapped.userMessage =
      "Audio tidak bisa diproses. Pastikan media benar-benar memiliki suara."
    throw wrapped
  } finally {
    await removeTempDir(tempDir)
  }
}

module.exports = { audioToSoundSticker }
