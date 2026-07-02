# 新链路 C · worldgen（一句话 → 可玩多图世界）

链路 C 把「一句话描述 + 网格尺寸」端到端生成成一个 **WorldX 客户端/服务端可直接加载的可玩世界**（N×N 九宫格、每格一张地图、相邻格边缘门互通、角色落格）。四步纯管线，产物落在 `output/worldgen-runs/<runId>/`，最终 bundle 落在 `output/worlds/<worldId>/`（镜像现有 `output/worlds/daguanyuan-play/` 结构）。

## 文件职责

| 文件 | 职责 | 关键导出 |
| --- | --- | --- |
| `design.mjs` | 设计层：一句话 → 结构化 `world-design.json`（世界名/描述/风格/locations/characters）+ `layout.json`（角色落格 + 每格出图内容）。 | `runDesign({ userPrompt, gridCols, gridRows, density, outDir })` |
| `art.mjs` | 出图层：按 layout 逐格出图 → `tiles/cell_R_C.png` + `stitched.png`。 | `runArt({ runDir })` |
| `collision.mjs` | 碰撞层：由每格美术反推可走网格 → `walk/cell_R_C/05-walkable-grid.json`（64×64，0=可走/1=挡）。 | `runCollision({ runDir })` |
| `build-world.mjs` | **组装层**：把上面三步产物组装成可玩 bundle → `output/worlds/<worldId>/`（`config/world.json`+`scene.json`、`config/characters/*.json`、每格 `06-background.png`/`05-walkable-grid.json`/`06-final.tmj`）。 | `runBuild({ runDir, worldId })` |
| `run.mjs` | **总编排 CLI**：mkdir runDir → 依次 `runDesign → runArt → runCollision → runBuild`，逐步 try/catch 打印进度，末尾打印世界路径与起服/起客户端命令。 | — |

组装层 `build-world.mjs` 复用了现有两个脚本的做法：
- **`generators/build-play-world.mjs`**：换背景 + 换 walkgrid → 边缘吸附 portal（`snapToWalkable` 的 BFS 找最近可走格）→ 角色重映射到对应格。
- **`generators/fix-tmj-collision.mjs`**：用 05-walkable-grid 写 TMJ `collision` 图层（1=挡→blockedGid，0=可走→0）。区别是数据源换成 runDir 产物、网格为任意 `gridCols×gridRows`（不局限 3×3），且 TMJ 从零构造（含 `background` imagelayer + `collision` tilelayer + 空 `regions`/`interactive_objects`）。

## 一键命令

```bash
# 在线（需 key）：一句话 + 3×3 网格 → 可玩世界
node generators/worldgen/run.mjs "江南水乡古镇，河道纵横，茶馆与船坊" 3 3 --world-id=jiangnan

# 只跑组装（已有 runDir 产物时）
node generators/worldgen/build-world.mjs output/worldgen-runs/<runId> <worldId>
```

生成完成后按提示起服：

```bash
# 服务端
WORLD_DIR="output/worlds/<worldId>" PORT=3100 npx tsx server/src/index.ts
# 客户端（另一个终端）
cd client && npx vite --port 3200
# 浏览器打开 http://localhost:3200
```

## 离线 fake 跑法（无 key / 无外网 / 确定性）

```bash
node generators/worldgen/run.mjs "任意一句话" 3 3 --fake
```

`--fake` 会给所有子步骤设 `process.env.WORLDGEN_FAKE="1"`：设计层走确定性兜底、出图/碰撞走占位/确定性分支，不发任何网络请求，也不需要 key。适合 CI / 冒烟自测。

## 环境变量

| 变量 | 用途 | 说明 |
| --- | --- | --- |
| `WORLDGEN_FAKE=1` | 全链路离线确定性 | `--fake` 会自动设置；子步骤据此走兜底路径。 |
| `APIMART_API_KEY` / `APIMART_BASE_URL` / `APIMART_MODEL` | 出图层（`runArt`）真实出图 | key 不写进代码/日志；缺失时应可降级或走 fake。 |
| LLM key（设计层 `runDesign` 使用的 chat provider） | 设计层真实 LLM | 缺 key 时 `runDesign` 走确定性兜底。 |

> 红线：LLM/出图产物永不直接改权威状态；真实模型路径 env 门控、可降级、不进 CI、不泄漏 key。key 一律走 env，不写入源码与产物。
