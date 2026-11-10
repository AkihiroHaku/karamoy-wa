/**
 * Service: yt-dlp wrapper
 * Download video/audio dari YouTube, Instagram, Facebook, TikTok, dll.
 *
 * Requires: yt-dlp binary tersedia di PATH atau di folder project.
 * Install: pip install yt-dlp  ATAU  npm i -g yt-dlp  ATAU download binary dari github.com/yt-dlp/yt-dlp
 */

const { execFile } = require("child_process")
const fs = require("fs")
const path = require("path")
const os = require("os")
const { promisify } = require("util")

const execFileAsync = promisify(execFile)

// Ukuran maksimal file yang dikirim lewat WhatsApp (50 MB)
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024

// Timeout download dalam ms (3 menit)
const DOWNLOAD_TIMEOUT_MS = 3 * 60 * 1000

/**
 * Cari binary yt-dlp: cek PATH dulu, lalu cek file lokal.
 * @returns {string} nama/path binary
 */
function getYtdlpBin() {
  const isWin = os.platform() === "win32"
  const binName = isWin ? "yt-dlp.exe" : "yt-dlp"

  // Lokasi yang dicek secara berurutan
  const candidates = [
    // Binary lokal di root project
    path.join(process.cwd(), binName),
    path.join(__dirname, "../../", binName),
    // Windows: pip user install (tidak selalu di PATH)
    ...(isWin
      ? [
          path.join(
            os.homedir(),
            "AppData", "Roaming", "Python", "Python312", "Scripts", "yt-dlp.exe"
          ),
          path.join(
            os.homedir(),
            "AppData", "Roaming", "Python", "Python311", "Scripts", "yt-dlp.exe"
          ),
          path.join(
            os.homedir(),
            "AppData", "Local", "Programs", "Python", "Python312", "Scripts", "yt-dlp.exe"
          ),
        ]
      : [
          "/usr/local/bin/yt-dlp",
          "/usr/bin/yt-dlp",
        ]),
  ]

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin
  }

  // Fallback: andalkan PATH sistem
  return binName
}

/**
 * Ambil info metadata video (judul, durasi, ukuran, dll) tanpa download.
 * @param {string} url
 * @returns {Promise<object>} info JSON dari yt-dlp
 */
async function getVideoInfo(url) {
  const bin = getYtdlpBin()
  
  // Normalisasi URL Facebook
  let normalizedUrl = url
  if (url.includes('facebook.com') || url.includes('fb.watch')) {
    normalizedUrl = url.replace(/m\.facebook\.com/, 'www.facebook.com')
  }

  const args = [
    "--dump-json",
    "--no-playlist",
    "--flat-playlist",
    normalizedUrl
  ]

  // Tambahkan support cookies jika tersedia untuk FB
  const cookiesPath = path.join(process.cwd(), 'cookies.txt')
  if (fs.existsSync(cookiesPath)) {
    args.push("--cookies", cookiesPath)
  }

  try {
    const { stdout } = await execFileAsync(bin, args, { timeout: 30_000 })
    return JSON.parse(stdout.trim())
  } catch (error) {
    throw new Error(`Gagal mengambil info video: URL mungkin tidak didukung atau privat.`)
  }
}

/**
 * Download video ke folder temp, kembalikan path file hasil download.
 * Format: mp4 terbaik yang ukurannya di bawah MAX_FILE_SIZE_BYTES.
 *
 * @param {string} url  - URL video
 * @param {"video"|"audio"} mode - Mode download
 * @returns {Promise<{filePath: string, title: string, duration: number}>}
 */
