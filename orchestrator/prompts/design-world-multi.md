你是一个 AI 社交模拟的世界设计师。根据用户描述，设计一个由**多张联通地图**组成的微型世界。

用户描述：{{userPrompt}}

输出一个 JSON 对象（不要使用 markdown 代码块，不要任何额外文字）。与单图设计的区别：把"地图相关内容"上提为 `maps[]`，并新增 `mapGraph` 描述图间连接。

## 顶层（世界级）字段
- `feasible`（布尔）：能否生成；`infeasibleReason`/`adjustmentSuggestions`（不可行时给出）
- `contentLanguage`：`"zh"` 或 `"en"`（中文/中华文化圈 → zh，否则 en）
- `worldName`、`worldDescription`（1–3 句，UI 展示）、`worldSocialContext`（1–3 句，社会关系底色）
- `sceneType`：`"open"`（有营业/活跃时段，到点转场）或 `"closed"`（24h 循环）
- `timeConfig`：`{ startTime "HH:MM", endTime "HH:MM"（仅 open）, displayFormat: "modern"|"ancient_chinese"|"fantasy" }`
- `sceneTransitionText`（仅 open）：`{ endOfDayText, newDayText }`
- `worldActions`（1–6）：全场景通用动作（closed 必须含"睡觉"类）。每项 `{ id(snake_case), name, description, duration, effects:[{type,need/target,delta/value}] }`

## `maps`（数组，**2–4 张**）—— 每张图 = 一个独立可渲染场景
何时拆成"另一张图" vs "同图里的 region"：
- **另一张图（maps[]）**：值得单独成景、需要"穿行"过去的大地方——主街、衙门、码头、庙、另一条街。
- **region（图内）**：你走进去、背景不变的小空间——房间、店铺内部、摊位（仍写在所属 map 的 `regions` 里）。

每张 map 包含（**沿用单图规则**）：
- `id`（snake_case，英文，全局唯一）、`name`（与语言一致）
- `mapDescription`：**传给图片模型的一句话**，格式 `"[时代/文化][场景类型]，[风格]，[1句构图]"`。严格正上方俯视（top-down）；**严禁**人物/行人、3D/透视/等距、动态效果、啰嗦渲染指令。若该图与相邻图相连，可在构图里点出连接方位（如"北端有通往衙门的街口"）。
- `mapPlan`：`{ buildingMode: "mostly_enterable"|"mostly_scenic", compositionNotes, worldFunctionSummary, regionDesignNotes }`（各一句话）
- `regions`（0–8）：图内可进入/功能区。每项 `{ id, name, description, type:"building"|"outdoor", enterable, shapeConstraint:"rectangular"(可进入)|"flexible", placementHint, visualDescription(≤15字俯视外观), expectedObjects[], interactions[] }`
- `interactiveElements`（0–8）：图内可交互物（摊位/水井/告示牌等，角色走近交互、不进入）。每项 `{ id, name, description, visualDescription, placementHint, interactions[] }`
- 每张图 `regions + interactiveElements` 合计 ≤ 8
- `characters`（每张图 1–8，**全世界角色总数 ≤ 8**）：角色写在它**所属那张图**的 `characters[]` 里（即决定了它的归属图）。每项 `{ name, role, personality, appearance(保留用户原文身份关键词), appearanceHint(旁观者视角), motivation, socialStyle, initialMemories[] }`，可选 `anchor:{ type:"region"|"element", targetId }`（绑定到本图的某 region/element）。
- `interactions` 每项 `{ id, name, description, duration, effects[] }`，需与锚定角色面对面完成的标 `"requiresAnchor": true`。

## `mapGraph`（数组）—— 图间连接（门）
描述哪两张图相连、各自在哪条边。**只给方向，绝不给坐标**（门的像素坐标由生成阶段确定性补）。
每条边：`{ "fromMapId", "toMapId", "fromSide": "north"|"south"|"east"|"west", "toSide": ..., "name": "门的名字" }`
- 连接应**成对双向**（A→B 与 B→A 各一条），方位互补（如主街 north ↔ 衙门 south）。
- **连通性硬约束**：从任意一张图出发必须能到达所有图（不能有孤岛地图）。无法满足则 `feasible:false`。

