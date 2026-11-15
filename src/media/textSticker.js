const fs = require("fs/promises")
const os = require("os")
const path = require("path")
const https = require("https")
const http = require("http")
const fsSync = require("fs")
const sharp = require("sharp")
const { ffmpeg } = require("./ffmpeg")
const { createCanvas, GlobalFonts, loadImage } = require("@napi-rs/canvas")
const twemojiParser = require("twemoji-parser")
const { removeTempDir } = require("../utils/fs")
const { STICKER_SIZE } = require("../config")

// ── Tampilan ─────────────────────────────────────────────────────────────────
const BG_COLOR     = "#FFFFFF"
const TEXT_COLOR   = "#000000"
const CARET_COLOR  = "#000000"
const PADDING      = 36
const MAX_FONT_SIZE         = 112
const ABSOLUTE_MIN_FONT_SIZE = 2
const LINE_HEIGHT_RATIO     = 1.35

// Stiker teks: blur tipis + kualitas WebP lebih rendah agar ukuran file kecil.
const BLUR_SIGMA            = 0.5
const STATIC_WEBP_QUALITY   = 80
const ANIM_WEBP_QUALITY     = 70

// ── Animasi ──────────────────────────────────────────────────────────────────
const ANIM_FPS         = 24
const BASE_CHAR_FRAMES  = 2   // frame per huruf biasa  (~83 ms @ 24fps)
const PAUSE_CHAR_FRAMES = 5   // frame setelah spasi/tanda baca (~208 ms)
const HOLD_SECONDS      = 1.5 // diam di akhir sebelum loop

// Batas karakter
const STATIC_MAX_CHARS   = 200
const ANIMATED_MAX_CHARS = 100

// Batas waktu fetch emoji agar satu gambar bermasalah tidak menahan render.
const EMOJI_FETCH_TIMEOUT_MS = 5000

// ── Cache emoji ──────────────────────────────────────────────────────────────
const emojiImageCache = new Map()

// ── Font ──────────────────────────────────────────────────────────────────────
// Urutan preferensi: font teks utama dulu, lalu font simbol/emoji sebagai
// fallback glyph ketika font utama tidak punya karakter tersebut.
const FONT_PREFERENCE = [
  "Arial",
  "Roboto",
  "Roboto Condensed",
  "DejaVu Sans",
  "Liberation Sans",
  "Noto Sans",
  "Helvetica",
  "FreeSans",
  "Segoe UI Symbol",
  "Segoe UI Emoji",
  "Noto Color Emoji",
  "Noto Emoji",
  "Apple Color Emoji",
  "Symbol",
  "sans-serif",
]

const EMOJI_FONT_PREFERENCE = [
  "Segoe UI Emoji",
  "Noto Color Emoji",
  "Noto Emoji",
  "Apple Color Emoji",
  "Segoe UI Symbol",
  "DejaVu Sans",
  "sans-serif",
]

// Font yang didaftarkan eksplisit. Android/Termux tidak menyediakan fontconfig
// dan @napi-rs/canvas tidak otomatis membaca font sistem, sehingga canvas bisa
// tidak punya glyph sama sekali (teks tidak tergambar / stiker putih).
const SYSTEM_FONT_FILES = [
  "/system/fonts/Roboto-Regular.ttf",
  "/system/fonts/Roboto-Bold.ttf",
  "/system/fonts/RobotoCondensed-Bold.ttf",
  "/system/fonts/NotoSans-Regular.ttf",
  "/system/fonts/NotoSans-Bold.ttf",
  "/system/fonts/NotoColorEmoji.ttf",
]

const SYSTEM_FONT_DIRS = [
  "/system/fonts",
  process.env.PREFIX ? path.join(process.env.PREFIX, "share/fonts") : null,
  process.env.WINDIR ? path.join(process.env.WINDIR, "Fonts") : null,
  "/usr/share/fonts",
  "/usr/local/share/fonts",
].filter(Boolean)

let systemFontsRegistered = false

