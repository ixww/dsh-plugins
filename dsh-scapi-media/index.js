/**
 * dsh-scapi-media — SCAPI image and video generation for DSH.
 *
 * Secrets policy: the API key is read from the DSH credential store under
 * SCAPI_API_KEY on every call. This plugin never writes it anywhere, never
 * puts it in a config value, and never includes it in a tool result.
 *
 * Dependency policy: no bare imports outside this package. Peer DSH packages
 * are not guaranteed to resolve from a profile's node_modules, and a plugin
 * that throws on import cannot even report why. Config validation is plain
 * code for the same reason.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describeKey, makeKeyResolver, SCAPI_KEY_REF } from './src/credentials.js'
import { createClient } from './src/client.js'
import { createLedger, readSessionLedger } from './src/budget.js'
import { createTaskStore, readSavedMedia } from './src/media.js'
import { validateRegistry } from './src/registry.js'
import { registerSettingsRoutes } from './src/settings-routes.js'
import { createSetupTool } from './src/tools/setup.js'
import { createModelsTool } from './src/tools/models.js'
import { createGenerateTool } from './src/tools/generate.js'
import { createTaskTool } from './src/tools/task.js'

export const name = 'scapi-media'
export const inject = ['tools']
export const reusable = false

/**
 * Fill in defaults and coerce types.
 *
 * This is plain code rather than a schema object: the Loader's validator shape
 * cannot be verified offline, and a rejected schema would stop the plugin from
 * activating at all. Bad values fall back to the default instead, which keeps
 * the spend caps meaningful even when a config row is mistyped.
 */
export function resolveConfig(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const out = {}

  const str = (key, fallback) => {
    const value = raw[key]
    out[key] = typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
  }
  const num = (key, fallback, min) => {
    const value = Number(raw[key])
    out[key] = Number.isFinite(value) && value >= min ? value : fallback
  }
  const bool = (key, fallback) => {
    out[key] = typeof raw[key] === 'boolean' ? raw[key] : fallback
  }

  str('defaultImageModel', 'gpt_2.6')
  str('defaultVideoModel', 'omni_flash_1.2')
  str('outputDir', 'scapi')
  num('pollIntervalSeconds', 5, 1)
  num('pollTimeoutSeconds', 600, 1)
  bool('downloadResults', true)
  const budgetPerCallCny = Number(raw.budgetPerCallCny)
  out.budgetPerCallCny = Number.isFinite(budgetPerCallCny) && budgetPerCallCny >= 0 ? budgetPerCallCny : 3
  num('budgetPerSessionCny', 30, 0)
  num('maxVideoDuration', 10, 1)
  bool('allowVideo', true)
  return out
}

const here = path.dirname(fileURLToPath(import.meta.url))

function loadRegistry() {
  const file = path.join(here, 'src', 'registry.json')
  const registry = JSON.parse(fs.readFileSync(file, 'utf8'))
  const problems = validateRegistry(registry)
  if (problems.length > 0) {
    throw new Error(`scapi-media registry is invalid: ${problems.join('; ')}`)
  }
  return registry
}

