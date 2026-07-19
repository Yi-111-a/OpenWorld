<p align="center">
  <strong>OpenWorld</strong>
</p>
<p align="center">
  <strong>One sentence, One living world.</strong>
</p>

<p align="center">
  English | <a href="./README.md">中文</a>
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

**OpenWorld** turns a single text prompt into a fully autonomous AI world. The system designs the world, generates original maps and character art, then runs a living simulation where AI agents make decisions, form relationships, have conversations, and create emergent narratives — all without human intervention. You can also step in as a "god" — inject events, edit character memories or personalities — or freely move and possess any character to walk the world yourself.

> "A cozy autumn mountain village with a blacksmith, a tavern owner, a wandering monk, and a curious child"

That's all it takes. OpenWorld handles the rest.

<table>
<tr>
<td align="center" width="50%"><img src="docs/demo-explore.gif" alt="OpenWorld: free movement / possessing a character while exploring a generated pixel world" width="420"/><br/><sub>Free movement · possess any character</sub></td>
<td align="center" width="50%"><img src="docs/demo-living-town.gif" alt="OpenWorld: living-town daily story digest" width="420"/><br/><sub>Living-town emergent narrative · daily digest</sub></td>
</tr>
</table>

## Highlights

### 🗺️ Generate a world of any scale from one sentence
Not template assembly — a full pipeline: one sentence → LLM world/character design → structure-first collision ground truth → conditioned art generation → a fully playable bundle. Supports arbitrary N×N grid worlds, with **no hardcoded grid-size limit at the architecture level** (the only limit is generation time and local compute, not the design), across multiple themes and styles. Large worlds can be baked as a single image and sliced into seamless tiles — what you see is exactly what you can walk on.

### 💰 A complete economy / stats / quest / reputation system
Every character has an independent wallet and inventory, and can buy/sell at shops. Health and stamina drive real character needs. NPCs emergently generate delegated quests (deliver an item, pass a message, gather info…) driven by their **memory system**, with rewards and persisted state. Directional reputation actually shapes how NPCs price and treat you — someone who remembers you reacts very differently from a total stranger. A deterministic, rule-resolved combat system rounds it out. This isn't just a pretty world — it's one you can actually survive, trade, and adventure in.

### 🏘️ Living-town-level social depth
Characters aren't isolated NPCs shouting into the void independently: they have **daily schedules** (where they are and what they're doing at any given time), **personality traits** that shape dialogue tone and decision tendencies, **mood** that aggregates from experience and produces real consequences once it crosses a threshold (e.g. a mental break), a five-tier **relationship state machine** (stranger → acquaintance → friend/lover/enemy) that evolves through interaction and in turn affects prices and cooldowns, **gossip** that propagates between characters, and a **director system** watching relationships and mood across the whole town, actively orchestrating dramatic beats like conflict and reconciliation — so the story isn't random noise, it's tense, emergent narrative.

### 👤 Characters can be added anytime, with no theoretical ceiling
A world isn't frozen once generated. You can add a new character mid-simulation with a single sentence — the system expands it into a full persona, weaves it naturally into the existing worldview and factions, auto-generates sprites, and persists it across restarts. Likewise, **character count and world size are just runtime parameters — there's no hardcoded ceiling at the architecture level**; how big a world you can carry is purely a function of how much generation cost you're willing to spend.

### Other capabilities
- **Free movement / possess any character** — real-time WASD movement + click-to-path; single-click for the character panel, double-click to possess, double-click again to release; possessed characters coexist with the rest of the AI-driven simulation
- **God mode** — broadcast events, edit character profiles/memories, run sandbox chats with characters, and observe emergent developments
- **Timeline system** — branch, replay, and compare different simulation runs
- **Bilingual UI** — Chinese / English interface with one-click switching

<br>

> 🚧 The project is currently in Alpha — core features work, ongoing improvements ahead

See [`PHASES.md`](./PHASES.md) for the full phase roadmap and acceptance criteria, and [`CLAUDE.md`](./CLAUDE.md) for engineering discipline.

## Quick Start

### Prerequisites

