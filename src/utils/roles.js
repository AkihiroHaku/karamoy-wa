const { AI_OWNER_NUMBERS } = require("../config")

/**
 * Mendapatkan JID pengirim sebenarnya.
 * - Private chat : remoteJid = JID pengirim
 * - Group chat   : participant = JID pengirim di dalam grup
 * @param {object} msg
 * @returns {string}
 */
function getSenderJid(msg) {
  return msg?.key?.participant || msg?.key?.remoteJid || ""
}

/**
 * Mengambil nomor bersih dari JID (tanpa @suffix dan device/session suffix).
 * Contoh: "628xxx:5@lid"       → "628xxx"
 *         "198535xxx@lid"      → "198535xxx"
 *         "628xxx@s.whatsapp.net" → "628xxx"
 * @param {string|object} msgOrJid
 * @returns {string}
 */
function getSenderNumber(msgOrJid) {
  const jid = typeof msgOrJid === "string" ? msgOrJid : getSenderJid(msgOrJid)
  return (jid || "").replace(/@.+$/, "").replace(/:\d+$/, "")
}

/**
 * Kumpulkan semua kandidat nomor dari sebuah pesan untuk dicocokkan ke owner list.
 * Mencakup: LID, nomor telepon, participant, remoteJid, dan field pn Baileys.
 * @param {object} msg
 * @returns {string[]}
 */
function collectCandidateNumbers(msg) {
  const key = msg?.key || {}

  const rawFields = [
    key.participant,       // JID pengirim di grup (bisa LID atau nomor)
    key.remoteJid,         // JID chat (private: JID pengirim; grup: JID grup)
    key.participantPn,     // nomor telepon pengirim (field tambahan Baileys)
    key.participantAlt,
    key.remoteJidAlt,
    // Baileys kadang menyimpan mapping pn di dalam message
    msg?.message?.senderKeyDistributionMessage?.groupId,
  ]

  // Juga cek field pn di level message (Baileys terbaru)
  const participant = key.participant || ""
  const pnFields = [
    msg?.key?.id,          // bukan JID tapi aman diabaikan lewat filter
  ]

  const candidates = new Set()
  for (const f of rawFields) {
    if (f && typeof f === "string") {
      candidates.add(getSenderNumber(f))
    }
  }

  // Hapus string kosong
  candidates.delete("")
  return [...candidates]
}

/**
 * Mengecek apakah pengirim adalah owner yang terdaftar di config.
 * Mendukung format LID (@lid), nomor standar (@s.whatsapp.net), dan format campuran.
 * @param {object} msg
 * @returns {boolean}
 */
function isOwner(msg) {
  if (!AI_OWNER_NUMBERS.length) return false

  const candidates = collectCandidateNumbers(msg)
  return candidates.some((num) => AI_OWNER_NUMBERS.includes(num))
}

module.exports = { getSenderJid, getSenderNumber, isOwner }

