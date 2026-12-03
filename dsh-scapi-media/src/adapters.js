/**
 * Adapter: turn one unified request into a model's native JSON body.
 *
 * This is where SCAPI's per-model naming divergence is absorbed. Every rule
 * here mirrors a specific documented endpoint; see docs/model-registry.draft.json
 * for the per-model evidence.
 *
 * The adapter is a pure function of (model, input) so it can be unit-tested
 * without any network access.
 */

/** Thrown for caller mistakes that no amount of retrying will fix. */
export class InvalidRequestError extends Error {
  constructor(message) {
    super(message)
    this.name = 'InvalidRequestError'
  }
}

/**
 * Coerce a duration into the type the endpoint expects.
 * Veo and Wan want a string, Seedance wants an integer, and sending the wrong
 * one is rejected by the endpoint rather than coerced.
 */
function coerceDuration(value, field) {
  const spec = field ?? {}
  const raw = value ?? spec.default
  if (raw === undefined) return undefined
  const numeric = Number(raw)
  if (!Number.isFinite(numeric)) throw new InvalidRequestError(`duration is not a number: ${raw}`)

  const limits = spec.limits ?? {}
  if (Array.isArray(limits.enum)) {
    if (!limits.enum.includes(numeric)) {
      throw new InvalidRequestError(`duration must be one of ${limits.enum.join(', ')} seconds for this model`)
    }
  } else {
    if (Number.isFinite(limits.min) && numeric < limits.min) {
      throw new InvalidRequestError(`duration below the model minimum (${limits.min}s)`)
    }
    if (Number.isFinite(limits.max) && numeric > limits.max) {
      throw new InvalidRequestError(`duration above the model maximum (${limits.max}s)`)
    }
  }
  return spec.type === 'string' ? String(numeric) : Math.round(numeric)
}

/** Resolve one supported value through the model's `map`, or reject it. */
function mapValue(label, value, field, allowed) {
  const spec = field ?? {}
  if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(value)) {
    throw new InvalidRequestError(
      `${label} must be one of ${allowed.join(', ')} for this model (got "${value}")`,
    )
  }
  if (spec.map) {
    const mapped = spec.map[value]
    if (mapped === undefined) {
      throw new InvalidRequestError(`${label} "${value}" is not supported by this model`)
    }
    return mapped
  }
  if (spec.lower === true) return String(value).toLowerCase()
  return value
}

/**
 * Reference images go out as an array on some endpoints and as one
 * comma-joined string on others.
 */
function shapeList(values, shape) {
  if (!Array.isArray(values) || values.length === 0) return undefined
  if (shape === 'csv') return values.join(',')
  if (shape === 'scalar') return values[0]
  return [...values]
}

/**
 * Build the native request body for one model.
 *
 * @param model registry entry
 * @param input unified parameters
 * @returns {{ body: Record<string, unknown>, applied: string[], ignored: string[] }}
 */
