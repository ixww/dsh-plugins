/**
 * `scapi_image` and `scapi_video` 鈥?the two paid tools.
 *
 * Both follow the same path: resolve the model, build the native body, check
 * the budget, submit, then either wait or hand back a task id. The order
 * matters: the budget check happens before the request leaves the process.
 */
import { buildBody, ignoredNotes, InvalidRequestError } from '../adapters.js'
import { BudgetError, checkBudget } from '../budget.js'
import { defaultModelId, estimateCost, findModel } from '../registry.js'
import { messageOf, text } from './common.js'

/** Shared parameter schema for both tools; the video tool adds duration. */
function baseParameters(kind) {
  const properties = {
    prompt: {
      type: 'string',
      description: kind === 'image'
        ? 'What to generate. Describe subject, style, lighting, and composition.'
        : 'What happens in the shot. Describe subject and motion; a camera move helps.',
    },
    model: {
      type: 'string',
      description: `Model id from scapi_models. Defaults to the configured ${kind} model.`,
    },
    ratio: {
      type: 'string',
      description: 'Aspect ratio such as 16:9, 9:16, 1:1. The plugin maps it to each model\'s own field.',
    },
    ref_images: {
      type: 'array',
      items: { type: 'string' },
      description: 'Public http(s) reference image URLs. Local file paths are rejected: the API must fetch them itself.',
    },
  }

  if (kind === 'image') {
    properties.resolution = {
      type: 'string',
      description: 'Target size such as 1K, 2K, 4K. Ignored by models with one fixed size; the result says so.',
    }
    properties.output_format = {
      type: 'string',
      description: 'png, jpeg, or webp where the model supports a choice.',
    }
  } else {
    properties.resolution = {
      type: 'string',
      description: 'Target resolution such as 480p, 720p, 1080p where supported.',
    }
    properties.duration = {
      type: 'number',
      description: 'Length in seconds. Billed per second, so this drives the cost.',
    }
    properties.first_frame = {
      type: 'string',
      description: 'Public http(s) URL of the opening frame, for image-to-video.',
    }
    properties.last_frame = {
      type: 'string',
      description: 'Public http(s) URL of the closing frame, where supported.',
    }
  }

  properties.wait = {
    type: 'boolean',
    description: 'Block until the task finishes and download the result. Off by default because video takes minutes; poll with scapi_task instead.',
  }

  return { type: 'object', properties, additionalProperties: false }
}

function outputSchema(kind) {
  const noun = kind === 'image' ? 'images' : 'videos'
  return {
    type: 'object',
    additionalProperties: false,
    required: ['accepted'],
    properties: {
      accepted: { type: 'boolean' },
      reason: { type: 'string' },
      hint: { type: 'string' },
      taskId: { type: 'string' },
      model: { type: 'string' },
      modelLabel: { type: 'string' },
      status: { type: 'string' },
      promptPreview: { type: 'string' },
      estimatedCny: { type: 'number' },
      sessionSpentCny: { type: 'number' },
      sessionCalls: { type: 'number' },
      notes: { type: 'array', items: { type: 'string' } },
      files: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['path'],
          properties: {
            path: { type: 'string' },
            url: { type: 'string' },
            bytes: { type: 'number' },
            expiresNote: { type: 'string' },
          },
        },
      },
      [noun]: { type: 'string' },
    },
  }
}

/**
 * Build a generation tool.
 * @param {object} deps shared plugin services
 * @param {'image'|'video'} kind
 */
