/**
 * Model registry: the single source of truth for how a unified request maps
 * onto each SCAPI endpoint.
 *
 * SCAPI names the same concept differently per model (`aspectRatio` vs
 * `aspect_ratio` vs `ratio`, `urls` as an array vs a comma string, `media` vs
 * `images`), so models are data rather than code. Adding a model means adding
 * one entry here.
 */

/** Status codes SCAPI returns in `data.status` for the detail endpoint. */
export const TASK_STATUS = Object.freeze({
  0: 'initialized',
  1: 'running',
  2: 'succeeded',
  3: 'failed',
})

export function statusName(code) {
  return TASK_STATUS[code] ?? `unknown(${code})`
}

export function isTerminal(code) {
  return code === 2 || code === 3
}

/**
 * Validate the parts of the registry the adapter depends on. A broken entry
 * must fail at load time, not halfway through a paid request.
 */
export function validateRegistry(registry) {
  const problems = []
  if (!registry || typeof registry !== 'object') return ['registry is not an object']
  if (!registry.api || typeof registry.api.baseUrl !== 'string') problems.push('api.baseUrl missing')
  if (!Array.isArray(registry.models) || registry.models.length === 0) problems.push('models missing')

  const seenIds = new Set()
  const seenSlugs = new Set()
  for (const model of registry.models ?? []) {
    const id = model?.id
    if (typeof id !== 'string' || id.length === 0) { problems.push('model without id'); continue }
    if (seenIds.has(id)) problems.push(`duplicate model id: ${id}`)
    seenIds.add(id)

    if (typeof model.slug !== 'string' || model.slug.length === 0) problems.push(`${id}: slug missing`)
    else if (seenSlugs.has(model.slug)) problems.push(`duplicate slug: ${model.slug}`)
    else seenSlugs.add(model.slug)

    if (model.kind !== 'image' && model.kind !== 'video') problems.push(`${id}: kind must be image or video`)
    if (!model.price || typeof model.price.amount !== 'number') problems.push(`${id}: price.amount missing`)
    else if (!['per-image', 'per-call', 'per-second'].includes(model.price.billing)) {
      problems.push(`${id}: price.billing invalid`)
    }
    if (!model.fields || typeof model.fields !== 'object') problems.push(`${id}: fields missing`)
    // A ratio mapped through pixels must cover every ratio it advertises.
    if (model.ratioPixels) {
      for (const ratio of model.limits?.ratio ?? []) {
        if (!(ratio in model.ratioPixels)) problems.push(`${id}: ratioPixels missing ${ratio}`)
      }
    }
  }

  const defaults = { image: 0, video: 0 }
  for (const model of registry.models ?? []) {
    if (model?.default === true && (model.kind === 'image' || model.kind === 'video')) defaults[model.kind]++
  }
  for (const [kind, count] of Object.entries(defaults)) {
    if (count > 1) problems.push(`more than one default ${kind} model`)
  }
  return problems
}

/** Look a model up by id; returns undefined rather than throwing. */
export function findModel(registry, id) {
  return registry.models.find((model) => model.id === id)
}

/** The configured default for a kind, falling back to the registry's own default. */
export function defaultModelId(registry, kind, configured) {
  if (typeof configured === 'string' && findModel(registry, configured)) return configured
  const flagged = registry.models.find((model) => model.kind === kind && model.default === true)
  return flagged?.id ?? registry.models.find((model) => model.kind === kind)?.id
}

/**
 * Estimate what a call should cost, in CNY. Rounding is deliberately upward:
 * over-estimating protects the budget, under-estimating spends it.
 */
export function estimateCost(model, { count = 1, duration } = {}) {
  const { amount, billing } = model.price
  let units
  if (billing === 'per-second') {
    const seconds = Number(duration ?? model.fields?.duration?.default ?? 0)
    units = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  } else {
    units = Math.max(1, Number(count) || 1)
  }
  return Math.ceil(amount * units * 100) / 100
}
