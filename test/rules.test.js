// De spelregels met een nagebootste klok: de server draait in dit proces, dus een dag duurt geen dag.
import assert from "node:assert";
import { createECDH, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../server/store.js";
import { afterPlay, nightsBetween, nightUntil, playTime, validZone } from "../src/clock.js";
import worker from "../src/index.js";
import { bonusFor, HOUR, MINUTE, nextPoints, penaltyFor, pointsFor, refusalsNeeded, reportsNeeded, verdict, votesNeeded } from "../src/rules.js";
import { prepare, STATEMENTS } from "../src/schema.js";

// ---------- getallen ----------
assert.deepEqual([-1, 0, 0.24, 0.25, 0.5, 0.75, 1, 2, 3, 4, 6, 8, 10.9, 11, 13, 16].map((hours) => pointsFor(hours * HOUR)),
  [1, 1, 1, 2, 3, 4, 6, 10, 15, 20, 26, 33, 33, 41, 50, 50]);
assert.deepEqual([0, 0.8, 1, 10].map((hours) => nextPoints(hours * HOUR)),
  [[0.25, 2], [1, 6], [2, 10], [11, 41]].map(([hours, points]) => ({ after: hours * HOUR, points })));
assert.equal(nextPoints(13 * HOUR), null);
assert.deepEqual([1, 3, 10, 15, 50].map(bonusFor), [1, 2, 5, 8, 25]);
assert.deepEqual([1, 10, 20, 26, 50].map(penaltyFor), [10, 10, 20, 25, 25]);
assert.deepEqual([1, 2, 6, 7, 29].map(reportsNeeded), [1, 2, 2, 3, 10]);
// Aantal spelers van 2 tot en met 20, en 30. De functies krijgen iedereen behalve de maker of kiezer.
const sizes = [...Array.from({ length: 19 }, (_, i) => i + 2), 30];
assert.deepEqual(sizes.map((n) => votesNeeded(n - 1)), [1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 8]);
assert.deepEqual(sizes.map((n) => refusalsNeeded(n - 1)), [1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 15]);
assert.deepEqual([verdict(1, 0, 3, 0), verdict(1, 0, 4, 0), verdict(1, 1, 3, 0), verdict(0, 2, 4, 0)], ["approved", null, null, "rejected"]);
assert.deepEqual([verdict(0, 0, 4, 2 * HOUR), verdict(0, 1, 4, 2 * HOUR), verdict(1, 1, 4, 2 * HOUR)], ["approved", "rejected", "approved"]);

// ---------- speelklok ----------
const NL = "Europe/Amsterdam";
const at = (text) => Date.parse(text);
assert.deepEqual([validZone(NL), validZone("Mars/Base"), validZone(""), validZone(null)], [NL, null, null, null]);
assert.deepEqual(["22:59:59", "23:00:00", "03:00:00", "06:59:59", "07:00:00"].map((time) => !!nightUntil(at(`2027-01-10T${time}+01:00`), NL)),
  [false, true, true, true, false]);
assert.equal(nightUntil(at("2027-01-10T23:30:00+01:00"), NL), at("2027-01-11T07:00:00+01:00"));
assert.equal(playTime(at("2027-01-10T22:00:00+01:00"), at("2027-01-11T08:00:00+01:00"), NL), 2 * HOUR);
assert.equal(playTime(at("2027-01-10T23:30:00+01:00"), at("2027-01-11T05:00:00+01:00"), NL), 0);
assert.equal(afterPlay(at("2027-01-10T15:00:00+01:00"), 16 * HOUR, NL), at("2027-01-11T15:00:00+01:00"), "een woord duurt een etmaal");
assert.equal(afterPlay(at("2027-01-10T02:00:00+01:00"), HOUR, NL), at("2027-01-10T08:00:00+01:00"));
assert.equal(afterPlay(at("2027-01-10T22:30:00+01:00"), HOUR, NL), at("2027-01-11T07:30:00+01:00"));
// Zomertijd en wintertijd: de nacht duurt dan 7 of 9 uur, en eindigt toch om 7:00.
assert.equal(nightUntil(at("2027-03-27T23:30:00+01:00"), NL), at("2027-03-28T07:00:00+02:00"));
assert.equal(nightUntil(at("2027-10-30T23:30:00+02:00"), NL), at("2027-10-31T07:00:00+01:00"));
assert.equal(playTime(at("2027-03-27T22:00:00+01:00"), at("2027-03-28T08:00:00+02:00"), NL), 2 * HOUR);
assert.deepEqual(nightsBetween(at("2027-01-10T15:00:00+01:00"), at("2027-01-11T15:00:00+01:00"), NL),
  [[at("2027-01-10T23:00:00+01:00"), at("2027-01-11T07:00:00+01:00")]]);

const folder = mkdtempSync(join(tmpdir(), "picturecheck-rules-"));
const realNow = Date.now, realFetch = globalThis.fetch;
try {
  // ---------- overstap vanaf v1.5.2 ----------
  {
    const db = openDatabase(join(folder, "oud"));
    await db.batch(STATEMENTS.map((s) => db.prepare(s)));
    const add = (table, ...values) => db.prepare(`INSERT INTO ${table} VALUES (${values.map(() => "?").join()})`).bind(...values).run();
    await add("groups", "g", "Oud", 0, "a", "a", 1, 1, 1);
    for (const [id, score] of [["a", 120], ["b", 40]]) await add("players", id, "g", id, `hash-${id}`, "active", score, null, 1);
    await add("words", "w1", "g", "zwaan", "a", 1, 2, "won", "b", 20);
    await add("words", "w2", "g", "maan", "b", 3, 4, "open", null, null);
    await add("refusals", "w2", "a");
    await add("comments", "c", "g", "w1", "a", "Mooi", 2);
    await prepare(db);
    const all = async (sql) => (await db.prepare(sql).all()).results.map((row) => Object.values(row));
    assert.deepEqual(await all("SELECT id, score, wins FROM players"), [["a", 0, 0], ["b", 0, 0]], "iedereen op 0");
    assert.deepEqual(await all("SELECT id, status, points, game FROM words"), [["w1", "won", 20, 0], ["w2", "open", null, 1]], "een open woord loopt door");
    assert.deepEqual(await all("SELECT zone, game, picker_open FROM groups"), [[NL, 1, 1]]);
    assert.deepEqual(await all("SELECT text FROM comments"), [["Mooi"]]);
    assert.deepEqual(await all("SELECT player_id, created, withdrawn FROM refusals"), [["a", 0, 0]]);
    await db.prepare("UPDATE players SET score = 7 WHERE id = 'b'").run();
    await prepare(db);
    assert.deepEqual(await all("SELECT score FROM players"), [[0], [7]], "een volgende start zet niets meer op 0");
    db.close();
  }

  // ---------- spelen ----------
  const files = new Map(), pushed = [], jobs = [];
  const env = { DB: openDatabase(join(folder, "nieuw")), PHOTOS: {
    put: async (id, bytes) => files.set(id, bytes), get: async (id) => (files.has(id) ? { body: files.get(id) } : null),
    delete: async (ids) => [ids].flat().forEach((id) => files.delete(id)) } };
  const ctx = { waitUntil: (job) => jobs.push(job) };
  globalThis.fetch = async (url) => { pushed.push(String(url).split("/").pop()); return new Response(null, { status: 201 }); };
  let now = at("2027-01-11T09:00:00+01:00"), zone = NL, ip = 0;
  Date.now = () => now;
  const pass = (time) => { now = afterPlay(now, time, NL); }; // zoveel speeltijd later
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const call = async (who, method, path, data) => {
    const res = await worker.fetch(new Request(`http://test/api${path}`, { method, body: data instanceof Uint8Array ? data : data && JSON.stringify(data),
      headers: { authorization: `Bearer ${who}`, "x-zone": zone, "cf-connecting-ip": `10.0.0.${++ip % 250}` } }), env, ctx);
    await Promise.all(jobs.splice(0));
    return { status: res.status, body: await res.json() };
  };
  const cron = async () => { await worker.scheduled({}, env, ctx); await Promise.all(jobs.splice(0)); };

  // Maakt een groep; de eerste naam is de spelleider. De functies lezen als: de speler doet iets.
  async function group(...names) {
    const token = Object.fromEntries(names.map((name) => [name, randomUUID()]));
    await env.DB.prepare("DELETE FROM limits").run().catch(() => {});
    const { id } = (await call(token[names[0]], "POST", "/groups", { name: "Test", player: names[0] })).body;
    for (const name of names.slice(1)) await call(token[name], "POST", `/groups/${id}/join`, { player: name });
    const g = {
      id, token,
      see: async (name = names[0]) => (await call(token[name], "GET", `/groups/${id}`)).body,
      post: (name, path, data = {}) => call(token[name], "POST", `/groups/${id}${path}`, data),
      word: async (name, word = "zwaan") => (await g.post(name, "/words", { word })).status,
      photo: async (name, hold = false) => (await g.post(name, `/photos${hold ? "?hold=1" : ""}`, jpeg)).body.id,
      vote: async (name, photo, up = true) => (await g.post(name, `/photos/${photo}/vote`, { up })).status,
      report: async (name, photo) => (await g.post(name, `/photos/${photo}/report`, { fake: true })).status,
      refuse: async (name, refuse = true) => (await g.post(name, `/words/${(await g.see(name)).word?.id ?? randomUUID()}/refuse`, { refuse })).status,
      score: async (name) => (await g.see()).players.find((p) => p.name === name).score,
      wins: async () => Object.fromEntries((await g.see()).players.map((p) => [p.name, p.wins])),
      give: (name, score) => env.DB.prepare("UPDATE players SET score = ? WHERE group_id = ? AND name = ?").bind(score, id, name).run(),
      status: async (photo) => (await env.DB.prepare("SELECT status FROM photos WHERE id = ?").bind(photo).first()).status,
    };
    return g;
  }

  // Pokeren: de waarde op het moment van insturen telt, de kiezer krijgt de helft, en een ander is dan te laat.
  {
    const g = await group("Anna", "Bob", "Cas");
    await g.word("Anna");
    const { word } = await g.see("Bob");
    assert.equal(word.expires, at("2027-01-12T09:00:00+01:00"));
    assert.deepEqual([word.points, word.next.at, word.attemptsLeft, word.nights.length], [1, now + 15 * MINUTE, 3, 1]);
    const [late, held] = [await g.photo("Bob", true), await g.photo("Cas", true)];
    pass(11 * HOUR);
    assert.equal((await g.post("Cas", `/photos/${held}/submit`)).status, 200);
    await g.vote("Anna", held);
    assert.deepEqual([await g.score("Cas"), await g.score("Anna"), await g.status(late)], [41, 21, "late"]);
    assert.equal((await g.post("Bob", `/photos/${late}/submit`)).status, 409);
    // Een fake na de winst: de Pinkies van de foto en de straf, en ook de kiezer levert in.
    await g.give("Cas", 90);
    assert.deepEqual((({ canReport, penalty }) => [canReport, penalty])((await g.see("Bob")).history[0]), [true, 25]);
    for (const who of ["Anna", "Bob"]) await g.report(who, held);
    assert.deepEqual([await g.score("Cas"), await g.score("Anna")], [90 - 41 - 25, 0]);
  }

  // De nacht telt niet mee: niet voor de waarde, niet voor het oordeel en niet voor de tijd van het woord.
  {
    now = at("2027-01-13T22:30:00+01:00");
    const g = await group("Anna", "Bob", "Cas", "Dirk", "Eva");
    await g.word("Anna");
    now = at("2027-01-14T03:00:00+01:00");
    const seen = await g.see("Bob");
    assert.deepEqual([seen.night, seen.word.points, seen.word.canSubmit, seen.word.next],
      [at("2027-01-14T07:00:00+01:00"), 3, true, { at: at("2027-01-14T07:15:00+01:00"), points: 4 }]);
    const photo = await g.photo("Bob"); // insturen en stemmen mag 's nachts
    assert.equal(await g.vote("Cas", photo), 200);
    now = at("2027-01-14T08:59:00+01:00");
    assert.equal((await g.see()).photos.length, 1, "nog geen 2 uur speeltijd");
    // Met 5 spelers zijn er 2 duimen nodig. Wie stemde zie je pas na je eigen stem, of als maker.
    const votes = async (who) => (await g.see(who)).photos[0].votes?.length ?? null;
    assert.deepEqual([await votes("Bob"), await votes("Cas"), await votes("Dirk")], [1, 1, null]);
    now = at("2027-01-14T09:00:00+01:00");
    assert.equal(await g.score("Bob"), 3, "na 2 uur beslist de stand");
  }

  // Afgekeurde foto: 3 eraf, nooit onder 0, en na 3 pogingen is het klaar.
  {
    const g = await group("Anna", "Bob", "Cas");
    await g.give("Bob", 7);
    await g.word("Anna");
    for (const [left, score] of [[2, 4], [1, 1], [0, 0]]) {
      await g.vote("Anna", await g.photo("Bob"), false);
      const seen = await g.see("Bob");
      assert.deepEqual([seen.word.attemptsLeft, seen.word.canSubmit, seen.players.find((p) => p.name === "Bob").score], [left, left > 0, score]);
    }
    assert.equal((await g.post("Bob", "/photos", jpeg)).status, 409, "geen vierde poging");
    await g.vote("Anna", await g.photo("Cas"));
    await g.word("Cas", "fiets");
    assert.equal((await g.see("Bob")).word.attemptsLeft, 3, "bij een nieuw woord weer 3");
    // Een fake kost alleen de fake-straf.
    await g.give("Bob", 50);
    const fake = await g.photo("Bob");
    for (const who of ["Anna", "Cas"]) await g.report(who, fake);
    assert.deepEqual([await g.score("Bob"), (await g.see("Bob")).word.attemptsLeft], [40, 2]);
  }

  // Afkeuren: 2 uur niets insturen, alleen in de eerste 8 uur, en 3 eraf voor de kiezer.
  {
    now = at("2027-01-15T08:00:00+01:00");
    const g = await group("Anna", "Bob", "Cas", "Dirk");
    await g.give("Anna", 20);
    await g.word("Anna");
    const held = await g.photo("Bob", true);
    await g.refuse("Bob");
    await g.refuse("Bob", false);
    const seen = await g.see("Bob");
    assert.deepEqual([seen.word.refusals, seen.word.blocked, seen.word.canSubmit], [0, now + 2 * HOUR, false], "intrekken maakt de wachttijd niet korter");
    assert.equal((await g.post("Bob", `/photos/${held}/submit`)).status, 409);
    pass(HOUR);
    await g.refuse("Bob");
    assert.equal((await g.see("Bob")).word.blocked, now + 2 * HOUR, "opnieuw afkeuren, opnieuw wachten");
    pass(2 * HOUR);
    assert.equal((await g.see("Bob")).word.blocked, null);
    pass(5 * HOUR);
    assert.equal((await g.see("Cas")).word.canRefuse, false);
    assert.equal(await g.refuse("Cas"), 409, "na 8 uur kan het niet meer");
    await g.post("Anna", `/players/${(await g.see("Dirk")).me.id}`, { action: "remove" });
    await g.post("Anna", `/players/${(await g.see("Cas")).me.id}`, { action: "remove" });
    assert.ok((await g.see()).word, "ook een vertrek redt de kiezer dan niet meer");
    pass(8 * HOUR);
    const over = await g.see("Bob");
    assert.deepEqual([over.race, over.canChoose, over.history[0].chooserPoints, await g.score("Anna")], [{ why: "expired", word: "zwaan" }, true, -10, 10]);

    const f = await group("Anna", "Bob", "Cas", "Dirk");
    await f.give("Anna", 20);
    await f.word("Anna");
    for (const who of ["Bob", "Cas"]) assert.equal(await f.refuse(who), 200);
    assert.deepEqual([(await f.see("Dirk")).race, await f.score("Anna")], [{ why: "refused", word: "zwaan" }, 17]);
  }

  // Geen straf als er niemand was om het woord te raden.
  {
    const g = await group("Anna");
    await g.give("Anna", 20);
    await g.word("Anna");
    pass(16 * HOUR);
    assert.equal(await g.score("Anna"), 20);
  }

  // Na een uur speeltijd mag iedereen kiezen. Meldingen wachten tot de ochtend.
  {
    now = at("2027-01-18T22:10:00+01:00");
    const g = await group("Anna", "Bob", "Cas");
    for (const name of ["Anna", "Bob", "Cas"]) {
      const key = createECDH("prime256v1");
      key.generateKeys();
      assert.equal((await g.post(name, "/push", { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
        keys: { p256dh: key.getPublicKey().toString("base64url"), auth: Buffer.alloc(16).toString("base64url") } } })).status, 200);
    }
    await g.word("Anna");
    await g.vote("Anna", await g.photo("Bob"));
    await g.see();
    now = at("2027-01-18T22:59:00+01:00");
    const waiting = await g.see("Cas");
    assert.deepEqual([waiting.canChoose, waiting.race, waiting.anyoneAt], [false, null, at("2027-01-19T07:10:00+01:00")]);
    pushed.length = 0;
    now = at("2027-01-19T02:00:00+01:00");
    await g.post("Cas", `/words/${waiting.history[0].id}/comments`, { text: "Slapen jullie?" });
    await g.post("Cas", `/words/${waiting.history[0].id}/comments`, { text: "Hallo?" });
    await cron();
    assert.deepEqual(pushed, [], "'s nachts geen meldingen");
    now = at("2027-01-19T07:05:00+01:00");
    await cron();
    assert.deepEqual(pushed.sort(), ["Anna", "Bob"], "in de ochtend een keer");
    await cron();
    assert.equal(pushed.length, 2);
    pushed.length = 0;
    now = at("2027-01-19T07:10:00+01:00");
    await cron();
    await cron();
    assert.deepEqual(pushed.sort(), ["Anna", "Cas"], "iedereen mag kiezen: een melding, niet voor wie al aan de beurt was");
    const [bob, cas] = [await g.see("Bob"), await g.see("Cas")];
    assert.deepEqual([bob.canChoose, bob.race, bob.anyoneAt], [true, null, null]);
    assert.deepEqual([cas.canChoose, cas.race], [true, { why: "late" }]);
    assert.deepEqual((await Promise.all([g.word("Cas", "a"), g.word("Bob", "b")])).sort(), [201, 409], "de eerste wint");
  }

  // Een spel winnen: een beker, iedereen op 0, de winnaar kiest en de uitslag ligt vast.
  {
    now = at("2027-01-20T09:00:00+01:00");
    const g = await group("Anna", "Bob", "Cas");
    await g.give("Bob", 98);
    await g.give("Cas", 60);
    await g.word("Anna");
    pass(15 * MINUTE);
    const photo = await g.photo("Bob"); // 2 waard: precies 100
    await g.vote("Cas", photo);
    const seen = await g.see("Cas");
    assert.deepEqual(seen.players.map((p) => p.score), [0, 0, 0]);
    assert.deepEqual(await g.wins(), { Anna: 0, Bob: 1, Cas: 0 });
    assert.deepEqual([seen.champion.name, seen.champion.points, seen.canChoose, (await g.see("Bob")).canChoose], ["Bob", 100, false, true]);
    assert.equal(seen.history[0].canReport, false);
    assert.equal(await g.report("Cas", photo), 409, "de uitslag ligt vast");
    await g.word("Bob", "fiets");
    assert.equal((await g.see()).champion, null);

    // Allebei over de 100: de hoogste wint, ook als dat de kiezer is.
    await g.give("Bob", 105);
    await g.give("Cas", 99);
    await g.vote("Anna", await g.photo("Cas"));
    assert.deepEqual(await g.wins(), { Anna: 0, Bob: 2, Cas: 0 });
    assert.deepEqual([(await g.see("Bob")).canChoose, (await g.see("Cas")).canChoose], [true, false], "de winnaar van het spel kiest");

    // Gelijke stand: de fotograaf wint.
    await g.word("Bob", "maan");
    await g.give("Bob", 99);
    await g.give("Cas", 99);
    await g.vote("Anna", await g.photo("Cas"));
    assert.deepEqual(await g.wins(), { Anna: 0, Bob: 2, Cas: 1 });

    // Opnieuw beginnen: alleen de spelleider. Bekers en het lopende woord blijven.
    await g.word("Cas", "zon");
    await g.give("Anna", 30);
    assert.equal((await g.post("Bob", "/restart")).status, 403);
    assert.equal((await g.post("Anna", "/restart")).status, 200);
    const fresh = await g.see();
    assert.deepEqual([fresh.players.map((p) => p.score), fresh.word.word, await g.wins()], [[0, 0, 0], "zon", { Anna: 0, Bob: 2, Cas: 1 }]);
    const after = await g.photo("Bob");
    await g.vote("Anna", after);
    assert.equal((await g.see("Anna")).history[0].canReport, true, "het lopende woord telt in het nieuwe spel");
  }

  // De nachtrust volgt de tijdzone van de spelleider, en wisselt niet tijdens een woord.
  {
    now = at("2027-01-21T12:00:00+01:00");
    zone = "Asia/Tokyo"; // daar is het 20:00
    const g = await group("Anna", "Bob");
    await g.word("Anna");
    zone = NL;
    now = at("2027-01-21T16:00:00+01:00");
    assert.ok((await g.see("Anna")).night);
    await g.vote("Anna", await g.photo("Bob"));
    assert.ok((await g.see("Bob")).night, "een andere speler verandert niets");
    assert.equal((await g.see("Anna")).night, null, "zonder woord volgt de nacht de spelleider");
  }
  env.DB.close();
  console.log("spelregels: ok");
} finally {
  Date.now = realNow;
  globalThis.fetch = realFetch;
  rmSync(folder, { recursive: true, force: true });
}
