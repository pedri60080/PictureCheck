import { ensureSchema } from "./schema.js";
import * as R from "./rules.js";
import { HttpError, fail, json, uuid, clean } from "./util.js";
import { checkTurnstile, ipKey, limit } from "./guard.js";
import { validSubscription } from "./push.js";
import { langOf, translate } from "./i18n.js";
import { deliverWaiting, notify, vapidKeys } from "./notify.js";
import { anyoneChooses, currentWord, judgeReports, pendingPhotos, tick, worth } from "./game.js";
import { afterPlay, DEFAULT_ZONE, nightsBetween, nightUntil, playTime, validZone } from "./clock.js";
import { cleanup, deleteGroup } from "./cleanup.js";
import { leaveGroup, takeOut } from "./members.js";
import { accountOf, identity, login, logout, removeAccount, verify } from "./account.js";

const ID = "([0-9a-f-]{36})";
const routes = [];
const route = (method, path, handler) => routes.push([method, new RegExp(`^/api${path.replaceAll(":id", ID)}$`), handler]);

// De speler moet actief lid zijn van de groep.
async function member(c, groupId) {
  const me = await c.env.DB.prepare("SELECT * FROM players WHERE group_id = ? AND token_hash = ?")
    .bind(groupId, await identity(c)).first();
  if (!me || me.status !== "active") fail(403, "notMember");
  const group = await c.env.DB.prepare("SELECT * FROM groups WHERE id = ?").bind(groupId).first();
  return { me, group };
}
async function host(c, groupId) {
  const m = await member(c, groupId);
  if (m.group.host_id !== m.me.id) fail(403, "hostOnly");
  return m;
}
const zoneOf = (request) => validZone(request.headers.get("x-zone"));
const touch = (db, id) => db.prepare("UPDATE groups SET active = ? WHERE id = ?").bind(Date.now(), id).run();
const body = async (request) => {
  if (Number(request.headers.get("content-length") || 0) > 5000) fail(413, "tooBig");
  return request.json().catch(() => fail(400, "badRequest"));
};

route("GET", "/config", async (c) =>
  json({
    turnstile: c.env.TURNSTILE_SECRET && c.env.TURNSTILE_SITE_KEY ? c.env.TURNSTILE_SITE_KEY : null,
    vapid: (await vapidKeys(c.env.DB)).publicKey,
    // Feature flag voor de testfase: alleen de waarde "false" laat ook bestaande foto's toe.
    cameraRequired: c.env.CAMERA_REQUIRED !== "false",
    mail: !!c.env.MAIL, // kan iemand inloggen met een code per e-mail?
  }));

