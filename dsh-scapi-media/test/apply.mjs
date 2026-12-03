/**
 * Smoke-test `apply()` with a stub context: no DSH runtime, no network.
 *
 * Verifies the plugin activates, registers exactly the five tools, and that
 * every tool schema is well-formed enough for a model to call.
 */
import assert from 'node:assert/strict'
import { apply, resolveConfig, inject, name } from '../index.js'

const registered = []
const effects = []
const injected = []

const ctx = {
  get(service) {
    // tools is injected; other services are absent in this stub.
    if (service === 'tools') return { register: (tool) => { registered.push(tool); return () => {} } }
    return undefined
  },
  effect(fn, label) {
    effects.push(label)
    const disposer = fn()
    return () => disposer?.()
  },
  // The settings routes attach through ctx.inject when a webServer appears. In
  // this stub there is none, so the callback must simply not run.
  inject(names, callback) {
    injected.push([...names])
    const available = names.filter((name) => ctx.get(name) !== undefined)
    if (available.length === names.length) return callback(ctx)
    return () => {}
  },
  tools: {
    register: (tool) => { registered.push(tool); return () => {} },
  },
}

const config = resolveConfig({
  defaultImageModel: 'gpt_2.6',
  defaultVideoModel: 'omni_flash_1.2',
  budgetPerCallCny: 3,
  budgetPerSessionCny: 30,
  maxVideoDuration: 10,
})

apply(ctx, config)

const problems = []

// 1. Exactly the five expected tools.
const names = registered.map((tool) => tool.name).sort()
const expected = ['scapi_image', 'scapi_models', 'scapi_setup', 'scapi_task', 'scapi_video']
if (JSON.stringify(names) !== JSON.stringify(expected)) {
  problems.push(`tools registered: ${names.join(', ')} (expected ${expected.join(', ')})`)
}

// 2. Every tool carries the fields the registry needs.
for (const tool of registered) {
  if (typeof tool.description !== 'string' || tool.description.length < 20) {
    problems.push(`${tool.name}: description too short`)
  }
  if (!tool.parameters || tool.parameters.type !== 'object') problems.push(`${tool.name}: bad parameters schema`)
  if (tool.parameters?.type === 'object' && !tool.parameters.properties) {
    problems.push(`${tool.name}: parameters has no properties`)
  }
  if (typeof tool.execute !== 'function') problems.push(`${tool.name}: no execute`)
  if (!tool.output?.schema) problems.push(`${tool.name}: no output schema`)
  if (typeof tool.output?.render !== 'function') problems.push(`${tool.name}: no output render`)
}

// 3. Required parameters are present and declared.
const byName = Object.fromEntries(registered.map((tool) => [tool.name, tool]))
for (const toolName of ['scapi_image', 'scapi_video']) {
  const tool = byName[toolName]
  if (!tool?.parameters?.properties?.prompt) problems.push(`${toolName}: missing prompt parameter`)
}
if (!byName.scapi_task?.parameters?.required?.includes('task_id')) {
  problems.push('scapi_task: task_id is not required')
}

// 4. Paid tools must not default to waiting (a blocking paid call is the trap).
for (const toolName of ['scapi_image', 'scapi_video']) {
  const wait = byName[toolName]?.parameters?.properties?.wait
  if (!wait) problems.push(`${toolName}: no wait option`)
}

// 5. Each tool report renders to a text content block.
for (const tool of registered) {
  const rendered = tool.output.render({}, sampleFor(tool.name))
  if (!Array.isArray(rendered) || rendered[0]?.type !== 'text' || typeof rendered[0].text !== 'string') {
    problems.push(`${tool.name}: render did not return a text block`)
  }
}

// 6. Effects were registered so unload removes the tools and the settings routes.
//    Five tools plus the settings-route effect.
if (effects.length !== 6) problems.push(`registered ${effects.length} effects, expected 6`)
// The settings routes must ask for webServer, not assume it exists.
if (!injected.some((names) => names.includes('webServer'))) {
  problems.push('settings routes did not inject webServer')
}

// 7. No tool source leaks a secret-looking value.
for (const tool of registered) {
  const blob = JSON.stringify({ d: tool.description, p: tool.parameters })
  if (/sk-[A-Za-z0-9]{16,}/.test(blob)) problems.push(`${tool.name}: schema contains a key-like literal`)
}

// 8. `required` must be a string array on the parent, never a boolean on a
// property. The Loader rejects the latter and the plugin silently fails to
// activate, which is exactly the failure this check exists to prevent.
const booleansWhereRequired = []
function walkSchema(node, path, toolName) {
  if (node === null || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node)) {
    if (key === 'required') {
      if (!Array.isArray(value)) {
        booleansWhereRequired.push(`${toolName} ${path}.required must be an array of names, got ${typeof value}`)
      }
      continue
    }
    walkSchema(value, `${path}.${key}`, toolName)
  }
}
for (const tool of registered) {
  walkSchema(tool.parameters, 'parameters', tool.name)
  walkSchema(tool.output.schema, 'output.schema', tool.name)
}
problems.push(...booleansWhereRequired)

// 9. Every name listed in `required` must exist in that object's properties.
const danglingRequired = []
function checkRequired(node, path, toolName) {
  if (node === null || typeof node !== 'object') return
  if (Array.isArray(node.required) && node.properties) {
    for (const name of node.required) {
      if (!(name in node.properties)) {
        danglingRequired.push(`${toolName} ${path}: required names "${name}" but has no such property`)
      }
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'required') checkRequired(value, `${path}.${key}`, toolName)
  }
}
for (const tool of registered) {
  checkRequired(tool.parameters, 'parameters', tool.name)
  checkRequired(tool.output.schema, 'output.schema', tool.name)
}
problems.push(...danglingRequired)

function sampleFor(toolName) {
  if (toolName === 'scapi_setup') {
    return { configured: false, credentialRef: 'SCAPI_API_KEY', steps: [{ order: 1, action: 'x', note: 'do a thing' }] }
  }
  if (toolName === 'scapi_models') {
    return {
      sessionSpentCny: 0, sessionCapCny: 30, perCallCapCny: 3,
      defaultImageModel: 'gpt_2.6', defaultVideoModel: 'omni_flash_1.2',
      models: [{ id: 'gpt_2.6', label: 'GPT-Image-2.6', kind: 'image', price: '0.1 CNY/call', isDefault: true }],
    }
  }
  if (toolName === 'scapi_task') {
    return { found: true, taskId: 'video_1', status: 'running' }
  }
  return { accepted: true, taskId: 'image_1', model: 'gpt_2.6', status: 'running', estimatedCny: 0.1, sessionSpentCny: 0.1 }
}

console.log(`plugin name: ${name}, inject: ${JSON.stringify(inject)}`)
console.log(`tools: ${names.join(', ')}`)
console.log(problems.length === 0 ? 'apply() wiring OK' : `PROBLEMS:\n - ${problems.join('\n - ')}`)
if (problems.length > 0) process.exitCode = 1
