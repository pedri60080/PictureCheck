import { ensureSchema } from "./schema.js";
import * as R from "./rules.js";
import { HttpError, fail, json, uuid, sha256, clean } from "./util.js";
import { checkTurnstile, ipKey, limit } from "./guard.js";
import { validSubscription } from "./push.js";
import { notify, vapidKeys } from "./notify.js";
import { judgeReports, tick, currentWord, pendingPhotos } from "./game.js";
import { cleanup, deleteGroup } from "./cleanup.js";

const ID = "([0-9a-f-]{36})";
const routes = [];
const route = (method, path, handler) => routes.push([method, new RegExp(`^/api${path.replaceAll(":id", ID)}$`), handler]);

async function tokenHash(request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!/^[0-9a-f-]{36}$/.test(token)) fail(401, "Onbekende speler.");
  return sha256(token);
}

// De speler moet actief lid zijn van de groep.
async function member(c, groupId) {
  const me = await c.env.DB.prepare("SELECT * FROM players WHERE group_id = ? AND token_hash = ?")
    .bind(groupId, await tokenHash(c.request)).first();
  if (!me || me.status !== "active") fail(403, "Je doet niet mee aan deze groep.");
  const group = await c.env.DB.prepare("SELECT * FROM groups WHERE id = ?").bind(groupId).first();
  return { me, group };
}
async function host(c, groupId) {
  const m = await member(c, groupId);
  if (m.group.host_id !== m.me.id) fail(403, "Alleen de spelleider kan dit.");
  return m;
}
const touch = (db, id) => db.prepare("UPDATE groups SET active = ? WHERE id = ?").bind(Date.now(), id).run();
const body = async (request) => {
  if (Number(request.headers.get("content-length") || 0) > 5000) fail(413, "Verzoek te groot.");
  return request.json().catch(() => fail(400, "Ongeldig verzoek."));
};

route("GET", "/config", async (c) =>
  json({
    turnstile: c.env.TURNSTILE_SECRET && c.env.TURNSTILE_SITE_KEY ? c.env.TURNSTILE_SITE_KEY : null,
    vapid: (await vapidKeys(c.env.DB)).publicKey,
    // Feature flag voor de testfase: alleen de waarde "false" laat ook bestaande foto's toe.
    cameraRequired: c.env.CAMERA_REQUIRED !== "false",
  }));