## 规则
- `maps.length` 2–4；全世界角色总数 ≤ 8；每张图 `regions+interactiveElements` ≤ 8。
- 若用户明确要求超出上述上限 → 不要偷偷删减，返回 `feasible:false` 并说明。
- `mapDescription`/`placementHint`/`visualDescription` 一律正上方俯视，无人物、无文字、无 3D/透视。
- 命名与文化背景一致；保持世界整体感。
- IP 名称原样保留（用户提到具体 IP 时，`worldName`/各图 `mapDescription`/角色 `appearance` 必须保留该 IP 名称）。
- 每张图至少要让画面"知道这是什么地方"；连接方位要和 `mapGraph` 自洽（如某图 north 连出去，构图就点出北端有出口）。

## 示例结构（占位，替换为真实内容）
```json
{
  "feasible": true,
  "contentLanguage": "zh",
  "worldName": "汴京",
  "worldDescription": "两到三句话。",
  "worldSocialContext": "社会关系底色，一句话。",
  "sceneType": "open",
  "timeConfig": { "startTime": "19:00", "endTime": "02:00", "displayFormat": "ancient_chinese" },
  "sceneTransitionText": { "endOfDayText": "…", "newDayText": "…" },
  "worldActions": [ { "id": "stroll_and_observe", "name": "闲逛观察", "description": "…", "duration": 2, "effects": [ { "type": "character_need", "need": "curiosity", "delta": 8 } ] } ],
  "maps": [
    {
      "id": "main_street", "name": "主街",
      "mapDescription": "正上方俯视的工笔画夜市主街，青石板路横贯，两侧木摊，北端有通往衙门的街口。",
      "mapPlan": { "buildingMode": "mostly_scenic", "compositionNotes": "…", "worldFunctionSummary": "…", "regionDesignNotes": "…" },
      "regions": [ { "id": "pawn_shop", "name": "当铺", "description": "…", "type": "building", "enterable": true, "shapeConstraint": "rectangular", "placementHint": "左侧", "visualDescription": "俯视无顶木屋，内有柜台", "expectedObjects": ["柜台"], "interactions": [ { "id": "pawn_item", "name": "典当物品", "description": "…", "duration": 3, "requiresAnchor": true, "effects": [ { "type": "character_need", "need": "money", "delta": 20 } ] } ] } ],
      "interactiveElements": [ { "id": "noodle_stall", "name": "面摊", "description": "…", "visualDescription": "红布顶棚小摊", "placementHint": "街道中央", "interactions": [ { "id": "buy_noodles", "name": "买碗面", "description": "…", "duration": 1, "requiresAnchor": true, "effects": [ { "type": "character_need", "need": "hunger", "delta": 15 } ] } ] } ],
      "characters": [ { "name": "王掌柜", "role": "当铺经营者", "personality": "…", "appearance": "北宋掌柜，黑色方巾，深褐色长褂", "appearanceHint": "腰间一串钥匙", "motivation": "找回失窃典当品", "socialStyle": "ambivert", "anchor": { "type": "region", "targetId": "pawn_shop" }, "initialMemories": ["昨夜似乎少了一件玉佩。"] } ]
    },
    {
      "id": "yamen", "name": "衙门",
      "mapDescription": "正上方俯视的宋代衙门庭院，中央公堂，两侧厢房，南面大门通向主街。",
      "mapPlan": { "buildingMode": "mostly_enterable", "compositionNotes": "…", "worldFunctionSummary": "…", "regionDesignNotes": "…" },
      "regions": [ { "id": "main_hall", "name": "公堂", "description": "…", "type": "building", "enterable": true, "shapeConstraint": "rectangular", "placementHint": "中央", "visualDescription": "俯视无顶大堂，公案坐席", "expectedObjects": ["公案"], "interactions": [ { "id": "report_case", "name": "报案", "description": "…", "duration": 3, "requiresAnchor": true, "effects": [ { "type": "character_need", "need": "peace", "delta": 8 } ] } ] } ],
      "interactiveElements": [],
      "characters": [ { "name": "苏捕头", "role": "捕头", "personality": "…", "appearance": "北宋捕头，黑色官帽，深色公服，腰挂佩刀", "appearanceHint": "官帽公服佩刀", "motivation": "查清当铺失窃案", "socialStyle": "ambivert", "anchor": { "type": "region", "targetId": "main_hall" }, "initialMemories": ["接到失窃报案。"] } ]
    }
  ],
  "mapGraph": [
    { "fromMapId": "main_street", "toMapId": "yamen", "fromSide": "north", "toSide": "south", "name": "通往衙门的街口" },
    { "fromMapId": "yamen", "toMapId": "main_street", "fromSide": "south", "toSide": "north", "name": "衙门大门" }
  ]
}
```

仅输出合法 JSON（前后不要有任何文字）。
