// Het spelverloop: beoordelen, punten toekennen en woorden laten vervallen.
import * as R from "./rules.js";
import { playTime } from "./clock.js";
import { notify } from "./notify.js";

export const currentWord = (db, groupId) =>
  db.prepare("SELECT * FROM words WHERE group_id = ? ORDER BY created DESC, rowid DESC LIMIT 1").bind(groupId).first();

export const pendingPhotos = async (db, wordId) =>
  (await db.prepare("SELECT * FROM photos WHERE word_id = ? AND status = 'pending' ORDER BY created, rowid")
    .bind(wordId).all()).results;

// Wat een foto waard is die op dit moment wordt ingestuurd.
export const worth = (word, at, zone) => R.pointsFor(playTime(word.created, at, zone));

// Iedereen mag kiezen als het vorige woord niets opleverde, of als wie aan de beurt is te lang wacht.
export const anyoneChooses = (word, group, now) => ["refused", "expired"].includes(word?.status)
  || playTime(group.picker_since, now, group.zone, R.PICK_TIMEOUT) >= R.PICK_TIMEOUT;

// Werkt de stand van een groep bij. Veilig om vaak en gelijktijdig aan te roepen.
export async function tick(env, ctx, groupId, now = Date.now()) {
  const db = env.DB;
  for (let i = 0; i < 40; i++) {
    const group = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(groupId).first();
    if (!group) return;
    const word = await currentWord(db, groupId);
    if (word?.status !== "open") {
      await finishGame(env, ctx, group, now);
      await openChoice(env, ctx, group.id, word, now);
      return;
    }
    const pending = await pendingPhotos(db, word.id);
    // Vertrekt er een speler, dan kunnen de meldingen en stemmen die er al liggen ineens genoeg zijn.
    let faked = false;
    for (const p of pending) faked = await judgeReports(env, ctx, group, p) || faked;
    if (faked) continue;
    const [photo] = pending;

    if (!photo) {
      if (now < word.expires) {
        // Na de eerste uren ligt het vast, ook als er door een vertrek ineens genoeg stemmen zijn.
        if (playTime(word.created, now, group.zone) < R.REFUSE_WINDOW) await judgeRefusals(env, ctx, group, word);
        return;
      }
      // Straf voor de kiezer, maar niet als er niemand was om het woord te raden.
      const tooHard = `EXISTS (SELECT 1 FROM words WHERE id = ?1 AND status = 'open')
        AND NOT EXISTS (SELECT 1 FROM photos WHERE word_id = ?1 AND status = 'pending')
        AND EXISTS (SELECT 1 FROM players WHERE group_id = ?2 AND status = 'active' AND id != ?3)`;
      const res = await db.batch([
        db.prepare(`UPDATE players SET score = MAX(0, score - ?4) WHERE id = ?3 AND ${tooHard}`)
          .bind(word.id, groupId, word.chosen_by, R.TOO_HARD_PENALTY),
        db.prepare(`INSERT OR IGNORE INTO chooser_points SELECT ?1, ?4 WHERE ${tooHard}`)
          .bind(word.id, groupId, word.chosen_by, -R.TOO_HARD_PENALTY),
        db.prepare("UPDATE groups SET picker_open = 1 WHERE id = ?").bind(groupId), // de melding hieronder zegt het al
        db.prepare(`UPDATE words SET status = 'expired' WHERE id = ?1 AND status = 'open'
                    AND NOT EXISTS (SELECT 1 FROM photos WHERE word_id = ?1 AND status = 'pending')`).bind(word.id),
        // Wie te lang pokert, is te laat.
        db.prepare(`UPDATE photos SET status = 'late' WHERE word_id = ?1 AND status = 'held'
                    AND EXISTS (SELECT 1 FROM words WHERE id = ?1 AND status = 'expired')`).bind(word.id),
      ]);
      if (res[3].meta.changes) {
        const punished = res[1].meta.changes > 0, params = { word: word.word, penalty: R.TOO_HARD_PENALTY };
        ctx.waitUntil(notify(env, group, { except: punished ? [word.chosen_by] : [] }, "expired", params));
        if (punished) ctx.waitUntil(notify(env, group, { only: [word.chosen_by] }, "tooHard", params));
      }
      return;
    }

    if (!photo.review_at) {
      const res = await db.prepare("UPDATE photos SET review_at = ? WHERE id = ? AND review_at IS NULL")
        .bind(now, photo.id).run();
      if (res.meta.changes)
        ctx.waitUntil(notify(env, group, { except: [photo.player_id] }, "newPhoto", { word: word.word }));
      continue;
    }

    const tally = await db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM players WHERE group_id = ?1 AND status = 'active' AND id != ?2) AS voters,
         COALESCE(SUM(v.up = 1), 0) AS up, COALESCE(SUM(v.up = 0), 0) AS down
       FROM votes v JOIN players p ON p.id = v.player_id AND p.status = 'active' WHERE v.photo_id = ?3`)
      .bind(groupId, photo.player_id, photo.id).first();
    const result = R.verdict(tally.up, tally.down, tally.voters, playTime(photo.review_at, now, group.zone));
    if (!result) return;

    const stillPending = "EXISTS (SELECT 1 FROM photos WHERE id = ?1 AND status = 'pending')";
    if (result === "rejected") {
      const res = await db.batch([
        db.prepare(`UPDATE players SET score = MAX(0, score - ?2) WHERE id = ?3 AND ${stillPending}`)
          .bind(photo.id, R.REJECTED_PENALTY, photo.player_id),
        db.prepare("INSERT OR REPLACE INTO verdicts SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1 AND status = 'pending')")
          .bind(photo.id, Date.now()),
        db.prepare("UPDATE photos SET status = 'rejected' WHERE id = ? AND status = 'pending'").bind(photo.id),
      ]);
      if (res.at(-1).meta.changes)
        ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, "rejected", { word: word.word, penalty: R.REJECTED_PENALTY }));
      continue;
    }

    const points = worth(word, photo.created, group.zone);
    const bonus = R.bonusFor(points);
    const res = await db.batch([
      db.prepare(`UPDATE players SET score = score + ?2 WHERE id = ?3 AND ${stillPending}`)
        .bind(photo.id, points, photo.player_id),
      db.prepare(`UPDATE players SET score = score + ?2 WHERE id = ?3 AND ${stillPending}`)
        .bind(photo.id, bonus, word.chosen_by),
      db.prepare(`INSERT OR IGNORE INTO chooser_points SELECT ?2, ?3 WHERE ${stillPending}`)
        .bind(photo.id, word.id, bonus),
      db.prepare(`UPDATE words SET status = 'won', winner_id = ?2, points = ?3 WHERE id = ?4 AND ${stillPending}`)
        .bind(photo.id, photo.player_id, points, word.id),
      db.prepare(`UPDATE groups SET picker_id = ?2, picker_since = ?3, picker_open = 0 WHERE id = ?4 AND ${stillPending}`)
        .bind(photo.id, photo.player_id, now, groupId),
      db.prepare("UPDATE photos SET status = 'approved' WHERE id = ? AND status = 'pending'").bind(photo.id),
      db.prepare("UPDATE photos SET status = 'late' WHERE word_id = ? AND status IN ('pending', 'held')").bind(word.id),
    ]);
    if (res[5].meta.changes) {
      const winner = await db.prepare("SELECT name FROM players WHERE id = ?").bind(photo.player_id).first();
      ctx.waitUntil(notify(env, group, { except: [photo.player_id, word.chosen_by] }, "won", { name: winner.name, word: word.word, points }));
      ctx.waitUntil(notify(env, group, { only: [word.chosen_by] }, "wonYours", { name: winner.name, word: word.word, bonus }));
      ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, "youWon", { points }));
    }
  }
}

// Heeft iemand genoeg Pinkies, dan is het spel uit: een beker erbij en iedereen weer op 0.
// Komen er twee tegelijk over de grens, dan wint de hoogste, en bij gelijke stand de fotograaf (die is nu aan de beurt).
async function finishGame(env, ctx, group, now) {
  const db = env.DB;
  const top = await db.prepare(
    "SELECT id, name, score FROM players WHERE group_id = ? AND status = 'active' AND score >= ? ORDER BY score DESC, id = ? DESC LIMIT 1")
    .bind(group.id, R.GOAL, group.picker_id).first();
  if (!top) return;
  const sameGame = "EXISTS (SELECT 1 FROM groups WHERE id = ?1 AND game = ?2)";
  const res = await db.batch([
    db.prepare(`UPDATE players SET wins = wins + 1 WHERE id = ?3 AND ${sameGame}`).bind(group.id, group.game, top.id),
    db.prepare(`UPDATE players SET score = 0 WHERE group_id = ?1 AND ${sameGame}`).bind(group.id, group.game),
    db.prepare(`UPDATE groups SET game = game + 1, champion_id = ?3, champion_score = ?4, picker_id = ?3, picker_since = ?5, picker_open = 0
                WHERE id = ?1 AND game = ?2`).bind(group.id, group.game, top.id, top.score, now),
  ]);
  if (!res[2].meta.changes) return;
  const tag = `${group.id}:spel`;
  ctx.waitUntil(notify(env, group, { except: [top.id] }, "gameWon", { name: top.name, points: top.score }, tag));
  ctx.waitUntil(notify(env, group, { only: [top.id] }, "youWonGame", { points: top.score }, tag));
}

// Kiest wie aan de beurt is niet op tijd, dan krijgt de rest een keer bericht dat iedereen mag.
async function openChoice(env, ctx, groupId, word, now) {
  const group = await env.DB.prepare("SELECT * FROM groups WHERE id = ?").bind(groupId).first();
  if (!group || group.picker_open || !anyoneChooses(word, group, now)) return;
  const res = await env.DB.prepare("UPDATE groups SET picker_open = 1 WHERE id = ? AND picker_open = 0").bind(groupId).run();
  const known = ["refused", "expired"].includes(word?.status); // dat stond al in de melding over dat woord
  if (res.meta.changes && !known) ctx.waitUntil(notify(env, group, { except: [group.picker_id] }, "anyone", {}));
}

// Genoeg afkeuringen: het woord vervalt, de kiezer krijgt een kleine straf en iedereen mag een nieuw woord kiezen.
async function judgeRefusals(env, ctx, group, word) {
  const db = env.DB;
  const tally = await db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM players WHERE group_id = ?1 AND status = 'active' AND id != ?2) AS others,
       (SELECT COUNT(*) FROM refusals r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.word_id = ?3 AND NOT r.withdrawn) AS refusals`)
    .bind(group.id, word.chosen_by, word.id).first();
  if (tally.refusals < R.refusalsNeeded(tally.others)) return;
  const refusable = `EXISTS (SELECT 1 FROM words WHERE id = ?1 AND status = 'open')
    AND NOT EXISTS (SELECT 1 FROM photos WHERE word_id = ?1 AND status = 'pending')`;
  const res = await db.batch([
    db.prepare(`UPDATE players SET score = MAX(0, score - ?2) WHERE id = ?3 AND ${refusable}`)
      .bind(word.id, R.REFUSED_PENALTY, word.chosen_by),
    db.prepare(`INSERT OR IGNORE INTO chooser_points SELECT ?1, ?2 WHERE ${refusable}`).bind(word.id, -R.REFUSED_PENALTY),
    db.prepare(`UPDATE words SET status = 'refused' WHERE id = ?1 AND status = 'open'
                AND NOT EXISTS (SELECT 1 FROM photos WHERE word_id = ?1 AND status = 'pending')`).bind(word.id),
    db.prepare(`UPDATE photos SET status = 'late' WHERE word_id = ?1 AND status = 'held'
                AND EXISTS (SELECT 1 FROM words WHERE id = ?1 AND status = 'refused')`).bind(word.id),
    db.prepare("UPDATE groups SET picker_open = 1 WHERE id = ?").bind(group.id), // de melding hieronder zegt het al
  ]);
  if (!res[2].meta.changes) return;
  ctx.waitUntil(notify(env, group, { except: [word.chosen_by] }, "refused", { word: word.word }));
  ctx.waitUntil(notify(env, group, { only: [word.chosen_by] }, "refusedYours", { word: word.word, penalty: R.REFUSED_PENALTY }));
}