// Een account is optioneel: het bewaart je spelers onder een e-mailadres.
route("GET", "/me", async (c) => { // de naam waarmee je het laatst bij een groep kwam
  const account = await accountOf(c);
  const player = account && await c.env.DB.prepare("SELECT name FROM players WHERE token_hash = ? ORDER BY joined DESC LIMIT 1").bind(`account:${account.id}`).first();
  return json({ email: account?.email ?? null, name: player?.name ?? null });
});
route("POST", "/login", async (c) => { await login(c, (await body(c.request)).email); return json({ ok: true }); });
route("POST", "/login/verify", async (c) => {
  const b = await body(c.request);
  return json({ dropped: await verify(c, b.email, b.code) });
});
route("POST", "/logout", async (c) => { await logout(c, (await body(c.request)).endpoint); return json({ ok: true }); });
route("DELETE", "/account", async (c) => { await removeAccount(c); return json({ ok: true }); });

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
     WHERE p.token_hash = ? AND p.status NOT IN ('removed', 'left') ORDER BY g.active DESC`).bind(await identity(c)).all();
  return json(results);
});

route("POST", "/groups", async (c) => {
  const b = await body(c.request);
  const hash = await identity(c);
  const name = clean(b.name, 40, "groupName");
  const player = clean(b.player, 20, "name");
  await checkTurnstile(c.env, c.request, b.turnstile);
  const ip = await ipKey(c.env.DB, c.request);
  await limit(c.env.DB, `create:${ip}`, R.LIMITS.createPerIp, "createLimit");
  await limit(c.env.DB, "create:all", R.LIMITS.createGlobal, "createLimitAll");
  const [groupId, playerId, now] = [uuid(), uuid(), Date.now()];
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO groups (id, name, is_public, host_id, picker_id, picker_since, created, active, zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(groupId, name, b.isPublic ? 1 : 0, playerId, playerId, now, now, now, zoneOf(c.request) ?? DEFAULT_ZONE),
    c.env.DB.prepare("INSERT INTO players (id, group_id, name, token_hash, status, joined) VALUES (?, ?, ?, ?, 'active', ?)")
      .bind(playerId, groupId, player, hash, now),
  ]);
  return json({ id: groupId }, 201);
});

// Wat iemand met de link mag zien voordat hij meedoet.
route("GET", "/groups/:id/invite", async (c, id) => {
  const group = await c.env.DB.prepare("SELECT name, is_public FROM groups WHERE id = ?").bind(id).first();
  if (!group) fail(404, "groupGone");
  const me = await c.env.DB.prepare("SELECT status FROM players WHERE group_id = ? AND token_hash = ?")
    .bind(id, await identity(c)).first();
  return json({ name: group.name, isPublic: !!group.is_public, status: me?.status ?? null });
});

route("POST", "/groups/:id/join", async (c, id) => {
  const db = c.env.DB;
  const b = await body(c.request);
  const hash = await identity(c);
  const name = clean(b.player, 20, "name");
  const group = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(id).first();
  if (!group) fail(404, "groupGone");
  const me = await db.prepare("SELECT status FROM players WHERE group_id = ? AND token_hash = ?").bind(id, hash).first();
  if (me?.status === "removed") fail(403, "removed");
  if (me && me.status !== "left") return json({ status: me.status });
  await limit(db, `join:${await ipKey(db, c.request)}`, R.LIMITS.joinPerIp, "joinLimit");
  const status = group.is_public ? "pending" : "active";
  const counts = await db.prepare(
    `SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'pending'), 0) AS pending,
       COALESCE(SUM(lower(name) = lower(?2) AND status NOT IN ('removed', 'left')), 0) AS same FROM players WHERE group_id = ?1`)
    .bind(id, name).first();
  if (counts.same) fail(409, "nameTaken");
  if (counts.active >= R.MAX_PLAYERS) fail(409, "groupFull");
  if (status === "pending" && counts.pending >= R.MAX_REQUESTS) fail(409, "tooManyWaiting");
  // Wie eerder zelf wegging, komt terug met zijn oude punten, maar sluit achteraan aan.
  await db.prepare(`INSERT INTO players (id, group_id, name, token_hash, status, joined) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (group_id, token_hash) DO UPDATE SET name = excluded.name, status = excluded.status, joined = excluded.joined WHERE status = 'left'`)
    .bind(uuid(), id, name, hash, status, Date.now()).run();
  if (status === "pending")
    c.ctx.waitUntil(notify(c.env, group, { only: [group.host_id] }, "wantsIn", { name }));
  else await touch(db, id);
  return json({ status }, 201);
});

// Wie aan de beurt is kiest een nieuw woord. Mag iedereen, dan telt het eerste.
const mayChoose = (word, group, me, now) => group.picker_id === me.id || anyoneChooses(word, group, now);

// Wie dit woord afkeurde, kan een tijd niets insturen, ook als de stem is ingetrokken. Null als er niets in de weg staat.
async function blockedUntil(db, wordId, playerId, zone, now) {
  const refusal = await db.prepare("SELECT created FROM refusals WHERE word_id = ? AND player_id = ?").bind(wordId, playerId).first();
  if (!refusal || now - refusal.created > 2 * R.DAY) return null;
  const until = afterPlay(refusal.created, R.REFUSE_WAIT, zone);
  return now < until ? until : null;
}
// Een fake telt ook als poging.
const attemptsLeft = async (db, wordId, playerId) => Math.max(0, R.MAX_ATTEMPTS - (await db.prepare(
  "SELECT COUNT(*) AS n FROM photos WHERE word_id = ? AND player_id = ? AND status IN ('rejected', 'fake')").bind(wordId, playerId).first()).n);

const votesOn = async (db, photoId) =>
  (await db.prepare("SELECT v.player_id, v.up FROM votes v JOIN players p ON p.id = v.player_id AND p.status = 'active' WHERE v.photo_id = ?").bind(photoId).all()).results;

// Wie het woord afkeurt. Stemmen van verwijderde spelers tellen niet mee.
const refusalsOn = async (db, wordId) =>
  (await db.prepare("SELECT r.player_id AS id FROM refusals r JOIN players p ON p.id = r.player_id AND p.status = 'active' WHERE r.word_id = ? AND NOT r.withdrawn")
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
  const now = Date.now();
  const isHost = group.host_id === me.id;
  const players = (await db.prepare(
    "SELECT id, name, score, wins, status FROM players WHERE group_id = ? AND status NOT IN ('removed', 'left') ORDER BY score DESC, joined")
    .bind(id).all()).results;
  const word = await currentWord(db, id);
  const open = word?.status === "open";
  // De nachtrust volgt de tijdzone van de spelleider, maar verandert niet tijdens een woord.
  const zone = zoneOf(c.request);
  if (isHost && !open && zone && zone !== group.zone) {
    await db.prepare("UPDATE groups SET zone = ? WHERE id = ?").bind(zone, id).run();
    group.zone = zone;
  }
  let photos = [], comments = 0, held = null, refusals = [], blocked = null, attemptsOver = 0;
  if (open) {
    blocked = await blockedUntil(db, word.id, me.id, group.zone, now);
    attemptsOver = await attemptsLeft(db, word.id, me.id);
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
        votes: votes.map((v) => ({ playerId: v.player_id, up: !!v.up })),
        myVote: mine ? !!mine.up : null, reports: reports.length, myReport: reports.includes(me.id),
        reporters: reports.includes(me.id) || p.player_id === me.id ? reports : null,
        penalty: R.penaltyFor(worth(word, p.created, group.zone)),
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
    `SELECT w.id, w.word, w.status, w.game, w.winner_id AS winnerId, w.points, w.chosen_by AS chosenBy,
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
    w.canReport = w.status === "won" && w.game === group.game; // de uitslag van een gewonnen spel ligt vast
    delete w.game;
  }
  const played = open ? playTime(word.created, now, group.zone) : 0;
  const points = R.pointsFor(played), next = open && R.nextPoints(played);
  const anyone = !open && group.picker_id !== me.id && anyoneChooses(word, group, now);
  const champion = !open && group.champion_id && (!word || word.game < group.game)
    && await db.prepare("SELECT id, name FROM players WHERE id = ?").bind(group.champion_id).first();
  return json({
    now,
    // Voor elke foto gelijk: alle actieve spelers behalve de maker.
    reportsNeeded: R.reportsNeeded(players.filter((p) => p.status === "active").length - 1),
    group: { id, name: group.name, isPublic: !!group.is_public, hostId: group.host_id, pickerId: group.picker_id },
    me: { id: me.id, isHost, push: !!me.push, email: (await accountOf(c))?.email ?? null },
    canChoose: !open && mayChoose(word, group, me, now),
    // Waarom iedereen nu mag kiezen: het woord is afgekeurd of niet gehaald, of wie aan de beurt is wacht te lang.
    race: !open && ["refused", "expired"].includes(word?.status) ? { why: word.status, word: word.word } : anyone ? { why: "late" } : null,
    anyoneAt: open || anyoneChooses(word, group, now) ? null : afterPlay(group.picker_since, R.PICK_TIMEOUT, group.zone),
    night: nightUntil(now, group.zone),
    goal: R.GOAL,
    champion: champion ? { ...champion, points: group.champion_score } : null, // van het spel dat net is gewonnen
    word: open ? { id: word.id, comments, word: word.word, chosenBy: word.chosen_by, created: word.created, expires: word.expires,
      points, bonus: R.bonusFor(points), tooHard: R.TOO_HARD_PENALTY, next: next && { at: afterPlay(word.created, next.after, group.zone), points: next.points },
      nights: nightsBetween(word.created, word.expires, group.zone), // dan staat de klok stil
      blocked, attemptsLeft: attemptsOver, rejectedPenalty: R.REJECTED_PENALTY,
      held: held?.id ?? null, // alleen de maker weet dat hij pokert
      refusalsNeeded: R.refusalsNeeded(players.filter((p) => p.status === "active" && p.id !== word.chosen_by).length),
      refusals: refusals.length, myRefusal: refusals.includes(me.id),
      refusers: refusals.includes(me.id) || word.chosen_by === me.id ? refusals : null,
      canRefuse: word.chosen_by !== me.id && played < R.REFUSE_WINDOW && !photos.length,
      canSubmit: word.chosen_by !== me.id && now < word.expires && !held && !blocked && attemptsOver > 0 && !photos.some((p) => p.playerId === me.id) } : null,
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
  const word = clean(b.word, 40, "word");
  const now = Date.now();
  const last = await currentWord(c.env.DB, id);
  if (last?.status === "open") fail(409, "wordRunning", { word: last.word });
  if (!mayChoose(last, group, me, now))
    fail(403, "notYourTurn");
  try {
    await c.env.DB.prepare(
      "INSERT INTO words (id, group_id, word, chosen_by, created, expires, status, game) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)")
      .bind(uuid(), id, word, me.id, now, afterPlay(now, R.WORD_LIFETIME, group.zone), group.game).run();
  } catch {
    fail(409, "wordTooLate");
  }
  await touch(c.env.DB, id);
  c.ctx.waitUntil(notify(c.env, group, { except: [me.id] }, "newWord", { word }));
  return json({ ok: true }, 201);
});

