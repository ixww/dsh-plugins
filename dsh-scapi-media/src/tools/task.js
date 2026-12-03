/**
 * `scapi_task` — check a submitted task, optionally waiting for it.
 *
 * Free: the detail endpoint is not billed, so polling is safe.
 */
import { findModel, statusName } from '../registry.js'
import { text } from './common.js'
import { collect } from './generate.js'

export function createTaskTool(deps) {
  const { config, client, taskStore } = deps

  return {
    name: 'scapi_task',
    description:
      'Check a SCAPI task by id, and optionally wait for it to finish. Free: querying does not bill. Pass wait to block until it completes and download the result.',
    parameters: {
      type: 'object',
      properties: {
        task_id: {
          type: 'string',
          description: 'The task id returned by scapi_image or scapi_video.',
        },
        wait: {
          type: 'boolean',
          description: `Block until the task finishes, up to ${config.pollTimeoutSeconds}s. Off by default.`,
        },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['found', 'taskId', 'status'],
        properties: {
          found: { type: 'boolean' },
          taskId: { type: 'string' },
          status: { type: 'string' },
          model: { type: 'string' },
          message: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['path'],
              properties: {
                path: { type: 'string' },
                bytes: { type: 'number' },
              },
            },
          },
          resultUrls: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => {
        const lines = [`Task ${value.taskId}: ${value.status}${value.model ? ` (${value.model})` : ''}.`]
        if (value.message) lines.push(`Message: ${value.message}`)
        for (const file of value.files ?? []) lines.push(`Saved: ${file.path}`)
        for (const url of value.resultUrls ?? []) lines.push(`Remote (expires): ${url}`)
        if (value.status === 'running' || value.status === 'initialized') {
          lines.push('Not finished yet; check again later.')
        }
        return text(lines.join('\n'))
      },
    },
    async execute(args, exec) {
      const taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : ''
      if (taskId.length === 0) {
        return { found: false, taskId: '', status: 'unknown', message: 'task_id is required' }
      }

      const record = taskStore.get(taskId)
      const model = record ? findModel(deps.registry, record.model) : undefined

      if (args?.wait === true && model) {
        const base = {
          accepted: true,
          taskId,
          model: model.id,
          status: 'running',
          sessionSpentCny: deps.ledger.spent(),
        }
        const collected = await collect(deps, { taskId, model, base, exec })
        return {
          found: true,
          taskId,
          status: collected.status,
          ...(collected.model ? { model: collected.model } : {}),
          ...(collected.notes?.length ? { message: collected.notes.join(' ') } : {}),
          ...(collected.files ? { files: collected.files.map((file) => ({ path: file.path, bytes: file.bytes })) } : {}),
        }
      }

      const detail = await client.detail(taskId, { signal: exec.signal })

      // A task the session submits without `wait` is collected here later. When
      // it has already failed, the ledger must learn that too: otherwise the
      // dialog shows a permanently "generating" row for a call that is gone.
      if (detail.status === 3) {
        deps.ledger.settle({ taskId, outcome: 'failed', note: detail.message })
      }

      return {
        found: true,
        taskId,
        status: statusName(detail.status),
        ...(model ? { model: model.id } : {}),
        ...(detail.message ? { message: detail.message } : {}),
        ...(detail.results.length > 0 ? { resultUrls: detail.results } : {}),
      }
    },
  }
}
