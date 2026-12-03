# DSH plugins

A collection of plugins for [DSH](https://github.com/deepseek-ai/deepseek-harness).

Each plugin lives in its own directory and is independently installable — the
repository root is a workspace, not a package.

| Plugin | What it does |
| --- | --- |
| [dsh-scapi-media](dsh-scapi-media/) | Generate images and short videos through SCAPI, with a spend cap and a call log with previews beside the composer. |

## Install one

```sh
dsh plugin --profile <profile> add ./dsh-scapi-media
```

Or straight from this repository, pointing at the subdirectory:

```sh
dsh plugin --profile <profile> add https://github.com/ixww/dsh-plugins/tree/main/dsh-scapi-media
```

## License

MIT, per plugin.
