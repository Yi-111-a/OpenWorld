import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";

let db: Database.Database | null = null;
let currentDbPath: string | null = null;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  game_day INTEGER NOT NULL,
  game_tick INTEGER NOT NULL,
  type TEXT NOT NULL,
  actor_id TEXT,
  target_id TEXT,
  location TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  inner_monologue TEXT,
  dram_score REAL,
  tags TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_time ON events(game_day, game_tick);
CREATE INDEX IF NOT EXISTS idx_events_actor ON events(actor_id);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  type TEXT NOT NULL,
  content TEXT NOT NULL,
  game_day INTEGER NOT NULL,
  game_tick INTEGER NOT NULL,
  importance INTEGER NOT NULL DEFAULT 5,
  emotional_valence REAL DEFAULT 0,
  emotional_intensity REAL DEFAULT 0,
  related_characters TEXT DEFAULT '[]',
  related_location TEXT DEFAULT '',
  related_objects TEXT DEFAULT '[]',
  tags TEXT DEFAULT '[]',
  decay_factor REAL DEFAULT 1.0,
  access_count INTEGER DEFAULT 0,
  is_long_term INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mem_char ON memories(character_id);
CREATE INDEX IF NOT EXISTS idx_mem_importance ON memories(character_id, importance DESC);
CREATE INDEX IF NOT EXISTS idx_mem_time ON memories(character_id, game_day DESC, game_tick DESC);

