<p align="center">
  <strong>OpenWorld</strong>
</p>
<p align="center">
  <strong>一句话，生成一个鲜活的 AI 世界。</strong>
</p>

<p align="center">
  <a href="./README_EN.md">English</a> | 中文
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white" alt="Node.js 18+">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Status-Alpha-orange" alt="Alpha">
  <img src="https://img.shields.io/badge/PRs-Welcome-brightgreen.svg" alt="PRs Welcome">
</p>

<p align="center">
  <code>AI Agents</code> · <code>LLM</code> · <code>Procedural Generation</code> · <code>Simulation</code> · <code>Emergent Narrative</code>
</p>

---

说出你的要求，**OpenWorld** 会为你构筑一个完整的虚拟世界。
AI 角色们会在这个世界里自主生活：他们做决策、与场景交互、建立关系、开展对话、记忆并思考，涌现出没人提前写好剧本的故事。
你也可以作为"上帝"随时介入 —— 注入事件、编辑角色记忆或人格，看整个世界因此走向何方；也能自由移动、附身任意角色，亲自走进这个世界，与任意角色展开一场架空对话。

> "北宋汴京的夜市街，有算命的、当铺掌柜、小偷、捕快，还有一个穿越来的现代人"

只需要这一句话，剩下的交给 OpenWorld。

<table>
<tr>
<td align="center" width="50%"><img src="docs/demo-explore.gif" alt="OpenWorld：自由移动/附身角色，探索生成的像素世界" width="420"/><br/><sub>自由移动 · 附身任意角色</sub></td>
<td align="center" width="50%"><img src="docs/demo-living-town.gif" alt="OpenWorld：活小镇每日剧情简报" width="420"/><br/><sub>"活小镇"涌现叙事 · 每日剧情简报</sub></td>
</tr>
</table>

## 特性

### 🗺️ 一句话生成任意规模的世界
不是固定模板拼接，而是"一句话 → LLM 世界/角色设计 → 结构先行的碰撞真值 → 条件化出图 → 完整可玩 bundle"的完整管线。支持任意 N×N 网格世界，**架构上没有硬编码的网格大小上限**（受限于生成时间和本地算力，而非设计本身），多主题、多风格皆可；大世界可整图一次出图、等分切块、无缝拼接，做到"所见即所走"。

### 💰 完整的经济 / 数值 / 任务 / 声望系统
每个角色有独立钱包、独立物品库，可在商铺买卖；生命值与体力两条数值驱动角色的真实需求；NPC 会基于**记忆系统**涌现式地生成委托任务（送物、捎话、打听……），完成有奖励、状态可持久化；有向声望会实际影响 NPC 对你的价格与态度——记得你的人和陌生人反应完全不同；还有确定性规则结算的战斗系统。这套系统让世界不只是"好看"，而是真的可以在里面生存、交易、闯荡。

### 🏘️ "活小镇"级别的社交深度
角色不是各自独立喊话的孤立 NPC：他们有**作息计划**（什么时候在哪、干什么）、**性格特质（Trait）**会影响对话语气和决策倾向、**情绪（Mood）**会随经历聚合并在阈值触发下产生真实后果（比如情绪崩溃）、五级**关系状态机**（陌生人→熟人→朋友/恋人/仇人）会随互动演化并反过来影响价格与冷却时间、角色之间会**传播八卦**、还有一套**导演系统**在背后观察全局关系与情绪，主动编排冲突与和解这样的戏剧性事件——让故事不是随机噪音，而是有张力的涌现叙事。

### 👤 角色可以随时扩张，理论上没有上限
世界不是生成完就定死的。你可以在模拟运行中随时用一句话新增一个角色——系统会自动把这句话扩写成完整人设，结合现有世界观和势力自然融入，自动生成精灵图，重启后依然存在。同样，**角色数量和地图规模都只是运行参数，架构层面没有硬编码上限**，能承载多大的世界完全取决于你愿意花多少生成成本。

### 其他能力
- **自由移动 / 附身任意角色** —— WASD 实时移动 + 点击寻路；单击看人物面板、双击接管、再双击释放；被控角色照常与其余 AI 角色共存模拟
- **上帝模式** —— 广播事件、编辑角色人设/记忆、与角色开展架空对话，观察世界中涌现出哪些有趣的发展
- **时间线系统** —— 同一个世界也可孕育多个不同时间线
- **中英双语** —— 双语支持

<br>