// Een woord afkeuren kan in de eerste uren, zolang er geen foto op een oordeel wacht: wie het al vond, mag zijn kans houden.
route("POST", "/groups/:id/words/:id/refuse", async (c, id, wordId) => {
  const b = await body(c.request);
  await member(c, id);
  await tick(c.env, c.ctx, id);
  const { me, group } = await member(c, id);
  const db = c.env.DB;
  const now = Date.now();
  const word = await currentWord(db, id);
  if (word?.id !== wordId || word.status !== "open") fail(409, "wordNotRunning");
  if (word.chosen_by === me.id) fail(403, "ownWordRefuse");
  if ((await pendingPhotos(db, wordId)).length) fail(409, "judgeFirst");
  if (playTime(word.created, now, group.zone) >= R.REFUSE_WINDOW) fail(409, "refuseTooLate");
  if (b.refuse) {
    await db.prepare(`INSERT INTO refusals (word_id, player_id, created) VALUES (?, ?, ?)
      ON CONFLICT (word_id, player_id) DO UPDATE SET created = excluded.created, withdrawn = 0 WHERE withdrawn`).bind(wordId, me.id, now).run();
    await tick(c.env, c.ctx, id);
  } else await db.prepare("UPDATE refusals SET withdrawn = 1 WHERE word_id = ? AND player_id = ?").bind(wordId, me.id).run();
  await touch(db, id);
  return json({ ok: true });
});

