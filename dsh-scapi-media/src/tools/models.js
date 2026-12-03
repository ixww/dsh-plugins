/**
 * `scapi_models` — what can be generated, and what it costs.
 *
 * Exposing the catalog as a tool keeps the model list out of the system prompt
 * and lets the agent pick sensibly before spending anything.
 */
import { defaultModelId, estimateCost } from '../registry.js'
import { text } from './common.js'

function priceLine(model) {
  const { amount, billing } = model.price
  if (billing === 'per-second') return `${amount} CNY/s`
  if (billing === 'per-call') return `${amount} CNY/call`
  return `${amount} CNY/image`
}

export function createModelsTool({ registry, config, describeSpend, describeCalls, describeLog }) {
  return {
    name: 'scapi_models',
    description:
      'List the SCAPI image and video models with their per-call price, supported ratios/resolutions, and this session\'s spend against its cap, plus how many paid calls were made and what each one was. Free; call it before generating to choose a model, or to show the user what has been spent so far.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['image', 'video', 'all'],
          description: 'Restrict the listing to one kind. Defaults to all.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'sessionSpentCny', 'sessionCapCny', 'perCallCapCny',
          'defaultImageModel', 'defaultVideoModel', 'models',
        ],
        properties: {
          sessionSpentCny: { type: 'number' },
          sessionCapCny: { type: 'number' },
          perCallCapCny: { type: 'number' },
          sessionCalls: { type: 'number' },
          defaultImageModel: { type: 'string' },
          defaultVideoModel: { type: 'string' },
          callLog: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                at: { type: 'string' },
                kind: { type: 'string' },
                model: { type: 'string' },
                outcome: { type: 'string' },
                estimatedCny: { type: 'number' },
                prompt: { type: 'string' },
                note: { type: 'string' },
              },
            },
          },
          models: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'label', 'kind', 'price', 'isDefault'],
              properties: {
                id: { type: 'string' },
                label: { type: 'string' },
                kind: { type: 'string' },
                price: { type: 'string' },
                isDefault: { type: 'boolean' },
                maintenance: { type: 'boolean' },
                ratios: { type: 'array', items: { type: 'string' } },
                resolutions: { type: 'array', items: { type: 'string' } },
                duration: { type: 'string' },
                maxCallCny: { type: 'number' },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const calls = value.sessionCalls ?? 0
        const lines = [
          `Spent this session: ${value.sessionSpentCny.toFixed(2)} / ${value.sessionCapCny.toFixed(2)} CNY (per-call cap ${value.perCallCapCny.toFixed(2)} CNY) \u00b7 ${calls} paid call${calls === 1 ? '' : 's'}`,
        ]
        if (value.callLog?.length) {
          lines.push('', 'This session\u2019s calls:')
          for (const entry of value.callLog.slice(-10)) {
            const when = String(entry.at ?? '').slice(11, 19)
            const amount = typeof entry.estimatedCny === 'number' ? `${entry.estimatedCny.toFixed(2)} CNY` : '?'
            const subject = entry.prompt ? ` "${entry.prompt.slice(0, 60)}"` : ''
            lines.push(`- ${when} ${entry.kind ?? '?'} ${entry.model ?? '?'} \u2192 ${entry.outcome ?? '?'} (${amount})${subject}`)
            if (entry.note) lines.push(`    ${entry.note}`)
          }
        }
        lines.push('')
        for (const model of value.models) {
          const badges = []
          if (model.isDefault) badges.push('default')
          if (model.maintenance) badges.push('MAINTENANCE')
          const suffix = badges.length > 0 ? ` [${badges.join(', ')}]` : ''
          lines.push(`- ${model.id} (${model.label}) \u2014 ${model.price}${suffix}`)
          const detail = []
          if (model.ratios?.length) detail.push(`ratios ${model.ratios.join('/')}`)
          if (model.resolutions?.length) detail.push(`res ${model.resolutions.join('/')}`)
          if (model.duration) detail.push(`duration ${model.duration}`)
          if (detail.length > 0) lines.push(`    ${detail.join('; ')}`)
        }
        return text(lines.join('\n'))
      },
    },
    async execute(args) {
      const kind = args?.kind ?? 'all'
      const models = registry.models
        .filter((model) => kind === 'all' || model.kind === kind)
        .map((model) => {
          const durationLimits = model.limits?.duration
          let durationText
          if (Array.isArray(durationLimits?.enum)) durationText = `${durationLimits.enum.join('/')}s`
          else if (durationLimits) durationText = `${durationLimits.min}-${durationLimits.max}s`

          // A per-second model with no duration parameter (upscaling, lip-sync)
          // cannot be costed from the catalog alone: the price depends on the
          // length of the source media. Report no figure rather than a
          // misleading zero.
          let maxCall
          if (model.price.billing === 'per-second') {
            const seconds = Array.isArray(durationLimits?.enum)
              ? Math.max(...durationLimits.enum)
              : durationLimits?.max ?? model.fields?.duration?.default
            if (Number.isFinite(seconds) && seconds > 0) maxCall = estimateCost(model, { duration: seconds })
          } else {
            maxCall = estimateCost(model, { count: 1 })
          }

          return {
            id: model.id,
            label: model.label,
            kind: model.kind,
            price: priceLine(model),
            isDefault: model.default === true,
            ...(model.maintenance === true ? { maintenance: true } : {}),
            ...(model.limits?.ratio?.length ? { ratios: [...model.limits.ratio] } : {}),
            ...(model.limits?.resolution?.length ? { resolutions: [...model.limits.resolution] } : {}),
            ...(durationText ? { duration: durationText } : {}),
            ...(maxCall !== undefined ? { maxCallCny: maxCall } : {}),
          }
        })

      return {
        sessionSpentCny: describeSpend(),
        sessionCapCny: Number(config.budgetPerSessionCny),
        perCallCapCny: Number(config.budgetPerCallCny),
        sessionCalls: describeCalls(),
        ...(describeLog().length > 0 ? { callLog: describeLog() } : {}),
        defaultImageModel: defaultModelId(registry, 'image', config.defaultImageModel),
        defaultVideoModel: defaultModelId(registry, 'video', config.defaultVideoModel),
        models,
      }
    },
  }
}