> 🚧 项目当前处于 Alpha 阶段，核心可用，持续优化中

完整 Phase 路线图、每个 Phase 的规格与验收出口见 [`PHASES.md`](./PHASES.md)；工程纪律见 [`CLAUDE.md`](./CLAUDE.md)。

## 快速开始

### 前置条件

- **Node.js 18+**
- **API Key** —— 详见下方 [模型配置](#模型配置)

### 方式 A：快速运行

想先看看效果？项目内置了两个预生成的世界，配置 **世界驱动** 模型的大模型即可运行。

```bash
git clone https://github.com/Yi-111-a/OpenWorld.git
cd OpenWorld
cp .env.example .env
# 编辑 .env —— 只填 SIMULATION_* 三行即可
npm install
npm run dev
```

打开 `http://localhost:3200`，选择一个内置世界，点击播放。

### 方式 B：完整创建

从零生成你自己的世界，配齐全部大模型。

```bash
# 编辑 .env —— 填写全部 4 组模型配置
npm run dev
```

打开 `http://localhost:3200/create`，输入一句话，看着你的世界诞生。

也可以用命令行：

```bash
npm run create -- "赛博朋克风格的深夜拉面馆，黑客和仿生人在这里交换情报"
```

## 模型配置

本项目使用 **4 个模型角色**，各自独立配置。除绘图模型支持 Google AI Studio 原生图片接口外，其余角色均采用 OpenAI 兼容的 `chat/completions` 协议。


| 角色       | 环境变量前缀          | 用途             | 推荐模型                                      |
| -------- | --------------- | -------------- | ----------------------------------------- |
| **编排引擎** | `ORCHESTRATOR_` | 设计世界结构、角色、规则   | 较强推理模型（如 `gemini-3.1-pro-preview`）        |
| **绘图模型** | `IMAGE_GEN_`    | 生成地图美术和角色立绘    | 文生图模型（如 `gemini-3.1-flash-image-preview`） |
| **绘图审查** | `VISION_`       | 审查地图质量、定位区域/元素 | 多模态模型（如 `gemini-3.1-pro-preview`）         |
| **世界驱动** | `SIMULATION_`   | 驱动运行时角色行为      | 任意模型，便宜的就行（如 `gemini-2.5-flash`）          |


每个角色通常需要 3 个环境变量：

```env
{ROLE}_BASE_URL=https://openrouter.ai/api/v1    # API 地址
{ROLE}_API_KEY=sk-or-v1-xxxx                     # API Key
{ROLE}_MODEL=google/gemini-3.1-pro-preview       # 模型标识
```

绘图模型可额外设置 `IMAGE_GEN_PROVIDER`，`IMAGE_GEN_PROVIDER` 可选 `openai-compatible`（默认，适合 OpenRouter）或 `google-native`（适合 Google AI Studio 图片生成）。

### 平台配置示例

<details>
<summary><strong>OpenRouter</strong>（一个 Key 搞定全部模型）</summary>

在 [openrouter.ai](https://openrouter.ai) 获取 Key：

```env
ORCHESTRATOR_BASE_URL=https://openrouter.ai/api/v1
ORCHESTRATOR_API_KEY=sk-or-v1-xxxx
ORCHESTRATOR_MODEL=google/gemini-3.1-pro-preview

IMAGE_GEN_BASE_URL=https://openrouter.ai/api/v1
IMAGE_GEN_PROVIDER=openai-compatible
IMAGE_GEN_API_KEY=sk-or-v1-xxxx
IMAGE_GEN_MODEL=google/gemini-3.1-flash-image-preview

VISION_BASE_URL=https://openrouter.ai/api/v1
VISION_API_KEY=sk-or-v1-xxxx
VISION_MODEL=google/gemini-3.1-pro-preview

SIMULATION_BASE_URL=https://openrouter.ai/api/v1
SIMULATION_API_KEY=sk-or-v1-xxxx
SIMULATION_MODEL=google/gemini-2.5-flash-preview
```

</details>

<details>
<summary><strong>Google AI Studio</strong>（有免费额度）</summary>

在 [aistudio.google.com](https://aistudio.google.com/apikey) 获取 Key：

```env
ORCHESTRATOR_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
ORCHESTRATOR_API_KEY=AIzaSy...
ORCHESTRATOR_MODEL=gemini-3.1-pro-preview

IMAGE_GEN_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
IMAGE_GEN_PROVIDER=google-native
IMAGE_GEN_API_KEY=AIzaSy...
IMAGE_GEN_MODEL=gemini-3.1-flash-image-preview

VISION_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
VISION_API_KEY=AIzaSy...
VISION_MODEL=gemini-3.1-pro-preview

SIMULATION_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
SIMULATION_API_KEY=AIzaSy...
SIMULATION_MODEL=gemini-2.5-flash-preview
```

</details>

<details>
<summary><strong>混合搭配</strong>（不同角色使用不同平台）</summary>

你可以为每个角色使用不同的平台。例如用 Google AI Studio 免费额度来生成，用更便宜的供应商来驱动模拟：

```env
# 世界设计 — Google AI Studio
ORCHESTRATOR_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
ORCHESTRATOR_API_KEY=AIzaSy...
ORCHESTRATOR_MODEL=gemini-3.1-pro-preview

# 美术生成 — Google AI Studio
IMAGE_GEN_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
IMAGE_GEN_PROVIDER=google-native
IMAGE_GEN_API_KEY=AIzaSy...
IMAGE_GEN_MODEL=gemini-3.1-flash-image-preview

# 视觉审查 — Google AI Studio
VISION_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
VISION_API_KEY=AIzaSy...
VISION_MODEL=gemini-3.1-pro-preview

# 模拟运行 — DeepSeek（高频调用更划算）
SIMULATION_BASE_URL=https://api.deepseek.com/v1
SIMULATION_API_KEY=sk-...
SIMULATION_MODEL=deepseek-chat
```

</details>

### 代理问题

注意：**建议在你的代理软件中开启 TUN / 虚拟网卡 / 全局透明代理模式**，开启后 Node.js 请求通常会自动走代理，一般可避免此类问题。



如果浏览器可以访问 OpenRouter / Google AI Studio，但运行 `npm run dev` 或创建世界时报 `This model is not available in your region`、`fetch failed`、`ETIMEDOUT`，通常是因为**浏览器走了代理，但 Node.js 进程没有走代理**。


若代理软件不支持TUN/虚拟网卡/全局透明代理模式，可先查看本机代理端口：

```bash
scutil --proxy
```

找到 `HTTPPort` / `HTTPSPort` 所示的端口号后，在启动项目前设置代理：

```bash
# 注意把下面的端口号替换成HTTPPort/HTTPSPort所示的端口号
export HTTP_PROXY=http://127.0.0.1:7890
export HTTPS_PROXY=http://127.0.0.1:7890
export ALL_PROXY=socks5://127.0.0.1:7890

npm run dev
```

## 项目结构
```
OpenWorld/
├── orchestrator/         # LLM 驱动的世界设计与配置生成
│   ├── src/
│   │   ├── index.mjs           # 管线入口：一句话 → 世界
│   │   ├── world-designer.mjs  # LLM 世界设计
│   │   └── config-generator.mjs
│   └── prompts/
│       └── design-world.md     # 世界设计 prompt 模板
├── generators/           # 美术生成管线
│   ├── map/              # 地图生成（多步骤 + 审查循环）
│   └── character/        # 角色立绘生成（含抠图）
├── server/               # 模拟引擎（Express + SQLite + LLM）
│   └── src/
│       ├── core/         # WorldManager, CharacterManager
│       ├── simulation/   # SimulationEngine, DecisionMaker, DialogueGenerator
│       ├── llm/          # LLMClient, PromptBuilder
│       └── store/        # SQLite 持久化（每时间线独立）
├── client/               # 游戏客户端（Phaser 3 + React 19）
│   └── src/
│       ├── scenes/       # BootScene, WorldScene
│       ├── ui/           # React 覆盖层面板
│       └── systems/      # 相机、寻路、回放
├── shared/               # 共享工具（结构化输出解析）
├── library/worlds/       # 内置示例世界
├── output/worlds/        # 你生成的世界
├── spec/                 # 规格文档（Requirement ID → 验收标准）
├── harness/              # 追踪矩阵 + 离线验证门禁
├── evidence/             # 每个 Phase 的真实运行证据
├── docs/adr/             # 架构决策记录
├── PHASES.md             # Phase 路线图（单一真相）
└── .env.example          # 配置模板
```

## 开发

```bash
npm run dev          # 同时启动客户端和服务器（开发模式）
npm run create       # 通过命令行直接生成新世界
```

- 客户端：`http://localhost:3200`
- 服务器：`http://localhost:3100`

## License
MIT
