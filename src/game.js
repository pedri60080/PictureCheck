// Het spelverloop: beoordelen, punten toekennen en woorden laten vervallen.
import { penaltyFor, pointsFor, reportsNeeded, verdict } from "./rules.js";
import { notify } from "./notify.js";

export const currentWord = (db, groupId) =>
  db.prepare("SELECT * FROM words WHERE group_id = ? ORDER BY created DESC, rowid DESC LIMIT 1").bind(groupId).first();

export const pendingPhotos = async (db, wordId) =>
  (await db.prepare("SELECT * FROM photos WHERE word_id = ? AND status = 'pending' ORDER BY created, rowid")
    .bind(wordId).all()).results;

// Werkt de stand van een groep bij. Veilig om vaak en gelijktijdig aan te roepen.
export async function tick(env, ctx, groupId, now = Date.now()) {
  const db = env.DB;
  for (let i = 0; i < 40; i++) {
    const group = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(groupId).first();
    if (!group) return;
    const word = await currentWord(db, groupId);
    if (!word || word.status !== "open") return;
    const [photo] = await pendingPhotos(db, word.id);

    if (!photo) {
      if (now < word.expires) return;
      const res = await db.batch([
        db.prepare(`UPDATE groups SET picker_id = host_id, picker_since = ?1 WHERE id = ?2
                    AND EXISTS (SELECT 1 FROM words WHERE id = ?3 AND status = 'open')`).bind(now, groupId, word.id),
        db.prepare(`UPDATE words SET status = 'expired' WHERE id = ?1 AND status = 'open'
                    AND NOT EXISTS (SELECT 1 FROM photos WHERE word_id = ?1 AND status = 'pending')`).bind(word.id),
        // Wie te lang pokert, is te laat.
        db.prepare(`UPDATE photos SET status = 'late' WHERE word_id = ?1 AND status = 'held'
                    AND EXISTS (SELECT 1 FROM words WHERE id = ?1 AND status = 'expired')`).bind(word.id),
      ]);
      if (res[1].meta.changes)
        ctx.waitUntil(notify(env, group, { only: [group.host_id] }, `"${word.word}" is vervallen. Kies een nieuw woord.`));
      return;
    }

    if (!photo.review_at) {
      const res = await db.prepare("UPDATE photos SET review_at = ? WHERE id = ? AND review_at IS NULL")
        .bind(now, photo.id).run();
      if (res.meta.changes)
        ctx.waitUntil(notify(env, group, { except: [photo.player_id] }, `Nieuwe foto van "${word.word}". Duim omhoog?`));
      continue;
    }

    const tally = await db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM players WHERE group_id = ?1 AND status = 'active' AND id != ?2) AS voters,
         COALESCE(SUM(v.up = 1), 0) AS up, COALESCE(SUM(v.up = 0), 0) AS down
       FROM votes v JOIN players p ON p.id = v.player_id AND p.status = 'active' WHERE v.photo_id = ?3`)
      .bind(groupId, photo.player_id, photo.id).first();
    const result = verdict(tally.up, tally.down, tally.voters, now - photo.review_at);
    if (!result) return;

    if (result === "rejected") {
      const res = await db.prepare("UPDATE photos SET status = 'rejected' WHERE id = ? AND status = 'pending'")
        .bind(photo.id).run();
      if (res.meta.changes)
        ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, `Je foto van "${word.word}" is afgekeurd.`));
      continue;
    }

    const points = pointsFor(photo.created - word.created);
    const stillPending = "EXISTS (SELECT 1 FROM photos WHERE id = ?1 AND status = 'pending')";
    const res = await db.batch([
      db.prepare(`UPDATE players SET score = score + ?2 WHERE id = ?3 AND ${stillPending}`)
        .bind(photo.id, points, photo.player_id),
      db.prepare(`UPDATE words SET status = 'won', winner_id = ?2, points = ?3 WHERE id = ?4 AND ${stillPending}`)
        .bind(photo.id, photo.player_id, points, word.id),
      db.prepare(`UPDATE groups SET picker_id = ?2, picker_since = ?3 WHERE id = ?4 AND ${stillPending}`)
        .bind(photo.id, photo.player_id, now, groupId),
      db.prepare("UPDATE photos SET status = 'approved' WHERE id = ? AND status = 'pending'").bind(photo.id),
      db.prepare("UPDATE photos SET status = 'late' WHERE word_id = ? AND status IN ('pending', 'held')").bind(word.id),
    ]);
    if (res[3].meta.changes) {
      const winner = await db.prepare("SELECT name FROM players WHERE id = ?").bind(photo.player_id).first();
      ctx.waitUntil(notify(env, group, { except: [photo.player_id] }, `${winner.name} wint "${word.word}" (+${points}).`));
      ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, `Gewonnen! +${points} punten. Kies het volgende woord.`));
    }
    return;
  }
}

// Telt de meldingen en geeft minpunten zodra het er genoeg zijn. Punten die de foto al opleverde vervallen ook.
export async function judgeReports(env, ctx, group, photo) {
  const db = env.DB;
  const tally = await db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM players WHERE group_id = ?1 AND status = 'active' AND id != ?2) AS others,
       (SELECT COUNT(*) FROM reports r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.photo_id = ?3) AS reports`)
    .bind(group.id, photo.player_id, photo.id).first();
  if (tally.reports < reportsNeeded(tally.others)) return;

  const word = await db.prepare("SELECT * FROM words WHERE id = ?").bind(photo.word_id).first();
  const won = photo.status === "approved";
  const penalty = penaltyFor(won ? word.points : pointsFor(photo.created - word.created));
  const minus = penalty + (won ? word.points : 0);
  const unchanged = "EXISTS (SELECT 1 FROM photos WHERE id = ?1 AND status = ?2)";
  const res = await db.batch([
    db.prepare(`UPDATE players SET score = MAX(0, score - ?3) WHERE id = ?4 AND ${unchanged}`)
      .bind(photo.id, photo.status, minus, photo.player_id),
    ...(won ? [db.prepare(`UPDATE words SET status = 'fake', points = ?3 WHERE id = ?4 AND ${unchanged}`)
      .bind(photo.id, photo.status, -penalty, word.id)] : []),
    db.prepare("UPDATE photos SET status = 'fake' WHERE id = ?1 AND status = ?2").bind(photo.id, photo.status),
  ]);
  if (!res.at(-1).meta.changes) return;
  const faker = await db.prepare("SELECT name FROM players WHERE id = ?").bind(photo.player_id).first();
  ctx.waitUntil(notify(env, group, { except: [photo.player_id] }, `De foto van ${faker.name} bij "${word.word}" is fake: ${penalty} strafpunten.`));
  ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, `Je foto van "${word.word}" is als fake gemeld: ${penalty} strafpunten${won ? ", en de punten van de foto vervallen" : ""}.`));
}