- **Node.js 18+**
- **API keys** — see [Model Configuration](#model-configuration) below

### Option A: Preview Mode (fastest)

Just want to see it in action? Two pre-built worlds are included. You only need a **Simulation** model key.

```bash
git clone https://github.com/Yi-111-a/OpenWorld.git
cd OpenWorld
cp .env.example .env
# Edit .env — fill in SIMULATION_* fields only
npm install
npm run dev
```

Open `http://localhost:3200` — pick a pre-built world and hit Play.

### Option B: Full Creation

Generate your own worlds from scratch. Requires all 4 model keys.

```bash
# Edit .env — fill in all 4 model sections
npm run dev
```

Open `http://localhost:3200/create`, type a sentence, and watch your world come to life.

Or use the CLI:

```bash
npm run create -- "A cyberpunk noodle shop where hackers and androids share rumors"
```

## Model Configuration

This project uses **4 model roles**, each configurable independently. All roles use the OpenAI-compatible `chat/completions` protocol except Image Gen, which can also use Google AI Studio's native image API.

| Role | Env Prefix | What It Does | Recommended |
|------|-----------|-------------|-------------|
| **Orchestrator** | `ORCHESTRATOR_` | Designs world structure, characters, rules | Strong reasoning model (e.g. `gemini-3.1-pro-preview`) |
| **Image Gen** | `IMAGE_GEN_` | Generates map art and character sprites | Image-capable model (e.g. `gemini-3.1-flash-image-preview`) |
| **Vision** | `VISION_` | Reviews map quality, locates regions/elements | Strong multimodal model (e.g. `gemini-3.1-pro-preview`) |
| **Simulation** | `SIMULATION_` | Drives runtime character behavior | Any model — cheaper is fine (e.g. `gemini-2.5-flash`) |

Each role usually needs 3 env vars:

```env
{ROLE}_BASE_URL=https://openrouter.ai/api/v1    # API base URL
{ROLE}_API_KEY=sk-or-v1-xxxx                     # API key
{ROLE}_MODEL=google/gemini-3.1-pro-preview       # Model identifier
```

Image Gen can additionally set `IMAGE_GEN_PROVIDER`. `IMAGE_GEN_PROVIDER` can be `openai-compatible` (default, for OpenRouter) or `google-native` (for Google AI Studio image generation).

### Platform Examples

<details>
<summary><strong>OpenRouter</strong> (recommended — one key for all models)</summary>

Get a key at [openrouter.ai](https://openrouter.ai):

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
<summary><strong>Google AI Studio</strong> (free tier available)</summary>

Get a key at [aistudio.google.com](https://aistudio.google.com/apikey):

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
<summary><strong>Mix & match</strong> (different platforms per role)</summary>

You can use a different platform for each role. For example, Google AI Studio for generation (free tier) and a cheaper provider for simulation:

```env
# World design — Google AI Studio
ORCHESTRATOR_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
ORCHESTRATOR_API_KEY=AIzaSy...
ORCHESTRATOR_MODEL=gemini-3.1-pro-preview

# Art generation — Google AI Studio
IMAGE_GEN_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
IMAGE_GEN_PROVIDER=google-native
IMAGE_GEN_API_KEY=AIzaSy...
IMAGE_GEN_MODEL=gemini-3.1-flash-image-preview

# Vision review — Google AI Studio
VISION_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
VISION_API_KEY=AIzaSy...
VISION_MODEL=gemini-3.1-pro-preview

# Simulation — DeepSeek (cost-effective for high-volume runtime calls)
SIMULATION_BASE_URL=https://api.deepseek.com/v1
SIMULATION_API_KEY=sk-...
SIMULATION_MODEL=deepseek-chat
```

</details>

## Project Structure

```
OpenWorld/
├── orchestrator/         # LLM-driven world design & config generation
│   ├── src/
│   │   ├── index.mjs           # Pipeline entry: sentence → world
│   │   ├── world-designer.mjs  # LLM world design
│   │   └── config-generator.mjs
│   └── prompts/
│       └── design-world.md     # World design prompt template
├── generators/           # Art generation pipelines
│   ├── map/              # Map generation (multi-step with review loop)
│   └── character/        # Spritesheet generation (with chromakey)
├── server/               # Simulation engine (Express + SQLite + LLM)
│   └── src/
│       ├── core/         # WorldManager, CharacterManager
│       ├── simulation/   # SimulationEngine, DecisionMaker, DialogueGenerator
│       ├── llm/          # LLMClient, PromptBuilder
│       └── store/        # SQLite persistence (per-timeline)
├── client/               # Game client (Phaser 3 + React 19)
│   └── src/
│       ├── scenes/       # BootScene, WorldScene
│       ├── ui/           # React overlay panels
│       └── systems/      # Camera, Pathfinding, Playback
├── shared/               # Shared utilities (structured output parsing)
├── library/worlds/       # Pre-built example worlds
├── output/worlds/        # Your generated worlds
├── spec/                 # Spec documents (Requirement ID → acceptance criteria)
├── harness/              # Traceability matrix + offline verification gate
├── evidence/             # Real run evidence per phase
├── docs/adr/             # Architecture decision records
├── PHASES.md             # Phase roadmap (single source of truth)
└── .env.example          # Configuration template
```

## Development

```bash
npm run dev          # Start both client and server in dev mode
npm run create       # Generate a new world via CLI
```

- Client: `http://localhost:3200`
- Server: `http://localhost:3100`

## License

MIT
