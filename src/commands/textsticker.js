const { getQuotedMessage, getMessageText } = require("../utils/message")
const { isOwner } = require("../utils/roles")
const {
  renderTextSticker,
  renderAnimatedTextSticker,
  STATIC_MAX_CHARS,
  ANIMATED_MAX_CHARS,
} = require("../media/textSticker")

const STATIC_COMMANDS = [".ttp", ".teks"]
const ANIMATED_COMMANDS = [".ttpv", ".teksanim"]

/**
 * Ambil token command pertama (tanpa argumen), lowercase.
 * @param {string} text
 * @returns {string}
 */
function getCommandToken(text) {
  return (text.split(/\s+/)[0] || "").toLowerCase()
}

/**
 * Pesan bantuan pemakaian command.
 * @returns {string}
 */
function buildHelpText() {
  return [
    "✍️ *Stiker Teks*",
    "",
    "▸ *.ttp <teks>* — stiker teks statis",
    "▸ *.ttpv <teks>* — stiker teks animasi mengetik (khusus owner)",
    "",
    "Alias:",
    "▸ *.teks* → sama dengan .ttp",
    "▸ *.teksanim* → sama dengan .ttpv (khusus owner)",
    "",
    "Contoh:",
    "_.ttp Halo dunia_",
    "_.ttpv Selamat pagi semua_",
    "",
    "_Bisa juga reply pesan teks dengan command di atas._",
  ].join("\n")
}

/**
 * Command: .ttp / .teks / .ttpv / .teksanim
 * Membuat stiker WhatsApp dari teks. Mode .ttpv menambahkan animasi mengetik.
 */
module.exports = {
  match(command) {
    const token = getCommandToken((command || "").trim())
    return STATIC_COMMANDS.includes(token) || ANIMATED_COMMANDS.includes(token)
  },

  async handle(sock, msg, command) {
    const jid = msg.key.remoteJid
    const trimmed = (command || "").trim()
    const token = getCommandToken(trimmed)
    const isAnimated = ANIMATED_COMMANDS.includes(token)
    const maxChars = isAnimated ? ANIMATED_MAX_CHARS : STATIC_MAX_CHARS

    if (isAnimated && !isOwner(msg)) {
      await sock.sendMessage(
        jid,
        { text: "⚠️ Command animasi teks (.ttpv/.teksanim) khusus owner." },
        { quoted: msg }
      )
      return
    }

    // Teks diambil dari argumen command, atau dari pesan teks yang di-reply.
    let text = trimmed.slice(token.length).trim()

    if (!text) {
      const quoted = getQuotedMessage(msg)
      if (quoted) text = getMessageText(quoted).trim()
    }

    if (!text) {
      await sock.sendMessage(jid, { text: buildHelpText() }, { quoted: msg })
      return
    }

    // Hitung per code-point agar emoji dihitung 1 karakter (bukan 2).
    if (Array.from(text).length > maxChars) {
      await sock.sendMessage(
        jid,
        {
          text: `⚠️ Teks terlalu panjang. Maksimal *${maxChars} karakter* untuk mode ini.`,
        },
        { quoted: msg }
      )
      return
    }

    await sock.sendMessage(
      jid,
      {
        text: isAnimated
          ? "✍️ Sedang membuat stiker teks animasi..."
          : "✍️ Sedang membuat stiker teks...",
      },
      { quoted: msg }
    )

    try {
      const sticker = isAnimated
        ? await renderAnimatedTextSticker(text)
        : await renderTextSticker(text)

      await sock.sendMessage(jid, { sticker }, { quoted: msg })
    } catch (error) {
      console.error("[TextSticker] Error:", error.message, error.stack)
      await sock.sendMessage(
        jid,
        { text: "⚠️ Gagal membuat stiker teks. Coba lagi." },
        { quoted: msg }
      )
    }
  },
}
