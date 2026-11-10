const { GEMINI_API_KEY, OPENROUTER_API_KEY } = require("../config")
const { chatWithGemini } = require("./gemini")
const { chatWithAI } = require("./openrouter")

/**
 * Panggil AI menggunakan Gemini (prioritas utama) atau OpenRouter (fallback).
 * @param {Array} messages
 * @returns {Promise<string>}
 */
async function askAI(messages) {
  // Jika GEMINI_API_KEY tersedia, gunakan Gemini langsung
  if (GEMINI_API_KEY) {
    try {
      return await chatWithGemini(messages)
    } catch (err) {
      console.warn("[AI] Gemini gagal, mencoba OpenRouter:", err.message)
      if (!OPENROUTER_API_KEY) throw err
      return await chatWithAI(messages)
    }
  }

  // Jika hanya ada OpenRouter
  if (OPENROUTER_API_KEY) {
    return await chatWithAI(messages)
  }

  throw Object.assign(new Error("no_api_key"), {
    userMessage: "Belum ada API key AI yang disetel (GEMINI_API_KEY atau OPENROUTER_API_KEY).",
  })
}

module.exports = { askAI }
