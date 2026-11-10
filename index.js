// Load variabel dari .env sebelum modul lain diimport.
require("dotenv").config()

// Entry point — hanya menjalankan bot.
// Semua logika ada di dalam folder src/.
const fs = require("fs")
const path = require("path")
const { startBot } = require("./src/bot")

const LOCK_FILE = path.join(__dirname, "bot.pid")

// ── Cek apakah ada instance lain yang sedang berjalan ─────────────────────
if (fs.existsSync(LOCK_FILE)) {
  const oldPid = fs.readFileSync(LOCK_FILE, "utf8").trim()

  // Cek apakah proses dengan PID tersebut masih aktif
  let isRunning = false
  try {
    process.kill(Number(oldPid), 0) // signal 0 = hanya cek, tidak kill
    isRunning = true
  } catch {
    // Proses sudah mati, lock file basi — hapus saja
    fs.unlinkSync(LOCK_FILE)
  }

  if (isRunning && process.platform === "win32") {
    try {
      const { execSync } = require("child_process")
      const output = execSync(`tasklist /FI "PID eq ${oldPid}" /FO CSV /NH`, { encoding: "utf8" })
      if (!output.toLowerCase().includes("node")) {
        isRunning = false
        try { fs.unlinkSync(LOCK_FILE) } catch {}
      }
    } catch {}
  }

  if (isRunning) {
    console.error(`❌ Bot sudah berjalan! (PID: ${oldPid})`)
    console.error("   Hentikan dulu dengan Ctrl+C sebelum menjalankan lagi.")
    process.exit(1)
  }
}

// ── Restore session jika creds.json belum ada tapi backup ada ───────────────
const SESSION_DIR = path.join(__dirname, "session")
const CREDS_PATH = path.join(SESSION_DIR, "creds.json")
const BACKUP_ZIP = path.join(__dirname, "session_backup.zip")

if (!fs.existsSync(CREDS_PATH) && fs.existsSync(BACKUP_ZIP)) {
  try {
    if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true })
    const { execSync } = require("child_process")
    execSync(`tar -xf "${BACKUP_ZIP}" -C "${SESSION_DIR}"`)
    console.log("✅ Session berhasil di-restore dari session_backup.zip")
  } catch (e) {
    console.warn("⚠️  Gagal restore session dari backup zip:", e.message)
  }
}

// Simpan PID proses saat ini
fs.writeFileSync(LOCK_FILE, String(process.pid))

// Hapus lock file saat bot berhenti (normal maupun karena error)
function cleanup() {
  try { fs.unlinkSync(LOCK_FILE) } catch {}
}
process.on("exit", cleanup)
process.on("SIGINT", () => { cleanup(); process.exit(0) })
process.on("SIGTERM", () => { cleanup(); process.exit(0) })
process.on("uncaughtException", (err) => { console.error(err); cleanup(); process.exit(1) })

// ── Restore cookies.txt dari env variable (untuk hosting) ─────────────────
// Di Railway/Fly.io: set COOKIES_B64 = isi cookies.txt yang sudah di-encode base64
// Cara encode: di terminal lokal → node -e "console.log(require('fs').readFileSync('cookies.txt').toString('base64'))"
const COOKIES_PATH = path.join(__dirname, "cookies.txt")
if (process.env.COOKIES_B64 && !fs.existsSync(COOKIES_PATH)) {
  try {
    fs.writeFileSync(COOKIES_PATH, Buffer.from(process.env.COOKIES_B64, "base64").toString("utf8"))
    console.log("✅ cookies.txt berhasil di-restore dari env COOKIES_B64")
  } catch (e) {
    console.warn("⚠️  Gagal restore cookies.txt:", e.message)
  }
}

// ── Jalankan bot ───────────────────────────────────────────────────────────
startBot().catch((error) => {
  console.error("Bot gagal dijalankan:", error)
  cleanup()
  process.exit(1)
})