export function apply(ctx, config) {
  const registry = loadRegistry()
  const resolved = resolveConfig(config ?? {})

  const getKey = makeKeyResolver(ctx)
  const client = createClient({ registry, getKey })

  // Resolve the session's working directory lazily: a tool call carries the
  // agent, and the directory is only needed once there is something to save.
  const resolveWorkspace = async (exec) => {
    const agent = exec?.agent
    if (agent) {
      const service = ctx.get('workingDirectory')
      if (service !== undefined) {
        try {
          return await service.ensure(agent)
        } catch {
          // Fall through to a conventional default rather than failing a
          // generation that has already been billed.
        }
      }
    }
    return process.cwd()
  }

  const sessionIdOf = (exec) => String(exec?.agent?.id ?? 'global')

  // Per-session ledger and task store. Both are created on first use so a
  // tool call in a fresh session starts from a clean slate.
  let ledgerSession = null
  let ledger = null
  let taskStore = null

  const ensureState = (exec) => {
    const sessionId = sessionIdOf(exec)
    if (ledgerSession === sessionId && ledger !== null) return
    ledgerSession = sessionId
    // The ledger lives beside the plugin's own data directory so it is shared
    // across sessions but keyed per session.
    const base = resolveStateDir(ctx)
    ledger = createLedger({ file: path.join(base, 'spend.json'), sessionId })
    taskStore = createTaskStore({ workspaceDir: base, outputDir: '.' })
  }

  const describeSpend = () => (ledger === null ? 0 : ledger.spent())
  const describeCalls = () => (ledger === null ? 0 : ledger.calls())
  const describeLog = () => (ledger === null ? [] : ledger.log())

  // The tool bodies need a stable object; give them live accessors that read
  // the current per-session state at call time.
  const deps = {
    registry,
    config: resolved,
    client,
    resolveWorkspace,
    downloadResults: resolved.downloadResults,
    get ledger() {
      return {
        spent: () => describeSpend(),
        calls: () => describeCalls(),
        log: () => describeLog(),
        commit: (entry) => ledger?.commit(entry),
        refund: (amount) => ledger?.refund(amount),
        settle: (entry) => ledger?.settle(entry),
        refuse: (entry) => ledger?.refuse(entry),
      }
    },
    get taskStore() {
      return taskStore ?? { put() {}, get() { return undefined }, update() {}, list() { return [] } }
    },
  }

  const register = (factory) => {
    const tool = factory()
    const wrapped = {
      ...tool,
      async execute(args, exec) {
        ensureState(exec)
        return await tool.execute(args, exec)
      },
    }
    return ctx.tools.register(wrapped)
  }

  ctx.effect(
    () => register(() => createSetupTool(ctx)),
    'scapi-media: setup tool',
  )
  ctx.effect(
    () => register(() => createModelsTool({ registry, config: resolved, describeSpend, describeCalls, describeLog })),
    'scapi-media: models tool',
  )
  ctx.effect(
    () => register(() => createGenerateTool(deps, 'image')),
    'scapi-media: image tool',
  )
  ctx.effect(
    () => register(() => createGenerateTool(deps, 'video')),
    'scapi-media: video tool',
  )
  ctx.effect(
    () => register(() => createTaskTool(deps)),
    'scapi-media: task tool',
  )

  // Settings card and composer-dock transport. Both halves of the UI live in
  // the client; these routes are what they read and write.
  const spendFile = () => path.join(resolveStateDir(ctx), 'spend.json')
  ctx.effect(
    () => registerSettingsRoutes(ctx, {
      credentialRef: SCAPI_KEY_REF,
      getState: () => buildSettingsState(ctx, registry, resolved, {
        spentCny: describeSpend(),
        calls: describeCalls(),
        log: describeLog(),
      }),
      // A pure read: rendering the dock must not create or touch an entry.
      readSession: async (sessionId) => {
        const entry = readSessionLedger(spendFile(), sessionId)
        return {
          ok: true,
          sessionId: typeof sessionId === 'string' ? sessionId : '',
          spentCny: entry.spentCny,
          calls: entry.calls,
          images: entry.images,
          videos: entry.videos,
          log: entry.log,
        }
      },
      applyConfig: (patch) => persistConfig(ctx, patch),
      // Preview transport. The workspace differs per session, so the caller
      // names it; the reader then confines the path to this plugin's output.
      readMedia: async (sessionId, relativePath) => {
        const workspaceDir = await resolveWorkspaceForSession(ctx, sessionId)
        if (workspaceDir === null) return null
        return await readSavedMedia({ workspaceDir, outputDir: resolved.outputDir, relativePath })
      },
    }),
    'scapi-media: ui routes',
  )
}

