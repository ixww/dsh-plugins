/**
 * Offline tests. No network: every paid endpoint is stubbed.
 *
 * Run with: node test/run.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildBody, ignoredNotes, InvalidRequestError } from '../src/adapters.js'
import { checkBudget, createLedger, readSessionLedger } from '../src/budget.js'
import { createClient } from '../src/client.js'
import {
  defaultModelId, estimateCost, findModel, isTerminal, statusName, validateRegistry,
} from '../src/registry.js'
import { safeSegment, readSavedMedia } from '../src/media.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const registry = JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'registry.json'), 'utf8'))

let passed = 0
const failures = []

function test(title, fn) {
  try {
    fn()
    passed++
  } catch (error) {
    failures.push(`${title}: ${error.message}`)
  }
}

async function testAsync(title, fn) {
  try {
    await fn()
    passed++
  } catch (error) {
    failures.push(`${title}: ${error.message}`)
  }
}

// ---------------------------------------------------------------- registry

test('registry validates', () => {
  assert.deepEqual(validateRegistry(registry), [])
})

test('registry has exactly one default per kind', () => {
  const images = registry.models.filter((m) => m.kind === 'image' && m.default)
  const videos = registry.models.filter((m) => m.kind === 'video' && m.default)
  assert.equal(images.length, 1)
  assert.equal(videos.length, 1)
  assert.equal(images[0].id, 'gpt_2.6')
  assert.equal(videos[0].id, 'omni_flash_1.2')
})

test('validation rejects a duplicate slug', () => {
  const broken = structuredClone(registry)
  broken.models[1].slug = broken.models[0].slug
  assert.ok(validateRegistry(broken).length > 0)
})

test('status names cover the documented codes', () => {
  assert.equal(statusName(0), 'initialized')
  assert.equal(statusName(1), 'running')
  assert.equal(statusName(2), 'succeeded')
  assert.equal(statusName(3), 'failed')
  assert.equal(isTerminal(2), true)
  assert.equal(isTerminal(1), false)
})

// ------------------------------------------------- gpt_2.6 (image default)

test('gpt_2.6 sends a pixel string, not a ratio', () => {
  const model = findModel(registry, 'gpt_2.6')
  const { body } = buildBody(model, { prompt: 'a cat', ratio: '1:1' })
  assert.equal(body.aspectRatio, '1024*1024')
})

test('gpt_2.6 maps every advertised ratio to pixels', () => {
  const model = findModel(registry, 'gpt_2.6')
  for (const ratio of model.limits.ratio) {
    const { body } = buildBody(model, { prompt: 'x', ratio })
    assert.equal(body.aspectRatio, model.ratioPixels[ratio], `ratio ${ratio}`)
  }
})

test('gpt_2.6 joins reference images as a comma string', () => {
  const model = findModel(registry, 'gpt_2.6')
  const { body } = buildBody(model, {
    prompt: 'x',
    ref_images: ['https://a.example/1.png', 'https://a.example/2.png'],
  })
  assert.equal(body.urls, 'https://a.example/1.png,https://a.example/2.png')
})

test('gpt_2.6 reports an unsent resolution instead of hiding it', () => {
  const model = findModel(registry, 'gpt_2.6')
  const { body, ignored } = buildBody(model, { prompt: 'x', resolution: '4K' })
  assert.equal(body.resolution, undefined)
  assert.ok(ignored.includes('resolution'))
  const notes = ignoredNotes(model, ignored)
  assert.ok(notes.some((note) => /single fixed output size/.test(note)))
})

// ------------------------------------- omni_flash_1.2 (video default)

test('omni_flash_1.2 encodes ratio as a digit string', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  assert.equal(buildBody(model, { prompt: 'x', ratio: '16:9' }).body.ratio, '1')
  assert.equal(buildBody(model, { prompt: 'x', ratio: '9:16' }).body.ratio, '2')
})

test('omni_flash_1.2 refuses a ratio it cannot express', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  assert.throws(
    () => buildBody(model, { prompt: 'x', ratio: '1:1' }),
    (error) => error instanceof InvalidRequestError && /ratio must be one of/.test(error.message),
  )
})

test('omni_flash_1.2 strips the p suffix from resolution', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  assert.equal(buildBody(model, { prompt: 'x', resolution: '720p' }).body.resolution, '720')
  assert.equal(buildBody(model, { prompt: 'x', resolution: '1080p' }).body.resolution, '1080')
})

test('omni_flash_1.2 sends duration as a string', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  const { body } = buildBody(model, { prompt: 'x', duration: 10 })
  assert.equal(body.duration, '10')
  assert.equal(typeof body.duration, 'string')
})

test('omni_flash_1.2 names reference images media', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  const { body } = buildBody(model, { prompt: 'x', ref_images: ['https://a.example/i.png'] })
  assert.deepEqual(body.media, ['https://a.example/i.png'])
  assert.equal(body.images, undefined)
})

test('omni_flash_1.2 enforces the 1-15s duration range', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  assert.throws(() => buildBody(model, { prompt: 'x', duration: 30 }), InvalidRequestError)
})

// ------------------------------------------------- whole-table invariants

test('every model accepts a default-shaped request', () => {
  for (const model of registry.models) {
    if (model.inputMode) continue // upscale / lipsync need different inputs
    const input = { prompt: 'a scene' }
    if (model.kind === 'video' && model.limits?.duration && !model.limits.duration.enum) {
      input.duration = model.limits.duration.min
    }
    const { body } = buildBody(model, input)
    assert.equal(body.prompt, 'a scene', `${model.id} lost its prompt`)
    assert.ok(Object.keys(body).length >= 1, `${model.id} produced an empty body`)
  }
})

test('duration-typed-as-string models receive a string', () => {
  for (const model of registry.models) {
    const field = model.fields?.duration
    if (!field || field.type !== 'string') continue
    const limits = model.limits?.duration ?? {}
    const value = Array.isArray(limits.enum) ? limits.enum[0] : (limits.min ?? 5)
    const { body } = buildBody(model, { prompt: 'x', duration: value })
    assert.equal(typeof body[field.as], 'string', `${model.id} duration type`)
  }
})

test('duration-typed-as-integer models receive an integer', () => {
  for (const model of registry.models) {
    const field = model.fields?.duration
    if (!field || field.type !== 'integer') continue
    const limits = model.limits?.duration ?? {}
    const value = Array.isArray(limits.enum) ? limits.enum[0] : (limits.min ?? 5)
    const { body } = buildBody(model, { prompt: 'x', duration: value })
    assert.ok(Number.isInteger(body[field.as]), `${model.id} duration type`)
  }
})

test('an empty prompt is rejected before any request', () => {
  const model = findModel(registry, 'gpt_2.6')
  assert.throws(() => buildBody(model, { prompt: '   ' }), InvalidRequestError)
})

test('a local reference path is rejected', () => {
  const model = findModel(registry, 'gpt_2.6')
  assert.throws(
    () => buildBody(model, { prompt: 'x', ref_images: ['C:\\pics\\a.png'] }),
    (error) => error instanceof InvalidRequestError && /public http\(s\)/.test(error.message),
  )
})

// ------------------------------------------------------------- costing

test('per-call image cost ignores duration', () => {
  assert.equal(estimateCost(findModel(registry, 'gpt_2.6')), 0.1)
})

test('per-second video cost scales with duration', () => {
  const model = findModel(registry, 'omni_flash_1.2')
  assert.equal(estimateCost(model, { duration: 10 }), 2)
  assert.equal(estimateCost(model, { duration: 15 }), 3)
})

test('cost rounds up so the budget is never under-charged', () => {
  const model = findModel(registry, 'seedream_5.5') // 0.15 per call
  assert.equal(estimateCost(model, { count: 3 }), 0.45)
})

// -------------------------------------------------------------- budget

const limits = { budgetPerCallCny: 3, budgetPerSessionCny: 30, maxVideoDuration: 10 }

test('a cheap call is allowed', () => {
  assert.equal(checkBudget({ cost: 2, spent: 0, limits, kind: 'video', duration: 10 }).allowed, true)
})

test('a call over the per-call cap is refused with a hint', () => {
  const verdict = checkBudget({ cost: 4, spent: 0, limits, kind: 'video', duration: 10 })
  assert.equal(verdict.allowed, false)
  assert.match(verdict.reason, /per-call cap/)
  assert.ok(verdict.hint.length > 0)
})

test('a call that would exceed the session cap is refused', () => {
  const verdict = checkBudget({ cost: 2, spent: 29, limits, kind: 'video', duration: 10 })
  assert.equal(verdict.allowed, false)
  assert.match(verdict.reason, /session/)
})

test('video duration over the cap is refused before cost is considered', () => {
  const verdict = checkBudget({ cost: 0.2, spent: 0, limits, kind: 'video', duration: 30 })
  assert.equal(verdict.allowed, false)
  assert.match(verdict.reason, /maxVideoDuration/)
})

test('the ledger accumulates and refunds', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's1' })
  assert.equal(ledger.spent(), 0)
  ledger.commit({ amount: 2, kind: 'video', model: 'omni_flash_1.2', prompt: 'a cat' })
  assert.equal(ledger.spent(), 2)
  ledger.commit({ amount: 1.5, kind: 'image', model: 'gpt_2.6', prompt: 'a dog' })
  assert.equal(ledger.spent(), 3.5)
  ledger.refund({ amount: 1.5, kind: 'image' })
  assert.equal(ledger.spent(), 2)
  // A second instance reads the same file.
  assert.equal(createLedger({ file, sessionId: 's1' }).spent(), 2)
  // Another session is isolated.
  assert.equal(createLedger({ file, sessionId: 's2' }).spent(), 0)
})

test('the ledger counts calls by kind', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'one' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'two' })
  ledger.commit({ amount: 2, kind: 'video', model: 'omni_flash_1.2', prompt: 'three' })
  assert.equal(ledger.calls(), 3)
  assert.equal(ledger.log().length, 3)
  assert.equal(ledger.log()[2].kind, 'video')
})

test('a refusal is recorded without charging', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.refuse({ kind: 'video', model: 'omni_flash_1.2', prompt: 'too long', reason: 'over cap', estimatedCny: 9 })
  assert.equal(ledger.spent(), 0, 'a refusal must not charge')
  assert.equal(ledger.calls(), 0, 'a refusal is not a paid call')
  const entry = ledger.log()[0]
  assert.equal(entry.outcome, 'refused')
  assert.equal(entry.estimatedCny, 9)
})

test('a refund after a failed submit rolls the counters back', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'never sent' })
  assert.equal(ledger.calls(), 1)
  // The submit threw, so nothing was generated: money AND counts come back.
  ledger.refund({ amount: 0.1, kind: 'image' })
  assert.equal(ledger.spent(), 0)
  assert.equal(ledger.calls(), 0, 'a call that never reached the API must not be counted')
  const read = readSessionLedger(file, 's')
  assert.equal(read.images, 0, 'the dock must not claim an image that does not exist')
})

test('refund does not count kinds against each other', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'a' })
  ledger.commit({ amount: 2, kind: 'video', model: 'omni_flash_1.2', prompt: 'b' })
  ledger.refund({ amount: 2, kind: 'video' })
  const read = readSessionLedger(file, 's')
  assert.equal(read.videos, 0)
  assert.equal(read.images, 1, 'the surviving image must keep its count')
  assert.equal(read.calls, 1)
})

test('settle matches by taskId, never by position', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  // Two calls in flight at once.
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'first' })
  ledger.attachTask('task_A')
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'second' })
  ledger.attachTask('task_B')

  // The FIRST one fails after the second was submitted.
  ledger.settle({ taskId: 'task_A', outcome: 'failed', note: 'provider error' })
  const log = ledger.log()
  assert.equal(log.find((e) => e.taskId === 'task_A').outcome, 'failed')
  assert.equal(log.find((e) => e.taskId === 'task_B').outcome, 'submitted', 'the other call must be untouched')
})

test('settle with an unknown taskId changes nothing', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'only' })
  ledger.attachTask('task_1')
  ledger.settle({ taskId: 'task_unknown', outcome: 'failed' })
  assert.equal(ledger.log()[0].outcome, 'submitted')
})

test('settle records the saved files for the preview', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'x' })
  ledger.attachTask('t1')
  ledger.settle({ taskId: 't1', outcome: 'succeeded', files: ['scapi/gpt_2.6/a.png', 'scapi/gpt_2.6/b.png'] })
  assert.deepEqual(ledger.log()[0].files, ['scapi/gpt_2.6/a.png', 'scapi/gpt_2.6/b.png'])
})

test('settle attaches the task id and outcome to the latest entry', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'x' })
  ledger.settle({ taskId: 'image_1', outcome: 'succeeded' })
  const entry = ledger.log().at(-1)
  assert.equal(entry.taskId, 'image_1')
  assert.equal(entry.outcome, 'succeeded')
})

test('the call log is bounded', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  for (let index = 0; index < 60; index += 1) {
    ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: `p${index}` })
  }
  assert.ok(ledger.log().length <= 40, `log grew to ${ledger.log().length}`)
  // The newest entry survives trimming.
  assert.equal(ledger.log().at(-1).prompt, 'p59')
})

test('the call log prompt is truncated', () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'x'.repeat(500) })
  assert.ok(ledger.log()[0].prompt.length <= 160)
})

test('readSessionLedger counts kinds without touching the file', () => {  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 'session-a' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'one' })
  ledger.commit({ amount: 0.1, kind: 'image', model: 'gpt_2.6', prompt: 'two' })
  ledger.commit({ amount: 2, kind: 'video', model: 'omni_flash_1.2', prompt: 'three' })

  const before = fs.readFileSync(file, 'utf8')
  const read = readSessionLedger(file, 'session-a')
  assert.equal(read.images, 2)
  assert.equal(read.videos, 1)
  assert.equal(read.calls, 3)
  assert.equal(read.spentCny, 2.2)
  assert.equal(read.log.length, 3)
  // A pure read must not rewrite the file.
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'readSessionLedger mutated the file')

  // An unknown session is empty, not an error.
  const missing = readSessionLedger(file, 'nope')
  assert.equal(missing.calls, 0)
  assert.equal(missing.images, 0)
  // A malformed session id is handled the same way.
  assert.equal(readSessionLedger(file, '').calls, 0)
  assert.equal(readSessionLedger(file, undefined).calls, 0)

  // A missing file is empty rather than throwing.
  assert.equal(readSessionLedger(path.join(file, '..', 'absent.json'), 'x').calls, 0)
})

// -------------------------------------------------------------- client

function fakeFetch(handlers) {
  return async (url, init) => {
    const key = typeof url === 'string' ? url : String(url)
    for (const [pattern, handler] of handlers) {
      if (key.includes(pattern)) return handler(key, init)
    }
    throw new Error(`unexpected fetch: ${key}`)
  }
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(payload),
    arrayBuffer: async () => Buffer.from(JSON.stringify(payload)),
  }
}

await testAsync('submit returns the task id and sends the key in a header', async () => {
  let seenAuth
  const client = createClient({
    registry,
    getKey: async () => 'TEST_KEY',
    fetchImpl: fakeFetch([['/api/async/image_gpt_2.6', (_url, init) => {
      seenAuth = init.headers.Authorization
      return jsonResponse({ code: 200, msg: 'ok', data: { id: 'image_abc', count: 10 } })
    }]]),
  })
  const model = findModel(registry, 'gpt_2.6')
  const result = await client.submit(model, { prompt: 'x' })
  assert.equal(result.taskId, 'image_abc')
  assert.equal(result.billedCount, '10')
  assert.equal(seenAuth, 'TEST_KEY')
})

await testAsync('a missing key fails before any request is made', async () => {
  let called = false
  const client = createClient({
    registry,
    getKey: async () => null,
    fetchImpl: async () => { called = true; return jsonResponse({}) },
  })
  await assert.rejects(
    () => client.submit(findModel(registry, 'gpt_2.6'), { prompt: 'x' }),
    (error) => error.name === 'CredentialMissingError',
  )
  assert.equal(called, false, 'no request should have been sent without a key')
})

await testAsync('a non-200 application code becomes an ApiError', async () => {
  const client = createClient({
    registry,
    getKey: async () => 'K',
    fetchImpl: fakeFetch([['/api/async/', () => jsonResponse({ code: 402, msg: 'insufficient balance' })]]),
  })
  await assert.rejects(
    () => client.submit(findModel(registry, 'gpt_2.6'), { prompt: 'x' }),
    (error) => error.name === 'ApiError' && /insufficient balance/.test(error.message),
  )
})

await testAsync('the key never appears in an error message', async () => {
  const client = createClient({
    registry,
    getKey: async () => 'SUPER_SECRET_VALUE',
    fetchImpl: fakeFetch([['/api/async/', () =>
      jsonResponse({ code: 401, msg: 'bad key SUPER_SECRET_VALUE' })]]),
  })
  await assert.rejects(
    () => client.submit(findModel(registry, 'gpt_2.6'), { prompt: 'x' }),
    (error) => !error.message.includes('SUPER_SECRET_VALUE') && error.message.includes('***'),
  )
})

await testAsync('detail parses status and results', async () => {
  const client = createClient({
    registry,
    getKey: async () => 'K',
    fetchImpl: fakeFetch([['/api/async/detail', (url) => {
      assert.match(url, /id=video_1/)
      return jsonResponse({
        code: 200,
        data: { task_id: 'video_1', status: 2, result: ['https://cdn.example/a.mp4'], message: '' },
      })
    }]]),
  })
  const detail = await client.detail('video_1')
  assert.equal(detail.status, 2)
  assert.deepEqual(detail.results, ['https://cdn.example/a.mp4'])
})

await testAsync('a refused submit never charges the ledger', async () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-')), 'spend.json')
  const ledger = createLedger({ file, sessionId: 's' })
  const client = createClient({
    registry,
    getKey: async () => 'K',
    fetchImpl: fakeFetch([['/api/async/', () => { throw new Error('network down') }]]),
  })
  const cost = estimateCost(findModel(registry, 'gpt_2.6'))
  ledger.commit(cost)
  await assert.rejects(() => client.submit(findModel(registry, 'gpt_2.6'), { prompt: 'x' }))
  ledger.refund(cost)
  assert.equal(ledger.spent(), 0)
})

// -------------------------------------------------------------- media

test('project segments cannot escape the output directory', () => {
  // The invariant that matters is containment, not the exact replacement text.
  for (const hostile of ['../../etc', '..', 'C:\\Windows', '/abs/path', 'a/b\\c', '...']) {
    const segment = safeSegment(hostile, 'fallback')
    assert.ok(segment.length > 0, `${hostile} produced an empty segment`)
    assert.ok(!segment.includes('/'), `${hostile} kept a slash`)
    assert.ok(!segment.includes('\\'), `${hostile} kept a backslash`)
    assert.ok(!segment.includes('..'), `${hostile} kept a dot run`)
    assert.notEqual(segment, '.')
    // Resolving it must land inside the parent.
    const parent = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-seg-')), 'out')
    const resolved = path.resolve(parent, segment)
    assert.equal(path.dirname(resolved), parent, `${hostile} escaped to ${resolved}`)
  }
  assert.equal(safeSegment('', 'fallback'), 'fallback')
  assert.equal(safeSegment('   ', 'fallback'), 'fallback')
  assert.equal(safeSegment('demo-30s', 'fallback'), 'demo-30s')
})

// ------------------------------------------------------------ media preview

await testAsync('readSavedMedia serves a file inside the output directory', async () => {
  const root = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-media-'))
  const folder = path.join(root, 'scapi', 'gpt_2.6')
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, 'shot-1.png')
  fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

  const media = await readSavedMedia({ workspaceDir: root, outputDir: 'scapi', relativePath: 'scapi/gpt_2.6/shot-1.png' })
  assert.ok(media !== null, 'expected the file to be served')
  assert.equal(media.contentType, 'image/png')
  assert.equal(media.buffer.length, 4)
})

await testAsync('readSavedMedia refuses to escape the output directory', async () => {
  const root = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-media-'))
  fs.mkdirSync(path.join(root, 'scapi'), { recursive: true })
  // A secret outside the output folder must never be reachable.
  fs.writeFileSync(path.join(root, 'secret.txt'), 'top secret')

  for (const attempt of [
    'secret.txt',
    '../secret.txt',
    'scapi/../../secret.txt',
    '/etc/passwd',
    'C:/Windows/win.ini',
    '',
  ]) {
    const media = await readSavedMedia({ workspaceDir: root, outputDir: 'scapi', relativePath: attempt })
    assert.equal(media, null, `path "${attempt}" was served but must not be`)
  }
})

await testAsync('readSavedMedia returns null for a missing file', async () => {
  const root = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'scapi-media-'))
  const media = await readSavedMedia({ workspaceDir: root, outputDir: 'scapi', relativePath: 'scapi/nope.png' })
  assert.equal(media, null)
})

// ------------------------------------------------------------- summary

console.log(`\n${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  FAIL ${failure}`)
  process.exitCode = 1
}
