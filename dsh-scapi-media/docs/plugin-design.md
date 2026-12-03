# SCAPI 媒体生成插件 — 设计方案

**插件名**：`dsh-scapi-media`（工作名）
**目标**：让 DSH 能调用 [SCAPI](https://api.scapi.net/doc/87) 上的图片 / 视频模型，走通「剧本 → 分镜 → 效果图 → 分镜视频 → 成片素材」这条流水线。
**运行环境**：DSH `0.2.2-rc.5`，Desktop profile（`%USERPROFILE%\.dsh\profiles\desktop`），宿主已在跑 Web GUI。
**文档状态**：设计稿，未安装、未写入 profile。接口事实来自 2026-12-03 抓取的官方文档页。

---

## 1. 结论先行

| 决策项 | 选择 | 理由 |
|---|---|---|
| 插件形态 | DSH **bundle**（Host 插件 + 第二阶段加 Client UI） | 需要注册工具给 agent 用，必须走 Host |
| 能力暴露方式 | **工具（tools）为主**，不加 MCP | 工具是 DSH 原生一等公民，能被 agent 直接调度；MCP 只是配置壳 |
| 模型接入方式 | **数据驱动注册表**（JSON 描述每个模型的端点与参数），不逐模型写代码 | SCAPI 参数命名极不统一，硬编码会失控 |
| 异步任务 | 插件内部维护任务表 + `wait` 工具轮询 `GET /api/async/detail` | SCAPI 全部是异步的，模型只看得到最终 id，必须由插件补齐语义 |
| 密钥 | `ctx.credentials` + `credentialRef('SCAPI_API_KEY')` | DSH 原生凭证服务，不落配置文件明文 |
| 产物落地 | 下载到工作区 `scapi/<项目>/` 并回显 `![...](path)` | SCAPI 的 `result` URL 是**签名过期链接**，必须及时落盘 |
| 审批 | 不依赖审批（本会话已禁用），改用**成本闸门 + 预算台账**在插件内自控 | 每次调用真实扣费，不能让 agent 无感刷钱 |

---

## 2. 为什么是 Host bundle

DSH 里能给 agent 增加能力的稳定扩展点是 `ctx.tools.register()`。工具注册在插件 `apply(ctx)` 内，随插件卸载自动清理：

```js
export const name = 'scapi-media'
export const inject = ['tools', 'credentials', 'web']   // 缺失则不激活，不抛错
export function apply(ctx, config) { /* ctx.tools.register(...) */ }
```

已核实的 `ToolDefinition` 关键字段（来自本机 Installed Service 检查）：

```
name, description, parameters(JSON Schema),
output: { schema, render(args, value) -> ContentBlock[] },
execute(args, exec) -> Promise<unknown>,
isConcurrencySafe?(args), timeoutMs?, deferLoading?
```

> 说明：`ctx.tools.register` / `ctx.effect` / `ctx.credentials.*` 的用法已用本机已装插件 `dsh-cost-meter` 的实际代码交叉核对；`ToolDefinition` 的字段与返回签名取自 `cordis_inspect_query` 的 Host `tools` Service 契约。

---

## 3. 整体架构

```
┌──────────────────────────────────────────────────────────┐
│ Agent（模型）                                             │
│  读剧本 → 拆分镜 → 调 scapi_image → 调 scapi_video → 组装  │
└───────────────┬──────────────────────────────────────────┘
                │ 工具调用（JSON）
┌───────────────▼──────────────────────────────────────────┐
│ Host 插件 dsh-scapi-media                                 │
│                                                           │
│  ┌────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │ 模型注册表  │  │ 参数适配层    │  │ 成本闸门/台账     │  │
│  │ registry   │  │ adapters     │  │ budget           │  │
│  └─────┬──────┘  └──────┬───────┘  └────────┬─────────┘  │
│        └────────┬───────┴───────────────────┘            │
│           ┌─────▼──────────┐   ┌────────────────────┐    │
│           │ HTTP 客户端      │   │ 任务表 + 轮询器      │    │
│           │ SCAPI 调用       │   │ tasks + poller      │    │
│           └─────┬──────────┘   └─────────┬──────────┘    │
│                 │                        │               │
│           ┌─────▼────────────────────────▼──────────┐    │
│           │ 媒体落地：下载到工作区 + 回显             │    │
│           └────────────────────────────────────────┘    │
└───────────────┬──────────────────────────────────────────┘
                │ HTTPS
        https://api.scapi.net/api/async/*
```

---

## 4. 接口事实（已核实）

### 4.1 通用调用约定

- `POST https://api.scapi.net/api/async/<slug>`
- 鉴权二选一：请求头 `Authorization: <KEY>`，或查询参数 `?key=<KEY>`
- 请求体 `Content-Type: application/json`
- **全部异步**：提交后只返回任务 id

提交响应：
```json
{ "code": 200, "msg": "成功",
  "data": { "id": "video_66c8a14c-…", "count": "10" },
  "exec_time": 0.268, "ip": "192.0.2.1" }
```
注意：文档参数表写 `user_ip`，实际 JSON 返回 `ip`；`count` 是计费量（秒/次/张）。

### 4.2 结果轮询

- `GET https://api.scapi.net/api/async/detail?key=<KEY>&id=<task_id>`（该接口免费、不计费）
- `data.status`：**0 初始化 / 1 进行中 / 2 成功 / 3 失败**
- `data.result`：输出 URL 数组，成功前为空
- `data.message`：失败原因
- `data.request`：回显提交参数，可用于还原调用

### 4.3 已核实的模型清单

**图片（12 个）** — 参数命名陷阱已标注：

| 模型 | slug | 尺寸字段 | 比例字段 | 参考图字段 |
|---|---|---|---|---|
| NanoBanana | `image_nanoBanana` | `imageSize`(1K) | `aspectRatio` | `urls` 数组 |
| NanoBanana_pro | `image_nanoBanana_pro` | `size`(1K/2K/4K) | `aspectRatio` | `urls` 数组 |
| Nano Banana 2 | `image_nanoBanana2` | `size`(1K/2K/4K) | `aspectRatio` | `urls` 数组 |
| NanoBanana-2-Lite | `image_nanoBanana2Lite` | `size`(1K) | `aspectRatio` | `urls` 数组 |
| Nano Banana 2.1 | `NanoBanana2.1` ⚠️大小写+点 | `imageSize`(1K/2K/4K) | `aspectRatio` | `urls` **逗号字符串** |
| GPT-Image-2.6 Flare | `image_gpt_2.6_flare` | `resolution` | `size`(=比例!) | `urls` 数组 |
| GPT-Image-2.6 Sunburst | `image_gpt_2.6_sunburst` | `resolution` | `size`(=比例!) | `urls` 数组 |
| GPT-Image-2.6 | `image_gpt_2.6` | — | `aspectRatio`=`1024*1024` 等 | `urls` 逗号字符串 |
| GPT-Image-2 | `image_gpt` | `resolution` | `size`(=比例!) | `urls` 数组 |
| Seedream 5.5 / 5.0 Pro | `image_seedream_5.5` / `image_seedream_5.0` | `resolution`(1k/2k) | `aspect_ratio` | `images` 数组 |
| Muse Image | `image_muse` | 无 | `aspect_ratio` | `images` 数组 |

> GPT-Image-2.6 Flare 的 slug 是 `image_gpt_2.6_flare`，即你给的原始文档链接 `/doc/87`。

**视频（10 个）** — 比例字段三种写法 (`aspect_ratio` / `aspectRatio` / `ratio`)：

| 模型 | slug | 时长 | 分辨率 | 备注 |
|---|---|---|---|---|
| Seedance 2.5 | `video_seedance2.5` | 5–30 整数 | 480p/720p | `aspect_ratio` |
| Seedance 2.5 Flash | `video_seedance2.5_flash` | 5–30 | 480p/720p | `aspectRatio` |
| Kling 4.0 Flash | `video_keling_4.0_flash` | 5–11 | 720p | `audio` 是字符串 `"true"` |
| Kling 4.0 | `video_keling_4.0` | 5 | 720p | 支持 `first_frame`/`last_frame` |
| Wan3.0 | `video_wan_3.0` | 4–30 **字符串** | — | 最多 10 图 / 5 视频 / 5 音频 |
| Veo 3.1Fast | `video_veo_3.1_flash` | 4/6/8 **字符串** | 720p/1080p | 按次计费 |
| Gemini Omni 1.2 Flash | `video_omni_flash_1.2` | 1–15 | `720`/`1080`（无 p） | 比例用 `ratio`=`1`/`2`；参考图字段叫 `media` |
| MAGI-2 | `video_magi` | 4–30 | 480p/720p/1080p | ⚠️ 官方标注维护中 |
| Video_Upscaling | `video_processing` | — | 输出 1080p | 只有 `video_url` |
| Digital_Humans | `video_digital_humans` | — | — | `videoName` + `audioUrl` + `videoUrl`(≥10s) |

**单价参考**（元）：图片 0.08–0.3/张；视频 0.1–0.6/秒，Veo 按次 0.2/条，超分 0.1/秒，对口型 0.02/秒。

> 完整参数表（含每个字段的 allowed values、默认值）落在 `docs/model-registry.draft.json`——共 22 个模型（12 图 / 10 视频），已通过 JSON 校验，就是插件运行时读的那份数据。

---

## 5. 模型注册表：把 22 个不统一接口压成 1 套参数

核心思路：**对 agent 只暴露统一参数，由适配层翻译成各模型的原始字段。**

统一入参（`scapi_image` / `scapi_video`）：

```
prompt            string   必填
model             string   模型 id（见 scapi_models）
ratio             string   "1:1" | "16:9" | "9:16" | "4:3" | "3:4" | "21:9" | "auto"
resolution        string   "1K" | "2K" | "4K" | "480p" | "720p" | "1080p"
ref_images        string[] 公网可访问的参考图 URL
duration          number   视频秒数
first_frame       string   URL
last_frame        string   URL
output_format     string   "png" | "jpeg" | "webp"
```

注册表条目结构：

```jsonc
{
  "id": "nanoBanana2",
  "label": "Nano Banana 2",
  "kind": "image",
  "catalogDoc": 65,
  "slug": "image_nanoBanana2",
  "fields": {
    "ratio":      { "as": "aspectRatio", "map": { "1:1": "1:1", "auto": "auto" } },
    "resolution": { "as": "size", "map": { "1K": "1K", "2K": "2K", "4K": "4K" } },
    "refImages":  { "as": "urls", "shape": "array" }
  },
  "limits": { "resolution": ["1K","2K","4K"], "ratio": ["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","1:8","4:1","8:1"] },
  "price": { "amount": 0.1, "billing": "per-image" }
}
```

`shape` 支持 `array` / `csv`（逗号拼接） / `scalar`，一次性吃掉 `urls: [...]` vs `urls: "a,b"` 的差异；`map` 吃掉 `size` 既可能是分辨率又可能是比例的歧义。

**好处**：新增模型 = 往 JSON 加一条 + 重启，不改代码。SCAPI 上架新模型时用户自己能补。

---

## 6. 凭证与注册引导

### 6.1 密钥读取

```js
import { credentialRef } from '@deepseek-ai/dsh-credentials'
const ref = credentialRef('SCAPI_API_KEY')
const hit = await ctx.credentials.resolve(ref)   // 每次操作前重新解析，不缓存
```

- 允许环境变量兜底（`SCAPI_API_KEY`），符合 `credentials` 服务「provider 存储优先、环境变量次之」的语义。
- 密钥**永不**写入工具输出、错误信息、日志。
- 未配置时**不抛堆栈**，返回结构化指引（见 6.2）。

### 6.2 未配置密钥时的引导文案

这是插件给新用户的第一个界面，必须一次说清「注册 → 拿 key → 充值 → 填入」四步。注册链接用你的邀请链接：

```text
尚未配置 SCAPI 密钥。三步即可开始：

1. 注册账号（含邀请码，可领额外点数）
   https://api.scapi.net/user/register?cps=rVxVWs26

2. 登录后到「密钥管理」复制 API Key
   https://api.scapi.net/user/key

3. 在下方填入密钥（会存进 DSH 凭证库，不写入任何配置文件）
   → 设置 → 凭证 → SCAPI_API_KEY

注意：生成图片/视频按次计费，需先在控制台充值
      https://api.scapi.net/vip/
```

注册页已确认存在 `cps` 邀请码参数（页面文案：「Enter an invitation code to earn bonus credits」），所以把 `?cps=rVxVWs26` 拼进链接是有效的。

### 6.3 `scapi_setup` — 一键引导工具

agent 判断用户没配密钥时调它，返回上面的四步文案 + 当前状态（已配 / 未配、掩码预览）。

```
输入：{}（无参数）
输出：{ configured: boolean, masked?: string, steps: [...] }
```

这样用户问「怎么开始」时，agent 不用现编，直接给准确链接。

---

## 7. 工具面设计

### 7.1 `scapi_models` — 列模型与价格

```
输入：{ "kind": "image" | "video" | "all" }
输出：每个模型的 id / 名称 / 能力 / 单价 / 必填提示 + 本会话预算用量
```
价值：agent 自己就能知道「该用哪个模型」，不需要把 22 个模型写进 system prompt。

### 7.2 `scapi_image` — 生成图片

```
输入：{ prompt, model?, ratio?, resolution?, ref_images?, output_format?, count? }
输出：{ task_id, status, images: [{path, url, width?, height?}], cost }
```
默认 `model` 取 config 的 `defaultImageModel` = **`gpt_2.6`**（doc/89 GPT-Image-2.6，0.1 元/次）。

> 💰 **付费接口**。每次成功提交真实扣费，开发与自测中禁止调用。

### 7.3 `scapi_video` — 生成视频

```
输入：{ prompt, model?, ratio?, resolution?, duration?, ref_images?, first_frame?, last_frame? }
输出：{ task_id, status, videos: [{path, url, seconds}], cost }
```
默认 `defaultVideoModel` = **`omni_flash_1.2`**（doc/90 Gemini Omni 1.2 Flash，0.2 元/秒）。

> 💰 **付费接口**（按秒计费）。开发与自测中禁止调用。

### 7.3.1 两个默认模型的适配细节（必须写对，否则 100% 报错）

这两个模型恰好是全表里参数最不规整的，适配层要专门覆盖：

**`gpt_2.6`（图片）**
- `aspectRatio` 收的是**像素串**不是比值：传 `1024*1024`，不是 `1:1`。适配层查 `ratioPixels` 表转换，15 种比例都有对应像素。
- **没有 `resolution` 参数**，全模型只有 1K。工具 schema 里仍保留 `resolution` 入参，但该模型下传了会被忽略并提示（不能静默吞掉，否则用户以为拿到 4K）。
- `urls` 是**逗号拼接字符串**，不是数组。`shape: "csv"` 负责拼接；单图时就是那一个 URL，不要塞成 `["a"]`。

**`omni_flash_1.2`（视频）**
- 比例字段叫 `ratio`，值是数字字符串：`"1"` = 16:9，`"2"` = 9:16。**只有这两种比例**。
- 分辨率是 `"720"` / `"1080"`，**没有 `p` 后缀**，默认 `1080`。适配层用 `map` 从 `720p`/`1080p` 转换。
- `duration` 是**字符串**，范围 1–15，默认 `10`。
- 参考图字段叫 **`media`**，不是 `images`。
- 官方能力包含**图生视频**，所以分镜流水线里可以把上一步生成的图片 URL 直接放进 `media`。

> 这两条也解释了一个设计约束：统一入参必须允许「模型不支持某参数」的情况，适配层要把它变成**显式提示**而不是静默丢弃。

### 7.4 `scapi_task` — 查询 / 等待任务

```
输入：{ task_id, wait?: boolean, timeout_seconds? }
输出：{ status, progress, results: [...], message }
```
`wait: true` 时插件内部轮询（默认间隔 5s、上限 600s），返回前把产物下载到工作区。这是「提交后先干活、稍后收割」的关键——视频动辄 1–3 分钟，不能让模型卡死在一个工具调用里。

### 7.5 `scapi_storyboard` — 分镜表（**本版不做，暂缓**）

原设计中用来读写 `scapi/<project>/storyboard.json` 并批量渲染分镜。用户已明确「先跑通工具」，所以：

- 本版**不实现**
- 分镜编排改由 agent 自己在对话里完成（先出图，再拿图的 URL 喂给 `scapi_video`）
- 契约先留在这里，等用户提出再做

```
输入：{ action: "init" | "add_shot" | "list" | "render" , project?, shot? }
输出：分镜表路径 + 结构化分镜
```

### 7.6 本版工具清单

| 工具 | 作用 | 是否付费 |
|---|---|---|
| `scapi_setup` | 注册引导 + 密钥状态 | 免费 |
| `scapi_models` | 列 22 个模型与单价 + 本会话预算用量 | 免费 |
| `scapi_image` | 生成图片（默认 `gpt_2.6`） | **付费** |
| `scapi_video` | 生成视频（默认 `omni_flash_1.2`） | **付费** |
| `scapi_task` | 查任务 / 等待完成 / 下载产物 | 免费（detail 接口免费） |

### 7.7 工具注册骨架

```js
export function apply(ctx, config) {
  const registry = loadRegistry()
  const tasks = new Map()
  const api = makeScapiClient(ctx, config)     // 内部持有 credentialRef 解析

  ctx.effect(() => ctx.tools.register(setupTool(ctx, config)),         'scapi: setup')
  ctx.effect(() => ctx.tools.register(modelsTool(registry, api)),      'scapi: models')
  ctx.effect(() => ctx.tools.register(imageTool(api, tasks, config)),  'scapi: image')
  ctx.effect(() => ctx.tools.register(videoTool(api, tasks, config)),  'scapi: video')
  ctx.effect(() => ctx.tools.register(taskTool(api, tasks, config)),   'scapi: task')
}
```

---

## 8. 成本闸门

本会话审批已关闭，agent 可以不经确认就花钱。插件必须自己兜底。

**所有金额都由用户自己填**，插件只提供默认值和校验：

| 配置 | 默认 | 作用 |
|---|---|---|
| `budgetPerCallCny` | `3` | 单次调用预估超此值 → 直接拒绝并说明金额 |
| `budgetPerSessionCny` | `30` | 会话累计超限 → 拒绝，需用户改配置 |
| `maxVideoDuration` | `10` | 防手滑提交超长视频 |
| `allowVideo` | `true` | 关掉即只留图片 |

这三条金额都是普通数字配置，用户改 `cordis.patch.yml` 就行，插件不做任何隐藏换算。

预估公式：图片 = `单次价 × count`；视频 = `每秒价 × duration`；按次计费（如 Veo、GPT-Image 系）直接取单次价。台账写在插件自己的存储里，键为 session id。

> 以默认模型算：图片 `gpt_2.6` = 0.1 元/次；视频 `omni_flash_1.2` = 0.2 元/秒。10 秒一条 = 2.0 元，正好贴着单次上限，所以 `maxVideoDuration` 定 10 而不是 8——8 秒会卡掉官方默认值，反而处处要改配置。

被拒绝时返回结构化提示（不是异常）：`本次预估 4.8 元，超过单次上限 3 元；把 duration 降到 5 秒或改配置 budgetPerCallCny`。

### 8.1 余额 / 点数查询：**无法实现，已放弃**

我查了 SCAPI 全部公开文档（Result Inquiry、Video、Image、Audio、Other 全部类目），**没有任何查询账户余额或剩余点数的接口**。文档里只有按次计费的单价说明，没有余额读取端点。

因此这个功能**不做**。替代方案：

- `scapi_models` 会返回每个模型的单价，agent 可以自己估算花钱速度
- 预算台账记录本会话已花金额，`scapi_models` 一并返回「本会话已用 / 上限」
- 用户要看真实余额，只能登录控制台 https://api.scapi.net/user/key

> 如果以后 SCAPI 开放了余额接口，加一个 `scapi_balance` 工具即可，注册表里预留了 `api.balancePath` 字段（当前为 `null`）。

---

## 9. 产物落地与回显

`data.result` 里的 URL 带 `expires=` 和 `signature=`，**过期即失效**。所以：

1. 轮询到 `status === 2` 后立刻 `GET` 下载
2. 存到 `<工作区>/scapi/<project>/shots/<index>.<ext>`
3. 工具输出里给**本地相对路径** + 原始 URL（备注会过期）
4. 用 Markdown 图片语法回显：`![分镜 01 效果图](scapi/demo-30s/shots/01.png)`

这样它们在会话里可回看、可被后续工具读取，也经得起会话重开。

可选：若下载体积大（视频），只保留本地路径不内联，避免撑爆上下文。

---

## 10. Config schema

```yaml
- insert:
    - id: scapi-media
      name: '@local/dsh-scapi-media'
      config:
        defaultImageModel: gpt_2.6        # doc/89 GPT-Image-2.6
        defaultVideoModel: omni_flash_1.2 # doc/90 Gemini Omni 1.2 Flash
        outputDir: scapi                 # 相对会话工作区
        pollIntervalSeconds: 5
        pollTimeoutSeconds: 600
        downloadResults: true
        # 以下三个金额由用户按需填写，默认值仅为开箱可用
        budgetPerCallCny: 3
        budgetPerSessionCny: 30
        maxVideoDuration: 10
        allowVideo: true
```

所有可调项进 `Config`，用户改 `cordis.patch.yml` 即可，且 patch 层在升级后保留。金额没有硬编码上限，填多少用多少。

---

## 11. 第二阶段：Client UI（可选）

用途：分镜表可视化 + 素材墙。**不是第一版必需**。

- Slot：`conversation.chat.node` 注册一个 `scapi-storyboard` 行类型，渲染分镜网格（图 + 状态 + 重生成按钮）
- 或 `settings` 页加一块「SCAPI」配置区（密钥状态、预算用量、模型开关）
- 必须用 `--dsw-alias-*` 主题 token，不写死颜色；控件自己写，不 require Harness Client 包
- 需要 `dsh.client` 清单 + 客户端 bundle

第一版先不做：Host 工具跑通、能给用户看到图片和视频，就已经满足「生成分镜、效果图、按剧本出视频」。

---

## 12. 文件清单（实施时）

```
D:\DSH-plugin\
├─ package.json                      # name/version/type/exports/dsh.bundle/files/icon
├─ cordis.patch.yml                  # insert scapi-media 行
├─ index.js                          # apply(ctx, config)，注册工具
├─ src\
│  ├─ registry.js                    # 加载 + 校验模型注册表
│  ├─ registry.json                  # 22 个模型的参数映射（数据）
│  ├─ client.js                      # HTTP：submit / detail / download
│  ├─ adapters.js                    # 统一参数 → 各模型原始字段
│  ├─ tasks.js                       # 任务表 + 轮询
│  ├─ budget.js                      # 成本闸门 + 台账
│  ├─ media.js                       # 下载落地 + 路径管理
│  └─ tools\
│     ├─ setup.js                    # 未配密钥时的注册引导
│     ├─ models.js  image.js  video.js  task.js
├─ locale\en.json  locale\zh.json    # meta.title / meta.description / meta.detail
├─ docs\DETAIL.md                    # 插件详情页（功能、用法、限制）
├─ icon.svg
└─ README.md
```

第一版**不做**：`storyboard.js`、`docs/preview.svg`、Client UI。先跑通工具。

---

## 13. 风险与取舍

| 风险 | 处理 |
|---|---|
| **花钱不可逆** | 成本闸门 + 预算台账 + 默认低时长；提交前打印预估 |
| **开发阶段不能测真接口** | 接口全部付费。**禁止在开发/自测中真实调用**。验证方式：单元测试打桩 + 只读文档核对；真机验证交给用户手动触发一次 |
| **签名 URL 过期** | 一拿到 `status=2` 立即下载；不缓存 URL 当长期引用 |
| 22 个模型参数各异、文档本身有错 | 注册表 + `shape`/`map`；已知文档 bug（`user_ip` vs `ip`、Kling 页示例贴错端点、Muse 示例贴成视频接口）以 **Endpoint 行**为准 |
| 部分模型「维护中」 | MAGI-2 / NanoBanana-2-Lite / Video_Upscaling 标 `maintenance: true`，`scapi_models` 里警示，仍可调但提示可能失败 |
| 长任务占住工具调用 | `scapi_video` 默认**不阻塞**，返回 task_id；用 `scapi_task wait:true` 收割 |
| 图片处理链路（本地图 → 公网 URL） | SCAPI 要求 `urls` 是公网可访问地址。本地生成的图**不能直接当参考图**。方案：优先用 SCAPI 返回的远程 URL 作 `first_frame`；若确实需要本地图，需用户提供图床/对象存储，插件留 `uploadImage` 钩子（第二期） |
| 会话重开后任务丢失 | 任务表持久化到工作区 `scapi/.tasks.json`，重启后可续查 |

> ⚠️ 最后一条是真实限制：**图生视频的输入图必须公网可达**。因为 SCAPI 返回的图片 URL 本身就在公网（且有时效），同一次生成流水线内可以直接把上一步的 URL 传给下一步，不受影响。但用户本地已有的图必须先上传到某个公网地址。

---

## 14. 实施计划

| 阶段 | 内容 | 验收 |
|---|---|---|
| P0 | bundle 骨架 + `scapi_setup` + `scapi_models` + `scapi_image`（接 `gpt_2.6`）+ 成本闸门 + 下载落地 | 打桩测试通过；用户手动跑 1 次真实出图 |
| P1 | 接入 `omni_flash_1.2` 视频 + `scapi_task` + 注册表补全其余 21 个模型 | 文生视频、图生视频各人工跑通一次 |
| P2（暂缓） | `scapi_storyboard` 分镜表 | 用户提出后再做 |
| P3（暂缓） | Client UI | 用户提出后再做 |

**本版只做 P0 + P1**，按用户要求「先跑通工具就行」。

### 14.1 开发期不自测付费接口

这是硬约束。具体做法：

1. 所有 HTTP 调用收敛到 `src/client.js` 一个模块，测试时注入假 fetch
2. 用文档里的**真实响应样例**（如 `{"code":200,"data":{"id":"image_4d39..."}}`）做夹具
3. 适配层（params → body）纯函数，用断言表对照文档逐项验证
4. 轮询逻辑用假时钟推进，验证 0→1→2 状态机
5. 真实调用只由用户手动触发

> 之前已经有 7 次真实调用（含本轮之前的探索），后续不再产生任何非必要调用。

---

## 15. 已确认的选项

用户已确认（本会话）：

| 项 | 决定 |
|---|---|
| 默认图片模型 | `gpt_2.6` — [doc/89](https://api.scapi.net/doc/89)，0.1 元/次 |
| 默认视频模型 | `omni_flash_1.2` — [doc/90](https://api.scapi.net/doc/90)，0.2 元/秒 |
| 产物目录 | `<工作区>/scapi/<项目>/`，✅ 已确认 |
| 预算金额 | 用户可自行填写；默认 `budgetPerSessionCny` = **30 元** |
| 范围 | **只跑通工具**，不做 Web UI、不做分镜自动化 |
| 注册引导 | 用邀请链接 `https://api.scapi.net/user/register?cps=rVxVWs26` |
| 余额查询 | ❌ 已放弃，SCAPI 无此接口（见 8.1） |
| 测试 | ❌ 不测真实付费接口 |

金额配置默认值（全部可由用户改）：

| 配置 | 默认 |
|---|---|
| `budgetPerCallCny` | 3 元 |
| `budgetPerSessionCny` | 30 元 |
| `maxVideoDuration` | 10 秒 |

按默认模型的实际成本：

| 场景 | 成本 | 是否放行 |
|---|---|---|
| 1 张图 | 0.10 元 | ✅ |
| 5 秒视频 | 1.00 元 | ✅ |
| 10 秒视频 | 2.00 元 | ✅ |
| 15 秒视频 | 3.00 元 | 超 `maxVideoDuration`，需先调高 |