// Open groepen, voor de openbare lijst. Alleen naam en aantal spelers.
route("GET", "/public", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT g.id, g.name, COUNT(p.id) AS players FROM groups g
     JOIN players p ON p.group_id = g.id AND p.status = 'active'
     WHERE g.is_public = 1 GROUP BY g.id ORDER BY g.active DESC LIMIT 50`).all();
  return json(results);
});

route("GET", "/mine", async (c) => {
  const { results } = await c.env.DB.prepare(
    // Het woord is alleen voor leden, niet voor wie nog op akkoord wacht.
    `SELECT g.id, g.name, p.status,
       (SELECT w.word FROM words w WHERE w.group_id = g.id AND w.status = 'open' AND p.status = 'active' ORDER BY w.created DESC LIMIT 1) AS word
     FROM players p JOIN groups g ON g.id = p.group_id
     WHERE p.token_hash = ? AND p.status NOT IN ('removed', 'left') ORDER BY g.active DESC`).bind(await tokenHash(c.request)).all();
  return json(results);
});

route("POST", "/groups", async (c) => {
  const b = await body(c.request);
  const hash = await tokenHash(c.request);
  const name = clean(b.name, 40, "een groepsnaam");
  const player = clean(b.player, 20, "je naam");
  await checkTurnstile(c.env, c.request, b.turnstile);
  const ip = await ipKey(c.env.DB, c.request);
  await limit(c.env.DB, `create:${ip}`, R.LIMITS.createPerIp, "Je kunt vandaag geen nieuwe groepen meer maken.");
  await limit(c.env.DB, "create:all", R.LIMITS.createGlobal, "Vandaag zijn er te veel groepen gemaakt. Probeer het morgen.");
  const [groupId, playerId, now] = [uuid(), uuid(), Date.now()];
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO groups VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(groupId, name, b.isPublic ? 1 : 0, playerId, playerId, now, now, now),
    c.env.DB.prepare("INSERT INTO players (id, group_id, name, token_hash, status, joined) VALUES (?, ?, ?, ?, 'active', ?)")
      .bind(playerId, groupId, player, hash, now),
  ]);
  return json({ id: groupId }, 201);
});

// Wat iemand met de link mag zien voordat hij meedoet.
route("GET", "/groups/:id/invite", async (c, id) => {
  const group = await c.env.DB.prepare("SELECT name, is_public FROM groups WHERE id = ?").bind(id).first();
  if (!group) fail(404, "Deze groep bestaat niet (meer).");
  const me = await c.env.DB.prepare("SELECT status FROM players WHERE group_id = ? AND token_hash = ?")
    .bind(id, await tokenHash(c.request)).first();
  return json({ name: group.name, isPublic: !!group.is_public, status: me?.status ?? null });
});

route("POST", "/groups/:id/join", async (c, id) => {
  const db = c.env.DB;
  const b = await body(c.request);
  const hash = await tokenHash(c.request);
  const name = clean(b.player, 20, "je naam");
  const group = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(id).first();
  if (!group) fail(404, "Deze groep bestaat niet (meer).");
  const me = await db.prepare("SELECT status FROM players WHERE group_id = ? AND token_hash = ?").bind(id, hash).first();
  if (me?.status === "removed") fail(403, "Je bent uit deze groep verwijderd.");
  if (me && me.status !== "left") return json({ status: me.status });
  await limit(db, `join:${await ipKey(db, c.request)}`, R.LIMITS.joinPerIp, "Te vaak aangemeld vandaag.");
  const status = group.is_public ? "pending" : "active";
  const counts = await db.prepare(
    `SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'pending'), 0) AS pending,
       COALESCE(SUM(lower(name) = lower(?2) AND status NOT IN ('removed', 'left')), 0) AS same FROM players WHERE group_id = ?1`)
    .bind(id, name).first();
  if (counts.same) fail(409, "Die naam is al bezet in deze groep.");
  if (counts.active >= R.MAX_PLAYERS) fail(409, "Deze groep is vol.");
  if (status === "pending" && counts.pending >= R.MAX_REQUESTS) fail(409, "Er wachten al te veel mensen.");
  // Wie eerder zelf wegging, komt terug met zijn oude punten, maar sluit achteraan aan.
  await db.prepare(`INSERT INTO players (id, group_id, name, token_hash, status, joined) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (group_id, token_hash) DO UPDATE SET name = excluded.name, status = excluded.status, joined = excluded.joined WHERE status = 'left'`)
    .bind(uuid(), id, name, hash, status, Date.now()).run();
  if (status === "pending")
    c.ctx.waitUntil(notify(c.env, group, { only: [group.host_id] }, `${name} wil meedoen.`));
  else await touch(db, id);
  return json({ status }, 201);
});

// Wie mag een nieuw woord kiezen? Na een afgekeurd woord iedereen, en dan telt het eerste.
const mayChoose = (word, group, me, now) => word?.status === "refused" || group.picker_id === me.id
  || (group.host_id === me.id && now - group.picker_since >= R.PICK_TIMEOUT);

const votesOn = async (db, photoId) =>
  (await db.prepare("SELECT v.player_id, v.up FROM votes v JOIN players p ON p.id = v.player_id AND p.status = 'active' WHERE v.photo_id = ?").bind(photoId).all()).results;

// Wie het woord afkeurt. Stemmen van verwijderde spelers tellen niet mee.
const refusalsOn = async (db, wordId) =>
  (await db.prepare("SELECT r.player_id AS id FROM refusals r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.word_id = ?")
    .bind(wordId).all()).results.map((r) => r.id);

// Wie de foto als fake heeft gemeld. Meldingen van verwijderde spelers tellen niet mee.
const reportsOn = async (db, photoId) =>
  (await db.prepare("SELECT r.player_id AS id FROM reports r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.photo_id = ?")
    .bind(photoId).all()).results.map((r) => r.id);

route("GET", "/groups/:id", async (c, id) => {
  await member(c, id);
  await tick(c.env, c.ctx, id);
  const { me, group } = await member(c, id);
  const db = c.env.DB;
  const isHost = group.host_id === me.id;
  const players = (await db.prepare(
    "SELECT id, name, score, status FROM players WHERE group_id = ? AND status NOT IN ('removed', 'left') ORDER BY score DESC, joined")
    .bind(id).all()).results;
  const word = await currentWord(db, id);
  const open = word?.status === "open";
  let photos = [], comments = 0, held = null, refusals = [];
  if (open) {
    held = await db.prepare("SELECT id FROM photos WHERE word_id = ? AND player_id = ? AND status = 'held'").bind(word.id, me.id).first();
    comments = (await db.prepare("SELECT COUNT(*) AS n FROM comments WHERE word_id = ?").bind(word.id).first()).n;
    refusals = await refusalsOn(db, word.id);
    const pending = await pendingPhotos(db, word.id);
    photos = await Promise.all(pending.map(async (p, i) => {
      const votes = await votesOn(db, p.id);
      const mine = votes.find((v) => v.player_id === me.id);
      const reports = await reportsOn(db, p.id);
      return {
        id: p.id, playerId: p.player_id, created: p.created, inReview: i === 0, reviewAt: p.review_at,
        up: votes.filter((v) => v.up).length, down: votes.filter((v) => !v.up).length,
        // Wie wat stemde, zie je pas als je zelf hebt gestemd. Zo beïnvloedt niemand elkaar.
        votes: mine || p.player_id === me.id ? votes.map((v) => ({ playerId: v.player_id, up: !!v.up })) : null,
        myVote: mine ? !!mine.up : null, reports: reports.length, myReport: reports.includes(me.id),
        reporters: reports.includes(me.id) || p.player_id === me.id ? reports : null,
        penalty: R.penaltyFor(R.pointsFor(p.created - word.created)),
      };
    }));
  }
  // Beoordeelde foto's van de laatste ronde blijven zichtbaar, ook als ze zijn afgekeurd of fake bleken.
  const attempts = word ? (await db.prepare(
    `SELECT f.id, f.player_id AS playerId, f.status FROM photos f JOIN players p ON p.id = f.player_id AND p.status = 'active'
     WHERE f.word_id = ? AND f.status IN ('rejected', 'fake', 'approved') ORDER BY f.created DESC, f.rowid DESC LIMIT 30`)
    .bind(word.id).all()).results : [];
  // Het oordeel is gevallen, dus nu mag iedereen zien wie wat stemde.
  for (const a of attempts) {
    a.votes = (await votesOn(db, a.id)).map((v) => ({ playerId: v.player_id, up: !!v.up }));
    a.reporters = a.status === "fake" ? await reportsOn(db, a.id) : [];
  }
  const history = (await db.prepare(
    `SELECT w.id, w.word, w.status, w.winner_id AS winnerId, w.points, w.chosen_by AS chosenBy,
       (SELECT points FROM chooser_points WHERE word_id = w.id) AS chooserPoints,
       (SELECT id FROM photos WHERE word_id = w.id AND status = CASE w.status WHEN 'fake' THEN 'fake' ELSE 'approved' END
        ORDER BY created DESC LIMIT 1) AS photoId,
       (SELECT COUNT(*) FROM comments WHERE word_id = w.id) AS comments
     FROM words w
     WHERE w.group_id = ? AND w.status != 'open' ORDER BY w.created DESC LIMIT 10`).bind(id).all()).results;
  for (const w of history) {
    const reports = w.photoId ? await reportsOn(db, w.photoId) : [];
    w.reports = reports.length;
    w.myReport = reports.includes(me.id);
    w.reporters = w.myReport || w.status === "fake" || w.winnerId === me.id ? reports : null;
    if (w.status === "refused") w.refusers = await refusalsOn(db, w.id);
    if (w.status === "won") w.penalty = R.penaltyFor(w.points);
  }
  const now = Date.now();
  const next = open && R.nextPoints(now - word.created);
  return json({
    now,
    // Voor elke foto gelijk: alle actieve spelers behalve de maker.
    reportsNeeded: R.reportsNeeded(players.filter((p) => p.status === "active").length - 1),
    group: { id, name: group.name, isPublic: !!group.is_public, hostId: group.host_id, pickerId: group.picker_id },
    me: { id: me.id, isHost, push: !!me.push },
    canChoose: !open && mayChoose(word, group, me, now),
    refused: word?.status === "refused" ? word.word : null, // iedereen mag nu kiezen
    word: open ? { id: word.id, comments, word: word.word, chosenBy: word.chosen_by, created: word.created, expires: word.expires,
      points: R.pointsFor(now - word.created), bonus: R.bonusFor(R.pointsFor(now - word.created)), tooHard: R.TOO_HARD_PENALTY, next: next && { at: word.created + next.after, points: next.points },
      held: held?.id ?? null, // alleen de maker weet dat hij pokert
      refusalsNeeded: R.reportsNeeded(players.filter((p) => p.status === "active" && p.id !== word.chosen_by).length),
      refusals: refusals.length, myRefusal: refusals.includes(me.id),
      refusers: refusals.includes(me.id) || word.chosen_by === me.id ? refusals : null,
      canRefuse: word.chosen_by !== me.id && now < word.expires && !photos.length,
      canSubmit: word.chosen_by !== me.id && now < word.expires && !held && !photos.some((p) => p.playerId === me.id) } : null,
    players: players.filter((p) => p.status === "active"),
    requests: isHost ? players.filter((p) => p.status === "pending") : [],
    photos,
    attempts,
    history,
  });
});

route("POST", "/groups/:id/words", async (c, id) => {
  const b = await body(c.request);
  await member(c, id);
  await tick(c.env, c.ctx, id);
  const { me, group } = await member(c, id);
  const word = clean(b.word, 40, "een woord");
  const now = Date.now();
  const last = await currentWord(c.env.DB, id);
  if (last?.status === "open") fail(409, `Er loopt al een woord: "${last.word}".`);
  if (!mayChoose(last, group, me, now))
    fail(403, "Jij bent nu niet aan de beurt om een woord te kiezen.");
  try {
    await c.env.DB.prepare(
      "INSERT INTO words (id, group_id, word, chosen_by, created, expires, status) VALUES (?, ?, ?, ?, ?, ?, 'open')")
      .bind(uuid(), id, word, me.id, now, now + R.WORD_LIFETIME).run();
  } catch {
    fail(409, "Net te laat: een ander koos eerder een woord.");
  }
  await touch(c.env.DB, id);
  c.ctx.waitUntil(notify(c.env, group, { except: [me.id] }, `Nieuw woord: "${word}". Wie heeft hem?`));
  return json({ ok: true }, 201);
});

// Een woord afkeuren kan zolang er geen foto op een oordeel wacht: wie het al vond, mag zijn kans houden.
route("POST", "/groups/:id/words/:id/refuse", async (c, id, wordId) => {
  const b = await body(c.request);
  await member(c, id);
  await tick(c.env, c.ctx, id);
  const { me } = await member(c, id);
  const db = c.env.DB;
  const word = await currentWord(db, id);
  if (word?.id !== wordId || word.status !== "open") fail(409, "Dit woord loopt niet meer.");
  if (word.chosen_by === me.id) fail(403, "Je kunt je eigen woord niet afkeuren.");
  if ((await pendingPhotos(db, wordId)).length) fail(409, "Er is al een foto ingestuurd. Beoordeel die eerst.");
  if (b.refuse) {
    await db.prepare("INSERT INTO refusals VALUES (?, ?) ON CONFLICT DO NOTHING").bind(wordId, me.id).run();
    await tick(c.env, c.ctx, id);
  } else await db.prepare("DELETE FROM refusals WHERE word_id = ? AND player_id = ?").bind(wordId, me.id).run();
  await touch(db, id);
  return json({ ok: true });
});

// Met ?hold=1 pokert de speler: de foto wordt bewaard en pas later ingestuurd.
route("POST", "/groups/:id/photos", async (c, id) => {
  const received = Date.now();
  const hold = new URL(c.request.url).searchParams.get("hold") === "1";
  const { me } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const word = await currentWord(c.env.DB, id);
  if (word?.status !== "open") fail(409, "Er loopt nu geen woord.");
  if (word.chosen_by === me.id) fail(403, "Op je eigen woord kun je niet meespelen.");
  if (received >= word.expires) fail(409, "Dit woord is vervallen.");
  if (Number(c.request.headers.get("content-length") || 0) > R.MAX_PHOTO_BYTES) fail(413, "De foto is te groot.");
  const bytes = new Uint8Array(await c.request.arrayBuffer());
  if (bytes.length > R.MAX_PHOTO_BYTES) fail(413, "De foto is te groot.");
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) fail(400, "Dit is geen JPEG-foto.");
  await limit(c.env.DB, `photo:${me.id}`, R.LIMITS.photosPerPlayer, "Je hebt vandaag te veel foto's gestuurd.");
  const photoId = uuid();
  await c.env.PHOTOS.put(photoId, bytes);
  try {
    await c.env.DB.prepare(
      "INSERT INTO photos (id, group_id, word_id, player_id, created, status) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(photoId, id, word.id, me.id, received, hold ? "held" : "pending").run();
  } catch {
    await c.env.PHOTOS.delete(photoId);
    fail(409, "Je hebt al een foto bewaard of ingestuurd.");
  }
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ id: photoId }, 201);
});

// De bewaarde foto insturen. Dit moment telt voor de punten en de volgorde.
route("POST", "/groups/:id/photos/:id/submit", async (c, id, photoId) => {
  const now = Date.now();
  const { me } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const word = await currentWord(c.env.DB, id);
  const res = word?.status === "open" && now < word.expires && await c.env.DB.prepare(
    "UPDATE photos SET status = 'pending', created = ? WHERE id = ? AND word_id = ? AND player_id = ? AND status = 'held'")
    .bind(now, photoId, word.id, me.id).run();
  if (!res || !res.meta.changes) fail(409, "Te laat: deze foto kan niet meer worden ingestuurd.");
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ ok: true });
});

route("DELETE", "/groups/:id/photos/:id", async (c, id, photoId) => {
  const { me } = await member(c, id);
  const res = await c.env.DB.prepare("UPDATE photos SET status = 'gone' WHERE id = ? AND group_id = ? AND player_id = ? AND status = 'held'")
    .bind(photoId, id, me.id).run();
  if (!res.meta.changes) fail(409, "Alleen een bewaarde foto kun je weggooien.");
  await c.env.PHOTOS.delete(photoId);
  return json({ ok: true });
});

route("GET", "/groups/:id/photos/:id", async (c, id, photoId) => {
  const { me } = await member(c, id);
  const row = await c.env.DB.prepare("SELECT 1 FROM photos WHERE id = ? AND group_id = ? AND (status != 'held' OR player_id = ?)")
    .bind(photoId, id, me.id).first();
  const object = row && (await c.env.PHOTOS.get(photoId));
  if (!object) fail(404, "Foto niet gevonden.");
  return new Response(object.body, {
    headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
  });
});

route("POST", "/groups/:id/photos/:id/vote", async (c, id, photoId) => {
  const b = await body(c.request);
  const { me } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const word = await currentWord(c.env.DB, id);
  const [first] = word?.status === "open" ? await pendingPhotos(c.env.DB, word.id) : [];
  if (first?.id !== photoId) fail(409, "Deze foto is niet meer te beoordelen.");
  if (first.player_id === me.id) fail(403, "Je kunt niet op je eigen foto stemmen.");
  await c.env.DB.prepare(
    "INSERT INTO votes VALUES (?1, ?2, ?3) ON CONFLICT (photo_id, player_id) DO UPDATE SET up = ?3")
    .bind(photoId, me.id, b.up ? 1 : 0).run();
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ ok: true });
});

// Een fake melden staat los van stemmen, en kan ook nog nadat de foto gewonnen heeft.
route("POST", "/groups/:id/photos/:id/report", async (c, id, photoId) => {
  const b = await body(c.request);
  const { me, group } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const db = c.env.DB;
  const photo = await db.prepare("SELECT * FROM photos WHERE id = ? AND group_id = ?").bind(photoId, id).first();
  if (!["pending", "approved"].includes(photo?.status)) fail(409, "Deze foto is niet meer te melden.");
  if (photo.player_id === me.id) fail(403, "Je kunt je eigen foto niet melden.");
  if (b.fake) {
    await db.prepare("INSERT INTO reports VALUES (?, ?) ON CONFLICT DO NOTHING").bind(photoId, me.id).run();
    await judgeReports(c.env, c.ctx, group, photo);
  } else await db.prepare("DELETE FROM reports WHERE photo_id = ? AND player_id = ?").bind(photoId, me.id).run();
  await touch(db, id);
  await tick(c.env, c.ctx, id);
  return json({ ok: true });
});

// Reacties horen bij een woord en blijven staan als de ronde voorbij is.
async function wordIn(c, groupId, wordId) {
  const word = await c.env.DB.prepare("SELECT * FROM words WHERE id = ? AND group_id = ?").bind(wordId, groupId).first();
  return word ?? fail(404, "Dit woord bestaat niet (meer).");
}

route("GET", "/groups/:id/words/:id/comments", async (c, id, wordId) => {
  await member(c, id);
  await wordIn(c, id, wordId);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.text, c.created, c.player_id AS playerId, p.name FROM comments c JOIN players p ON p.id = c.player_id
     WHERE c.word_id = ? ORDER BY c.created DESC, c.rowid DESC LIMIT 100`).bind(wordId).all();
  return json(results.reverse());
});

