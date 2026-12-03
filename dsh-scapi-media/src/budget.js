/**
 * Spend control and the call log the user sees.
 *
 * This session runs with approval prompts disabled, so a paid call cannot ask
 * first. The plugin therefore enforces a ceiling itself, *and* records every
 * attempt — including refusals — so the user can see exactly what the agent did
 * with their money.
 *
 * Amounts are ordinary config values. The three defaults are a starting point
 * the user is expected to change.
 */
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_LIMITS = Object.freeze({
  budgetPerCallCny: 3,
  budgetPerSessionCny: 30,
  maxVideoDuration: 10,
})

/** Why a call was refused, in words an agent can turn into a fix. */
export class BudgetError extends Error {
  constructor(message, details) {
    super(message)
    this.name = 'BudgetError'
    this.details = details
  }
}

function money(value) {
  return Number(value).toFixed(2)
}

/**
 * Decide whether one call may proceed.
 *
 * @param {object} request
 * @param {number} request.cost estimated CNY for this call
 * @param {number} request.spent already committed this session
 * @param {object} request.limits resolved config limits
 * @param {string} request.kind 'image' | 'video'
 * @param {number} [request.duration] video seconds
 * @returns {{ allowed: true } | { allowed: false, reason: string, hint: string }}
 */
export function checkBudget({ cost, spent, limits, kind, duration }) {
  const perCall = Number(limits.budgetPerCallCny)
  const perSession = Number(limits.budgetPerSessionCny)

  if (kind === 'video') {
    const maxDuration = Number(limits.maxVideoDuration)
    if (Number.isFinite(maxDuration) && Number.isFinite(duration) && duration > maxDuration) {
      return {
        allowed: false,
        reason: `this call asks for ${duration}s, above the configured maxVideoDuration of ${maxDuration}s`,
        hint: `Shorten duration to ${maxDuration} or raise maxVideoDuration in the scapi-media config.`,
      }
    }
  }

  if (Number.isFinite(perCall) && cost > perCall) {
    return {
      allowed: false,
      reason: `estimated cost ${money(cost)} CNY exceeds the per-call cap of ${money(perCall)} CNY`,
      hint: kind === 'video'
        ? `Reduce duration, or raise budgetPerCallCny in the scapi-media config.`
        : `Raise budgetPerCallCny in the scapi-media config.`,
    }
  }

  if (Number.isFinite(perSession) && spent + cost > perSession) {
    return {
      allowed: false,
      reason: `estimated cost ${money(cost)} CNY would take this session past its ${money(perSession)} CNY cap (${money(spent)} CNY already committed)`,
      hint: 'Raise budgetPerSessionCny in the scapi-media config, or start a new session.',
    }
  }

  return { allowed: true }
}

/**
 * Read one session's ledger entry without creating or mutating anything.
 * Used by the composer dock, which must not have a side effect just by rendering.
 */
export function readSessionLedger(file, sessionId) {
  const blank = { spentCny: 0, calls: 0, images: 0, videos: 0, log: [] }
  if (typeof sessionId !== 'string' || sessionId.length === 0) return blank
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return blank
  }
  const entry = raw?.sessions?.[sessionId]
  if (!entry || typeof entry !== 'object') return blank

  const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0)
  return {
    spentCny: typeof entry.spentCny === 'number' && entry.spentCny >= 0 ? entry.spentCny : 0,
    calls: count(entry.calls),
    images: count(entry.images),
    videos: count(entry.videos),
    log: Array.isArray(entry.log)
      ? entry.log.filter((item) => item && typeof item === 'object').slice(-MAX_LOG_ENTRIES)
      : [],
  }
}

/** How many attempts to keep per session for the user-facing log. */
const MAX_LOG_ENTRIES = 40

/**
 * Session state: committed spend, attempt count, and a bounded call log.
 *
 * The log is what turns "the agent spent money" into "the agent asked for these
 * five things, here is what each cost". It records refusals too, because a
 * refusal is also something the user should be able to see.
 */
