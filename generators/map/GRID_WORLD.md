# 九宫格世界生成管线（结构优先 / 所见即所走）

把"一句话 → 一张大地图"做成**可复现、可再次生成**的标准流程。核心原则：
**AI 只产创意数据（每格摆什么 + 怎么连通），结构（网格/碰撞/传送口）由确定性代码导出，最后才出皮。**
这样既要 AI 的好看，又有"全连通、不卡墙、所见即所走"的铁保证。

## 管线五步

| 步 | 做什么 | 谁来做 | 产物 |
|---|---|---|---|
| 1 | 设计 N×N 九宫格：逐格填满 + 声明 connects + 全连通 | **AI**（工作流 `grid-world-design` / 提示词 `prompts/grid-design.md`） | `design.json` |
| 2 | `design.json` → typed 网格 + 碰撞 + 传送口 + 连通性 | **确定性代码** `src/grid-world.mjs#buildGridLayout` | layout（内存） |
| 3 | 渲染结构草图 + 切块 + 连通性报告 | `src/grid-world-cli.mjs`（sharp） | `grid-sketch.png` + `block-r-c.png` |
| 4 | 逐块按草图裁剪 img2img 上皮（风格用 `paletteHint`） | Seedream（env 门控，不进 CI） | 每块美术皮 |
| 5 | 路面/传送口叠加；碰撞用第 2 步 | 客户端/服务端既有机制 | 可玩 |

红线：第 1 步 LLM 输出**永不直接当权威**；第 2 步纯函数确定性（同 `design` → 同字节）；第 4 步真实出图 env 门控、可降级、不进 CI、不泄漏 key。

## 再次生成（两条命令）

1) 让 AI 出九宫格设计（任意世界）：
```
# 多智能体：3 候选 → 评审 → 连通校验，产出 design.json
Workflow({ name: "grid-world-design", args: { prompt: "你的世界一句话", n: 3 } })
# 把返回的 JSON 存成 design.json
```
（离线/无网时也可手写 `design.json`，或复用 `prompts/grid-design.md` 喂任意 LLM。）

2) 出结构草图 + 碰撞 + 切块 + 连通性报告：
```
cd generators/map
node src/grid-world-cli.mjs <design.json> <outDir> [tilePx]
```

## design.json 形状
```json
{ "worldName":"…", "paletteHint":"画风一句话",
  "cells":[ { "row":0,"col":0,"area":"…","kind":"…","summary":"…","connects":["E","S"] }, … ] }
```
`kind` ∈ courtyard_building / water_feature / bamboo_grove / flower_garden / rockery_hill / plaza_pavilion / orchard / path_garden。

## 不变量（`test/grid-world.test.ts` 守护）
- 同 `design` → `buildGridLayout` 逐字节一致（无挂钟/随机）。
- 碰撞从网格类型确定性导出（墙/水/树/石阻挡；草/路/桥/地板/花圃可走）。
- 传送口图（相邻且双方互相声明）全连通 ⇔ "每格都去得了"。