// Met ?hold=1 pokert de speler: de foto wordt bewaard en pas later ingestuurd.
route("POST", "/groups/:id/photos", async (c, id) => {
  const received = Date.now();
  const hold = new URL(c.request.url).searchParams.get("hold") === "1";
  const { me, group } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const word = await currentWord(c.env.DB, id);
  if (word?.status !== "open") fail(409, "noWord");
  if (word.chosen_by === me.id) fail(403, "ownWordPlay");
  if (received >= word.expires) fail(409, "wordExpired");
  if (await blockedUntil(c.env.DB, word.id, me.id, group.zone, received)) fail(409, "refusedWait");
  if (!(await attemptsLeft(c.env.DB, word.id, me.id))) fail(409, "noAttempts");
  if (Number(c.request.headers.get("content-length") || 0) > R.MAX_PHOTO_BYTES) fail(413, "photoTooBig");
  const bytes = new Uint8Array(await c.request.arrayBuffer());
  if (bytes.length > R.MAX_PHOTO_BYTES) fail(413, "photoTooBig");
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) fail(400, "notJpeg");
  await limit(c.env.DB, `photo:${me.id}`, R.LIMITS.photosPerPlayer, "photoLimit");
  const photoId = uuid();
  await c.env.PHOTOS.put(photoId, bytes);
  try {
    await c.env.DB.prepare(
      "INSERT INTO photos (id, group_id, word_id, player_id, created, status) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(photoId, id, word.id, me.id, received, hold ? "held" : "pending").run();
  } catch {
    await c.env.PHOTOS.delete(photoId);
    fail(409, "photoExists");
  }
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ id: photoId }, 201);
});

// De bewaarde foto insturen. Dit moment telt voor de punten en de volgorde.
route("POST", "/groups/:id/photos/:id/submit", async (c, id, photoId) => {
  const now = Date.now();
  const { me, group } = await member(c, id);
  await tick(c.env, c.ctx, id);
  const word = await currentWord(c.env.DB, id);
  if (word?.status === "open" && await blockedUntil(c.env.DB, word.id, me.id, group.zone, now)) fail(409, "refusedWait");
  const res = word?.status === "open" && now < word.expires && await c.env.DB.prepare(
    "UPDATE photos SET status = 'pending', created = ? WHERE id = ? AND word_id = ? AND player_id = ? AND status = 'held'")
    .bind(now, photoId, word.id, me.id).run();
  if (!res || !res.meta.changes) fail(409, "submitTooLate");
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ ok: true });
});