export function createLedger({ file, sessionId }) {
  let state = null

  function blank() {
    return { spentCny: 0, calls: 0, images: 0, videos: 0, log: [] }
  }

  function normalise(entry) {
    const base = blank()
    if (!entry || typeof entry !== 'object') return base
    return {
      spentCny: typeof entry.spentCny === 'number' && entry.spentCny >= 0 ? entry.spentCny : 0,
      calls: Number.isInteger(entry.calls) && entry.calls >= 0 ? entry.calls : 0,
      images: Number.isInteger(entry.images) && entry.images >= 0 ? entry.images : 0,
      videos: Number.isInteger(entry.videos) && entry.videos >= 0 ? entry.videos : 0,
      log: Array.isArray(entry.log)
        ? entry.log.filter((item) => item && typeof item === 'object').slice(-MAX_LOG_ENTRIES)
        : [],
    }
  }

  function load() {
    if (state !== null) return state
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      state = normalise(raw?.sessions?.[sessionId])
    } catch {
      state = blank()
    }
    return state
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      let raw = { sessions: {} }
      try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* start fresh */ }
      if (!raw || typeof raw !== 'object') raw = { sessions: {} }
      if (!raw.sessions || typeof raw.sessions !== 'object') raw.sessions = {}
      raw.sessions[sessionId] = { ...state, updatedAt: new Date().toISOString() }
      // Keep the ledger bounded: it is a convenience, not an audit log.
      const ids = Object.keys(raw.sessions)
      if (ids.length > 50) {
        ids.slice(0, ids.length - 50).forEach((id) => { delete raw.sessions[id] })
      }
      fs.writeFileSync(file, JSON.stringify(raw, null, 2), 'utf8')
    } catch {
      // Losing the ledger only relaxes the session cap; it must never fail a call.
    }
  }

  function appendLog(entry) {
    const current = load()
    current.log = [...current.log, entry].slice(-MAX_LOG_ENTRIES)
  }

  return {
    spent() { return load().spentCny },
    calls() { return load().calls },
    /** A copy of the call log, newest last. */
    log() { return load().log.map((item) => ({ ...item })) },

    /**
     * Reserve budget for a call that is about to be submitted, and count it.
     * The estimate is recorded now so a crash after submission still leaves a
     * trace of what was attempted.
     */
    commit({ amount, kind, model, prompt }) {
      const current = load()
      current.spentCny += Math.max(0, Number(amount) || 0)
      current.calls += 1
      if (kind === 'video') current.videos += 1
      else current.images += 1
      appendLog({
        at: new Date().toISOString(),
        kind,
        model,
        prompt: typeof prompt === 'string' ? prompt.slice(0, 160) : '',
        estimatedCny: Math.max(0, Number(amount) || 0),
        outcome: 'submitted',
      })
      save()
    },

    /**
     * Record how a submitted call ended, on the entry that belongs to it.
     *
     * Matching is by taskId whenever one is known: an entry with a different
     * taskId is a different call, and overwriting it would silently rewrite
     * history. When no id is available (the submit never produced one) the most
     * recent still-unresolved entry is used, which is the only defensible guess.
     */
    settle({ taskId, outcome, note, files }) {
      const current = load()
      let index = -1
      if (taskId !== undefined) {
        for (let i = current.log.length - 1; i >= 0; i -= 1) {
          if (current.log[i].taskId === taskId) { index = i; break }
        }
      }
      if (index === -1) {
        // Only an entry that never got a task id may be matched positionally.
        for (let i = current.log.length - 1; i >= 0; i -= 1) {
          if (current.log[i].taskId === undefined) { index = i; break }
        }
      }
      if (index === -1) return

      current.log[index] = {
        ...current.log[index],
        ...(taskId !== undefined ? { taskId } : {}),
        outcome,
        ...(note ? { note: String(note).slice(0, 200) } : {}),
        // Relative workspace paths, so the dock can show a preview without
        // the remote URL, which expires.
        ...(Array.isArray(files) && files.length > 0 ? { files: files.slice(0, 8) } : {}),
      }
      save()
    },

    /**
     * Attach the task id to the reservation that produced it, as soon as the
     * submit succeeds. Without this a later settle could not tell one call from
     * another.
     */
    attachTask(taskId) {
      if (typeof taskId !== 'string' || taskId.length === 0) return
      const current = load()
      for (let i = current.log.length - 1; i >= 0; i -= 1) {
        if (current.log[i].taskId === undefined) {
          current.log[i] = { ...current.log[i], taskId }
          save()
          return
        }
      }
    },

    /** Record a refusal, so the user sees what the agent was not allowed to do. */
    refuse({ kind, model, prompt, reason, estimatedCny }) {
      appendLog({
        at: new Date().toISOString(),
        kind,
        model,
        prompt: typeof prompt === 'string' ? prompt.slice(0, 160) : '',
        estimatedCny: Number(estimatedCny) || 0,
        outcome: 'refused',
        note: String(reason ?? '').slice(0, 200),
      })
      save()
    },

    /**
     * Release a reservation whose call never reached the API.
     *
     * The counters are rolled back too: a call that was refused by the network
     * before submission never generated anything, so counting it would make the
     * dock claim an image that does not exist.
     */
    refund({ amount, kind }) {
      const current = load()
      current.spentCny = Math.max(0, current.spentCny - Math.max(0, Number(amount) || 0))
      current.calls = Math.max(0, current.calls - 1)
      if (kind === 'video') current.videos = Math.max(0, current.videos - 1)
      else current.images = Math.max(0, current.images - 1)
      save()
    },
  }
}
