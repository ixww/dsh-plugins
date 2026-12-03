/**
 * Exercise the tool bodies through a stub context.
 *
 * Covers the first-run experience (no key) and the free tools, and proves that
 * a paid tool refuses before any network request when no key is configured.
 * Nothing here reaches the network.
 */
import assert from 'node:assert/strict'
import { apply, resolveConfig } from '../index.js'

const registered = new Map()
let networkAttempts = 0

const ctx = {
  get(service) {
    if (service === 'credentials') {
      // A realistic "not configured" store.
      return {
        async resolve() { return undefined },
        async describe() { return { configured: false, writable: true } },
      }
    }
    if (service === 'workingDirectory') {
      return { async ensure() { return process.cwd() } }
    }
    return undefined
  },
  effect(fn) {
    const disposer = fn()
    return () => disposer?.()
  },
  // The settings routes are a separate concern; without a webServer they stay
  // dormant, which is what this stub models.
  inject(names, callback) {
    const available = names.filter((name) => ctx.get(name) !== undefined)
    if (available.length === names.length) return callback(ctx)
    return () => {}
  },
  tools: {
    register(tool) {
      registered.set(tool.name, tool)
      return () => {}
    },
  },
}

// Any accidental network call is a test failure.
globalThis.fetch = async () => {
  networkAttempts++
  throw new Error('test must not reach the network')
}

apply(ctx, resolveConfig({}))

const problems = []
function check(condition, message) {
  if (!condition) problems.push(message)
}

const fakeExec = { signal: new AbortController().signal, agent: { id: 'session-test' } }

// --- first run: no key -----------------------------------------------------
const setup = registered.get('scapi_setup')
const setupResult = await setup.execute({}, fakeExec)
check(setupResult.configured === false, 'scapi_setup should report not-configured')
check(setupResult.credentialRef === 'SCAPI_API_KEY', 'scapi_setup should name the credential ref')
check(Array.isArray(setupResult.steps) && setupResult.steps.length === 4, 'scapi_setup should return four steps')
const signup = setupResult.steps.find((step) => step.action === 'create-account')
check(signup?.url === 'https://api.scapi.net/user/register?cps=rVxVWs26', 'signup step should carry the invitation link')
const keyStep = setupResult.steps.find((step) => step.action === 'paste-key')
check(keyStep?.credentialRef === 'SCAPI_API_KEY', 'the paste step should name the ref')
// The guidance must never embed a secret.
check(!JSON.stringify(setupResult).includes('sk-'), 'setup output should contain no key-like value')

// --- free: model listing ---------------------------------------------------
const models = registered.get('scapi_models')
const allModels = await models.execute({ kind: 'all' }, fakeExec)
check(allModels.models.length === 22, `expected 22 models, got ${allModels.models.length}`)
check(allModels.defaultImageModel === 'gpt_2.6', `image default was ${allModels.defaultImageModel}`)
check(allModels.defaultVideoModel === 'omni_flash_1.2', `video default was ${allModels.defaultVideoModel}`)
check(allModels.sessionCapCny === 30, `session cap was ${allModels.sessionCapCny}`)
check(allModels.sessionSpentCny === 0, 'a fresh session should have spent nothing')

const imagesOnly = await models.execute({ kind: 'image' }, fakeExec)
check(imagesOnly.models.every((model) => model.kind === 'image'), 'kind filter should exclude video models')
const videosOnly = await models.execute({ kind: 'video' }, fakeExec)
check(videosOnly.models.every((model) => model.kind === 'video'), 'kind filter should exclude image models')

// Prices and caps must be present and internally consistent.
for (const model of allModels.models) {
  check(typeof model.price === 'string' && model.price.length > 0, `${model.id} has no price line`)
  // Models without a duration parameter cannot be costed from the catalog, so
  // they must omit the figure rather than report a misleading zero.
  const perSecond = model.price.includes('/s')
  if (!perSecond) check(model.maxCallCny > 0, `${model.id} has no max call cost`)
  if (model.maxCallCny !== undefined) check(model.maxCallCny > 0, `${model.id} reported a zero cost`)
}

// --- paid tools must refuse without a key, without any network call --------
for (const toolName of ['scapi_image', 'scapi_video']) {
  const tool = registered.get(toolName)
  let error = null
  try {
    await tool.execute({ prompt: 'a lighthouse at dusk' }, fakeExec)
  } catch (caught) {
    error = caught
  }
  check(error !== null, `${toolName} should fail when no key is configured`)
  check(error?.name === 'CredentialMissingError', `${toolName} should raise CredentialMissingError, got ${error?.name}`)
}
check(networkAttempts === 0, `no network call may happen before the key check (saw ${networkAttempts})`)

// --- budget refusal happens offline, before any request --------------------
// Shrink the cap so a normal image call is refused.
const tight = new Map()
const tightCtx = {
  ...ctx,
  tools: { register(tool) { tight.set(tool.name, tool); return () => {} } },
}
apply(tightCtx, resolveConfig({ budgetPerCallCny: 0.01 }))
const tightImage = tight.get('scapi_image')
const refused = await tightImage.execute({ prompt: 'x' }, fakeExec)
check(refused.accepted === false, 'a call over the cap should be refused, not thrown')
check(typeof refused.reason === 'string' && /per-call cap/.test(refused.reason), `refusal reason was: ${refused.reason}`)
check(typeof refused.hint === 'string' && refused.hint.length > 0, 'a refusal should carry a next step')
check(networkAttempts === 0, 'a refused call must not reach the network')

// --- video duration cap ---------------------------------------------------
// 15s is the model's own maximum, so the adapter accepts it; the configured
// maxVideoDuration of 10 must then be what refuses the call.
const longVideo = await tight.get('scapi_video').execute({ prompt: 'x', duration: 15 }, fakeExec)
check(longVideo.accepted === false, 'a video over maxVideoDuration should be refused')
check(/maxVideoDuration/.test(longVideo.reason), `duration refusal was: ${longVideo.reason}`)

// A duration beyond the model's own range is caught earlier, by the adapter.
const beyondModel = await tight.get('scapi_video').execute({ prompt: 'x', duration: 99 }, fakeExec)
check(beyondModel.accepted === false, 'a duration beyond the model range should be refused')
check(/maximum/.test(beyondModel.reason), `model-range refusal was: ${beyondModel.reason}`)

// --- unknown model is reported, not thrown --------------------------------
const unknown = await tight.get('scapi_image').execute({ prompt: 'x', model: 'nope' }, fakeExec)
check(unknown.accepted === false && /unknown model/.test(unknown.reason), 'an unknown model should be refused by name')

// --- kind mismatch --------------------------------------------------------
const mismatch = await tight.get('scapi_image').execute({ prompt: 'x', model: 'omni_flash_1.2' }, fakeExec)
check(mismatch.accepted === false && /not a image model|not a video model/.test(mismatch.reason),
  `kind mismatch was: ${mismatch.reason}`)

// --- task tool: unknown id is a normal answer, not a crash ----------------
const task = registered.get('scapi_task')
const emptyTask = await task.execute({ task_id: '' }, fakeExec)
check(emptyTask.found === false, 'an empty task id should report not-found')

check(networkAttempts === 0, `total network calls must be zero, saw ${networkAttempts}`)

console.log(`free-tool checks: ${problems.length === 0 ? 'OK' : 'FAILED'}`)
if (problems.length > 0) {
  for (const problem of problems) console.log(`  - ${problem}`)
  process.exitCode = 1
}