CREATE TABLE IF NOT EXISTS character_states (
  character_id TEXT PRIMARY KEY,
  location TEXT NOT NULL,
  main_area_point_id TEXT,
  current_action TEXT,
  current_action_target TEXT,
  action_start_tick INTEGER DEFAULT 0,
  action_end_tick INTEGER DEFAULT 0,
  emotion_valence REAL DEFAULT 0,
  emotion_arousal REAL DEFAULT 3,
  curiosity REAL DEFAULT 100,
  daily_plan TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS world_object_states (
  object_id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  state TEXT DEFAULT 'normal',
  state_description TEXT DEFAULT '',
  current_users TEXT DEFAULT '[]',
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS world_global_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS diary_entries (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  game_day INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  game_day INTEGER NOT NULL,
  game_tick INTEGER NOT NULL,
  description TEXT,
  file_path TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS llm_call_logs (
  id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  character_id TEXT,
  model TEXT NOT NULL,
  prompt_tokens INTEGER DEFAULT 0,
  completion_tokens INTEGER DEFAULT 0,
  cost REAL DEFAULT 0,
  duration_ms INTEGER DEFAULT 0,
  success INTEGER DEFAULT 1,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS content_candidates (
  id TEXT PRIMARY KEY,
  event_id TEXT,
  type TEXT NOT NULL,
  dram_score REAL DEFAULT 0,
  content TEXT NOT NULL,
  character_id TEXT,
  context TEXT,
  tags TEXT DEFAULT '[]',
  reviewed INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 经济系统（Phase 3 / WX-ECON-REQ-001/002/004）。权威状态落库，重启从本 DB 恢复。
CREATE TABLE IF NOT EXISTS character_wallets (
  character_id TEXT PRIMARY KEY,
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
  acquired_day INTEGER,
  acquired_tick INTEGER
);
CREATE INDEX IF NOT EXISTS idx_inventory_owner ON inventory_items(owner_id);

CREATE TABLE IF NOT EXISTS vendor_stock (
  npc_id TEXT NOT NULL,
  good_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  unit_price INTEGER NOT NULL CHECK (unit_price >= 1),
  qty INTEGER NOT NULL CHECK (qty >= 0),
  occupation TEXT DEFAULT '',
  PRIMARY KEY (npc_id, good_id)
);

-- 玩家数值与需求（Phase 4 / WX-NEED-REQ-001）。每角色生命值 + 体力；体力按 game tick 惰性衰减。
CREATE TABLE IF NOT EXISTS character_needs (
  character_id TEXT PRIMARY KEY,
  hp INTEGER NOT NULL DEFAULT 100 CHECK (hp >= 0 AND hp <= 100),
  stamina INTEGER NOT NULL DEFAULT 100 CHECK (stamina >= 0 AND stamina <= 100),
  updated_tick INTEGER NOT NULL DEFAULT 0
);

-- 任务系统（Phase 7 / WX-QUEST-REQ-002）。附加表，既有表零改动；记忆驱动确定性生成、重启恢复。
CREATE TABLE IF NOT EXISTS quests (
  id TEXT PRIMARY KEY,
  giver_id TEXT NOT NULL,
  type TEXT NOT NULL,
  item_name TEXT,
  target_id TEXT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  reward_gold INTEGER NOT NULL DEFAULT 0 CHECK (reward_gold >= 0),
  reward_items TEXT DEFAULT '[]',
  memory_source_id TEXT,
  created_day INTEGER NOT NULL DEFAULT 1,
  created_tick INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_quests_giver ON quests(giver_id);

CREATE TABLE IF NOT EXISTS quest_progress (
  quest_id TEXT NOT NULL,
  receiver_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'offered',
  accepted_day INTEGER,
  accepted_tick INTEGER,
  completed_day INTEGER,
  completed_tick INTEGER,
  PRIMARY KEY (quest_id, receiver_id)
);
CREATE INDEX IF NOT EXISTS idx_quest_progress_receiver ON quest_progress(receiver_id);

-- 声望系统（Phase 8 / WX-REP-REQ-002）。附加表，既有表零改动。
-- (holder_id 对 toward_id) 的有向整数分值，钳于 [-100,100]；缺省（无行）读为 0。
-- 运行期由命令+纯规则在单事务内累积，重启从本世界 DB 恢复（不重置/不重播种覆盖）。
CREATE TABLE IF NOT EXISTS reputation (
  holder_id TEXT NOT NULL,
  toward_id TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0 CHECK (score >= -100 AND score <= 100),
  updated_day INTEGER,
  updated_tick INTEGER,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (holder_id, toward_id)
);
CREATE INDEX IF NOT EXISTS idx_reputation_toward ON reputation(toward_id);

-- 活小镇第二步·关系系统（WX-REL-REQ-001，spec/020）。附加表，既有表零改动。
-- (from_id 对 to_id) 的有向两轴数值：affinity 好感 [-100,100]、familiarity 熟识 [0,100] 只增；
-- label 为当前标签（陌生人/熟人/朋友/恋人/仇人，或出生固定标签如 superior/subordinate）；
-- label_is_fixed=1 时标签恒定不随数值状态机改写（数值仍照常浮动）。
-- daily_key（"day:<gameDay>"）+ daily_affinity_used/daily_familiarity_used 用于每对每日正向累积封顶。
-- 运行期由事件驱动纯规则累积（server/src/simulation/relationship-listener.ts），重启从本世界 DB 恢复。
CREATE TABLE IF NOT EXISTS relationships (
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  affinity INTEGER NOT NULL DEFAULT 0 CHECK (affinity >= -100 AND affinity <= 100),
  familiarity INTEGER NOT NULL DEFAULT 0 CHECK (familiarity >= 0 AND familiarity <= 100),
  label TEXT NOT NULL DEFAULT '陌生人',
  label_is_fixed INTEGER NOT NULL DEFAULT 0,
  daily_key TEXT,
  daily_affinity_used INTEGER NOT NULL DEFAULT 0,
  daily_familiarity_used INTEGER NOT NULL DEFAULT 0,
  updated_day INTEGER,
  updated_tick INTEGER,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_relationships_to ON relationships(to_id);

-- 单行水位线：已处理到 events 表的最大 rowid（水位线扫描路径用，见 WX-REL-REQ-003）。
CREATE TABLE IF NOT EXISTS relationship_watermark (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_rowid INTEGER NOT NULL DEFAULT 0
);

-- 已处理事件 id 去重集：防止 tick_events 订阅路径与水位线扫描路径重复应用同一事件。
CREATE TABLE IF NOT EXISTS relationship_processed_events (
  event_id TEXT PRIMARY KEY
);
`;

export function initDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath ?? process.env.DB_PATH ?? path.resolve("data/mist-town.db");

  const dir = path.dirname(resolvedPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  currentDbPath = resolvedPath;
  db = new Database(resolvedPath);
  db.pragma("journal_mode = WAL");
  db.exec(SCHEMA_SQL);

  runMigrations(db);

  return db;
}

function runMigrations(database: Database.Database): void {
  const hasColumn = database
    .prepare(`PRAGMA table_info(memories)`)
    .all()
    .some((col: any) => col.name === "embedding");
  if (!hasColumn) {
    database.exec(`ALTER TABLE memories ADD COLUMN embedding TEXT DEFAULT NULL`);
  }

  const hasMainAreaPointId = database
    .prepare(`PRAGMA table_info(character_states)`)
    .all()
    .some((col: any) => col.name === "main_area_point_id");
  if (!hasMainAreaPointId) {
    database.exec(`ALTER TABLE character_states ADD COLUMN main_area_point_id TEXT DEFAULT NULL`);
  }

  // 玩家控制层（WX-MOVE-REQ-004）：被控标记 + 像素坐标。旧库缺列即补默认 NULL。
  const characterCols = database
    .prepare(`PRAGMA table_info(character_states)`)
    .all() as { name: string }[];
  const hasCharColumn = (name: string) => characterCols.some((c) => c.name === name);
  if (!hasCharColumn("controlled_by")) {
    database.exec(`ALTER TABLE character_states ADD COLUMN controlled_by TEXT DEFAULT NULL`);
  }
  if (!hasCharColumn("x")) {
    database.exec(`ALTER TABLE character_states ADD COLUMN x INTEGER DEFAULT NULL`);
  }
  if (!hasCharColumn("y")) {
    database.exec(`ALTER TABLE character_states ADD COLUMN y INTEGER DEFAULT NULL`);
  }
  // 多地图（WX-MAP-REQ-003/004）：角色所属图。旧库缺列即补默认 NULL（单图世界恒为 NULL，行为不变）。
  if (!hasCharColumn("map_id")) {
    database.exec(`ALTER TABLE character_states ADD COLUMN map_id TEXT DEFAULT NULL`);
  }

  // WX-ACT-REQ-001（spec/028）：独立的"计划活动展示"字段，与老动作系统（current_action）零耦合。
  // 旧库缺列即补默认 NULL；门控关闭时恒为 NULL，行为不变。
  if (!hasCharColumn("plan_activity_label")) {
    database.exec(`ALTER TABLE character_states ADD COLUMN plan_activity_label TEXT DEFAULT NULL`);
  }

  // WX-GOSSIP-REQ-002：hearsay 溯源三元组。旧库缺列即补默认 NULL，向后兼容（旧记忆读出后这些字段为 undefined）。
  const memCols = database
    .prepare(`PRAGMA table_info(memories)`)
    .all() as { name: string }[];
  const hasMemColumn = (name: string) => memCols.some((c) => c.name === name);
  if (!hasMemColumn("source_character_id")) {
    database.exec(`ALTER TABLE memories ADD COLUMN source_character_id TEXT DEFAULT NULL`);
  }
  if (!hasMemColumn("via_character_id")) {
    database.exec(`ALTER TABLE memories ADD COLUMN via_character_id TEXT DEFAULT NULL`);
  }
  if (!hasMemColumn("generation")) {
    database.exec(`ALTER TABLE memories ADD COLUMN generation INTEGER DEFAULT NULL`);
  }
}

export function getDb(): Database.Database {
  if (!db) {
    throw new Error("Database not initialized. Call initDatabase() first.");
  }
  return db;
}

export function getDbPath(): string {
  if (!currentDbPath) {
    throw new Error("Database not initialized. Call initDatabase() first.");
  }
  return currentDbPath;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
