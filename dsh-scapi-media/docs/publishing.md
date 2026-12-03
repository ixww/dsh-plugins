# 发布到插件市场

这份文档记录 `dsh-scapi-media` 的发布状态，以及后续更新时要做什么。

## 当前状态

| 项目 | 状态 |
|---|---|
| 插件仓库 | ✅ [github.com/ixww/dsh-plugins](https://github.com/ixww/dsh-plugins)（public） |
| 插件位置 | ✅ 仓库的 `dsh-scapi-media/` 子目录 |
| topic | ✅ `dsh-plugin`、`dsh` |
| 位图图标 | ✅ `assets/icon-180.png`（180×180 PNG） |
| 从 git 全新克隆 + 48 项测试 | ✅ 通过 |
| 提交到市场目录的 PR | ✅ [#20719](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20719) |
| npm 发布 | ⏳ 未做（可选；不影响收录） |

## 市场的机制

**市场不是提交到 `dshmarket` 的。** `dshmarket` 只是展示端，清单来自独立仓库
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。
每个插件是 `data/plugins/<slug>.yml` 一个文件，README 由脚本生成。

monorepo 子目录的 slug 规则是 `<owner>__<repo>--<subdir>`，本插件对应
`ixww__dsh-plugins--dsh-scapi-media.yml`。

## 目录结构

```
D:\DSH-plugin\                    ← 你的多插件工作区（git 仓库根）
├─ README.md
├─ .gitignore
└─ dsh-scapi-media\               ← 本插件，可独立安装
   ├─ package.json  index.js  client.js  cordis.patch.yml
   ├─ src/  locale/  docs/  test/  assets/
   ├─ ixww__dsh-plugins--dsh-scapi-media.yml   ← 提交给目录的条目
   └─ README.md
```

## 已完成的步骤

1. 创建 public 仓库 `ixww/dsh-plugins` 并推送全部代码
2. 加 topic `dsh-plugin`、`dsh`
3. 用目录仓库脚本验证条目：`node scripts/generate-readme.mjs --check` 通过（14435 条）
4. fork 目录仓库、建分支 `add-dsh-scapi-media`、提交条目 + 重新生成的 README
5. 提 PR #20719

## 网络环境的处理

这台机器只有 `ssh.github.com:443` 和本地代理 `127.0.0.1:9981` 可达，
`github.com` 与 `api.github.com` 的 443 直连都超时。所以：

- git remote 用 `git@ssh.github.com:ixww/dsh-plugins.git`（SSH over 443）
- 所有 GitHub API 命令都带 `HTTPS_PROXY=http://127.0.0.1:9981`
- `gh` CLI 是便携版，放在 `.tools/`，已加入 `.gitignore`，不会提交

## CI 通过后

维护者会读源码，核对描述是否属实、分类是否贴切。可能需要等 1-2 天。
如果被要求修改（PR 上会评论 `held: author`），只改自己那一条 YAML，
推到同一分支并留一条评论。

## 之后的更新流程

```sh
# 1. 改代码，改 package.json 里的 version
# 2. 跑测试
cd D:\DSH-plugin\dsh-scapi-media
node test/run.mjs && node test/apply.mjs && node test/tools.mjs

# 3. 提交并推送
cd D:\DSH-plugin
git add -A && git commit -m "..." && git push
```

市场按 npm 版本或 GitHub HEAD commit 检测更新。

## （可选）发 npm

收录不要求发 npm，但发了能显示下载量、省掉构建授权步骤。
本插件零运行时依赖、无构建步骤：

```sh
cd D:\DSH-plugin\dsh-scapi-media
npm publish --access public
```

npm 有两个坑：

- `npm publish` 打印成功 ≠ 能装。新包名可能只留 `0.0.0-stage` 占位，
  或 tarball 几分钟内 404。要查 `registry.npmjs.org/dsh-scapi-media` 的
  `dist-tags.latest` 和 `dist.tarball`。
- 国内镜像可能长期缓存占位包。用
  `curl -X PUT https://registry.npmmirror.com/dsh-scapi-media/sync` 刷新，
  再在干净 profile 里真装一遍。

## 截图（可选）

`screenshots.json` 目前是空数组。拍到图后放 `assets/` 并填相对路径：

```json
["assets/screenshot-1.png", "assets/screenshot-2.png"]
```

推自己仓库即可生效，不用再提 PR。