export function buildBody(model, input) {
  const fields = model.fields ?? {}
  const limits = model.limits ?? {}
  const body = {}
  const applied = []
  const ignored = []

  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (prompt.length === 0) throw new InvalidRequestError('prompt is required')
  body.prompt = prompt

  // Ratio. gpt_2.6 sends a pixel string, omni sends "1"/"2"; both go through
  // ratioPixels/map so the caller only ever says "16:9".
  if (input.ratio !== undefined) {
    const ratioField = fields.ratio
    if (!ratioField) {
      ignored.push('ratio')
    } else if (model.ratioPixels) {
      if (!(input.ratio in model.ratioPixels)) {
        throw new InvalidRequestError(
          `ratio must be one of ${Object.keys(model.ratioPixels).join(', ')} for this model`,
        )
      }
      body[ratioField.as] = model.ratioPixels[input.ratio]
      applied.push('ratio')
    } else {
      body[ratioField.as] = mapValue('ratio', input.ratio, ratioField, limits.ratio)
      applied.push('ratio')
    }
  } else if (fields.ratio?.default !== undefined) {
    body[fields.ratio.as] = fields.ratio.default
  }

  // Resolution. A model with no resolution field (gpt_2.6) has exactly one
  // output size, so a supplied value is reported back rather than dropped
  // silently — otherwise the caller believes it got 4K.
  if (input.resolution !== undefined) {
    if (!fields.resolution) {
      ignored.push('resolution')
    } else {
      body[fields.resolution.as] = mapValue(
        'resolution', input.resolution, fields.resolution, limits.resolution,
      )
      applied.push('resolution')
    }
  } else if (fields.resolution?.default !== undefined) {
    body[fields.resolution.as] = fields.resolution.default
  }

  // Duration (video only).
  if (fields.duration) {
    const spec = { ...fields.duration, limits: limits.duration }
    const value = coerceDuration(input.duration, spec)
    if (value !== undefined) {
      body[fields.duration.as] = value
      applied.push('duration')
    }
  } else if (input.duration !== undefined) {
    ignored.push('duration')
  }

  // Reference images. Reject non-HTTP values early: the endpoint requires a
  // publicly reachable URL, and a local path only fails after being billed.
  if (fields.refImages && Array.isArray(input.ref_images) && input.ref_images.length > 0) {
    for (const url of input.ref_images) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new InvalidRequestError(
          `ref_images must be public http(s) URLs; "${url}" is not reachable by the API`,
        )
      }
    }
    const shaped = shapeList(input.ref_images, fields.refImages.shape)
    if (shaped !== undefined) {
      body[fields.refImages.as] = shaped
      applied.push('ref_images')
    }
  }

  for (const key of ['first_frame', 'last_frame']) {
    const field = fields[key]
    if (!field) {
      if (input[key] !== undefined) ignored.push(key)
      continue
    }
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'string' || !/^https?:\/\//i.test(input[key])) {
      throw new InvalidRequestError(`${key} must be a public http(s) URL`)
    }
    body[field.as] = input[key]
    applied.push(key)
  }

  if (fields.output_format) {
    const value = input.output_format ?? fields.output_format.default
    if (value !== undefined) {
      body[fields.output_format.as] = mapValue(
        'output_format', value, fields.output_format, limits.output_format,
      )
      applied.push('output_format')
    }
  }

  // Mode-specific endpoints carry their own required fields.
  if (model.inputMode === 'upscale') {
    if (typeof input.video_url !== 'string' || !/^https?:\/\//i.test(input.video_url)) {
      throw new InvalidRequestError('this model requires video_url: a public http(s) video URL')
    }
    body.video_url = input.video_url
    applied.push('video_url')
    delete body.prompt
  }
  if (model.inputMode === 'lipsync') {
    if (typeof input.video_name !== 'string' || input.video_name.trim().length === 0) {
      throw new InvalidRequestError('this model requires video_name')
    }
    body.videoName = input.video_name.trim()
    if (typeof input.video_url !== 'string' || !/^https?:\/\//i.test(input.video_url)) {
      throw new InvalidRequestError('this model requires video_url: a public http(s) video URL')
    }
    body.videoUrl = input.video_url
    if (input.audio_url !== undefined) {
      if (!/^https?:\/\//i.test(input.audio_url)) {
        throw new InvalidRequestError('audio_url must be a public http(s) URL')
      }
      body.audioUrl = input.audio_url
    }
    delete body.prompt
    applied.push('video_url')
  }

  return { body, applied, ignored }
}

/**
 * Human-readable reasons a model cannot honour part of the request. Returned to
 * the caller so a dropped parameter is visible rather than silently ignored.
 */
export function ignoredNotes(model, ignored) {
  if (ignored.length === 0) return []
  const notes = []
  for (const key of ignored) {
    if (key === 'resolution' && model.kind === 'image') {
      notes.push(`${model.label} has a single fixed output size; the resolution you passed was not sent.`)
    } else if (key === 'ratio') {
      notes.push(`${model.label} does not take an aspect ratio.`)
    } else if (key === 'duration') {
      notes.push(`${model.label} does not take a duration.`)
    } else {
      notes.push(`${model.label} does not support "${key}"; it was not sent.`)
    }
  }
  return notes
}