/**
 * Daftarkan font sistem ke canvas. Dipanggil sekali sebelum daftar family
 * di-cache, agar `buildFamilyList` bisa menemukan font yang benar-benar ada.
 */
function registerSystemFonts() {
  if (systemFontsRegistered) return
  systemFontsRegistered = true

  for (const fontPath of SYSTEM_FONT_FILES) {
    try {
      if (fsSync.existsSync(fontPath)) GlobalFonts.registerFromPath(fontPath)
    } catch {
      // Font tidak bisa dibaca — lewati, masih ada fallback lain.
    }
  }

  try {
    if (GlobalFonts.families.length) return
  } catch {
    return
  }

  // Belum ada family terdaftar: muat seluruh direktori font sebagai fallback.
  for (const fontDir of SYSTEM_FONT_DIRS) {
    try {
      if (fsSync.existsSync(fontDir)) GlobalFonts.loadFontsFromDir(fontDir)
    } catch {
      // Direktori tidak bisa dibaca — lanjut ke kandidat berikutnya.
    }

    try {
      if (GlobalFonts.families.length) return
    } catch {
      return
    }
  }
}

registerSystemFonts()

try {
  if (!GlobalFonts.families.length) {
    console.warn(
      "[TextSticker] Tidak ada font yang terdaftar. Teks bisa tampil kosong; " +
      "install font sistem atau daftarkan file .ttf secara manual."
    )
  }
} catch {
  // Gagal membaca daftar font — biarkan render berjalan seperti biasa.
}

let cachedFontFamily      = null
let cachedEmojiFontFamily = null

function formatFamilyName(name) {
  return name === "sans-serif" ? name : `"${name}"`
}

function buildFamilyList(preference) {
  let families = []
  try { families = GlobalFonts.families.map((f) => f.family) } catch {}

  const available = new Set(families.map((f) => f.toLowerCase()))
  const chosen = preference.filter(
    (name) => name === "sans-serif" || available.has(name.toLowerCase())
  )

  if (!chosen.some((name) => name !== "sans-serif")) {
    chosen.unshift("sans-serif")
  }

  return chosen.map(formatFamilyName).join(", ")
}

function pickFontFamily() {
  if (!cachedFontFamily) cachedFontFamily = buildFamilyList(FONT_PREFERENCE)
  return cachedFontFamily
}

function pickEmojiFontFamily() {
  if (!cachedEmojiFontFamily) cachedEmojiFontFamily = buildFamilyList(EMOJI_FONT_PREFERENCE)
  return cachedEmojiFontFamily
}

/**
 * Normalisasi nilai fontFamily dari opsi pemanggil menjadi daftar family
 * yang aman dipakai pada ctx.font (family dengan spasi diberi tanda kutip).
 */
function normalizeFamily(family) {
  if (!family) return pickFontFamily()

  return family
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (/^["'].*["']$/.test(part)) return part
      if (["sans-serif", "serif", "monospace", "cursive", "fantasy"].includes(part)) {
        return part
      }
      return /\s/.test(part) ? `"${part}"` : part
    })
    .join(", ")
}

function fontSpec(size, family) {
  return `bold ${size}px ${family}`
}

function emojiFontSpec(size) {
  return `${size}px ${pickEmojiFontFamily()}`
}

// ── Emoji fetch ───────────────────────────────────────────────────────────────

function fetchBuffer(url, timeoutMs = EMOJI_FETCH_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http
    let settled = false
    let timer = null

    const finish = (err, data) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (err) reject(err)
      else resolve(data)
    }

    const req = client.get(url, (res) => {
      const status = res.statusCode || 0

      // Ikuti redirect sederhana (301/302/307/308)
      if (
        (status === 301 || status === 302 || status === 307 || status === 308) &&
        res.headers.location
      ) {
        res.resume()
        fetchBuffer(res.headers.location, timeoutMs).then(
          (data) => finish(null, data),
          (err) => finish(err)
        )
        return
      }

      if (status >= 400) {
        res.resume()
        finish(new Error(`HTTP ${status}`))
        return
      }

      const chunks = []
      res.on("data", (chunk) => chunks.push(chunk))
      res.on("end",  () => finish(null, Buffer.concat(chunks)))
      res.on("error", (err) => finish(err))
    })

    req.on("error", (err) => finish(err))
    timer = setTimeout(() => {
      const err = new Error("emoji fetch timeout")
      req.destroy(err)
      finish(err)
    }, timeoutMs)
  })
}

