/**
 * Settings HTTP routes.
 *
 * The settings card is rendered by the client half in the browser, so it needs
 * a small transport: read the current configuration and credential status,
 * write numbers/models, and store or clear the API key.
 *
 * Routes are loopback-only. The credential write is the sensitive one, and this
 * is a local desktop application: refusing a non-local Host or a foreign Origin
 * keeps a web page the user visits from reaching it.
 */

const ROUTE_BASE = '/plugins/dsh-scapi-media'
const MAX_BODY_BYTES = 64 * 1024
const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i

/** Fields the settings card may write, with their parsers and bounds. */
const NUMERIC_FIELDS = {
  budgetPerCallCny: { min: 0, max: 1_000_000 },
  budgetPerSessionCny: { min: 0, max: 1_000_000 },
  maxVideoDuration: { min: 1, max: 3600 },
  pollIntervalSeconds: { min: 1, max: 300 },
  pollTimeoutSeconds: { min: 1, max: 86_400 },
}
const STRING_FIELDS = ['defaultImageModel', 'defaultVideoModel', 'outputDir']
const BOOLEAN_FIELDS = ['allowVideo', 'downloadResults']

export function registerSettingsRoutes(ctx, { getState, readSession, applyConfig, credentialRef, readMedia }) {
  return ctx.inject(['webServer'], (webCtx) => {
    const disposers = []
    const add = (path, handler) => {
      disposers.push(webCtx.webServer.register({ kind: 'exact', path: `${ROUTE_BASE}${path}`, handler }))
    }

    // Serves one saved artifact for the preview in the call-log dialog. The path
    // is resolved and confined by the caller, never taken from the URL directly.
    add('/media', (req, res) => {
      if (!guard(req, res)) return
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      void (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const target = url.searchParams.get('sessionId') ?? ''
          const relPath = url.searchParams.get('path') ?? ''
          const media = await readMedia(target, relPath)
          if (media === null) {
            res.statusCode = 404
            res.end()
            return
          }
          res.statusCode = 200
          res.setHeader('Content-Type', media.contentType)
          res.setHeader('Content-Length', String(media.buffer.length))
          // These files never change once written, so a short private cache is
          // both safe and keeps the dialog from refetching while it is open.
          res.setHeader('Cache-Control', 'private, max-age=300')
          res.end(media.buffer)
        } catch {
          res.statusCode = 500
          res.end()
        }
      })()
    })

    add('/state', (req, res) => {
      if (!guard(req, res)) return
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      void (async () => {
        try {
          // getState is async: awaiting it matters, because serialising a
          // pending promise would send `{}` and the card would read no settings.
          send(res, 200, await getState())
        } catch (error) {
          send(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      })()
    })

    add('/session', (req, res) => {
      if (!guard(req, res)) return
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      void (async () => {
        try {
          // The composer dock identifies its session with a query parameter, so
          // one read never depends on whichever session was touched last.
          const url = new URL(req.url ?? '/', 'http://localhost')
          const sessionId = url.searchParams.get('sessionId') ?? ''
          send(res, 200, await readSession(sessionId))
        } catch (error) {
          send(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      })()
    })

    add('/config', (req, res) => {
      if (!guard(req, res)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      void (async () => {
        let payload
        try {
          payload = await readJson(req)
        } catch (error) {
          return send(res, 400, { ok: false, error: error.message })
        }
        const patch = {}
        for (const [key, value] of Object.entries(payload ?? {})) {
          if (key in NUMERIC_FIELDS) {
            const spec = NUMERIC_FIELDS[key]
            const numeric = Number(value)
            if (!Number.isFinite(numeric) || numeric < spec.min || numeric > spec.max) {
              return send(res, 400, { ok: false, error: `${key} must be between ${spec.min} and ${spec.max}` })
            }
            patch[key] = numeric
          } else if (STRING_FIELDS.includes(key)) {
            if (typeof value !== 'string' || value.trim().length === 0) {
              return send(res, 400, { ok: false, error: `${key} must be a non-empty string` })
            }
            patch[key] = value.trim()
          } else if (BOOLEAN_FIELDS.includes(key)) {
            if (typeof value !== 'boolean') {
              return send(res, 400, { ok: false, error: `${key} must be a boolean` })
            }
            patch[key] = value
          } else {
            return send(res, 400, { ok: false, error: `unknown setting: ${key}` })
          }
        }
        if (Object.keys(patch).length === 0) {
          return send(res, 400, { ok: false, error: 'no settings supplied' })
        }
        try {
          await applyConfig(patch)
        } catch (error) {
          return send(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
        return send(res, 200, { ok: true, state: await getState() })
      })()
    })

    add('/credential', (req, res) => {
      if (!guard(req, res)) return
      void (async () => {
        const credentials = ctx.get('credentials')
        if (credentials === undefined) {
          return send(res, 503, { ok: false, error: 'the credential service is not available in this profile' })
        }
        if (req.method === 'POST') {
          let payload
          try {
            payload = await readJson(req)
          } catch (error) {
            return send(res, 400, { ok: false, error: error.message })
          }
          const value = typeof payload?.value === 'string' ? payload.value.trim() : ''
          if (value.length === 0) {
            return send(res, 400, { ok: false, error: 'the API key must not be empty' })
          }
          try {
            await credentials.set(credentialRef, value)
          } catch (error) {
            return send(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
          return send(res, 200, { ok: true, state: await getState() })
        }
        if (req.method === 'DELETE') {
          try {
            await credentials.unset(credentialRef)
          } catch (error) {
            return send(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
          return send(res, 200, { ok: true, state: await getState() })
        }
        return methodNotAllowed(res, 'POST, DELETE')
      })()
    })

    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* one failed disposer must not block the rest */ }
      }
    }
  })
}

function guard(req, res) {
  const host = req.headers.host
  if (typeof host !== 'string' || !LOOPBACK.test(host)) {
    res.statusCode = 403
    res.end()
    return false
  }
  const origin = req.headers.origin
  if (origin !== undefined && !/^https?:\/\/[^/]+$/i.test(String(origin))) {
    res.statusCode = 403
    res.end()
    return false
  }
  if (origin !== undefined) {
    try {
      if (!LOOPBACK.test(new URL(String(origin)).host)) {
        res.statusCode = 403
        res.end()
        return false
      }
    } catch {
      res.statusCode = 403
      res.end()
      return false
    }
  }
  return true
}

function methodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('Allow', allow)
  res.end()
}

function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(body)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body is too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text.length === 0) { resolve({}); return }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('request body is not valid JSON'))
      }
    })
    req.on('error', reject)
  })
}
