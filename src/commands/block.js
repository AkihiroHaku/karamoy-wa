const { AI_OWNER_NUMBERS } = require("../config")
const { isOwner, getSenderNumber } = require("../utils/roles")
const { getContextInfo, getQuotedMessage } = require("../utils/message")
const {
  initBlocklist,
  getUserIdentifiers,
  blockUser,
  unblockUser,
  blockGroup,
  unblockGroup,
  listBlocked,
} = require("../utils/blocklist")

const COMMAND_ALIASES = {
  ".block": "block",
  ".blokir": "block",
  ".unblock": "unblock",
  ".unblokir": "unblock",
  ".blockgroup": "blockgroup",
  ".blokirgrup": "blockgroup",
  ".unblockgroup": "unblockgroup",
  ".unblokirgrup": "unblockgroup",
  ".blocklist": "list",
  ".daftarblokir": "list",
}

const BLOCK_USAGE =
  "Cara pakai: reply/mention user, atau tulis nomor.\nContoh: _.block 628123456789_"

const UNBLOCK_USAGE =
  "Cara pakai: reply/mention user, atau tulis nomor.\nContoh: _.unblock 628123456789_"

const GROUP_USAGE =
  "Jalankan command ini di grup, atau sertakan JID grup.\nContoh: _.blockgroup 120363xxxxxxxx@g.us_"

function parseCommand(command) {
  const trimmed = (command || "").trim()
  const [rawCommand, ...args] = trimmed.split(/\s+/)
  return {
    cmd: COMMAND_ALIASES[(rawCommand || "").toLowerCase()],
    argText: args.join(" ").trim(),
  }
}

function parseTargetInput(input) {
  const trimmed = input.trim()
  if (!trimmed) return null

  if (trimmed.includes("@")) {
    if (trimmed.endsWith("@g.us")) return null
    const ids = getUserIdentifiers(trimmed)
    if (!ids.length) return null
    return { ids, label: getSenderNumber(trimmed) || trimmed }
  }

  const digits = trimmed.replace(/\D/g, "")
  if (digits.length < 8) return null

  return { ids: getUserIdentifiers(digits), label: digits }
}

/**
 * Menentukan target user dari mention, reply, argumen nomor, atau chat private.
 * @param {object} msg
 * @param {string} argText
 * @returns {{ ids: string[], label: string } | null}
 */
function resolveUserTarget(msg, argText) {
  const contextInfo = getContextInfo(msg)

  const mentionedJid = contextInfo?.mentionedJid?.[0]
  if (mentionedJid) {
    const ids = getUserIdentifiers(mentionedJid)
    if (ids.length) {
      return { ids, label: getSenderNumber(mentionedJid) || mentionedJid }
    }
  }

  const quoted = getQuotedMessage(msg)
  const quotedParticipant = quoted?.key?.participant || contextInfo?.participant
  if (quotedParticipant) {
    const ids = getUserIdentifiers(quotedParticipant)
    if (ids.length) {
      return { ids, label: getSenderNumber(quotedParticipant) || quotedParticipant }
    }
  }

  if (argText) return parseTargetInput(argText)

  const remoteJid = msg.key.remoteJid
  if (remoteJid?.endsWith("@s.whatsapp.net") || remoteJid?.endsWith("@lid")) {
    const ids = getUserIdentifiers(remoteJid)
    if (ids.length) {
      return { ids, label: getSenderNumber(remoteJid) || remoteJid }
    }
  }

  return null
}

function isOwnerTarget(ids) {
  return ids.some((id) => AI_OWNER_NUMBERS.includes(getSenderNumber(id)))
}

function resolveGroupTarget(msg, argText) {
  if (argText) {
    const jid = argText.trim()
    return jid.endsWith("@g.us") ? jid : null
  }

  const remoteJid = msg.key.remoteJid
  return remoteJid?.endsWith("@g.us") ? remoteJid : null
}

async function reply(sock, msg, text) {
  await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg })
}