export function createGenerateTool(deps, kind) {
  const { registry, config, client, ledger, taskStore, downloadResults, resolveWorkspace } = deps
  const noun = kind === 'image' ? 'images' : 'videos'

  return {
    name: kind === 'image' ? 'scapi_image' : 'scapi_video',
    description: kind === 'image'
      ? 'Generate an image through SCAPI and save it into the workspace. THIS SPENDS REAL MONEY on the user\'s account. Before calling it, tell the user in your reply what you are about to generate, with which model, and the estimated cost; after it returns, the result reports the call number, cost, and session total so the spend stays visible.'
      : 'Generate a short video through SCAPI. THIS SPENDS REAL MONEY on the user\'s account, billed per second. Before calling it, tell the user in your reply what you are about to generate, the duration, and the estimated cost; after it returns, the result reports the call number, cost, and session total. By default it returns a task id immediately; pass wait to block and download, or poll with scapi_task.',
    parameters: baseParameters(kind),
    output: {
      schema: outputSchema(kind),
      render: (_args, value) => {
        if (!value.accepted) {
          return text([
            `\u26d4 Not sent (no charge): ${value.reason}`,
            value.hint ? `Next step: ${value.hint}` : '',
          ].filter(Boolean).join('\n'))
        }
        // Lead with what the user cares about: this call spent real money, on
        // what, and how many calls the session has now made.
        const lines = [
          `\ud83d\udcb8 Paid call #${value.sessionCalls ?? '?'} \u2014 ${value.modelLabel ?? value.model}`,
        ]
        if (value.promptPreview) lines.push(`   Request: ${value.promptPreview}`)
        if (value.estimatedCny !== undefined) {
          lines.push(`   Estimated ${value.estimatedCny.toFixed(2)} CNY \u00b7 session total ${value.sessionSpentCny.toFixed(2)} CNY`)
        }
        lines.push(`   Task ${value.taskId} \u00b7 ${value.status}`)
        for (const note of value.notes ?? []) lines.push(note)
        if (value.files?.length) {
          lines.push('', 'Saved:')
          for (const file of value.files) lines.push(`- ${file.path}`)
        } else if (value.taskId) {
          lines.push(`Poll with scapi_task { task_id: "${value.taskId}", wait: true } to collect the result.`)
        }
        return text(lines.join('\n'))
      },
    },
    async execute(args, exec) {
      const input = args ?? {}
      const modelId = typeof input.model === 'string' && input.model.length > 0
        ? input.model
        : defaultModelId(registry, kind, kind === 'image' ? config.defaultImageModel : config.defaultVideoModel)

      const model = findModel(registry, modelId)
      if (!model) {
        return refuse(`unknown model "${modelId}"`, 'Call scapi_models to see valid ids.')
      }
      if (model.kind !== kind) {
        return refuse(`${modelId} is a ${model.kind} model, not a ${kind} model`, `Use scapi_${model.kind} instead.`)
      }
      if (kind === 'video' && config.allowVideo === false) {
        return refuse('video generation is disabled in the plugin config', 'Set allowVideo: true to enable it.')
      }

      let built
      try {
        built = buildBody(model, input)
      } catch (error) {
        if (error instanceof InvalidRequestError) {
          return refuse(error.message, 'Adjust the parameters and try again.')
        }
        throw error
      }

      const cost = estimateCost(model, { count: 1, duration: input.duration })
      const verdict = checkBudget({
        cost,
        spent: ledger.spent(),
        limits: config,
        kind,
        duration: input.duration,
      })
      if (!verdict.allowed) {
        ledger.refuse({ kind, model: model.id, prompt: input.prompt, reason: verdict.reason, estimatedCny: cost })
        return refuse(verdict.reason, verdict.hint)
      }

      // Reserve before the request: a crash after submission must not free budget.
      ledger.commit({ amount: cost, kind, model: model.id, prompt: input.prompt })

      let submitted
      try {
        submitted = await client.submit(model, built.body, { signal: exec.signal })
      } catch (error) {
        // The request never produced a task: give the budget and the counters
        // back, and mark the attempt as failed rather than counting it.
        ledger.refund({ amount: cost, kind })
        ledger.settle({ outcome: 'failed', note: messageOf(error) })
        throw error
      }

      // Bind the reservation to its task now, so a later settle finds this exact
      // call even if other calls were submitted in between.
      ledger.attachTask(submitted.taskId)

      const record = {
        taskId: submitted.taskId,
        model: model.id,
        modelLabel: model.label,
        kind,
        createdAt: new Date().toISOString(),
        estimatedCny: cost,
        status: 'running',
      }
      taskStore.put(record)

      const notes = ignoredNotes(model, built.ignored)
      const base = {
        accepted: true,
        taskId: submitted.taskId,
        model: model.id,
        modelLabel: model.label,
        status: 'running',
        estimatedCny: cost,
        sessionSpentCny: ledger.spent(),
        sessionCalls: ledger.calls(),
        promptPreview: typeof input.prompt === 'string' ? input.prompt.slice(0, 120) : '',
        ...(notes.length > 0 ? { notes } : {}),
      }

      if (input.wait !== true || downloadResults === false) return base

      return await collect(deps, { taskId: submitted.taskId, model, base, exec })
    },
  }

  function refuse(reason, hint) {
    return { accepted: false, reason, ...(hint ? { hint } : {}) }
  }
}

/**
 * Poll to completion and download, shared with `scapi_task`.
 * Exported so both tools report results identically.
 */