// Telt de meldingen en geeft minpunten zodra het er genoeg zijn (dan is het antwoord true). Punten die de foto al opleverde vervallen ook.
export async function judgeReports(env, ctx, group, photo) {
  const db = env.DB;
  const tally = await db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM players WHERE group_id = ?1 AND status = 'active' AND id != ?2) AS others,
       (SELECT COUNT(*) FROM reports r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.photo_id = ?3) AS reports`)
    .bind(group.id, photo.player_id, photo.id).first();
  if (tally.reports < R.reportsNeeded(tally.others)) return;

  const word = await db.prepare("SELECT * FROM words WHERE id = ?").bind(photo.word_id).first();
  const won = photo.status === "approved";
  const penalty = R.penaltyFor(won ? word.points : worth(word, photo.created, group.zone));
  const minus = penalty + (won ? word.points : 0);
  // Het woord is dan toch niet gehaald, dus ook de kiezer levert de punten weer in.
  const bonus = won && await db.prepare("SELECT points FROM chooser_points WHERE word_id = ?").bind(word.id).first();
  const unchanged = "EXISTS (SELECT 1 FROM photos WHERE id = ?1 AND status = ?2)";
  const res = await db.batch([
    db.prepare(`UPDATE players SET score = MAX(0, score - ?3) WHERE id = ?4 AND ${unchanged}`)
      .bind(photo.id, photo.status, minus, photo.player_id),
    ...(won ? [db.prepare(`UPDATE words SET status = 'fake', points = ?3 WHERE id = ?4 AND ${unchanged}`)
      .bind(photo.id, photo.status, -penalty, word.id)] : []),
    ...(bonus ? [
      db.prepare(`UPDATE players SET score = MAX(0, score - ?3) WHERE id = ?4 AND ${unchanged}`)
        .bind(photo.id, photo.status, bonus.points, word.chosen_by),
      db.prepare(`DELETE FROM chooser_points WHERE word_id = ?3 AND ${unchanged}`).bind(photo.id, photo.status, word.id),
    ] : []),
    db.prepare(`INSERT OR REPLACE INTO verdicts SELECT ?1, ?3 WHERE ${unchanged}`).bind(photo.id, photo.status, Date.now()),
    db.prepare("UPDATE photos SET status = 'fake' WHERE id = ?1 AND status = ?2").bind(photo.id, photo.status),
  ]);
  if (!res.at(-1).meta.changes) return;
  const faker = await db.prepare("SELECT name FROM players WHERE id = ?").bind(photo.player_id).first();
  ctx.waitUntil(notify(env, group, { except: [photo.player_id] }, "faked", { name: faker.name, word: word.word, penalty }));
  ctx.waitUntil(notify(env, group, { only: [photo.player_id] }, won ? "youFakedWon" : "youFaked", { word: word.word, penalty }));
  return true;
}
