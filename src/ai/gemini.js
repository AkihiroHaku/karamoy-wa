const {
  GEMINI_API_KEY,
  GEMINI_MODEL,
  AI_MAX_TOKENS,
  AI_TEMPERATURE,
} = require("../config")

const SYSTEM_PROMPT = `Kamu adalah asisten WhatsApp yang ramah dan membantu. Jawab dalam Bahasa Indonesia, \
santai, jelas, dan ringkas. Hindari jawaban bertele-tele. \
Jika diminta menulis kode, berikan contoh praktis yang langsung bisa dipakai.`

/**
 * Format pesan dari format internal/OpenAI ke format Gemini API.
 * @param {Array<{ role: string, content: string|Array }>} messages
 * @returns {Array<{ role: string, parts: Array }>}
 */
function formatGeminiContents(messages) {
  const contents = []

  for (const m of messages) {
    const role = m.role === "assistant" ? "model" : "user"
    const parts = []

    if (typeof m.content === "string") {
      if (m.content.trim()) {
        parts.push({ text: m.content })
      }
    } else if (Array.isArray(m.content)) {
      for (const item of m.content) {
        if (item.type === "text" && item.text) {
          parts.push({ text: item.text })
        } else if (item.type === "image_url" && item.image_url?.url) {
          const url = item.image_url.url
          if (url.startsWith("data:")) {
            const [header, base64Data] = url.split(";base64,")
            const mimeType = header.replace("data:", "") || "image/jpeg"
            parts.push({
              inline_data: {
                mime_type: mimeType,
                data: base64Data,
              },
            })
          }
        }
      }
    }

    if (parts.length > 0) {
      contents.push({ role, parts })
    }
  }

  return contents
}

/**
 * Kirim percakapan ke Google Gemini API secara langsung.
 * @param {Array<{ role: string, content: string|Array }>} messages
 * @returns {Promise<string>}
 */
async function chatWithGemini(messages) {
  if (!GEMINI_API_KEY) {
    throw Object.assign(new Error("gemini_key_empty"), {
      userMessage: "GEMINI_API_KEY belum disetel di file .env.",
    })
  }

  const model = GEMINI_MODEL || "gemini-3.5-flash"
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`

  const contents = formatGeminiContents(messages)

  const body = {
    contents,
    system_instruction: {
      parts: [{ text: SYSTEM_PROMPT }],
    },
    generationConfig: {
      maxOutputTokens: AI_MAX_TOKENS || 1000,
      temperature: AI_TEMPERATURE || 0.7,
    },
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 30_000)

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    const data = await response.json()

    if (!response.ok || data.error) {
      const code = data.error?.code || response.status
      const msg = data.error?.message || "Terjadi kesalahan pada Google Gemini API."

      if (code === 400 || msg.includes("API key")) {
        throw Object.assign(new Error("auth_error"), {
          userMessage: "API Key Gemini tidak valid atau kuota bermasalah.",
        })
      }
      if (code === 429) {
        throw Object.assign(new Error("rate_limit"), {
          userMessage: "Limit penggunaan Gemini tercapai. Tunggu sebentar lalu coba lagi.",
        })
      }

      throw Object.assign(new Error("api_error"), {
        userMessage: `Gemini Error: ${msg}`,
      })
    }

    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
    if (!reply) {
      throw Object.assign(new Error("empty_response"), {
        userMessage: "Gemini mengembalikan respons kosong. Coba ulangi pertanyaanmu.",
      })
    }

    return reply
  } catch (err) {
    if (err.name === "AbortError") {
      throw Object.assign(new Error("timeout"), {
        userMessage: "Request ke Gemini timeout (>30 detik). Coba lagi.",
      })
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

module.exports = { chatWithGemini, formatGeminiContents }
