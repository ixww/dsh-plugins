# dsh-scapi-media

Generate images and short videos through [SCAPI](https://api.scapi.net) from
DSH, without letting an agent quietly drain the account.

- **A spend cap on every paid call.** A per-call limit, a per-session limit, and
  a video-length limit; a call estimated above them is refused *before* the
  request is sent, with a hint on how to proceed.
- **You can see what it did.** A button beside the composer shows this session's
  counts and opens a dialog with every call's status and a preview of the
  result. The agent is also instructed to say what it is about to generate and
  what it will cost, before generating it.
- **The key is never in a file.** It lives in the DSH credential store under
  `SCAPI_API_KEY`, entered by you, and is re-read per call.

## Install

```sh
dsh plugin --profile <profile> add <path-or-git-url-to-this-directory>
```

Then restart DSH. The plugin appears under **Settings → Plugins**.

## First run

Ask the agent to run `scapi_setup`, or follow these steps:

1. Create an account: <https://api.scapi.net/user/register?cps=rVxVWs26>
2. Copy your key: <https://api.scapi.net/user/key>
3. Store it: **Settings → Plugins → Plugin settings → SCAPI media → Set key**,
   or add `SCAPI_API_KEY` under **Settings → Credentials**
4. Top up: <https://api.scapi.net/vip/>

Generation is billed per call, so step 4 is not optional.

## Tools

| Tool | Cost | Purpose |
|---|---|---|
| `scapi_setup` | free | Registration steps and key status. |
| `scapi_models` | free | Models, prices, this session's spend and call log. |
| `scapi_image` | **billed** | Generate an image (default GPT-Image-2.6, 0.1 CNY/call). |
| `scapi_video` | **billed** | Generate a video (default Gemini Omni 1.2 Flash, 0.2 CNY/s). |
| `scapi_task` | free | Check or wait on a task, and download the result. |

Querying a task is free; only submission bills.

## Configuration

All of these are plain config values, editable in `cordis.patch.yml` or from the
plugin's settings card:

```yaml
- id: scapi-media
  name: dsh-scapi-media
  config:
    defaultImageModel: gpt_2.6
    defaultVideoModel: omni_flash_1.2
    budgetPerCallCny: 3        # refuse a single call estimated above this
    budgetPerSessionCny: 30    # refuse a call that would pass this session total
    maxVideoDuration: 10       # refuse a longer video, in seconds
    allowVideo: true
    outputDir: scapi           # relative to the session workspace
```

## Requirements

- DSH 0.2.x (developed against 0.2.2)
- A SCAPI account with balance
- No build step and no runtime dependencies: the package is plain ESM

## Tests

No test touches the network; every paid endpoint is stubbed.

```sh
node test/run.mjs     # adapters, budget, client, media confinement
node test/apply.mjs   # plugin wiring and tool schemas
node test/tools.mjs   # free tools and refusal paths
```

## Notes and limits

- Reference images must be **public http(s) URLs** — the API fetches them
  itself, so a local path is rejected before anything is charged.
- SCAPI returns signed URLs that expire, so a finished result is downloaded
  immediately into the workspace.
- The plugin cannot show your **balance**: SCAPI publishes no balance endpoint.
  It reports what this session has committed instead.
- See [docs/DETAIL.md](docs/DETAIL.md) for the full behaviour and failure matrix.

## License

MIT