async function downloadVideo(url, mode = "video") {
  const bin = getYtdlpBin()
  const tmpDir = os.tmpdir()
  const outTemplate = path.join(tmpDir, `ytdlp-${Date.now()}.%(ext)s`)

  // Normalisasi URL Facebook
  let normalizedUrl = url
  if (url.includes('facebook.com') || url.includes('fb.watch')) {
    normalizedUrl = url.replace(/m\.facebook\.com/, 'www.facebook.com')
  }

  // Argumen dasar yang berlaku untuk semua platform
  const baseArgs = [
    "--no-playlist",
    // Gunakan client TV untuk YouTube — tidak perlu JS runtime
    "--extractor-args", "youtube:player_client=tv,default",
    // Tambahkan User-Agent agar tidak di-rate-limit
    "--add-headers", "User-Agent:Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/6.0 TV Safari/538.1",
  ]

  // Cookies global jika tersedia
  const cookiesPath = path.join(process.cwd(), "cookies.txt")
  const hasCookies = fs.existsSync(cookiesPath)
  if (hasCookies) {
    baseArgs.push("--cookies", cookiesPath)
  }

  const args =
    mode === "audio"
      ? [
          "-f", "bestaudio[ext=m4a]/bestaudio/best",
          "--extract-audio",
          "--audio-format", "mp3",
          "--audio-quality", "5",
          "-o", outTemplate,
          ...baseArgs,
          normalizedUrl,
        ]
      : [
          "-f", "bestvideo[ext=mp4][filesize<45M]+bestaudio[ext=m4a]/best[ext=mp4][filesize<45M]/best[filesize<45M]/best",
          "--merge-output-format", "mp4",
          "-o", outTemplate,
          ...baseArgs,
          normalizedUrl,
        ]

  // Argumen tambahan khusus Facebook
  if (normalizedUrl.includes("facebook.com") || normalizedUrl.includes("fb.watch")) {
    if (!hasCookies) {
      // Jika cookies.txt tidak ada, coba ambil cookies dari browser jika ada
      const isWin = os.platform() === "win32"
      const bravePath = isWin ? path.join(os.homedir(), "AppData", "Local", "BraveSoftware") : ""
      const chromePath = isWin ? path.join(os.homedir(), "AppData", "Local", "Google", "Chrome") : ""
      if (bravePath && fs.existsSync(bravePath)) {
        args.push("--cookies-from-browser", "brave")
      } else if (chromePath && fs.existsSync(chromePath)) {
        args.push("--cookies-from-browser", "chrome")
      }
    }
    args.push(
      "--add-headers", "Referer:https://www.facebook.com/",
      "--add-headers", "Accept-Language:id-ID,id;q=0.9,en;q=0.8"
    )
  }

  let info
  try {
    info = await getVideoInfo(normalizedUrl)
  } catch {
    info = { title: "Video", duration: 0 }
  }

  try {
    await execFileAsync(bin, args, { timeout: DOWNLOAD_TIMEOUT_MS })
  } catch (error) {
    // Teruskan error asli dari yt-dlp agar error handler bisa baca pesan lengkapnya
    const stderr = error.stderr || ""
    const stdout = error.stdout || ""
    const combined = stderr + stdout
    const ytdlpError = new Error(combined || error.message || "Download gagal")
    ytdlpError.stderr = stderr
    ytdlpError.stdout = stdout
    ytdlpError.code = error.code
    throw ytdlpError
  }

  // Cari file hasil download (ekstensi bisa bervariasi)
  const prefix = path.basename(outTemplate).replace(".%(ext)s", "")
  const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(prefix))

  if (files.length === 0) {
    throw new Error("File download tidak ditemukan setelah proses selesai.")
  }

  const filePath = path.join(tmpDir, files[0])
  const stat = fs.statSync(filePath)

  if (stat.size > MAX_FILE_SIZE_BYTES) {
    fs.unlinkSync(filePath)
    throw new Error(
      `Ukuran file terlalu besar (${(stat.size / 1024 / 1024).toFixed(1)} MB). Maks 50 MB.`
    )
  }

  return {
    filePath,
    title: info.title || "Video",
    duration: info.duration || 0,
    fileSize: stat.size,
  }
}

/**
 * Hapus file temp setelah dikirim.
 * @param {string} filePath
 */
function cleanupFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch (e) {
    console.warn("Gagal hapus file temp:", e.message)
  }
}

module.exports = { downloadVideo, getVideoInfo, cleanupFile }