async function fetchEmojiImage(url) {
  if (emojiImageCache.has(url)) return emojiImageCache.get(url)

  // Gunakan PNG 72px — lebih ringan dan pasti didukung canvas
  const pngUrl = url.replace("/svg/", "/72x72/").replace(".svg", ".png")

  let img = null
  for (const src of [pngUrl, url]) {
    try {
      const buf = await fetchBuffer(src)
      if (buf && buf.length) {
        img = await loadImage(buf)
        break
      }
    } catch { /* coba berikutnya */ }
  }

  emojiImageCache.set(url, img)
  return img
}

// ── Token parser ──────────────────────────────────────────────────────────────
// Token: { type: 'text'|'emoji', value: string, url?: string, _img?: Image }

/**
 * Pecah teks menjadi token teks dan token emoji.
 * Simbol Unicode non-emoji tetap jadi token teks biasa.
 */
function parseTokens(text) {
  const matches = twemojiParser.parse(text, { assetType: "png" })
  if (!matches.length) return [{ type: "text", value: text }]

  const tokens = []
  let cursor = 0
  for (const m of matches) {
    const [start, end] = m.indices
    if (start > cursor) tokens.push({ type: "text", value: text.slice(cursor, start) })
    tokens.push({ type: "emoji", value: m.text, url: m.url })
    cursor = end
  }
  if (cursor < text.length) tokens.push({ type: "text", value: text.slice(cursor) })
  return tokens
}

// ── Layout ────────────────────────────────────────────────────────────────────

function atomWidth(ctx, atom, size) {
  return atom.type === "emoji" ? size : ctx.measureText(atom.value).width
}

function wordWidth(ctx, word, size) {
  return word.reduce((sum, atom) => sum + atomWidth(ctx, atom, size), 0)
}

function wordCharCount(word) {
  return word.reduce(
    (sum, atom) => sum + (atom.type === "emoji" ? 1 : Array.from(atom.value).length),
    0
  )
}

/**
 * Pecah token menjadi paragraf → kata → atom.
 * Spasi menjadi pemisah kata, newline eksplisit menjadi pemisah paragraf.
 */
function buildParagraphs(tokens) {
  const paragraphs = [[]]
  let currentWord = []

  const flushWord = () => {
    if (!currentWord.length) return
    paragraphs[paragraphs.length - 1].push(currentWord)
    currentWord = []
  }

  const startParagraph = () => {
    flushWord()
    paragraphs.push([])
  }

  for (const tok of tokens) {
    if (tok.type === "emoji") {
      currentWord.push(tok)
      continue
    }

    const chunks = tok.value.replace(/\r\n/g, "\n").split("\n")
    for (let ci = 0; ci < chunks.length; ci++) {
      if (ci > 0) startParagraph()

      const parts = chunks[ci].split(/(\s+)/)
      for (const part of parts) {
        if (!part) continue
        if (/^\s+$/.test(part)) flushWord()
        else currentWord.push({ type: "text", value: part })
      }
    }
  }

  flushWord()
  return paragraphs.filter((words) => words.length > 0)
}

function wrapParagraph(ctx, words, size, spaceWidth, maxWidth) {
  const lines = []
  let current = []
  let width = 0

  for (const word of words) {
    const w = wordWidth(ctx, word, size)
    const nextWidth = current.length ? width + spaceWidth + w : w

    if (current.length && nextWidth > maxWidth) {
      lines.push(current)
      current = [word]
      width = w
    } else {
      current.push(word)
      width = nextWidth
    }
  }

  if (current.length) lines.push(current)
  return lines
}

