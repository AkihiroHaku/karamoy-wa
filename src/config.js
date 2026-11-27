// Semua konfigurasi bot terpusat di sini.
// Ubah nilai-nilai ini sesuai kebutuhan tanpa perlu menyentuh file lain.

module.exports = {
  // Path folder session Baileys
  SESSION_PATH: "session",

  // Path file daftar block user/grup
  // Bisa diarahkan ke volume persisten lewat env BLOCKLIST_PATH
  BLOCKLIST_PATH: process.env.BLOCKLIST_PATH || "data/blocklist.json",

  // Nomor telepon untuk pairing code
  // Bisa dari env variable PHONE_NUMBER (Railway/hosting) atau argumen CLI (lokal)
  // Contoh lokal: node index.js 628123456789
  PHONE_NUMBER: (process.env.PHONE_NUMBER || process.argv[2] || "").replace(/\D/g, "") || undefined,

  // Batas maksimal durasi video yang bisa dijadikan stiker (detik)
  MAX_VIDEO_SECONDS: 10,

  // Jumlah maksimal percobaan ulang saat download media gagal
  MAX_DOWNLOAD_RETRIES: 3,

  // Ukuran sisi stiker WhatsApp (piksel)
  STICKER_SIZE: 512,

  // Kualitas WebP output stiker (0-100)
  STICKER_QUALITY: 90,

  // FPS default jika delay frame WebP tidak terdeteksi
  DEFAULT_STICKER_FPS: 15,

  // ── Sound sticker (stiker bersuara) ─────────────────────────
  // Durasi maksimal audio yang ditempel ke stiker (detik)
  SOUND_STICKER_MAX_SECONDS: 10,

  // Bitrate audio Opus untuk sound sticker
  SOUND_STICKER_AUDIO_BITRATE: process.env.SOUND_STICKER_AUDIO_BITRATE || "48k",

  // Mimetype audio sound sticker (harus Opus agar suara diputar WhatsApp)
  SOUND_STICKER_MIMETYPE: "audio/ogg; codecs=opus",

  // ── Google Gemini API ───────────────────────────────────────
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  GEMINI_MODEL: process.env.GEMINI_MODEL || "gemini-3.5-flash",

  // ── OpenRouter AI ───────────────────────────────────────────
  // API key OpenRouter (opsional jika pakai Gemini)
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || "",

  // Model yang dipakai, lihat https://openrouter.ai/models
  OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || "openrouter/auto",

  // Nomor owner yang boleh pakai .ai (format: 628xxx, pisah koma jika lebih dari satu)
  AI_OWNER_NUMBERS: (process.env.AI_OWNER_NUMBER || "6287795560121, 198535282696346")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean),

  // Jumlah pesan (user+assistant) yang disimpan sebagai konteks
  AI_MAX_HISTORY: parseInt(process.env.AI_MAX_HISTORY || "10", 10),

  // Maksimal token output model
  AI_MAX_TOKENS: parseInt(process.env.AI_MAX_TOKENS || "800", 10),

  // Kreativitas model: 0.0 (deterministik) – 1.0 (kreatif)
  AI_TEMPERATURE: parseFloat(process.env.AI_TEMPERATURE || "0.7"),

  // ── Rate Limit (user biasa) ──────────────────────────────────
  // Jumlah maksimal pesan AI per window waktu (owner tidak terkena batas ini)
  AI_RATE_LIMIT: parseInt(process.env.AI_RATE_LIMIT || "25", 10),

  // Durasi window rate limit dalam menit
  AI_RATE_WINDOW_MINUTES: parseInt(process.env.AI_RATE_WINDOW_MINUTES || "60", 10),

  // ── Reverse Image Search ─────────────────────────────────────
  // API key SauceNAO — daftar gratis di saucenao.com/user.php?page=register
  SAUCENAO_API_KEY: process.env.SAUCENAO_API_KEY || "",

  // ── Hugging Face ─────────────────────────────────────────────
  // Token gratis dari huggingface.co/settings/tokens (tipe: Read)
  // Dipakai untuk .imagine (text-to-image) dan .aiedit (img2img)
  HF_TOKEN: process.env.HF_TOKEN || "",
}