async function handleBlock(sock, msg, argText, ownerLabel) {
  const target = resolveUserTarget(msg, argText)
  if (!target) {
    await reply(sock, msg, `Target tidak ditemukan.\n${BLOCK_USAGE}`)
    return
  }

  if (isOwnerTarget(target.ids)) {
    await reply(sock, msg, "Owner tidak bisa diblokir.")
    return
  }

  const { added, record } = await blockUser({
    ids: target.ids,
    label: target.label,
    by: ownerLabel,
  })

  if (added) {
    console.log(`[block] ${ownerLabel} memblokir user ${record.label}`)
    await reply(sock, msg, `User *${record.label}* diblokir.`)
    return
  }

  await reply(sock, msg, `User *${record.label}* sudah ada di daftar blokir.`)
}

async function handleUnblock(sock, msg, argText, ownerLabel) {
  const target = resolveUserTarget(msg, argText)
  if (!target) {
    await reply(sock, msg, `Target tidak ditemukan.\n${UNBLOCK_USAGE}`)
    return
  }

  const { removed, record } = await unblockUser(target.ids)
  if (removed) {
    console.log(`[block] ${ownerLabel} membuka blokir user ${record.label}`)
    await reply(sock, msg, `Blokir user *${record.label}* dibuka.`)
    return
  }

  await reply(sock, msg, "User tidak ditemukan di daftar blokir.")
}

async function handleBlockGroup(sock, msg, argText, ownerLabel) {
  const jid = resolveGroupTarget(msg, argText)
  if (!jid) {
    await reply(sock, msg, `Target grup tidak ditemukan.\n${GROUP_USAGE}`)
    return
  }

  let name = jid
  try {
    const metadata = await sock.groupMetadata(jid)
    name = metadata?.subject || jid
  } catch (error) {
    console.warn(`[block] Gagal mengambil metadata grup ${jid}:`, error.message)
  }

  const { added, record } = await blockGroup({ jid, name, by: ownerLabel })
  if (added) {
    console.log(`[block] ${ownerLabel} memblokir grup ${record.jid} (${record.name})`)
    await reply(sock, msg, `Grup *${record.name}* diblokir.`)
    return
  }

  await reply(sock, msg, `Grup *${record.name}* sudah ada di daftar blokir.`)
}

async function handleUnblockGroup(sock, msg, argText, ownerLabel) {
  const jid = resolveGroupTarget(msg, argText)
  if (!jid) {
    await reply(sock, msg, `Target grup tidak ditemukan.\n${GROUP_USAGE}`)
    return
  }

  const { removed, record } = await unblockGroup(jid)
  if (removed) {
    console.log(`[block] ${ownerLabel} membuka blokir grup ${record.jid}`)
    await reply(sock, msg, `Blokir grup *${record.name}* dibuka.`)
    return
  }

  await reply(sock, msg, "Grup tidak ditemukan di daftar blokir.")
}

async function handleList(sock, msg) {
  const { users, groups } = await listBlocked()

  if (!users.length && !groups.length) {
    await reply(sock, msg, "Daftar blokir kosong.")
    return
  }

  const lines = ["*DAFTAR BLOKIR*"]

  if (users.length) {
    lines.push("", `User (${users.length}):`)
    for (const user of users) lines.push(`- ${user.label}`)
  }

  if (groups.length) {
    lines.push("", `Grup (${groups.length}):`)
    for (const group of groups) lines.push(`- ${group.name} (${group.jid})`)
  }

  await reply(sock, msg, lines.join("\n"))
}

/**
 * Command manajemen blokir user dan grup.
 * Semua command hanya bisa dijalankan owner.
 */
module.exports = {
  match(command) {
    return Object.keys(COMMAND_ALIASES).some(
      (alias) => command === alias || command.startsWith(`${alias} `)
    )
  },

  async handle(sock, msg, command) {
    if (!isOwner(msg)) {
      await reply(sock, msg, "Command ini khusus owner.")
      return
    }

    await initBlocklist()

    const { cmd, argText } = parseCommand(command)
    const ownerLabel = getSenderNumber(msg)

    switch (cmd) {
      case "block":
        await handleBlock(sock, msg, argText, ownerLabel)
        break
      case "unblock":
        await handleUnblock(sock, msg, argText, ownerLabel)
        break
      case "blockgroup":
        await handleBlockGroup(sock, msg, argText, ownerLabel)
        break
      case "unblockgroup":
        await handleUnblockGroup(sock, msg, argText, ownerLabel)
        break
      case "list":
        await handleList(sock, msg)
        break
      default:
        await reply(sock, msg, "Command blokir tidak dikenal.")
    }
  },
}