/**
 * Cari ukuran font terbesar yang membuat seluruh teks muat tanpa memotong kata.
 *
 * Teks di-wrap per kata dari atas ke bawah. Ukuran font diperkecil sampai
 * kata terpanjang muat dan seluruh baris masuk ke dalam kanvas.
 */
function layoutText(ctx, text, family) {
  const maxWidth = STICKER_SIZE - PADDING * 2
  const maxHeight = STICKER_SIZE - PADDING * 2
  const paragraphs = buildParagraphs(parseTokens(text))

  if (!paragraphs.length) {
    const lineHeight = MAX_FONT_SIZE * LINE_HEIGHT_RATIO
    return { size: MAX_FONT_SIZE, lines: [], lineHeight, spaceWidth: 0 }
  }

  for (let size = MAX_FONT_SIZE; size >= ABSOLUTE_MIN_FONT_SIZE; size--) {
    ctx.font = fontSpec(size, family)
    const spaceWidth = ctx.measureText(" ").width

    let tooWide = false
    for (const words of paragraphs) {
      for (const word of words) {
        if (wordWidth(ctx, word, size) > maxWidth) {
          tooWide = true
          break
        }
      }
      if (tooWide) break
    }
    if (tooWide) continue

    const lines = []
    for (const words of paragraphs) {
      const wrapped = wrapParagraph(ctx, words, size, spaceWidth, maxWidth)
      for (let i = 0; i < wrapped.length; i++) {
        lines.push({
          words: wrapped[i],
          justify: i < wrapped.length - 1 && wrapped[i].length > 1,
        })
      }
    }

    const lineHeight = size * LINE_HEIGHT_RATIO
    if (lines.length * lineHeight <= maxHeight) {
      return { size, lines, lineHeight, spaceWidth }
    }
  }

  // Pengaman terakhir: pakai ukuran minimum agar teks tetap utuh.
  const size = ABSOLUTE_MIN_FONT_SIZE
  ctx.font = fontSpec(size, family)
  const spaceWidth = ctx.measureText(" ").width
  const lines = []

  for (const words of paragraphs) {
    const wrapped = wrapParagraph(ctx, words, size, spaceWidth, maxWidth)
    for (let i = 0; i < wrapped.length; i++) {
      lines.push({
        words: wrapped[i],
        justify: i < wrapped.length - 1 && wrapped[i].length > 1,
      })
    }
  }

  return { size, lines, lineHeight: size * LINE_HEIGHT_RATIO, spaceWidth }
}

// ── countCharacters ───────────────────────────────────────────────────────────

function lineCharCount(line) {
  let total = 0
  for (const word of line.words) total += wordCharCount(word)
  return total + Math.max(0, line.words.length - 1)
}

/**
 * Hitung total "karakter animasi":
 *   - emoji        = 1
 *   - huruf biasa  = 1 per code-point
 *   - spasi antar kata / newline antar baris = 1 (jeda)
 */
function countCharacters(lines) {
  let total = 0
  for (let li = 0; li < lines.length; li++) {
    total += lineCharCount(lines[li])
    if (li < lines.length - 1) total++
  }
  return total
}

/**
 * Flatten semua "karakter animasi" menjadi array string pendek.
 * Harus menghasilkan panjang persis = countCharacters(lines).
 */
function flattenChars(lines) {
  const chars = []

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    for (let wi = 0; wi < line.words.length; wi++) {
      for (const atom of line.words[wi]) {
        if (atom.type === "emoji") chars.push("\u{1F5BC}") // placeholder non-pause
        else chars.push(...Array.from(atom.value))
      }
      if (wi < line.words.length - 1) chars.push(" ")
    }
    if (li < lines.length - 1) chars.push("\n")
  }

  return chars
}

// ── Render ────────────────────────────────────────────────────────────────────

function drawBackground(ctx) {
  ctx.fillStyle = BG_COLOR
  ctx.fillRect(0, 0, STICKER_SIZE, STICKER_SIZE)
}

