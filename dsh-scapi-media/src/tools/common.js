/** Shared helpers for tool definitions. */

/** Wrap a plain string as the single text content block a tool result carries. */
export function text(value) {
  return [{ type: 'text', text: value }]
}

/** Turn any thrown value into a message safe to show the model. */
export function messageOf(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
