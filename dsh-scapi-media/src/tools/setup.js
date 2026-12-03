/**
 * `scapi_setup` — how a new user starts.
 *
 * Free to call and useful before a key exists, so the agent can give exact
 * links instead of improvising them.
 */
import { describeKey, SCAPI_KEY_REF } from '../credentials.js'
import { text } from './common.js'

export const SIGNUP_URL = 'https://api.scapi.net/user/register?cps=rVxVWs26'
export const KEY_PAGE_URL = 'https://api.scapi.net/user/key'
export const BILLING_URL = 'https://api.scapi.net/vip/'

const STEPS = [
  { order: 1, action: 'create-account', url: SIGNUP_URL, note: 'Sign up; the link carries an invitation code that grants bonus credits.' },
  { order: 2, action: 'copy-key', url: KEY_PAGE_URL, note: 'Open key management and copy the API key.' },
  { order: 3, action: 'paste-key', credentialRef: SCAPI_KEY_REF, note: `Store the key as ${SCAPI_KEY_REF} in Settings, Credentials. It goes into the DSH credential store, never into a config file.` },
  { order: 4, action: 'top-up', url: BILLING_URL, note: 'Generation is billed per call; add balance before the first request.' },
]

export function createSetupTool(ctx) {
  return {
    name: 'scapi_setup',
    description:
      'Show how to register for SCAPI, obtain an API key, store it, and why billing must be topped up. Free; call it when the user has no key configured or asks how to start.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['configured', 'credentialRef', 'steps'],
        properties: {
          configured: { type: 'boolean' },
          source: { type: 'string' },
          masked: { type: 'string' },
          credentialRef: { type: 'string' },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['order', 'action', 'note'],
              properties: {
                order: { type: 'number' },
                action: { type: 'string' },
                url: { type: 'string' },
                credentialRef: { type: 'string' },
                note: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const lines = [
          value.configured
            ? `SCAPI key: configured (${value.source ?? 'stored'}${value.masked ? `, ${value.masked}` : ''}).`
            : `SCAPI key: not configured yet. Store it as ${value.credentialRef}.`,
          '',
        ]
        for (const step of value.steps) {
          lines.push(`${step.order}. ${step.note}`)
          if (step.url) lines.push(`   ${step.url}`)
        }
        return text(lines.join('\n'))
      },
    },
    async execute() {
      const status = await describeKey(ctx)
      return {
        configured: status.configured === true,
        ...(status.source ? { source: status.source } : {}),
        ...(status.masked ? { masked: status.masked } : {}),
        credentialRef: SCAPI_KEY_REF,
        steps: STEPS.map((step) => ({ ...step })),
      }
    },
  }
}
