/**
 * The only module that talks to SCAPI.
 *
 * Everything is funnelled through here so tests can inject a fake fetch and so
 * no other module needs to know about URLs, auth headers, or error envelopes.
 *
 * Cost warning: the submit endpoints bill the account. `detail` is free.
 */

/** A credential problem the user can fix, as opposed to a bug. */
export class CredentialMissingError extends Error {
  constructor() {
    super('SCAPI_API_KEY is not configured')
    this.name = 'CredentialMissingError'
  }
}

/** A refusal or error reported by SCAPI itself (code !== 200). */
export class ApiError extends Error {
  constructor(message, { code, raw } = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.raw = raw
  }
}

/** Never echo the key: error strings end up in transcripts and logs. */
function redact(text, key) {
  if (typeof text !== 'string' || !key) return text
  return text.split(key).join('***')
}

/**
 * @param {object} options
 * @param {object} options.registry parsed model registry
 * @param {() => Promise<string|null>} options.getKey resolves the API key per call
 * @param {typeof fetch} [options.fetchImpl] injected for tests
 */
export function createClient({ registry, getKey, fetchImpl }) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const { baseUrl, submitPath, detailPath } = registry.api

  async function requireKey(signal) {
    const key = await getKey(signal)
    if (typeof key !== 'string' || key.trim().length === 0) throw new CredentialMissingError()
    return key.trim()
  }

  /** Parse a SCAPI envelope, turning a non-200 application code into an ApiError. */
  function unwrap(payload, key) {
    if (!payload || typeof payload !== 'object') {
      throw new ApiError('SCAPI returned a non-JSON response')
    }
    if (payload.code !== 200) {
      const message = redact(String(payload.msg ?? payload.message ?? 'unknown error'), key)
      throw new ApiError(`SCAPI error ${payload.code}: ${message}`, { code: payload.code, raw: payload })
    }
    return payload
  }

  return {
    /**
     * Submit a generation task. Bills the account on success.
     * @returns {Promise<{taskId: string, billedCount: string|null, raw: object}>}
     */
    async submit(model, body, { signal } = {}) {
      const key = await requireKey(signal)
      const url = new URL(submitPath.replace('{slug}', model.slug), baseUrl).toString()
      const response = await doFetch(url, {
        method: 'POST',
        headers: {
          Authorization: key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      })

      const text = await response.text()
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        throw new ApiError(
          `SCAPI returned HTTP ${response.status} with a non-JSON body: ${redact(text.slice(0, 200), key)}`,
        )
      }
      unwrap(payload, key)

      const taskId = payload?.data?.id
      if (typeof taskId !== 'string' || taskId.length === 0) {
        throw new ApiError('SCAPI accepted the request but returned no task id', { raw: payload })
      }
      const billed = payload?.data?.count
      return {
        taskId,
        billedCount: billed === undefined || billed === null ? null : String(billed),
        raw: payload,
      }
    },

    /**
     * Read one task. Free — safe to poll.
     * @returns {Promise<{status:number, statusName:string, results:string[], message:string, raw:object}>}
     */
    async detail(taskId, { signal } = {}) {
      const key = await requireKey(signal)
      const url = new URL(detailPath, baseUrl)
      url.searchParams.set('id', taskId)
      url.searchParams.set('key', key)

      const response = await doFetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: key, 'Content-Type': 'application/json' },
        signal,
      })

      const text = await response.text()
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        throw new ApiError(
          `SCAPI returned HTTP ${response.status} with a non-JSON body: ${redact(text.slice(0, 200), key)}`,
        )
      }
      unwrap(payload, key)

      const data = payload.data ?? {}
      const status = Number(data.status)
      const results = Array.isArray(data.result)
        ? data.result.filter((entry) => typeof entry === 'string' && entry.length > 0)
        : []
      return {
        status: Number.isFinite(status) ? status : 0,
        results,
        message: typeof data.message === 'string' ? redact(data.message, key) : '',
        raw: payload,
      }
    },

    /** Download a finished artifact. Result URLs are signed and expire. */
    async download(url, { signal } = {}) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new ApiError(`refusing to download a non-http(s) URL: ${String(url).slice(0, 80)}`)
      }
      const response = await doFetch(url, { method: 'GET', signal })
      if (!response.ok) throw new ApiError(`download failed with HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      return { buffer, contentType: response.headers.get('content-type') ?? '' }
    },
  }
}
