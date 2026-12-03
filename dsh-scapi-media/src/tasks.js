/**
 * Polling helper.
 *
 * Video tasks take minutes, so the plugin never blocks on submission. `wait`
 * is opt-in and bounded, and honours the caller's abort signal.
 */
import { isTerminal, statusName } from './registry.js'

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('aborted')); return }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

/**
 * Poll until the task is terminal, the deadline passes, or the caller aborts.
 * @returns {Promise<{detail: object, timedOut: boolean, polls: number}>}
 */
export async function waitForTask(client, taskId, { intervalSeconds, timeoutSeconds, signal } = {}) {
  const intervalMs = Math.max(1, Number(intervalSeconds) || 5) * 1000
  const deadline = Date.now() + Math.max(1, Number(timeoutSeconds) || 600) * 1000
  let polls = 0
  let last = null

  for (;;) {
    last = await client.detail(taskId, { signal })
    polls++
    if (isTerminal(last.status)) return { detail: last, timedOut: false, polls }
    if (Date.now() >= deadline) return { detail: last, timedOut: true, polls }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())), signal)
  }
}

export { statusName }
