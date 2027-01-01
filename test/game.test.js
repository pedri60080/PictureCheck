// Speelt een ronde tegen de Cloudflare-versie, of met het argument "node" tegen de Docker-versie.
import assert from "node:assert";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { bonusFor, nextPoints, penaltyFor, pointsFor, reportsNeeded, verdict, HOUR } from "../src/rules.js";

assert.deepEqual([-1, 0, 0.24, 0.25, 0.5, 0.75, 1, 2, 3.9, 4, 6, 9, 12, 16, 19.9, 20, 25].map((hours) => pointsFor(hours * HOUR)),
  [1, 1, 1, 2, 3, 4, 6, 10, 10, 15, 20, 26, 33, 41, 41, 50, 50]);
assert.deepEqual([0, 0.8, 1, 10].map((hours) => nextPoints(hours * HOUR)),
  [[0.25, 2], [1, 6], [2, 10], [12, 33]].map(([hours, points]) => ({ after: hours * HOUR, points })));
assert.equal(nextPoints(20 * HOUR), null);
assert.deepEqual([1, 3, 10, 15, 50].map(bonusFor), [1, 2, 5, 8, 25]);
assert.deepEqual([1, 10, 20, 26, 50].map(penaltyFor), [10, 10, 20, 25, 25]);
assert.deepEqual([1, 2, 6, 7, 29].map(reportsNeeded), [1, 2, 2, 3, 10]);
assert.equal(verdict(1, 0, 1, 0), "approved");
assert.equal(verdict(1, 0, 3, 0), null);
assert.equal(verdict(0, 2, 3, 0), "rejected");
assert.equal(verdict(0, 0, 3, 2 * HOUR), "approved");
assert.equal(verdict(0, 1, 3, 2 * HOUR), "rejected");

const onNode = process.argv[2] === "node";
const state = onNode ? mkdtempSync(join(tmpdir(), "picturecheck-")) : ".wrangler/test";
if (!onNode) rmSync(state, { recursive: true, force: true });
const server = onNode
  ? spawn("node", ["server/index.js"], { stdio: "inherit", detached: true, env: { ...process.env, PORT: "8799", DATA_DIR: state, APP_VERSION: "v9.9.9", CAMERA_REQUIRED: "false", PUBLIC_URL: "https://voorbeeld.test" } })
  : spawn("npx", ["wrangler", "dev", "--port", "8799", "--persist-to", state, "--test-scheduled"], { stdio: "ignore", detached: true });
const base = "http://127.0.0.1:8799";

