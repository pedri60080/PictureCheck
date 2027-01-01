import { CODE_LIFETIME, DAY, EMPTY_GROUP_TTL, IDLE_GROUP_TTL, PHOTO_TTL } from "./rules.js";

export async function deleteGroup(env, id) {
  const { results } = await env.DB.prepare("SELECT id FROM photos WHERE group_id = ?").bind(id).all();
  for (let i = 0; i < results.length; i += 500)
    await env.PHOTOS.delete(results.slice(i, i + 500).map((p) => p.id));
  await env.DB.batch([
    "DELETE FROM votes WHERE photo_id IN (SELECT id FROM photos WHERE group_id = ?)",
    "DELETE FROM reports WHERE photo_id IN (SELECT id FROM photos WHERE group_id = ?)",
    "DELETE FROM verdicts WHERE photo_id IN (SELECT id FROM photos WHERE group_id = ?)",
    "DELETE FROM photos WHERE group_id = ?",
    "DELETE FROM comments WHERE group_id = ?",
    "DELETE FROM chooser_points WHERE word_id IN (SELECT id FROM words WHERE group_id = ?)",
    "DELETE FROM refusals WHERE word_id IN (SELECT id FROM words WHERE group_id = ?)",
    "DELETE FROM words WHERE group_id = ?",
    "DELETE FROM outbox WHERE group_id = ?",
    "DELETE FROM players WHERE group_id = ?",
    "DELETE FROM groups WHERE id = ?",
  ].map((s) => env.DB.prepare(s).bind(id)));
}

export async function cleanup(env, now = Date.now()) {
  const db = env.DB;
  const stale = await db.prepare(
    `SELECT id FROM groups g WHERE active < ?1
       OR (active < ?2 AND (SELECT COUNT(*) FROM players WHERE group_id = g.id AND status = 'active') < 2)
     LIMIT 5`).bind(now - IDLE_GROUP_TTL, now - EMPTY_GROUP_TTL).all();
  for (const g of stale.results) await deleteGroup(env, g.id);

  const old = await db.prepare("SELECT id FROM photos WHERE created < ? AND status != 'pending' AND status != 'gone' LIMIT 20")
    .bind(now - PHOTO_TTL).all();
  if (old.results.length) {
    await env.PHOTOS.delete(old.results.map((p) => p.id));
    await db.batch(old.results.map((p) => db.prepare("UPDATE photos SET status = 'gone' WHERE id = ?").bind(p.id)));
  }
  await db.prepare("DELETE FROM codes WHERE sent < ?").bind(now - CODE_LIFETIME).run();
  await db.prepare("DELETE FROM limits WHERE day < ?").bind(new Date(now - DAY).toISOString().slice(0, 10)).run();
}