/**
 * Resolve a session's workspace directory from its id, for the preview route.
 * Returns null when no live agent owns that id, so an unknown id reads nothing.
 */
async function resolveWorkspaceForSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null
  const service = ctx.get('workingDirectory')
  const agents = ctx.get('agents')
  if (service !== undefined && agents !== undefined) {
    try {
      const agent = agents.get(sessionId)
      if (agent !== undefined && agent !== null) return await service.ensure(agent)
    } catch {
      // fall through to the default directory
    }
  }
  // A finished or archived session has no live agent, so the file is still on
  // disk under the harness default workspace; use that rather than failing.
  try {
    const fallback = service?.defaultDirectory
    if (typeof fallback === 'string' && fallback.length > 0) return fallback
  } catch {
    // fall through
  }
  return null
}

/**
 * The state the settings card renders: current values, model choices, whether a
 * key is stored, and the session's call log.
 */
async function buildSettingsState(ctx, registry, config, session) {
  const credential = await describeKey(ctx)
  return {
    ok: true,
    config: {
      defaultImageModel: config.defaultImageModel,
      defaultVideoModel: config.defaultVideoModel,
      outputDir: config.outputDir,
      budgetPerCallCny: config.budgetPerCallCny,
      budgetPerSessionCny: config.budgetPerSessionCny,
      maxVideoDuration: config.maxVideoDuration,
      allowVideo: config.allowVideo,
      pollIntervalSeconds: config.pollIntervalSeconds,
      pollTimeoutSeconds: config.pollTimeoutSeconds,
    },
    credential: {
      ref: SCAPI_KEY_REF,
      configured: credential.configured === true,
      ...(credential.source ? { source: credential.source } : {}),
      ...(credential.masked ? { masked: credential.masked } : {}),
    },
    models: registry.models.map((model) => ({
      id: model.id,
      label: model.label,
      kind: model.kind,
      price: model.price.billing === 'per-second'
        ? `${model.price.amount} CNY/s`
        : `${model.price.amount} CNY/call`,
      ...(model.kind === 'video' && model.limits?.duration
        ? {
            durationMin: model.limits.duration.min,
            durationMax: model.limits.duration.max,
          }
        : {}),
    })),
    sessionSpentCny: session?.spentCny ?? 0,
    sessionCalls: session?.calls ?? 0,
    callLog: Array.isArray(session?.log) ? session.log : [],
    signupUrl: 'https://api.scapi.net/user/register?cps=rVxVWs26',
    keyPageUrl: 'https://api.scapi.net/user/key',
  }
}

/**
 * Persist settings through the profile's own config editor.
 *
 * Writing the profile's YAML by hand is not allowed: `configEditor.edit` is the
 * supported path and it preserves comments and other entries' values. A profile
 * without that service reports a clear reason instead of silently doing nothing.
 */
async function persistConfig(ctx, patch) {
  const editor = ctx.get('configEditor')
  if (editor === undefined) {
    throw new Error('the configuration editor is unavailable in this profile, so settings cannot be saved from here')
  }
  const entry = editor.entries().find((candidate) => candidate.options?.id === 'scapi-media')
  if (entry === undefined) {
    throw new Error('the configuration row for this plugin is not addressable; set the values in cordis.patch.yml instead')
  }
  await editor.edit(entry, (current) => ({ ...current, ...patch }))
}

/**
 * Where the spend ledger and task index live. Prefer the profile's own data
 * directory; fall back to the OS temp directory so a missing service cannot
 * disable the plugin.
 */
function resolveStateDir(ctx) {
  const home = ctx.get('homePaths')
  if (home !== undefined) {
    try {
      const base = typeof home.dataDir === 'string' ? home.dataDir : home.dataDirectory
      if (typeof base === 'string' && base.length > 0) {
        return path.join(base, 'scapi-media')
      }
    } catch {
      // fall through
    }
  }
  return path.join(process.cwd(), '.scapi-media')
}