export async function collect(deps, { taskId, model, base, exec }) {
  const { client, config, ledger, taskStore, resolveWorkspace, downloadResults } = deps
  const { waitForTask, statusName } = await import('../tasks.js')
  const { saveMedia } = await import('../media.js')

  let outcome
  try {
    outcome = await waitForTask(client, taskId, {
      intervalSeconds: config.pollIntervalSeconds,
      timeoutSeconds: config.pollTimeoutSeconds,
      signal: exec?.signal,
    })
  } catch (error) {
    // A poll that threw is not a task failure: the task may still be running.
    // Leave it pollable and say so, instead of losing the task or claiming it
    // failed. The ledger entry stays 'submitted', which the dialog reads as
    // still generating, and scapi_task can pick it up again.
    const message = messageOf(error)
    const aborted = exec?.signal?.aborted === true
    taskStore.update(taskId, { status: 'running', pollError: message })
    return {
      ...base,
      status: 'running',
      notes: [
        ...(base.notes ?? []),
        aborted
          ? `Polling stopped because the call was cancelled. Task ${taskId} is unchanged; collect it later with scapi_task.`
          : `Polling was interrupted (${message}). Task ${taskId} is still running; retry with scapi_task.`,
      ],
    }
  }
  const detail = outcome.detail

  if (outcome.timedOut) {
    taskStore.update(taskId, { status: 'running' })
    return {
      ...base,
      status: statusName(detail.status),
      notes: [...(base.notes ?? []), `Still running after ${config.pollTimeoutSeconds}s. Keep polling with scapi_task.`],
    }
  }

  if (detail.status === 3) {
    taskStore.update(taskId, { status: 'failed', message: detail.message })
    ledger.settle({ taskId, outcome: 'failed', note: detail.message })
    return {
      ...base,
      status: 'failed',
      notes: [...(base.notes ?? []), detail.message ? `SCAPI reported: ${detail.message}` : 'SCAPI reported the task failed.'],
    }
  }

  if (detail.status !== 2) {
    return { ...base, status: statusName(detail.status) }
  }

  // Status 2 with nothing to fetch: the task reported success but returned no
  // artifact. Treating that as success would put an empty row in the log, so it
  // is recorded as a failure with the reason.
  if (detail.results.length === 0 && downloadResults !== false) {
    taskStore.update(taskId, { status: 'failed', message: 'task reported success but returned no result' })
    ledger.settle({ taskId, outcome: 'failed', note: 'SCAPI reported success but returned no result URL' })
    return {
      ...base,
      status: 'failed',
      notes: [...(base.notes ?? []), 'SCAPI reported success but returned no result. The charge is not refunded by the plugin; check the console.'],
    }
  }

  if (downloadResults === false) {
    taskStore.update(taskId, { status: 'succeeded', results: detail.results })
    ledger.settle({ taskId, outcome: 'succeeded' })
    return {
      ...base,
      status: 'succeeded',
      notes: [...(base.notes ?? []), `Result URLs (they expire): ${detail.results.join(' ')}`],
    }
  }

  const workspaceDir = await resolveWorkspace(exec)
  const files = []
  const failures = []
  for (const [index, url] of detail.results.entries()) {
    try {
      const { buffer, contentType } = await client.download(url, { signal: exec?.signal })
      const saved = saveMedia({
        workspaceDir,
        outputDir: config.outputDir,
        project: model.id,
        name: `${model.id}-${taskId.replace(/[^\w.\-]+/g, '-')}-${index + 1}`,
        buffer,
        url,
        contentType,
      })
      files.push({
        path: saved.relativePath,
        bytes: saved.bytes,
        expiresNote: 'the remote URL is signed and expires; the local file does not',
      })
    } catch (error) {
      failures.push(`could not download result ${index + 1}: ${messageOf(error)}`)
    }
  }

  // The task succeeded but not one artifact reached disk: the user has nothing
  // to show, so this is a failure from their point of view, not a success.
  if (files.length === 0 && detail.results.length > 0) {
    const note = failures.join('; ') || 'every download failed'
    taskStore.update(taskId, { status: 'failed', message: note, results: detail.results })
    ledger.settle({ taskId, outcome: 'failed', note })
    return {
      ...base,
      status: 'failed',
      notes: [
        ...(base.notes ?? []),
        `The task completed but no result could be saved: ${note}`,
        `Remote URLs (they expire): ${detail.results.join(' ')}`,
      ],
    }
  }

  taskStore.update(taskId, { status: 'succeeded', files: files.map((file) => file.path) })
  ledger.settle({ taskId, outcome: 'succeeded', files: files.map((file) => file.path) })

  const notes = [...(base.notes ?? []), ...failures]
  return {
    ...base,
    status: 'succeeded',
    ...(notes.length > 0 ? { notes } : {}),
    ...(files.length > 0 ? { files } : {}),
  }
}