route("DELETE", "/groups/:id/photos/:id", async (c, id, photoId) => {
  const { me } = await member(c, id);
  const res = await c.env.DB.prepare("UPDATE photos SET status = 'gone' WHERE id = ? AND group_id = ? AND player_id = ? AND status = 'held'")
    .bind(photoId, id, me.id).run();
  if (!res.meta.changes) fail(409, "heldOnly");
  await c.env.PHOTOS.delete(photoId);
  return json({ ok: true });
});

route("GET", "/groups/:id/photos/:id", async (c, id, photoId) => {
  const { me } = await member(c, id);
  const row = await c.env.DB.prepare("SELECT 1 FROM photos WHERE id = ? AND group_id = ? AND (status != 'held' OR player_id = ?)")
    .bind(photoId, id, me.id).first();
  const object = row && (await c.env.PHOTOS.get(photoId));
  if (!object) fail(404, "photoGone");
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
  if (first?.id !== photoId) fail(409, "voteClosed");
  if (first.player_id === me.id) fail(403, "ownPhotoVote");
  await c.env.DB.prepare(
    "INSERT INTO votes VALUES (?1, ?2, ?3) ON CONFLICT (photo_id, player_id) DO UPDATE SET up = ?3")
    .bind(photoId, me.id, b.up ? 1 : 0).run();
  await touch(c.env.DB, id);
  await tick(c.env, c.ctx, id);
  return json({ ok: true });
});