function lineMetrics(ctx, line, size, spaceWidth, maxWidth) {
  const widths = line.words.map((word) => wordWidth(ctx, word, size))
  const naturalWidth =
    widths.reduce((sum, width) => sum + width, 0) +
    spaceWidth * Math.max(0, widths.length - 1)

  let gap = spaceWidth
  if (line.justify && widths.length > 1) {
    gap = spaceWidth + Math.max(0, maxWidth - naturalWidth) / (widths.length - 1)
  }

  return { widths, gap }
}

/**
 * Gambar satu kata; kembalikan posisi akhir dan sisa karakter animasi.
 * visibleCount = jumlah karakter yang boleh muncul (Infinity = semua).
 *
 * FIX: rem dikurangi hanya sejumlah `take` (yang benar-benar ditampilkan),
 * bukan codepoints.length. Hal ini mencegah rem negatif yang menyebabkan
 * kata/baris berikutnya dilewati begitu saja.
 */
function drawWord(ctx, word, x, y, size, visibleCount, emojiJobs) {
  const baseFont = ctx.font
  let curX = x
  // FIX 2: normalisasi ke integer bersih agar tidak ada float-drift
  let rem = visibleCount === Infinity ? Infinity : Math.max(0, Math.round(visibleCount))

  for (const atom of word) {
    if (rem <= 0) break

    if (atom.type === "emoji") {
      if (rem >= 1) {
        if (atom._img) {
          emojiJobs.push({ img: atom._img, x: curX, y: y - size / 2, size })
        } else {
          // Fallback bila gambar Twemoji gagal diambil: gambar glyph emoji.
          ctx.font = emojiFontSpec(size)
          ctx.fillText(atom.value, curX, y)
          ctx.font = baseFont
        }
        curX += size
        rem -= 1
      }
    } else {
      const codepoints = Array.from(atom.value)
      const take = rem === Infinity ? codepoints.length : Math.min(codepoints.length, rem)
      const shown = codepoints.slice(0, take).join("")

      if (shown) {
        ctx.fillText(shown, curX, y)
        curX += ctx.measureText(shown).width
      }

      // FIX 1: kurangi rem hanya sejumlah yang ditampilkan (take), bukan total.
      // Sebelumnya: rem -= codepoints.length → bisa jadi sangat negatif dan
      // menyebabkan kata/baris berikutnya dilewati diam-diam.
      if (rem !== Infinity) rem -= take
    }
  }

  return { endX: curX, remaining: rem }
}

/**
 * Gambar satu baris (kata + spasi). Justify hanya untuk baris non-terakhir
 * paragraf dengan lebih dari satu kata.
 */
function drawLine(ctx, line, y, size, spaceWidth, maxWidth, visibleCount, emojiJobs) {
  const { widths, gap } = lineMetrics(ctx, line, size, spaceWidth, maxWidth)
  let x = PADDING
  // FIX 2: normalisasi rem ke integer bersih di entry point
  let rem = visibleCount === Infinity ? Infinity : Math.max(0, Math.round(visibleCount))
  let caretX = null

  for (let i = 0; i < line.words.length; i++) {
    if (rem !== Infinity && rem <= 0) break

    const { endX, remaining } = drawWord(
      ctx, line.words[i], x, y, size, rem, emojiJobs
    )

    if (rem !== Infinity) rem = remaining
    caretX = endX

    if (i < line.words.length - 1) {
      if (rem !== Infinity && rem <= 0) break
      if (rem !== Infinity) rem -= 1
      x += widths[i] + gap
      caretX = x
    }
  }

  return { caretX }
}

/**
 * Render satu frame ke canvas.
 * visibleChars = total karakter animasi yang sudah "diketik" (Infinity = semua).
 */
