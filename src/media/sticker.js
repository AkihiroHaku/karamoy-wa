const fs = require("fs/promises")
const os = require("os")
const path = require("path")
const sharp = require("sharp")
const ffmpeg = require("fluent-ffmpeg")
const ffmpegStatic = require("ffmpeg-static")
const { removeTempDir } = require("../utils/fs")
const { downloadMessageBuffer } = require("./download")
const { STICKER_SIZE, STICKER_QUALITY, DEFAULT_STICKER_FPS } = require("../config")

ffmpeg.setFfmpegPath(ffmpegStatic)

/**
 * Mengkonversi gambar (buffer) menjadi stiker WhatsApp format WebP.
 * @param {Buffer} buffer
 * @returns {Promise<Buffer>}
 */
async function imageToSticker(buffer) {
  return sharp(buffer)
    .resize(STICKER_SIZE, STICKER_SIZE, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .webp({ quality: STICKER_QUALITY })
    .toBuffer()
}

/**
 * Mengkonversi video (buffer) menjadi stiker animasi WhatsApp format WebP.
 * @param {Buffer} buffer
 * @returns {Promise<Buffer>}
 */
async function videoToSticker(buffer) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "wa-sticker-"))
  const inputPath = path.join(tempDir, "input.mp4")
  const outputPath = path.join(tempDir, "sticker.webp")

  await fs.writeFile(inputPath, buffer)

  try {
    await new Promise((resolve, reject) => {
      const S = STICKER_SIZE
      const FPS = DEFAULT_STICKER_FPS

      // Scale video agar muat di dalam kotak S×S, lalu pad sisanya transparan
      const vf = `scale=${S}:${S}:force_original_aspect_ratio=decrease,fps=${FPS},pad=${S}:${S}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`

      ffmpeg(inputPath)
        .duration(10)
        .videoFilter(vf)
        .outputOptions([
          "-vcodec libwebp_anim",
          "-loop 0",
          "-an",
          "-preset default",
          "-quality", String(STICKER_QUALITY),
        ])
        .save(outputPath)
        .on("end", resolve)
        .on("error", reject)
    })

    return await fs.readFile(outputPath)
  } finally {
    await removeTempDir(tempDir)
  }
}

/**
 * Download media dari pesan lalu konversi ke stiker WhatsApp.
 * @param {{ type: string, message: object }} source
 * @param {object} sock
 * @returns {Promise<Buffer>}
 */
async function createStickerBuffer(source, sock) {
  const buffer = await downloadMessageBuffer(source.message, sock)

  if (source.type === "video") {
    return videoToSticker(buffer)
  }

  return imageToSticker(buffer)
}

module.exports = { imageToSticker, videoToSticker, createStickerBuffer }