async function call(token, method, path, data, ip = "1.2.3.4") {
  const photo = data instanceof Uint8Array;
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "cf-connecting-ip": ip, ...(data && { "content-type": photo ? "image/jpeg" : "application/json" }) },
    body: photo ? data : data && JSON.stringify(data),
  });
  const type = res.headers.get("content-type");
  return { status: res.status, body: type?.includes("json") ? await res.json() : await res.arrayBuffer() };
}

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/api/config`); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
  // Zonder instelling is de camera verplicht; de Node-versie start hier met de flag uit.
  assert.equal((await (await fetch(`${base}/api/config`)).json()).cameraRequired, !onNode);
  const [anna, bob, cas] = [randomUUID(), randomUUID(), randomUUID()];
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  const { body: g } = await call(anna, "POST", "/groups", { name: "Test", player: "Anna", isPublic: true });
  assert.ok(g.id, JSON.stringify(g));
  const url = `/groups/${g.id}`;
  assert.equal((await call(bob, "GET", "/public")).body[0].id, g.id);
  assert.equal((await call(bob, "POST", `${url}/join`, { player: "Bob" })).body.status, "pending");
  assert.equal((await call(bob, "GET", url)).status, 403, "niet zonder akkoord");
  assert.equal((await call(cas, "POST", `${url}/join`, { player: "anna" })).status, 409, "dubbele naam");
  await call(cas, "POST", `${url}/join`, { player: "Cas" });
  for (const r of (await call(anna, "GET", url)).body.requests)
    assert.equal((await call(anna, "POST", `${url}/players/${r.id}`, { action: "accept" })).status, 200);

  assert.equal((await call(bob, "POST", `${url}/words`, { word: "eend" })).status, 403);
  assert.equal((await call(bob, "GET", "/mine")).body[0].word, null);
  assert.equal((await call(anna, "POST", `${url}/words`, { word: "zwaan" })).status, 201);
  assert.equal((await call(bob, "GET", "/mine")).body[0].word, "zwaan", "huidig woord op de voorpagina");
  const eva = randomUUID();
  await call(eva, "POST", `${url}/join`, { player: "Eva" });
  const [waiting] = (await call(eva, "GET", "/mine")).body;
  assert.deepEqual([waiting.status, waiting.word], ["pending", null], "woord niet zichtbaar zonder akkoord");
  const [request] = (await call(anna, "GET", url)).body.requests;
  await call(anna, "POST", `${url}/players/${request.id}`, { action: "remove" });
  assert.equal((await call(anna, "POST", `${url}/photos`, jpeg)).status, 403, "eigen woord");
  assert.equal((await call(bob, "POST", `${url}/photos`, new Uint8Array([1, 2, 3]))).status, 400);
  const first = (await call(bob, "POST", `${url}/photos`, jpeg)).body.id;
  assert.equal((await call(bob, "POST", `${url}/photos`, jpeg)).status, 409, "een tegelijk");
  const second = (await call(cas, "POST", `${url}/photos`, jpeg)).body.id;
  assert.equal((await call(anna, "GET", `${url}/photos/${first}`)).status, 200);
  assert.equal((await call(randomUUID(), "GET", `${url}/photos/${first}`)).status, 403);

  assert.equal((await call(bob, "POST", `${url}/photos/${first}/vote`, { up: true })).status, 403);
  assert.equal((await call(anna, "POST", `${url}/photos/${second}/vote`, { up: true })).status, 409, "wachtrij");
  // Bobs foto wordt afgekeurd, daarna is Cas aan de beurt.
  await call(anna, "POST", `${url}/photos/${first}/vote`, { up: false });
  const votesFor = async (who) => (await call(who, "GET", url)).body.photos[0].votes;
  const annaId = (await call(anna, "GET", url)).body.me.id;
  assert.deepEqual([await votesFor(anna), await votesFor(bob), await votesFor(cas)],
    [[{ playerId: annaId, up: false }], [{ playerId: annaId, up: false }], null], "stemmen zichtbaar na je eigen stem en voor de maker");
  await call(cas, "POST", `${url}/photos/${first}/vote`, { up: false });
  await call(anna, "POST", `${url}/photos/${second}/vote`, { up: true });
  await call(bob, "POST", `${url}/photos/${second}/vote`, { up: true });
  const done = (await call(cas, "GET", url)).body;
  assert.deepEqual(done.players.map((p) => [p.name, p.score]), [["Anna", 1], ["Cas", 1], ["Bob", 0]], "de kiezer deelt mee");
  assert.equal(done.history[0].chooserPoints, 1);
  assert.deepEqual(done.attempts.map((a) => [a.id, a.status]), [[second, "approved"], [first, "rejected"]], "ook na de ronde te zien");
  assert.deepEqual(done.attempts.map((a) => a.votes.map((v) => v.up)), [[true, true], [false, false]], "na het oordeel ziet iedereen de stemmen");
  assert.equal(done.canChoose, true);
  assert.equal(done.word, null);
  assert.equal(done.history[0].photoId, second);
  if (onNode) { // Cas won en mag kiezen; spelleider Anna pas na 8 uur.
    const db = new DatabaseSync(join(state, "picturecheck.db"));
    for (const [hours, allowed] of [[7, false], [8, true], [0, false]]) {
      db.prepare("UPDATE groups SET picker_since = ? WHERE id = ?").run(Date.now() - hours * HOUR, g.id);
      assert.equal((await call(anna, "GET", url)).body.canChoose, allowed, `spelleider na ${hours} uur`);
    }
    db.close();
  }

  // Fake melden na de winst: 2 meldingen nodig, het punt vervalt, en de score komt niet onder 0.
  const report = (who, photo, fake = true) => call(who, "POST", `${url}/photos/${photo}/report`, { fake });
  const state2 = async () => (await call(anna, "GET", url)).body;
  const score = async (name) => (await state2()).players.find((p) => p.name === name).score;
  assert.equal((await report(cas, second)).status, 403, "eigen foto");
  assert.equal((await report(anna, first)).status, 409, "afgekeurde foto");
  await report(anna, second);
  await report(anna, second);
  assert.equal((await state2()).history[0].reports, 1, "een melding per speler");
  assert.deepEqual(await Promise.all([anna, bob, cas].map(async (who) => (await call(who, "GET", url)).body.history[0].reporters)),
    [[annaId], null, [annaId]], "melders zichtbaar voor wie meldde en de maker");
  await report(anna, second, false);
  await report(bob, second);
  assert.equal(await score("Cas"), 1, "ingetrokken melding telt niet");
  assert.equal((await report(anna, second)).status, 200);
  assert.equal(await score("Cas"), 0);
  assert.equal((await report(anna, second)).status, 409, "niet dubbel gestraft");
  const faked = (await state2()).history[0];
  assert.deepEqual([faked.status, faked.points, faked.photoId, faked.chooserPoints], ["fake", -10, second, null]);
  assert.equal(await score("Anna"), 0, "bij een fake vervallen ook de punten van de kiezer");

  // Fake melden tijdens de beoordeling: de volgende foto is aan de beurt.
  await call(cas, "POST", `${url}/words`, { word: "fiets" });
  const fake = (await call(bob, "POST", `${url}/photos`, jpeg)).body.id;
  const real = (await call(anna, "POST", `${url}/photos`, jpeg)).body.id;
  await report(anna, fake);
  await report(cas, fake);
  assert.equal(await score("Bob"), 0);
  const left = (await state2()).photos;
  assert.deepEqual((await state2()).attempts.map((a) => [a.id, a.status]), [[fake, "fake"]], "fake blijft staan");
  assert.deepEqual(left.map((p) => [p.id, p.inReview]), [[real, true]]);

  // Pokeren: Bob bewaart een foto. Niemand anders ziet die, en insturen telt pas op dat moment.
  const held = (await call(bob, "POST", `${url}/photos?hold=1`, jpeg)).body.id;
  assert.equal((await call(bob, "POST", `${url}/photos`, jpeg)).status, 409, "al een bewaarde foto");
  assert.ok(!JSON.stringify(await state2()).includes(held), "anderen zien niet dat Bob pokert");
  assert.ok(!JSON.stringify((await state2()).attempts).includes(real), "nog niet beoordeeld");
  assert.equal((await call(anna, "GET", `${url}/photos/${held}`)).status, 404);
  const bobs = (await call(bob, "GET", url)).body;
  assert.deepEqual([bobs.word.held, bobs.word.canSubmit, bobs.photos.length], [held, false, 1]);
  assert.equal((await call(bob, "GET", `${url}/photos/${held}`)).status, 200);
  assert.equal((await call(anna, "POST", `${url}/photos/${held}/submit`)).status, 409, "andermans foto");
  assert.equal((await call(anna, "DELETE", `${url}/photos/${held}`)).status, 409, "andermans foto");
  assert.equal((await call(bob, "DELETE", `${url}/photos/${held}`)).status, 200);
  assert.equal((await call(bob, "POST", `${url}/photos/${held}/submit`)).status, 409, "weggegooid");
  const later = (await call(bob, "POST", `${url}/photos?hold=1`, jpeg)).body.id;
  assert.equal((await call(bob, "POST", `${url}/photos/${later}/submit`)).status, 200);
  assert.deepEqual((await state2()).photos.map((p) => p.id), [real, later], "achteraan in de rij");
  if (onNode) {
    const db = new DatabaseSync(join(state, "picturecheck.db"));
    // Alle woorden schuiven mee, anders is het lopende woord niet meer het nieuwste.
    const age = (hours) => db.prepare("UPDATE words SET created = created - ?1, expires = expires - ?1 WHERE group_id = ?2")
      .run({ "?1": hours * HOUR, "?2": g.id });
    const status = (photo) => db.prepare("SELECT status FROM photos WHERE id = ?").get(photo).status;
    for (const who of [bob, cas]) await call(who, "POST", `${url}/photos/${real}/vote`, { up: true }); // Anna wint
    await call(anna, "POST", `${url}/words`, { word: "zwarte zwaan" });
    const [a, b] = [(await call(bob, "POST", `${url}/photos?hold=1`, jpeg)).body.id, (await call(cas, "POST", `${url}/photos?hold=1`, jpeg)).body.id];
    age(18);
    const before = await score("Cas"), annaBefore = await score("Anna");
    assert.equal((await call(cas, "POST", `${url}/photos/${b}/submit`)).status, 200);
    for (const who of [anna, bob]) await call(who, "POST", `${url}/photos/${b}/vote`, { up: true });
    assert.equal(await score("Anna"), annaBefore + 21, "helft voor de kiezer");
    assert.equal(await score("Cas"), before + 41, "punten op het moment van insturen");
    db.prepare("UPDATE players SET score = 100 WHERE group_id = ? AND name = 'Cas'").run(g.id);
    assert.equal((await state2()).history[0].penalty, 25);
    for (const who of [anna, bob]) await report(who, b);
    assert.equal(await score("Cas"), 100 - 41 - 25, "punten van de foto en de straf");
    assert.equal(status(a), "late", "een ander won eerder");
    assert.equal((await call(bob, "POST", `${url}/photos/${a}/submit`)).status, 409);
    await call(cas, "POST", `${url}/words`, { word: "eenhoorn" });
    const slow = (await call(bob, "POST", `${url}/photos?hold=1`, jpeg)).body.id;
    age(25);
    assert.equal((await call(bob, "POST", `${url}/photos/${slow}/submit`)).status, 409, "woord vervallen");
    assert.equal(status(slow), "late");
    await state2();
    assert.equal(await score("Cas"), 100 - 41 - 25 - 10, "te moeilijk woord, een keer gestraft");
    assert.deepEqual([(await state2()).history[0].status, (await state2()).history[0].chooserPoints], ["expired", -10]);
    const solo = (await call(bob, "POST", "/groups", { name: "Solo", player: "Bob" }, "5.5.5.5")).body.id;
    await call(bob, "POST", `/groups/${solo}/words`, { word: "maan" });
    db.prepare("UPDATE words SET expires = 0 WHERE group_id = ?").run(solo);
    db.prepare("UPDATE players SET score = 20 WHERE group_id = ?").run(solo);
    assert.equal((await call(bob, "GET", `/groups/${solo}`)).body.players[0].score, 20, "geen straf zonder andere spelers");
    db.close();
  }

  // Een woord afkeuren: 2 van de 2 andere spelers nodig, daarna mag iedereen kiezen en telt het eerste.
  const { body: g2 } = await call(anna, "POST", "/groups", { name: "Afkeuren", player: "Anna" }, "6.6.6.6");
  const url2 = `/groups/${g2.id}`;
  await call(bob, "POST", `${url2}/join`, { player: "Bob" });
  await call(cas, "POST", `${url2}/join`, { player: "Cas" });
  const view = async (who) => (await call(who, "GET", url2)).body;
  const choose = async (who, word) => (await call(who, "POST", `${url2}/words`, { word })).status;
  assert.equal(await choose(anna, "iets"), 201);
  const vague = (await view(bob)).word;
  const refuse = async (who, on = true, word = vague.id) => (await call(who, "POST", `${url2}/words/${word}/refuse`, { refuse: on })).status;
  assert.deepEqual([vague.canRefuse, (await view(anna)).word.canRefuse], [true, false]);
  assert.equal(await refuse(anna), 403, "eigen woord");
  assert.equal(await refuse(randomUUID()), 403, "geen lid");
  await refuse(bob);
  await refuse(bob);
  assert.deepEqual([(await view(bob)).word.refusals, (await view(bob)).word.myRefusal], [1, true], "een stem per speler");
  await refuse(bob, false);
  await refuse(cas);
  assert.deepEqual([(await view(anna)).word.refusers.length, (await view(bob)).word.refusers], [1, null], "pas zichtbaar na je eigen stem");
  assert.equal((await view(anna)).word.refusals, 1, "ingetrokken stem telt niet");
  const sent = (await call(cas, "POST", `${url2}/photos`, jpeg)).body.id;
  assert.equal((await view(bob)).word.canRefuse, false);
  assert.equal(await refuse(bob), 409, "er wacht een foto op een oordeel");
  for (const who of [anna, bob]) await call(who, "POST", `${url2}/photos/${sent}/vote`, { up: false });
  const poker = (await call(bob, "POST", `${url2}/photos?hold=1`, jpeg)).body.id;
  assert.equal(await refuse(bob), 200);
  const free = await view(cas);
  assert.deepEqual([free.word, free.refused, free.canChoose, free.history[0].status], [null, "iets", true, "refused"]);
  assert.equal(free.history[0].refusers.length, 2);
  assert.deepEqual(free.players.map((p) => p.score), [0, 0, 0], "geen punten of straf");
  assert.equal((await call(bob, "POST", `${url2}/photos/${poker}/submit`)).status, 409);
  assert.equal(await refuse(bob), 409, "al afgekeurd");
  const race = await Promise.all([[anna, "a"], [bob, "b"], [cas, "c"]].map(([who, word]) => choose(who, word)));
  assert.deepEqual(race.sort(), [201, 409, 409], "de eerste wint");
  const fresh = await view(bob);
  assert.deepEqual([fresh.refused, fresh.canChoose, fresh.word.refusals], [null, false, 0]);

  // Verdwijnt er een speler, dan zijn er meteen minder stemmen nodig: voor een foto, een fake en een woord.
  for (const kind of ["duim", "fake", "woord", "woord na foto"]) {
    const [host, maker, voter, leaver] = Array.from({ length: 4 }, () => randomUUID());
    const u = `/groups/${(await call(host, "POST", "/groups", { name: kind, player: "Host" }, `7.7.7.${kind.length}`)).body.id}`;
    for (const [who, player] of [[maker, "Maker"], [voter, "Voter"], [leaver, "Leaver"]]) await call(who, "POST", `${u}/join`, { player }, "7.7.7.7");
    const see = async (who = host) => (await call(who, "GET", u)).body;
    const kick = async (name) => call(host, "POST", `${u}/players/${(await see()).players.find((p) => p.name === name).id}`, { action: "remove" });
    const onWord = kind.startsWith("woord");
    await call(host, "POST", `${u}/words`, { word: "maan" });
    const wordId = (await see()).word.id;
    if (onWord) await call(voter, "POST", `${u}/words/${wordId}/refuse`, { refuse: true });
    const photo = kind !== "woord" && (await call(maker, "POST", `${u}/photos`, jpeg)).body.id;
    if (kind === "duim") await call(host, "POST", `${u}/photos/${photo}/vote`, { up: true });
    if (kind === "fake") await call(host, "POST", `${u}/photos/${photo}/report`, { fake: true });
    if (kind === "duim") await call(leaver, "POST", `${u}/photos/${photo}/vote`, { up: false });
    await kick("Leaver");
    const between = await see();
    assert.ok(between.word, `${kind}: nog niet genoeg`);
    if (kind === "duim") assert.deepEqual([between.photos[0].up, between.photos[0].down, between.photos[0].votes.length], [1, 0, 1], "stem van een vertrokken speler telt niet");
    if (!onWord) { // de host is straks de enige andere speler, dus zijn eerdere stem beslist
      await kick("Voter");
      assert.equal((await see(maker)).attempts[0]?.status, kind === "duim" ? "approved" : "fake", kind);
      continue;
    }
    await kick("Maker"); // de voter is nu de enige andere speler; een foto van de maker vervalt
    const after = await see(voter);
    assert.deepEqual([after.word, after.refused, after.canChoose], [null, "maan", true], kind);
  }

  // Talen: fouten in de taal van de app, woorden blijven zoals ze zijn, en een andere taal geldt ook voor de meldingen.
  const inLang = async (lang, path, method = "GET", data) => (await (await fetch(`${base}/api${path}`, { method, body: data && JSON.stringify(data),
    headers: { authorization: `Bearer ${bob}`, "x-lang": lang, "cf-connecting-ip": "3.3.3.3" } })).json());
  assert.equal((await inLang("en", "/groups/00000000-0000-0000-0000-000000000000/invite")).error, "This group does not exist (any more).");
  assert.equal((await inLang("xx", "/groups/00000000-0000-0000-0000-000000000000/invite")).error, "Deze groep bestaat niet (meer).");
  assert.match((await inLang("de", `${url2}/words`, "POST", { word: "x" })).error, /^Es läuft schon ein Wort: „[abc]“\.$/);
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: { p256dh: Buffer.alloc(65).toString("base64url"), auth: Buffer.alloc(16).toString("base64url") } };
  assert.deepEqual(await inLang("fr", `${url2}/push`, "POST", { subscription }), { ok: true });
  const pushLang = () => {
    const db = new DatabaseSync(join(state, "picturecheck.db"));
    const rows = db.prepare("SELECT push FROM players WHERE push IS NOT NULL").all().map((r) => JSON.parse(r.push));
    db.close();
    return rows.map((r) => [r.lang, r.endpoint]);
  };
  if (onNode) assert.deepEqual(pushLang(), [["fr", subscription.endpoint]]);
  assert.deepEqual(await inLang("es", "/language", "POST"), { ok: true });
  if (onNode) assert.deepEqual(pushLang(), [["es", subscription.endpoint]]);
  await inLang("es", `${url2}/push`, "POST", { subscription: null });

  // Groep verlaten: de langst deelnemende speler neemt het over, en de laatste ruimt de groep op.
  {
    const [host, old, young] = [randomUUID(), randomUUID(), randomUUID()];
    const u = `/groups/${(await call(host, "POST", "/groups", { name: "Weg", player: "Host" }, "8.8.8.8")).body.id}`;
    await call(old, "POST", `${u}/join`, { player: "Oud" }, "8.8.8.8");
    await call(young, "POST", `${u}/join`, { player: "Jong" }, "8.8.8.8");
    const leave = async (who) => (await call(who, "POST", `${u}/leave`)).status;
    assert.equal(await leave(randomUUID()), 403);
    assert.equal(await leave(host), 200);
    assert.equal((await call(host, "GET", u)).status, 403);
    assert.deepEqual((await call(host, "GET", "/mine")).body, []);
    assert.equal((await call(host, "GET", `${u}/invite`)).body.status, "left");
    const seen = (await call(old, "GET", u)).body;
    assert.deepEqual([seen.me.isHost, seen.canChoose, seen.players.map((p) => p.name)], [true, true, ["Oud", "Jong"]]);
    assert.equal((await call(host, "POST", `${u}/join`, { player: "jong" }, "8.8.8.8")).status, 409, "naam bezet");
    assert.equal((await call(host, "POST", `${u}/join`, { player: "Host" }, "8.8.8.8")).body.status, "active", "terugkomen mag");
    assert.equal((await call(host, "GET", u)).body.me.isHost, false);
    const appoint = async (who, target) => (await call(who, "POST", `${u}/players/${(await call(target, "GET", u)).body.me.id}`, { action: "host" })).status;
    assert.equal(await appoint(young, young), 403, "alleen de spelleider wijst aan");
    assert.equal(await appoint(old, old), 400);
    assert.equal(await appoint(old, host), 200);
    assert.deepEqual([(await call(old, "GET", u)).body.me.isHost, (await call(host, "GET", u)).body.me.isHost], [false, true]);
    assert.equal(await appoint(host, old), 200);
    await call(old, "POST", `${u}/words`, { word: "maan" });
    await call(young, "POST", `${u}/words/${(await call(young, "GET", u)).body.word.id}/refuse`, { refuse: true });
    assert.equal(await leave(host), 200);
    assert.equal((await call(young, "GET", u)).body.refused, "maan", "stemming meteen herteld");
    assert.equal(await leave(old), 200);
    assert.equal((await call(young, "GET", u)).body.me.isHost, true);
    assert.equal(await leave(young), 200);
    assert.equal((await call(young, "GET", `${u}/invite`)).status, 404, "lege groep is weg");
  }

  // Reacties: ook na afloop, alleen voor leden, verwijderen door de schrijver of de spelleider.
  const talk = `${url}/words/${done.history[0].id}/comments`;
  assert.equal((await call(bob, "POST", talk, { text: " Mooie   zwaan! " })).status, 201);
  const fromCas = (await call(cas, "POST", talk, { text: "Dank je" })).body.id;
  const list = (await call(anna, "GET", talk)).body;
  assert.deepEqual(list.map((c) => [c.name, c.text]), [["Bob", "Mooie zwaan!"], ["Cas", "Dank je"]]);
  assert.equal((await call(anna, "GET", url)).body.history.find((w) => w.id === done.history[0].id).comments, 2);
  assert.equal((await call(randomUUID(), "GET", talk)).status, 403);

  // De chat loopt door over alle woorden, het oudste eerst, met de afloop van elk woord.
  const chat = (await call(anna, "GET", `${url}/chat`)).body;
  const past = (await call(anna, "GET", url)).body.history;
  assert.equal(chat.more, false);
  assert.deepEqual(chat.words.filter((w) => w.status !== "open").map((w) => w.id).slice(-past.length), past.map((w) => w.id).reverse());
  const talked = chat.words.find((w) => w.id === done.history[0].id);
  assert.deepEqual(talked.comments.map((c) => [c.name, c.text]), [["Bob", "Mooie zwaan!"], ["Cas", "Dank je"]]);
  assert.deepEqual([talked.status, talked.photoId], (({ status, photoId }) => [status, photoId])(past.find((w) => w.id === talked.id)));
  assert.ok(talked.chosenBy && talked.winner);
  const short = (await call(anna, "GET", `${url}/chat?words=1`)).body;
  assert.deepEqual([short.more, short.words.map((w) => w.id)], [chat.words.length > 1, [chat.words.at(-1).id]]);
  assert.equal((await call(randomUUID(), "GET", `${url}/chat`)).status, 403);
  assert.equal((await call(bob, "POST", talk, { text: "x".repeat(301) })).status, 400);
  assert.equal((await call(bob, "POST", talk, { text: " " })).status, 400);
  assert.equal((await call(bob, "POST", `${url}/words/${randomUUID()}/comments`, { text: "hoi" })).status, 404);
  assert.equal((await call(bob, "DELETE", `${url}/comments/${fromCas}`)).status, 403);
  assert.equal((await call(anna, "DELETE", `${url}/comments/${fromCas}`)).status, 200);
  assert.equal((await call(bob, "DELETE", `${url}/comments/${list[0].id}`)).status, 200);
  assert.deepEqual((await call(anna, "GET", talk)).body, []);

  // Naam wijzigen: niet naar een naam die al bezet is, wel andere hoofdletters in je eigen naam.
  const rename = (who, player) => call(who, "POST", `${url}/name`, { player });
  assert.equal((await rename(bob, "ANNA")).status, 409);
  assert.equal((await rename(bob, " ")).status, 400);
  assert.equal((await rename(randomUUID(), "Dirk")).status, 403);
  assert.equal((await rename(bob, "BOB")).status, 200);
  assert.equal((await rename(bob, "Bobbie")).status, 200);
  assert.ok((await state2()).players.some((p) => p.name === "Bobbie"));

  // Browsers zoeken het logo ook op deze vaste plekken, zonder de pagina te lezen.
  for (const icon of ["apple-touch-icon.png", "apple-touch-icon-precomposed.png", "favicon.ico"]) {
    const res = await fetch(`${base}/${icon}`);
    assert.match(`${res.status} ${res.headers.get("content-type")}`, /^200 image\//, icon);
  }

  // iPhone-browsers kunnen geen SVG als logo gebruiken en tonen dan een letter.
  assert.doesNotMatch(await (await fetch(base)).text(), /rel="icon"[^>]*svg/);

  // Zoekmachines: de voorpagina wel, de lijst met open groepen niet.
  assert.doesNotMatch(await (await fetch(base)).text(), /noindex/);
  const robots = await fetch(`${base}/robots.txt`);
  assert.match(robots.headers.get("content-type"), /^text\/plain/);
  assert.match(await robots.text(), /Disallow: \/api\/public/);

  // Dagmaximum: 3 groepen per IP-adres.
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await call(anna, "POST", "/groups", { name: "x", player: "A" }, "9.9.9.9")).status);
  assert.deepEqual(codes, [201, 201, 201, 429]);

  if (onNode) {
    assert.deepEqual((await call(anna, "GET", "/deploy-version")).body, { version: "v9.9.9" });
    assert.equal((await call(bob, "POST", `${url}/photos`, new Uint8Array(900_000))).status, 413);
    const page = await fetch(base);
    assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
    const html = await page.text();
    assert.match(html, /rel="canonical" href="https:\/\/voorbeeld\.test\/"/);
    assert.match(html, /og:image" content="https:\/\/voorbeeld\.test\/delen\.png"/);
    assert.equal((await fetch(`${base}/_headers`)).status, 404);
  } else assert.equal((await fetch(`${base}/__scheduled?cron=*`)).status, 200);
  assert.equal((await call(anna, "DELETE", url)).status, 200);
  assert.equal((await call(anna, "GET", `${url}/invite`)).status, 404);
  console.log(`spel (${onNode ? "node" : "cloudflare"}): ok`);
} finally {
  process.kill(-server.pid);
  if (onNode) rmSync(state, { recursive: true, force: true });
}