function drawText(ctx, layout, family, visibleChars, showCaret) {
  const { size, lines, lineHeight, spaceWidth } = layout
  const maxWidth = STICKER_SIZE - PADDING * 2
  const firstY = PADDING + lineHeight / 2

  ctx.font = fontSpec(size, family)
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = TEXT_COLOR

  let offset = 0
  let caret = null
  const emojiJobs = []

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    const lineY = firstY + li * lineHeight
    const lineCount = lineCharCount(line)

    const visInLine =
      visibleChars === Infinity ? Infinity : Math.max(0, visibleChars - offset)

    const { caretX } = drawLine(
      ctx, line, lineY, size, spaceWidth, maxWidth, visInLine, emojiJobs
    )

    if (showCaret && visibleChars !== Infinity) {
      const lineEnd = offset + lineCount
      if (visibleChars >= offset && visibleChars <= lineEnd) {
        caret = {
          x: (caretX ?? PADDING) + Math.max(4, size * 0.08),
          y: lineY,
        }
      }
    }

    offset += lineCount + (li < lines.length - 1 ? 1 : 0)
  }

  for (const { img, x, y, size: s } of emojiJobs) {
    ctx.drawImage(img, x, y, s, s)
  }

  if (caret) {
    const cw = Math.max(4, size * 0.075)
    const ch = size * 0.82
    ctx.fillStyle = CARET_COLOR
    ctx.fillRect(caret.x, caret.y - ch / 2, cw, ch)
  }
}

/**
 * Pre-load semua gambar emoji ke properti _img agar drawText bisa sync.
 * Emoji yang sama hanya di-fetch sekali (cache global).
 */