// Een fake melden staat los van stemmen, en kan ook nog nadat de foto gewonnen heeft, tot het hele spel gewonnen is.
route("POST", "/groups/:id/photos/:id/report", async (c, id, photoId) => {
  const b = await body(c.request);
  await member(c, id);
  await tick(c.env, c.ctx, id);
  const { me, group } = await member(c, id);
  const db = c.env.DB;
  const photo = await db.prepare("SELECT p.*, w.game FROM photos p JOIN words w ON w.id = p.word_id WHERE p.id = ? AND p.group_id = ?").bind(photoId, id).first();
  if (!["pending", "approved"].includes(photo?.status) || photo.game !== group.game) fail(409, "reportClosed");
  if (photo.player_id === me.id) fail(403, "ownPhotoReport");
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
  return word ?? fail(404, "wordGone");
}

route("GET", "/groups/:id/words/:id/comments", async (c, id, wordId) => {
  await member(c, id);
  await wordIn(c, id, wordId);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.text, c.created, c.player_id AS playerId, p.name FROM comments c JOIN players p ON p.id = c.player_id
     WHERE c.word_id = ? ORDER BY c.created DESC, c.rowid DESC LIMIT 100`).bind(wordId).all();
  return json(results.reverse());
});

// De doorlopende chat: de laatste woorden met hun reacties, het oudste woord eerst.
route("GET", "/groups/:id/chat", async (c, id) => {
  await member(c, id);
  const db = c.env.DB;
  const size = Math.min(Math.max(Math.trunc(Number(new URL(c.request.url).searchParams.get("words"))) || 20, 1), 500);
  const words = (await db.prepare(
    `SELECT w.id, w.word, w.status, w.points, b.name AS chosenBy, p.name AS winner,
       (SELECT id FROM photos WHERE word_id = w.id AND created > ? AND status = CASE w.status WHEN 'fake' THEN 'fake' WHEN 'won' THEN 'approved' END
        ORDER BY created DESC LIMIT 1) AS photoId
     FROM words w LEFT JOIN players b ON b.id = w.chosen_by LEFT JOIN players p ON p.id = w.winner_id
     WHERE w.group_id = ? ORDER BY w.created DESC, w.rowid DESC LIMIT ?`).bind(Date.now() - R.PHOTO_TTL, id, size + 1).all()).results;
  const more = words.length > size;
  if (more) words.pop();
  const { results } = await db.prepare(
    `SELECT * FROM (SELECT c.id, c.text, c.created, c.word_id AS wordId, c.player_id AS playerId, p.name,
         ROW_NUMBER() OVER (PARTITION BY c.word_id ORDER BY c.created DESC, c.rowid DESC) AS nr
       FROM comments c JOIN players p ON p.id = c.player_id
       WHERE c.word_id IN (SELECT id FROM words WHERE group_id = ? ORDER BY created DESC, rowid DESC LIMIT ?))
     WHERE nr <= 100 ORDER BY nr DESC`).bind(id, size).all();
  // Afgekeurde foto's staan tussen de reacties, op het moment van het oordeel. De foto op de woordkaart hoeft er niet nog eens bij.
  const fresh = Date.now() - R.PHOTO_TTL;
  const misses = (await db.prepare(
    `SELECT f.id, f.word_id AS wordId, f.status, p.name, f.created AS sent, COALESCE(v.at, f.created) AS created
     FROM photos f JOIN players p ON p.id = f.player_id LEFT JOIN verdicts v ON v.photo_id = f.id
     WHERE f.status IN ('rejected', 'fake') AND f.word_id IN (SELECT id FROM words WHERE group_id = ? ORDER BY created DESC, rowid DESC LIMIT ?)
     ORDER BY created, f.rowid`).bind(id, size).all()).results
    .filter((f) => f.sent > fresh && !words.some((w) => w.photoId === f.id));
  await Promise.all(misses.map(async (f) => {
    f.votes = (await votesOn(db, f.id)).map((v) => ({ playerId: v.player_id, up: !!v.up }));
    f.reporters = f.status === "fake" ? await reportsOn(db, f.id) : [];
  }));
  const missed = Map.groupBy(misses.map(({ sent, ...miss }) => miss), (miss) => miss.wordId);
  const comments = Map.groupBy(results.map(({ nr, ...comment }) => comment), (comment) => comment.wordId);
  return json({ more, words: words.reverse().map((w) => ({ ...w, comments: comments.get(w.id) ?? [], misses: missed.get(w.id) ?? [] })) });
});

route("POST", "/groups/:id/words/:id/comments", async (c, id, wordId) => {
  const b = await body(c.request);
  const { me, group } = await member(c, id);
  const word = await wordIn(c, id, wordId);
  const text = clean(b.text, R.MAX_COMMENT, "comment");
  const db = c.env.DB;
  await limit(db, `comment:${me.id}`, R.LIMITS.commentsPerPlayer, "commentLimit");
  const commentId = uuid();
  await db.prepare("INSERT INTO comments (id, group_id, word_id, player_id, text, created) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(commentId, id, wordId, me.id, text, Date.now()).run();
  await touch(db, id);
  // Alleen wie bij dit woord betrokken is krijgt een melding, niet de hele groep.
  const { results } = await db.prepare("SELECT DISTINCT player_id FROM comments WHERE word_id = ?").bind(wordId).all();
  const involved = new Set([word.chosen_by, word.winner_id, ...results.map((r) => r.player_id)]);
  involved.delete(me.id);
  c.ctx.waitUntil(notify(c.env, group, { only: [...involved] }, "comment", { name: me.name, word: word.word, text }, `${wordId}:reacties`));
  return json({ id: commentId }, 201);
});

route("DELETE", "/groups/:id/comments/:id", async (c, id, commentId) => {
  const { me, group } = await member(c, id);
  const comment = await c.env.DB.prepare("SELECT player_id FROM comments WHERE id = ? AND group_id = ?").bind(commentId, id).first();
  if (!comment) fail(404, "commentGone");
  if (comment.player_id !== me.id && group.host_id !== me.id) fail(403, "ownCommentsOnly");
  await c.env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(commentId).run();
  return json({ ok: true });
});

route("POST", "/groups/:id/leave", async (c, id) => {
  const { me, group } = await member(c, id);
  await leaveGroup(c, group, me);
  return json({ ok: true });
});

route("POST", "/groups/:id/players/:id", async (c, id, playerId) => {
  const b = await body(c.request);
  const { me, group } = await host(c, id);
  if (playerId === me.id) fail(400, "notYourself");
  const db = c.env.DB;
  if (b.action === "accept") {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM players WHERE group_id = ? AND status = 'active'").bind(id).first();
    if (n.n >= R.MAX_PLAYERS) fail(409, "groupFull");
    await db.prepare("UPDATE players SET status = 'active' WHERE id = ? AND group_id = ? AND status = 'pending'")
      .bind(playerId, id).run();
    await touch(db, id);
  } else if (b.action === "remove") {
    await takeOut(c, group, playerId, "removed");
  } else if (b.action === "host") {
    const res = await db.prepare(`UPDATE groups SET host_id = ?1 WHERE id = ?2 AND host_id = ?3
        AND EXISTS (SELECT 1 FROM players WHERE id = ?1 AND group_id = ?2 AND status = 'active')`).bind(playerId, id, me.id).run();
    if (!res.meta.changes) fail(409, "notPlaying");
    await touch(db, id);
    c.ctx.waitUntil(notify(c.env, group, { only: [playerId] }, "madeHost", { name: me.name }, `${id}:spelleider`));
  } else fail(400, "unknownAction");
  return json({ ok: true });
});

route("POST", "/groups/:id/name", async (c, id) => {
  const b = await body(c.request);
  const { me } = await member(c, id);
  const name = clean(b.player, 20, "name");
  const res = await c.env.DB.prepare(
    `UPDATE players SET name = ?1 WHERE id = ?2 AND NOT EXISTS
       (SELECT 1 FROM players WHERE group_id = ?3 AND id != ?2 AND status NOT IN ('removed', 'left') AND lower(name) = lower(?1))`)
    .bind(name, me.id, id).run();
  if (!res.meta.changes) fail(409, "nameTaken");
  return json({ ok: true });
});

route("POST", "/groups/:id/push", async (c, id) => {
  const b = await body(c.request);
  const { me } = await member(c, id);
  if (b.subscription && !validSubscription(b.subscription)) fail(400, "noPush");
  await c.env.DB.prepare("UPDATE players SET push = ? WHERE id = ?")
    .bind(b.subscription ? JSON.stringify({ ...b.subscription, lang: langOf(c.request) }) : null, me.id).run();
  return json({ ok: true });
});

// Andere taal gekozen: ook de meldingen die al aanstaan.
route("POST", "/language", async (c) => {
  await c.env.DB.prepare("UPDATE players SET push = json_set(push, '$.lang', ?) WHERE token_hash = ? AND push IS NOT NULL")
    .bind(langOf(c.request), await identity(c)).run();
  return json({ ok: true });
});

// Opnieuw beginnen: iedereen op 0. Gewonnen spellen blijven staan en een lopend woord gaat mee naar het nieuwe spel.
route("POST", "/groups/:id/restart", async (c, id) => {
  const { me, group } = await host(c, id);
  const db = c.env.DB;
  await db.batch([
    db.prepare("UPDATE players SET score = 0 WHERE group_id = ?").bind(id),
    db.prepare("UPDATE groups SET game = game + 1, champion_id = NULL WHERE id = ?").bind(id),
    db.prepare("UPDATE words SET game = (SELECT game FROM groups WHERE id = ?1) WHERE group_id = ?1 AND status = 'open'").bind(id),
  ]);
  await touch(db, id);
  c.ctx.waitUntil(notify(c.env, group, { except: [me.id] }, "restarted", { name: me.name }, `${id}:spel`));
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
      return json({ error: translate(langOf(request), "error.notFound") }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: translate(langOf(request), `error.${e.key}`, e.params) }, e.status);
      console.error(e);
      return json({ error: translate(langOf(request), "error.generic") }, 500);
    }
  },

  // Elke 5 minuten: automatische goedkeuring, vervallen woorden en opruimen.
  async scheduled(event, env, ctx) {
    await ensureSchema(env.DB);
    const now = Date.now();
    const { results } = await env.DB.prepare(
      `SELECT w.group_id AS id FROM words w WHERE w.status = 'open' AND (w.expires <= ?1
         OR EXISTS (SELECT 1 FROM photos p WHERE p.word_id = w.id AND p.status = 'pending' AND p.review_at <= ?2))
       LIMIT 50`).bind(now, now - R.AUTO_APPROVE_AFTER).all();
    // En groepen waar wie aan de beurt is misschien te lang wacht.
    const stalled = (await env.DB.prepare(
      `SELECT id FROM groups g WHERE picker_open = 0 AND picker_since <= ?
         AND NOT EXISTS (SELECT 1 FROM words WHERE group_id = g.id AND status = 'open') LIMIT 50`).bind(now - R.PICK_TIMEOUT).all()).results;
    for (const g of [...results, ...stalled]) await tick(env, ctx, g.id, now);
    await deliverWaiting(env, now);
    await cleanup(env, now);
  },
};
