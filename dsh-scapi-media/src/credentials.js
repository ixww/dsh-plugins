/**
 * Credential access. The API key is never read from, or written to, any file
 * this plugin owns.
 *
 * Deliberate choice: this module imports nothing from DSH packages. A
 * credential *reference* is a branded string whose runtime form is the plain
 * string itself, and the credential store is reached through `ctx.get`, which
 * is the context API rather than a module. Keeping it import-free means the
 * plugin loads no matter how peer packages are resolved in a given profile.
 */

export const SCAPI_KEY_REF = 'SCAPI_API_KEY'

/** The reference grammar the credential store accepts: a shell identifier. */
const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

if (!REF_PATTERN.test(SCAPI_KEY_REF)) {
  throw new TypeError(`credential ref "${SCAPI_KEY_REF}" must match ${String(REF_PATTERN)}`)
}

/**
 * Build a resolver bound to this plugin's context.
 * The key is re-read on every call, so a value the user changes takes effect
 * without a restart.
 * @param {object} ctx Cordis context carrying the optional credentials service
 * @returns {() => Promise<string|null>}
 */
export function makeKeyResolver(ctx) {
  return async function getKey() {
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      try {
        const hit = await credentials.resolve(SCAPI_KEY_REF)
        const value = typeof hit?.value === 'string' ? hit.value.trim() : ''
        if (value.length > 0) return value
      } catch {
        // Fall through to the environment: an unreadable store must not hide a
        // key the operator supplied explicitly.
      }
    }
    const ambient = String(process.env[SCAPI_KEY_REF] ?? '').trim()
    return ambient.length > 0 ? ambient : null
  }
}

/**
 * Describe the key for display: configured or not, plus a masked preview.
 * Never returns the value itself.
 */
export async function describeKey(ctx) {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined) {
    try {
      const info = await credentials.describe(SCAPI_KEY_REF)
      if (info?.configured) {
        return { configured: true, source: info.source ?? 'credential store', masked: info.masked }
      }
    } catch {
      // Report "not configured" rather than an exception: the user needs the
      // setup instructions, not a stack trace.
    }
  }
  if (String(process.env[SCAPI_KEY_REF] ?? '').trim().length > 0) {
    return { configured: true, source: 'environment' }
  }
  return { configured: false }
}
