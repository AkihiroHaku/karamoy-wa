/**
 * Command: .dl <url>
 *
 * Download video dari YouTube, Instagram, Facebook, TikTok, Twitter, dll.
 * Menggunakan yt-dlp di backend.
 *
 * Penggunaan:
 *   .dl https://youtu.be/xxxxx         → download video
 *   .dl audio https://youtu.be/xxxxx   → download audio (MP3)
 */

const fs = require("fs")
const { downloadVideo, cleanupFile } = require("../services/ytdlp")

// Regex untuk deteksi URL
const URL_REGEX = /https?:\/\/[^\s]+/i

// Platform yang didukung (untuk pesan error yang informatif)
const SUPPORTED_DOMAINS = [
  "youtube.com", "youtu.be",
  "instagram.com",
  "facebook.com", "fb.watch",
  "tiktok.com",
  "twitter.com", "x.com",
  "reddit.com",
]

/**
 * Format durasi detik → string "m:ss"
 */
function formatDuration(seconds) {
  if (!seconds) return ""
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, "0")}`
}

/**
 * Format bytes → string "X.X MB"
 */
function formatSize(bytes) {
  if (!bytes) return ""
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

module.exports = {
  // Prefix match: tangkap semua pesan yang diawali ".dl"
  match(command) {
    return command.startsWith(".dl")
  },

  async handle(sock, msg, command) {
    const jid = msg.key.remoteJid

    // Parse argumen: cek apakah ada kata "audio" dan URL
    const parts = command.slice(3).trim().split(/\s+/)
    let mode = "video"
    let url = null

    for (const part of parts) {
      if (part.toLowerCase() === "audio") {
        mode = "audio"
      } else if (URL_REGEX.test(part)) {
        url = part
      }
    }

    // Validasi: harus ada URL
    if (!url) {
      const supportedList = SUPPORTED_DOMAINS.map((d) => `▸ ${d}`).join("\n")
      await sock.sendMessage(
        jid,
        {
          text:
            `❌ *Format salah!*\n\n` +
            `*Cara pakai:*\n` +
            `▸ \`.dl <url>\` — download video\n` +
            `▸ \`.dl audio <url>\` — download audio (MP3)\n\n` +
            `*Platform yang didukung:*\n${supportedList}\n` +
            `_(dan 1000+ situs lainnya)_`,
        },
        { quoted: msg }
      )
      return
    }

    // Kirim pesan "sedang download"
    const modeLabel = mode === "audio" ? "🎵 audio (MP3)" : "🎬 video (MP4)"
    await sock.sendMessage(
      jid,
      { text: `⏳ Sedang download ${modeLabel}...\n📎 ${url}\n\nSabar sebentar ya~` },
      { quoted: msg }
    )

    let result = null
    try {
      result = await downloadVideo(url, mode)

      const { filePath, title, duration, fileSize } = result
      const caption =
        `✅ *${title || "Video"}*\n` +
        (duration ? `⏱️ Durasi: ${formatDuration(duration)}\n` : "") +
        (fileSize ? `📦 Ukuran: ${formatSize(fileSize)}\n` : "") +
        `\n_Powered by yt-dlp_`

      const fileBuffer = fs.readFileSync(filePath)

      if (mode === "audio") {
        await sock.sendMessage(
          jid,
          {
            audio: fileBuffer,
            mimetype: "audio/mpeg",
            ptt: false,
          },
          { quoted: msg }
        )
        await sock.sendMessage(jid, { text: caption }, { quoted: msg })
      } else {
        await sock.sendMessage(
          jid,
          {
            video: fileBuffer,
            caption,
            mimetype: "video/mp4",
          },
          { quoted: msg }
        )
      }
    } catch (err) {
      // Baca output asli dari yt-dlp
      const stderr = err.stderr || ""
      const stdout = err.stdout || ""
      const allOutput = (err.message || "") + "\n" + stderr + "\n" + stdout
      console.error("[.dl] yt-dlp output:\n" + allOutput.slice(0, 800))

      const isFB = /facebook\.com|fb\.watch/i.test(url || "")
      const isIG = /instagram\.com/i.test(url || "")

      let errMsg = `❌ *Gagal download!*\n\n`

      if (allOutput.includes("terlalu besar")) {
        errMsg += allOutput
      } else if (
        allOutput.includes("This video is unavailable") ||
        allOutput.includes("Video unavailable") ||
        allOutput.includes("has been removed") ||
        allOutput.includes("no longer available")
      ) {
        errMsg += `Video tidak tersedia atau sudah dihapus.`
      } else if (allOutput.includes("Private video") || allOutput.includes("private video")) {
        errMsg += `Video ini privat dan tidak bisa didownload.`
      } else if (allOutput.includes("age-restricted") || allOutput.includes("age restriction")) {
        errMsg += `Video ini dibatasi usia (18+) dan butuh cookies login.`
      } else if (
        allOutput.includes("Unsupported URL") ||
        allOutput.includes("unsupported url") ||
        allOutput.includes("Unable to extract")
      ) {
        if (isFB) {
          errMsg +=
            `❗ Link Facebook tidak bisa diakses.\n\n` +
            `*Coba cara ini:*\n` +
            `▸ Video harus berstatus *Publik*\n` +
            `▸ Gunakan link video langsung (bukan link share)\n` +
            `  \`facebook.com/watch?v=xxxx\`\n` +
            `▸ Atau hubungi owner untuk setup cookies`
        } else if (isIG) {
          errMsg +=
            `❗ Link Instagram tidak bisa diakses.\n\n` +
            `*Coba cara ini:*\n` +
            `▸ Akun harus *publik*\n` +
            `▸ Gunakan link post/reel langsung:\n` +
            `  \`instagram.com/reel/xxx/\``
        } else {
          errMsg += `URL tidak didukung.\nPastikan link langsung ke video yang bisa dibuka umum.`
        }
      } else if (
        allOutput.includes("ENOENT") ||
        allOutput.includes("not found") ||
        err.code === "ENOENT"
      ) {
        errMsg +=
          `yt-dlp tidak ditemukan di server.\n` +
          `Install dengan: \`pip install yt-dlp\``
      } else if (
        allOutput.includes("Login") ||
        allOutput.includes("login required") ||
        allOutput.includes("authentication") ||
        allOutput.includes("cookies")
      ) {
        if (isFB) {
          errMsg += `Video Facebook ini butuh login.\nHubungi owner untuk tambahkan cookies.`
        } else if (isIG) {
          errMsg += `Akun Instagram ini privat.\nHubungi owner untuk tambahkan cookies.`
        } else {
          errMsg += `Video ini butuh login untuk diakses.`
        }
      } else if (err.code === "ETIMEDOUT" || allOutput.includes("Timeout")) {
        errMsg += `Download timeout. Video terlalu besar atau koneksi lambat.\nCoba lagi nanti.`
      } else {
        const preview = allOutput.replace(/\n+/g, " ").trim().slice(0, 300)
        errMsg += `Error tidak dikenal:\n_${preview}_`
      }

      await sock.sendMessage(jid, { text: errMsg }, { quoted: msg })
    } finally {
      if (result?.filePath) cleanupFile(result.filePath)
    }
  },
}
