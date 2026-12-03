# SCAPI media

Adds five tools that let the agent generate images and short videos through
[SCAPI](https://api.scapi.net), and saves what it makes into the workspace.

## Before the first call

Generation is billed per call, so you need an account with balance.

1. **Create an account** — <https://api.scapi.net/user/register?cps=rVxVWs26>
   The link carries an invitation code, which grants bonus credits.
2. **Copy your API key** — <https://api.scapi.net/user/key>
3. **Store the key** — Settings → Credentials → add `SCAPI_API_KEY`.
   It goes into the DSH credential store. It is **not** written into this
   plugin, its config, or any file the plugin owns.
4. **Top up** — <https://api.scapi.net/vip/>

If the key is missing, the tools return these steps instead of failing, so
`scapi_setup` is always safe to call.

## Tools

| Tool | Cost | What it does |
|---|---|---|
| `scapi_setup` | free | The four steps above, plus whether a key is already stored. |
| `scapi_models` | free | Every model with its price, supported ratios and resolutions, and this session's spend. |
| `scapi_image` | **billed** | Generate an image. Defaults to GPT-Image-2.6. |
| `scapi_video` | **billed** | Generate a video. Defaults to Gemini Omni 1.2 Flash. |
| `scapi_task` | free | Check a task; pass `wait` to block and download. Querying is never billed. |

## Knowing what the agent spent

A paid call cannot pause for confirmation, so visibility comes from three places:

1. **The agent says so first.** `scapi_image` and `scapi_video` instruct the
   agent to state, in its reply, what it is about to generate, which model, and
   the estimated cost *before* calling.
2. **Every result is labelled.** A finished call returns
   `Paid call #3 — GPT-Image-2.6`, the prompt it sent, the estimated cost, the
   session total, and the task id. A refused call returns
   `Not sent (no charge)` with the reason.
3. **A button sits beside the input.** The composer dock shows this session's
   counts at a glance — `This session: 3 images · 1 video · 2.20 CNY` — and
   opens a dialog listing every paid attempt, newest first: its status
   (generating / done / failed / refused), image or video, model, the estimated
   amount, the prompt that was sent, the task id, and a **preview thumbnail** of
   each saved result. Images open full size in a new tab; videos play in place.
   The count reads `No generation calls yet` until the first paid call.

`scapi_models` (free) returns the same log on demand, so the agent can show the
user a spend summary at any point without touching the API.

Refusals are logged too, at zero cost — a call the spend cap blocked is still
something the user should be able to see.

## When generation fails

Failure is handled by where it happens, because the right response differs:

| Where it failed | What happens | Money | Status shown |
|---|---|---|---|
| Budget cap | Never sent; the reason and a next step are returned | not charged | `refused` |
| Bad parameters (unknown model, local path, out-of-range duration) | Never sent | not charged | `refused` |
| Missing key | Never sent | not charged | refusal with setup steps |
| Submit rejected or network error | Request never became a task | **refunded**; the attempt is logged as failed and **not counted** | `failed` |
| Task reports failure (`status: 3`) | The provider's own message is passed through | charged (the provider did the work) | `failed` |
| Task reports success but returns no result | Treated as a failure | charged; check the console | `failed` |
| Task succeeds but every download fails | Treated as a failure, with the expiring URLs kept in the message | charged | `failed` |
| Polling interrupted (network blip, cancellation) | **Not** treated as failure: the task may still be running | charged | still `generating`, retry with `scapi_task` |
| `wait` timeout | Not a failure | charged | still `generating`, retry with `scapi_task` |

Two deliberate rules:

- **A refund rolls back the counters**, not just the money. A call that never
  reached the API must not make the dock claim an image that does not exist.
- **Settling is matched by task id**, so two calls in flight at once cannot
  overwrite each other's outcome.

The dialog shows the reason for a failed or refused call inline, and offers no
empty thumbnail for a call that produced nothing.

## Spend control

A paid call cannot ask for confirmation, so the plugin enforces a ceiling
itself and refuses before the request leaves the process:

| Setting | Default | Meaning |
|---|---|---|
| `budgetPerCallCny` | 3 | Refuse a single call estimated above this. |
| `budgetPerSessionCny` | 30 | Refuse a call that would take the session past this. |
| `maxVideoDuration` | 10 | Refuse a video longer than this, in seconds. |
| `allowVideo` | true | Set false to leave only image generation. |

A refusal is returned as text with a concrete next step, not as an error, so
the agent can shorten the clip or ask you to raise the limit. All four values
are ordinary config and can be changed at any time, including from the settings
card.

At the defaults, one image costs 0.10 CNY and a 10-second video costs 2.00 CNY.

## Results

SCAPI returns **signed URLs that expire**. The plugin downloads a finished
result immediately and reports a local path; treat the remote URL as temporary.

Files land in `<workspace>/scapi/<model>/`. When a task is submitted without
`wait`, the remote URL is not fetched until you call `scapi_task` with
`wait: true`.

## Limits worth knowing

- **Reference images must be public http(s) URLs.** A local path cannot be
  sent, because the API fetches the image itself; the plugin rejects such a
  path before spending anything. To feed a generated image into a video, pass
  the URL that a previous call returned while it is still valid.
- **Parameter names differ per model** and the plugin adapts them, so request
  ratios as `16:9` and resolutions as `720p`. If a model has no such knob, the
  result says it was not sent rather than pretending otherwise. GPT-Image-2.6,
  for example, has one fixed output size.
- **Some models are marked maintenance** in `scapi_models`; they remain
  callable but may fail on the provider side.
- **This plugin cannot show your balance.** SCAPI publishes no balance or
  credit-query endpoint; check the console at
  <https://api.scapi.net/user/key>. `scapi_models` reports what this session
  has committed instead.
