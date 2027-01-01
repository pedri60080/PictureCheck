// Het schema wordt bij het eerste verzoek aangemaakt, zodat uitrollen geen losse migratiestap nodig heeft.
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, day TEXT NOT NULL, n INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_public INTEGER NOT NULL,
     host_id TEXT NOT NULL, picker_id TEXT NOT NULL, picker_since INTEGER NOT NULL,
     created INTEGER NOT NULL, active INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, name TEXT NOT NULL,
     token_hash TEXT NOT NULL, status TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0,
     push TEXT, joined INTEGER NOT NULL, UNIQUE (group_id, token_hash))`,
  `CREATE TABLE IF NOT EXISTS words (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word TEXT NOT NULL,
     chosen_by TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
     status TEXT NOT NULL, winner_id TEXT, points INTEGER)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS words_one_open ON words (group_id) WHERE status = 'open'`,
  `CREATE INDEX IF NOT EXISTS words_group ON words (group_id, created)`,
  `CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word_id TEXT NOT NULL,
     player_id TEXT NOT NULL, created INTEGER NOT NULL, review_at INTEGER, status TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS photos_one_pending ON photos (word_id, player_id) WHERE status = 'pending'`,
  // 'held' is een foto waarmee iemand pokert: bewaard, maar nog niet ingestuurd.
  `CREATE UNIQUE INDEX IF NOT EXISTS photos_one_active ON photos (word_id, player_id) WHERE status IN ('pending', 'held')`,
  `CREATE INDEX IF NOT EXISTS photos_word ON photos (word_id, created)`,
  `CREATE TABLE IF NOT EXISTS votes (photo_id TEXT NOT NULL, player_id TEXT NOT NULL, up INTEGER NOT NULL,
     PRIMARY KEY (photo_id, player_id))`,
  `CREATE TABLE IF NOT EXISTS reports (photo_id TEXT NOT NULL, player_id TEXT NOT NULL,
     PRIMARY KEY (photo_id, player_id))`,
  // Wie het lopende woord afkeurt. Bij genoeg stemmen krijgt het woord de status 'refused'.
  `CREATE TABLE IF NOT EXISTS refusals (word_id TEXT NOT NULL, player_id TEXT NOT NULL,
     PRIMARY KEY (word_id, player_id))`,
  // Wat een woord de kiezer opleverde (of kostte).
  `CREATE TABLE IF NOT EXISTS chooser_points (word_id TEXT PRIMARY KEY, points INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word_id TEXT NOT NULL,
     player_id TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS comments_word ON comments (word_id, created)`,
  // Oudere versies konden een score onder 0 zetten.
  `UPDATE players SET score = 0 WHERE score < 0`,
];

let ready;
export function ensureSchema(db) {
  ready ??= db.batch(STATEMENTS.map((s) => db.prepare(s))).catch((e) => {
    ready = undefined;
    throw e;
  });
  return ready;
}
