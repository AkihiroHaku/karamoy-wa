const ping = require("./ping")
const menu = require("./menu")
const sticker = require("./sticker")
const soundsticker = require("./soundsticker")
const unsticker = require("./unsticker")
const textsticker = require("./textsticker")
const viewonce = require("./viewonce")
const ai = require("./ai")
const imagine = require("./imagine")
const sauce = require("./sauce")
const aiedit = require("./aiedit")
const editsticker = require("./editsticker")
const pixel = require("./pixel")
const dl = require("./dl")
const block = require("./block")

// Daftarkan semua handler command di sini.
// Untuk menambah command baru: buat file baru lalu tambahkan di array ini.
const handlers = [ping, menu, sticker, soundsticker, unsticker, textsticker, viewonce, ai, imagine, sauce, aiedit, editsticker, pixel, dl, block]

/**
 * Dispatch pesan ke handler command yang sesuai.
 * Mendukung dua mode matching:
 *   - Exact match : handler punya `commands: [...]` (array string)
 *   - Prefix match: handler punya `match(command)` (fungsi boolean)
 *
 * Mengembalikan `true` jika command ditemukan dan dihandle.
 *
 * @param {object} sock    - Instance socket Baileys
 * @param {object} msg     - Objek pesan dari Baileys
 * @param {string} command - Teks command (sudah lowercase, sudah trim)
 * @returns {Promise<boolean>}
 */
async function handleCommand(sock, msg, rawText) {
  const text = (rawText || "").trim()
  const commandLower = text.toLowerCase()

  for (const handler of handlers) {
    const matched =
      typeof handler.match === "function"
        ? handler.match(commandLower)
        : Array.isArray(handler.commands) && handler.commands.includes(commandLower)

    if (matched) {
      await handler.handle(sock, msg, text)
      return true
    }
  }
  return false
}

module.exports = { handleCommand }
