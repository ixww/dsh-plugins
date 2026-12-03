# 发布到插件市场

这份文档说明如何把 `dsh-scapi-media` 发布到 DSH 插件市场。
**市场不是提交到这个目录的**，而走一个独立的收录仓库。

## 目录结构（已完成）

```
D:\DSH-plugin\                     ← 你的多插件工作区
├─ README.md                       ← 仓库说明，列出所有插件
├─ .gitignore
└─ dsh-scapi-media\                ← 本插件，可独立安装
   ├─ package.json
   ├─ cordis.patch.yml
   ├─ index.js  client.js
   ├─ src/  locale/  docs/  test/
   ├─ assets/icon-180.png          ← 市场卡片图标（位图，180px）
   ├─ screenshots.json             ← 截图声明（目前为空）
   ├─ market-entry.yml             ← 待提交给收录仓库的条目
   ├─ LICENSE
   └─ README.md
```

工作区根目录是 workspace，不是 package；每个插件独立发布。

## 关键事实

**市场目录在哪？** 插件清单来自独立仓库
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，
`dshmarket` 只负责展示。所以**要出现在市场里，是去那个仓库提 PR**，不是往
`dshmarket` 提。

**提 PR 只需要一个文件。** 每条插件是 `data/plugins/<owner>__<repo>.yml`，
README 由脚本生成，不要手改。

## 你需要先做的三件事

以下都必须由你完成，我无法代劳（需要你的 GitHub 账号和 npm 凭据）。

### 1. 建 GitHub 仓库并推送

```sh
cd D:\DSH-plugin
git init
git add .
git commit -m "dsh-scapi-media 0.3.0"
git branch -M main
git remote add origin https://github.com/<你的用户名>/dsh-plugins.git
git push -u origin main
```

仓库名我用了 `dsh-plugins`（复数，符合“多插件”的定位）。如果你的仓库名不同，
把下面所有 `<owner>/dsh-plugins` 替换掉即可。

### 2. 替换占位符

包里目前有 3 处 `OWNER` 占位符需要替换成你的 GitHub 用户名：

| 文件 | 占位符 |
|---|---|
| `dsh-scapi-media/package.json` | `repository.url`、`homepage` |
| `dsh-scapi-media/market-entry.yml` | `url`、`name` |
| `README.md`（仓库根） | 安装命令示例 |

一条命令搞定（PowerShell）：

```powershell
Get-ChildItem -Path D:\DSH-plugin -Recurse -Include *.json,*.yml,*.md |
  Where-Object { $_.FullName -notmatch 'node_modules' } |
  ForEach-Object {
    $c = Get-Content -LiteralPath $_.FullName -Raw
    if ($c -match 'OWNER|REPLACE_WITH_OWNER') {
      $c = $c -replace 'REPLACE_WITH_OWNER', '你的用户名' -replace 'OWNER/', '你的用户名/'
      Set-Content -LiteralPath $_.FullName -Value $c -NoNewline -Encoding utf8
      "updated $($_.Name)"
    }
  }
```

**注意**：`description` 里不要出现 `: `（冒号加空格），YAML 会解析失败。
当前条目已避开。

### 3. 给仓库加 topic

在 GitHub 仓库页面 → About 右侧齿轮 → Topics，添加 `dsh-plugin`。
这是硬性要求，CI 会检查。

## 提交收录（核心步骤）

仓库建好**满 1 天**后（CI 自动检查，硬性门槛），在
`awesome-dsh-plugin/awesome-dsh-plugin` 提 PR，添加一个文件：

`data/plugins/<你的用户名>__dsh-plugins--dsh-scapi-media.yml`

内容直接用 `dsh-scapi-media/market-entry.yml`，替换 `OWNER` 后：

```yaml
url: https://github.com/你的用户名/dsh-plugins/tree/main/dsh-scapi-media
name: 你的用户名/dsh-plugins#dsh-scapi-media
category: tools
description:
  en: Generates images and short videos through SCAPI, with a per-call and per-session spend cap and a call log with previews beside the composer.
  zh: 通过 SCAPI 生成图片与短视频，带单次与会话花费上限，并在输入框旁提供带预览的调用记录。
```

文件名要点：`url` 指到子目录，所以用双下划线加路径形式
`owner__repo--packages-subname.yml`。这里路径只有一层，即
`<owner>__dsh-plugins--dsh-scapi-media.yml`。

