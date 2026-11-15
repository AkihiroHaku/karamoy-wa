const fs = require("fs")
const ffmpeg = require("fluent-ffmpeg")
const ffmpegStatic = require("ffmpeg-static")

/**
 * Cari path binary ffmpeg yang bisa dipakai di platform saat ini.
 *
 * `ffmpeg-static` tidak menyediakan binary untuk Android/Termux (platform
 * "android"), sehingga nilainya `null`. Di lingkungan tersebut ffmpeg dari
 * Termux (`pkg install ffmpeg`) dipakai sebagai fallback lewat PATH.
 *
 * Urutan prioritas:
 *   1. Env FFMPEG_BIN (override manual)
 *   2. Binary dari ffmpeg-static (Windows/macOS/Linux)
 *   3. "ffmpeg" dari PATH sistem
 *
 * @returns {string}
 */
function resolveFfmpegPath() {
  const candidates = [
    process.env.FFMPEG_BIN,
    typeof ffmpegStatic === "string" ? ffmpegStatic : null,
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      // Path tidak bisa diakses — coba kandidat berikutnya.
    }
  }

  // Fallback terakhir: biarkan sistem mencari "ffmpeg" di PATH.
  return "ffmpeg"
}

const ffmpegPath = resolveFfmpegPath()
ffmpeg.setFfmpegPath(ffmpegPath)

module.exports = { ffmpeg, ffmpegPath, resolveFfmpegPath }
