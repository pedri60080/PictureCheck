// Het schema wordt bij het eerste verzoek aangemaakt, zodat uitrollen geen losse migratiestap nodig heeft.
export const STATEMENTS = [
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
  // Wanneer een foto is afgekeurd of fake bleek, voor de plek in de chat.
  `CREATE TABLE IF NOT EXISTS verdicts (photo_id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, word_id TEXT NOT NULL,
     player_id TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS comments_word ON comments (word_id, created)`,
  // Accounts zijn optioneel. De spelers van een account hebben als token_hash "account:<id>".
  `CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS codes (email TEXT NOT NULL, token_hash TEXT NOT NULL, code_hash TEXT NOT NULL,
     sent INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, token_hash))`,
  // Oudere versies konden een score onder 0 zetten.
  `UPDATE players SET score = 0 WHERE score < 0`,
];

// Eenmalige stap naar de regels met Pinkies: iedereen begint op 0 en oude woorden horen bij geen spel (game 0).
const PINKIES = [
  `ALTER TABLE groups ADD COLUMN zone TEXT NOT NULL DEFAULT 'Europe/Amsterdam'`,
  `ALTER TABLE groups ADD COLUMN game INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE groups ADD COLUMN picker_open INTEGER NOT NULL DEFAULT 0`, // 1: gemeld dat iedereen mag kiezen
  `ALTER TABLE groups ADD COLUMN champion_id TEXT`,
  `ALTER TABLE groups ADD COLUMN champion_score INTEGER`,
  `ALTER TABLE players ADD COLUMN wins INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE words ADD COLUMN game INTEGER NOT NULL DEFAULT 1`,
  // Een ingetrokken stem blijft bewaard, want de wachttijd loopt door.
  `ALTER TABLE refusals ADD COLUMN created INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE refusals ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0`,
  // Meldingen die wachten tot de nachtrust voorbij is. Een nieuwe vervangt de vorige met dezelfde tag.
  `CREATE TABLE outbox (player_id TEXT NOT NULL, tag TEXT NOT NULL, group_id TEXT NOT NULL, key TEXT NOT NULL,
     params TEXT NOT NULL, PRIMARY KEY (player_id, tag))`,
  `UPDATE players SET score = 0`,
  `UPDATE words SET game = 0 WHERE status != 'open'`,
  `UPDATE groups SET picker_open = 1`,
  `INSERT INTO meta (key, value) VALUES ('rules', 'pinkies')`,
];

export async function prepare(db) {
  const batch = (statements) => db.batch(statements.map((s) => db.prepare(s)));
  const done = () => db.prepare("SELECT 1 FROM meta WHERE key = 'rules'").first();
  await batch(STATEMENTS);
  if (await done()) return;
  // Doen twee servers dit tegelijk, dan mislukt de tweede in zijn geheel.
  await batch(PINKIES).catch(async (e) => { if (!(await done())) throw e; });
}

let ready;
export function ensureSchema(db) {
  ready ??= prepare(db).catch((e) => {
    ready = undefined;
    throw e;
  });
  return ready;
}