route("POST", "/groups/:id/words/:id/comments", async (c, id, wordId) => {
  const b = await body(c.request);
  const { me, group } = await member(c, id);
  const word = await wordIn(c, id, wordId);
  const text = clean(b.text, R.MAX_COMMENT, "een reactie");
  const db = c.env.DB;
  await limit(db, `comment:${me.id}`, R.LIMITS.commentsPerPlayer, "Je hebt vandaag te veel reacties geplaatst.");
  const commentId = uuid();
  await db.prepare("INSERT INTO comments (id, group_id, word_id, player_id, text, created) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(commentId, id, wordId, me.id, text, Date.now()).run();
  await touch(db, id);
  // Alleen wie bij dit woord betrokken is krijgt een melding, niet de hele groep.
  const { results } = await db.prepare("SELECT DISTINCT player_id FROM comments WHERE word_id = ?").bind(wordId).all();
  const involved = new Set([word.chosen_by, word.winner_id, ...results.map((r) => r.player_id)]);
  involved.delete(me.id);
  c.ctx.waitUntil(notify(c.env, group, { only: [...involved] }, `${me.name} over "${word.word}": ${text}`, `${wordId}:reacties`));
  return json({ id: commentId }, 201);
});

route("DELETE", "/groups/:id/comments/:id", async (c, id, commentId) => {
  const { me, group } = await member(c, id);
  const comment = await c.env.DB.prepare("SELECT player_id FROM comments WHERE id = ? AND group_id = ?").bind(commentId, id).first();
  if (!comment) fail(404, "Deze reactie bestaat niet (meer).");
  if (comment.player_id !== me.id && group.host_id !== me.id) fail(403, "Je kunt alleen je eigen reacties verwijderen.");
  await c.env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(commentId).run();
  return json({ ok: true });
});

// Haalt een speler uit de groep. Is het de spelleider, dan neemt de langst deelnemende speler het over.
async function takeOut(c, group, playerId, status) {
  const db = c.env.DB;
  await db.batch([
    db.prepare("UPDATE players SET status = ?, push = NULL WHERE id = ? AND group_id = ?").bind(status, playerId, group.id),
    db.prepare("UPDATE photos SET status = 'rejected' WHERE player_id = ? AND group_id = ? AND status IN ('pending', 'held')")
      .bind(playerId, group.id),
    db.prepare(`UPDATE groups SET host_id = COALESCE(
        (SELECT id FROM players WHERE group_id = ?1 AND status = 'active' ORDER BY joined, rowid LIMIT 1), host_id)
      WHERE id = ?1 AND host_id = ?2`).bind(group.id, playerId),
    db.prepare("UPDATE groups SET picker_id = host_id, picker_since = ? WHERE id = ? AND picker_id = ?")
      .bind(Date.now(), group.id, playerId),
  ]);
  await tick(c.env, c.ctx, group.id); // met minder spelers zijn er minder stemmen nodig
}

route("POST", "/groups/:id/leave", async (c, id) => {
  const { me, group } = await member(c, id);
  const db = c.env.DB;
  await takeOut(c, group, me.id, "left");
  const left = await db.prepare("SELECT COUNT(*) AS n FROM players WHERE group_id = ? AND status = 'active'").bind(id).first();
  if (!left.n) await deleteGroup(c.env, id);
  else {
    await touch(db, id);
    const { host_id } = await db.prepare("SELECT host_id FROM groups WHERE id = ?").bind(id).first();
    if (host_id !== group.host_id)
      c.ctx.waitUntil(notify(c.env, group, { only: [host_id] }, `${me.name} is weg. Jij bent nu de spelleider.`, `${id}:spelleider`));
  }
  return json({ ok: true });
});

route("POST", "/groups/:id/players/:id", async (c, id, playerId) => {
  const b = await body(c.request);
  const { me, group } = await host(c, id);
  if (playerId === me.id) fail(400, "Dit kan niet met jezelf.");
  const db = c.env.DB;
  if (b.action === "accept") {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM players WHERE group_id = ? AND status = 'active'").bind(id).first();
    if (n.n >= R.MAX_PLAYERS) fail(409, "Deze groep is vol.");
    await db.prepare("UPDATE players SET status = 'active' WHERE id = ? AND group_id = ? AND status = 'pending'")
      .bind(playerId, id).run();
    await touch(db, id);
  } else if (b.action === "remove") {
    await takeOut(c, group, playerId, "removed");
  } else if (b.action === "host") {
    const res = await db.prepare(`UPDATE groups SET host_id = ?1 WHERE id = ?2 AND host_id = ?3
        AND EXISTS (SELECT 1 FROM players WHERE id = ?1 AND group_id = ?2 AND status = 'active')`).bind(playerId, id, me.id).run();
    if (!res.meta.changes) fail(409, "Deze speler doet niet mee.");
    await touch(db, id);
    c.ctx.waitUntil(notify(c.env, group, { only: [playerId] }, `${me.name} heeft jou spelleider gemaakt.`, `${id}:spelleider`));
  } else fail(400, "Onbekende actie.");
  return json({ ok: true });
});

route("POST", "/groups/:id/name", async (c, id) => {
  const b = await body(c.request);
  const { me } = await member(c, id);
  const name = clean(b.player, 20, "je naam");
  const res = await c.env.DB.prepare(
    `UPDATE players SET name = ?1 WHERE id = ?2 AND NOT EXISTS
       (SELECT 1 FROM players WHERE group_id = ?3 AND id != ?2 AND status NOT IN ('removed', 'left') AND lower(name) = lower(?1))`)
    .bind(name, me.id, id).run();
  if (!res.meta.changes) fail(409, "Die naam is al bezet in deze groep.");
  return json({ ok: true });
});

route("POST", "/groups/:id/push", async (c, id) => {
  const b = await body(c.request);
  const { me } = await member(c, id);
  if (b.subscription && !validSubscription(b.subscription)) fail(400, "Meldingen worden niet ondersteund op dit toestel.");
  await c.env.DB.prepare("UPDATE players SET push = ? WHERE id = ?")
    .bind(b.subscription ? JSON.stringify(b.subscription) : null, me.id).run();
  return json({ ok: true });
});

route("DELETE", "/groups/:id", async (c, id) => {
  await host(c, id);
  await deleteGroup(c.env, id);
  return json({ ok: true });
});

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    try {
      await ensureSchema(env.DB);
      for (const [method, pattern, handler] of routes) {
        const match = request.method === method && pathname.match(pattern);
        if (match) return await handler({ request, env, ctx }, ...match.slice(1));
      }
      return json({ error: "Niet gevonden." }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Er ging iets mis." }, 500);
    }
  },

  // Elke 5 minuten: automatische goedkeuring, vervallen woorden en opruimen.
  async scheduled(event, env, ctx) {
    await ensureSchema(env.DB);
    const now = Date.now();
    const { results } = await env.DB.prepare(
      `SELECT w.group_id AS id FROM words w WHERE w.status = 'open' AND (w.expires <= ?1
         OR EXISTS (SELECT 1 FROM photos p WHERE p.word_id = w.id AND p.status = 'pending' AND p.review_at <= ?2))
       LIMIT 20`).bind(now, now - R.AUTO_APPROVE_AFTER).all();
    for (const g of results) await tick(env, ctx, g.id, now);
    await cleanup(env, now);
  },
};