**目录里不要写注释**——YAML 里的一切都是数据。

### 分类选择说明

我选了 `tools`（工具与能力）。理由：这个插件的主体是 5 个 agent 可调用的工具。
虽然它有 UI，但界面只是配套的调用记录与配置，不是 UI 增强类插件。

如果维护者认为 `vision`（视觉与多模态）更合适，他们会直接改，不会打回。

## CI 会检查什么

| 检查项 | 当前状态 |
|---|---|
| `dsh.bundle` 已声明 | ✅ `{"patch": "./cordis.patch.yml"}` |
| 不是只有 `dsh.client` | ✅ 两者都有 |
| 仓库年龄 ≥ 1 天 | ⏳ 建仓后等一天 |
| 文件名与 url 推导一致 | ⏳ 你建仓后确定 |
| `description.en` 非空单行 | ✅ |
| `category` 合法 | ✅ `tools` |
| `icon` 是 GitHub 位图 | ⚠️ 见下 |

**图标的坑**：`icon:` 必须是 **GitHub 托管的位图**（png/jpg/jpeg/webp），
SVG 会被拒。我已经生成了 `assets/icon-180.png`（180×180），提交条目时加一行：

```yaml
icon: https://raw.githubusercontent.com/你的用户名/dsh-plugins/main/dsh-scapi-media/assets/icon-180.png
```

## 发布到 npm（可选但推荐）

收录**不要求**发 npm，但发了有两个好处：市场能显示下载量，且预构建安装
跳过 `allowBuilds` 构建授权步骤。

本插件**零运行时依赖、无构建步骤**，可以直接发：

```sh
cd D:\DSH-plugin\dsh-scapi-media
npm pack --dry-run     # 先检查内容（我已验证：28 个文件，60KB）
npm publish --access public
```

### npm 发布的两个真实坑

这些是收录文档里明确记录的，不是我编的：

**1. `npm publish` 返回成功不代表能装。** 包名是新的时，有时只留下一个
`0.0.0-stage` 占位包，有时版本登记了但 tarball 几分钟内 404。判断标准看产物：

```sh
curl https://registry.npmjs.org/dsh-scapi-media
```

确认 `dist-tags.latest` 等于你的版本，**并且** `dist.tarball` 能下载。

**2. 国内镜像可能长期缓存占位包。** `registry.npmmirror.com` 可能一直报
`latest = 0.0.0-stage`。让它重新抓取：

```sh
curl -X PUT https://registry.npmmirror.com/dsh-scapi-media/sync
```

然后在干净 profile 里真装一遍验证：

```sh
dsh plugin --profile test-scapi add dsh-scapi-media
```

## 截图（可选，推荐）

市场详情页会展示 1-8 张截图。声明方式是在 `screenshots.json` 里列相对路径
（文件已在插件根，目前是空数组）。拍到图后放 `assets/` 并填进去：

```json
["assets/screenshot-1.png", "assets/screenshot-2.png"]
```

推自己仓库即可生效，不用再提 PR。没填的话市场会从 README 自动抽取。

## 关于 `private` 字段

我已从 `package.json` 移除 `"private": true`。这是发 npm 的前提，
但**不影响本地 link 安装**——你现在装的仍然是本地目录。

如果只想私下使用、不打算公开，可以加回去，那样就发布不了，也不影响市场之外的用法。

## 版本策略

当前 `0.3.0`。市场会按 npm 版本或 GitHub commit 检测更新，所以：

- 改动后记得改 `version`
- 发 npm 才能被检测到版本更新
- 没有 npm 的话，市场比对 GitHub HEAD commit

## 检查清单

发布前逐项过：

- [ ] 建好 GitHub 仓库并推送
- [ ] 3 处 `OWNER` 占位符已替换
- [ ] 仓库加了 `dsh-plugin` topic
- [ ] 仓库满 1 天
- [ ] 干净环境装一次：`dsh plugin --profile test add <你的仓库地址>`
- [ ] （可选）发 npm，并确认 `dist-tags.latest` 正确
- [ ] （可选）加 `icon:` 行指向 icon-180.png
- [ ] 提 PR 到 `awesome-dsh-plugin`，只加一个文件
