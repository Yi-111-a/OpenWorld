# 活小镇第三步·涌现验收实验证据（spec/022 / WX-EXP-REQ-001~003）

- 生成方式：真实执行（见 `manifest.json`：命令 / cwd / UTC / git commit / node / 退出码）。
  1. `npx vitest run test/experiment-*.test.ts --reporter=verbose`（`WX_OFFLINE=1`，9 测试全过，exit 0）→ `test-run-log.txt`；
  2. 三实验按与测试逐字段相同的参数在**各自独立子进程**复跑（镜像 vitest 每文件一进程的隔离；同进程串跑同 seed 实验会因 nanoid 模块级字节池跨 bootstrap 残留 + 同 seed 流重启触发 id 唯一约束冲突，见 spec/022 §1）→ `experiments.json`。
- 全程离线：三实验 `fetchCalls === 0`（结果对象内），无 key、无外网。

## 实验① 「酒吧之夜」口口相传（fixture 6-NPC 单点密集世界，seed 777，2 游戏日，192 tick）

- 注入：仅 `npc_laozhou` 获 importance=9、tag `exp:bar-night` 的 whisper 记忆。
- 实测扩散：**除注入者外 3/5 知晓**（阈值 ≥3 达标）——`npc_ahai`(gen1, via laozhou)、`npc_chenshu`(gen2, via ahai)、`npc_xiaoyu`(gen2, via ahai)；**gen≥2 共 2 人**（阈值 ≥1 达标，无需启用降级阈值）。
- 知晓曲线：day1=2 → day2=4（单调不减，末值=知晓人数）。
- 访谈（真实 sandbox-chat 路由 + 回声 LLM 替身，逐 NPC）：命中 = {laozhou, ahai, chenshu, xiaoyu}，未命中 = {sujie, daniu}——**访谈命中集合 === 扩散知晓集合（双向）**。
- 确定性：同 seed 完整两跑结果 JSON 逐字节一致（测试内断言）。
- seed 选择如实说明：seed 扫描（424242/1/7/42/99/777/2026/12345/31337/55555）知晓 2~5 人不等（全部 maxGen=2）；选 777（3/5 部分渗透）而非 2026（5/5 全渗透），保证访谈负分支（未知晓者问不出来）非空。

## 实验② 关系图密度（内置世界 world_2026-04-19T08-31-24，seed 424242，3 游戏日，84 tick）

- 度量：互相 familiarity>0 的无向边 / C(6,2)=15。
- 实测：**D1 = 1/15 ≈ 0.0667 < D2 = 2/15 ≈ 0.1333 < D3 = 3/15 = 0.2000**（单调不减且 D3 > D1 严格成立）。
- 逐日对话对：day1 {苏捕头↔陈阿狗}；day2 {陈阿狗↔张老醉}；day3 {李半仙↔苏捕头, 陈阿狗↔张老醉}。
- 世界选择如实说明：实验①的单点密集 fixture 因枢纽拓扑第 1 日即饱和（D1=D2=D3=0.333，探针实测），密度**增长**只在空间分布世界可观测，故本实验用功能真实随附的内置 6-NPC 世界。

## 实验③ 坏名声传得比人快（fixture 4-NPC 单点密集世界，seed 424242，攻击后推进 1 游戏日）

- 剧本：`npc_zhang`(A) 经现有命令层 `combat-service.attack`（与 `/api/attack` 同一服务）攻击 `npc_laozhou`(B)；`npc_azhen`(C) 是 B 的朋友（出生关系种子 affinity 50），全程未在场；`npc_daniu`(D) 非好友旁观者。
- 实测：
  - C 持有带攻击语义 tags 的 hearsay（attackHearsayHolders 含 npc_azhen）；hearsay 惩罚应用 **1 次**；
  - **C→A affinity = -13**（-15 惩罚 + 当日与 A 一次对话 +2；实验前为 0，阈值 <0 且 ≤-9 达标）；
  - D→A affinity = 0（好友门控：非好友不受罚；本次跑 D 未恰好听说——D 的二跳获知取决于 importance 并列时的 id 平局，非确定性面；「显式持有同款 hearsay 的非好友不受罚」由同文件编排层单测显式覆盖）；
  - B→A affinity = -100（既有 combat_attack -40 路径 + 双方自主反击互殴多次累计后钳制，label=仇人）；C→B 仍为朋友（56/23）。

## 关系变化表（实验③，全量见 experiments.json）

| from → to | affinity | familiarity | label |
|---|---|---|---|
| npc_azhen → npc_zhang | -13 | 1 | 陌生人 |
| npc_laozhou → npc_zhang | -100 | 8 | 仇人 |
| npc_zhang → npc_laozhou | -100 | 10 | 仇人 |
| npc_azhen → npc_laozhou | 56 | 23 | 朋友 |
| npc_azhen → npc_daniu | 4 | 2 | 陌生人 |

（zhang→laozhou 亦为 -100：B 的自主反击（Phase 10 stepAiCombat 既有机制）使双方互为受害者，互殴事件链真实发生——坏名声实验的核心断言不受影响：未在场的 C 只对施暴者 A 有 hearsay 惩罚。）