async function preloadEmojiImages(lines) {
  const jobs = []
  const seen = new Set()

  for (const line of lines) {
    for (const word of line.words) {
      for (const atom of word) {
        if (atom.type === "emoji" && atom.url && !seen.has(atom.url)) {
          seen.add(atom.url)
          jobs.push(fetchEmojiImage(atom.url))
        }
      }
    }
  }

  // Tunggu semua fetch selesai (fetch punya timeout, jadi tidak menggantung).
  await Promise.all(jobs)

  for (const line of lines) {
    for (const word of line.words) {
      for (const atom of word) {
        if (atom.type === "emoji" && atom.url) {
          atom._img = emojiImageCache.get(atom.url) ?? null
        }
      }
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Buat stiker teks statis (WebP 512×512).
 * Mendukung teks biasa, emoji Twemoji, dan simbol Unicode.
 */
async function renderTextSticker(text, opts = {}) {
  const family = normalizeFamily(opts.fontFamily)
  const canvas = createCanvas(STICKER_SIZE, STICKER_SIZE)
  const ctx    = canvas.getContext("2d")

  drawBackground(ctx)
  const layout = layoutText(ctx, text, family)
  await preloadEmojiImages(layout.lines)

  drawBackground(ctx)
  drawText(ctx, layout, family, Infinity, false)

  const png = canvas.toBuffer("image/png")
  return sharp(png)
    .blur(BLUR_SIGMA)
    .webp({ quality: opts.quality ?? STATIC_WEBP_QUALITY })
    .toBuffer()
}

/**
 * Buat stiker teks animasi (WebP animasi) dengan efek mengetik lancar.
 *
 * Timeline:
 *   - Frame 0: kosong + caret.
 *   - Frame 1..totalChars: tiap karakter punya beat mengetik sendiri.
 *   - Satu frame penuh eksplisit agar karakter terakhir tidak hilang.
 *   - Fase hold: semua tampil (Infinity), caret mati.
 */
async function renderAnimatedTextSticker(text, opts = {}) {
  const family = normalizeFamily(opts.fontFamily)
  const canvas = createCanvas(STICKER_SIZE, STICKER_SIZE)
  const ctx    = canvas.getContext("2d")

  drawBackground(ctx)
  const layout = layoutText(ctx, text, family)
  await preloadEmojiImages(layout.lines)

  const totalChars = countCharacters(layout.lines)
  const allChars   = flattenChars(layout.lines)
  const holdFrames = Math.round(HOLD_SECONDS * ANIM_FPS)

  // FIX 4: berapa frame tambahan "diam" setelah karakter terakhir muncul,
  // sebelum masuk hold. Ini memastikan karakter terakhir sempat terlihat
  // minimal beberapa frame sebelum animator berpindah ke fase hold.
  // (3 frame @ 24fps ≈ 125ms — cukup untuk mata menangkap karakter terakhir)
  const LAST_CHAR_LINGER_FRAMES = 3

  // FIX 5: beri karakter terakhir beat ketik yang terlihat. Tanpa ini, frame
  // karakter terakhir identik dengan frame hold sehingga encoder WebP
  // menggabungkannya dengan hold; akibatnya kata terakhir baru "lengkap"
  // saat hold dimulai dan terasa delay. Paksa caret tampil selama beat
  // karakter terakhir agar frame-nya terpisah dari hold.
  const LAST_CHAR_FRAMES = 4

  // Karakter yang memberi jeda lebih lama
  const PAUSE_CHARS = new Set([" ", ",", ".", "!", "?", ":", ";", "\n"])

  // ── Bangun daftar frame ───────────────────────────────────────────────────
  // Setiap entry: { visibleChars: number|Infinity, showCaret: bool }
  const frames = []

  // Frame awal: kosong + caret
  frames.push({ visibleChars: 0, showCaret: true })

  for (let idx = 1; idx <= totalChars; idx++) {
    const ch = allChars[idx - 1] ?? ""
    const isPause = PAUSE_CHARS.has(ch)
    const isLast = idx === totalChars
    const baseRepeat = isPause ? PAUSE_CHAR_FRAMES : BASE_CHAR_FRAMES
    const repeat = isLast ? Math.max(baseRepeat, LAST_CHAR_FRAMES) : baseRepeat

    for (let f = 0; f < repeat; f++) {
      // Frame karakter terakhir selalu menampilkan caret agar tidak identik
      // dengan frame hold (yang tanpa caret) dan tidak ikut digabung encoder.
      const showCaret = isLast || Math.floor(frames.length / 4) % 2 === 0
      frames.push({ visibleChars: idx, showCaret })
    }
  }

  // FIX 3 + FIX 4: Gunakan Infinity (bukan totalChars) agar rendering
  // frame linger dan hold IDENTIK secara pixel — WebP encoder bisa
  // menggabungkan keduanya jadi satu frame panjang tanpa artefak visual.
  // Linger: karakter terakhir diam sebentar sebelum memasuki hold penuh.
  for (let l = 0; l < LAST_CHAR_LINGER_FRAMES; l++) {
    frames.push({ visibleChars: Infinity, showCaret: false })
  }

  // ── Fase hold: semua tampil, caret mati ───────────────────────────────────
  for (let h = 0; h < holdFrames; h++) {
    frames.push({ visibleChars: Infinity, showCaret: false })
  }

  // ── Render frame ke disk, lalu encode ke WebP animasi ────────────────────
  const tempDir    = await fs.mkdtemp(path.join(os.tmpdir(), "wa-textsticker-"))
  const outputPath = path.join(tempDir, "text-sticker.webp")

  try {
    for (let i = 0; i < frames.length; i++) {
      const { visibleChars, showCaret } = frames[i]

      drawBackground(ctx)
      drawText(ctx, layout, family, visibleChars, showCaret)

      const framePath = path.join(tempDir, `frame_${String(i).padStart(4, "0")}.png`)
      await fs.writeFile(framePath, canvas.toBuffer("image/png"))
    }

    await new Promise((resolve, reject) => {
      ffmpeg(path.join(tempDir, "frame_%04d.png"))
        .inputOptions([`-framerate ${ANIM_FPS}`])
        .videoFilters(`gblur=sigma=${BLUR_SIGMA}`)
        .outputOptions([
          "-c:v libwebp_anim",
          "-loop 0",
          "-an",
          "-preset", "default",
          "-quality", String(opts.quality ?? ANIM_WEBP_QUALITY),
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

module.exports = {
  renderTextSticker,
  renderAnimatedTextSticker,
  STATIC_MAX_CHARS,
  ANIMATED_MAX_CHARS,
}
