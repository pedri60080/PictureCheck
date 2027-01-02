// Speelt een ronde tegen de gebouwde server (backend/publish), zoals een browser dat doet.
import assert from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { startServer } from "./server.js";

// Overdag in deze tijdzone, op welk moment de test ook draait: 's nachts staat de speelklok stil.
const offset = 12 - new Date().getUTCHours();
const zone = `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;

const state = mkdtempSync(join(tmpdir(), "picturecheck-"));
const server = startServer({ PORT: "8799", DATA_DIR: state, APP_VERSION: "v9.9.9", CAMERA_REQUIRED: "false", PUBLIC_URL: "https://voorbeeld.test" });
const base = "http://127.0.0.1:8799";

async function call(token, method, path, data, ip = "1.2.3.4") {
  const photo = data instanceof Uint8Array;
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "cf-connecting-ip": ip, "x-zone": zone, ...(data && { "content-type": photo ? "image/jpeg" : "application/json" }) },
    body: photo ? data : data && JSON.stringify(data),
  });
  const type = res.headers.get("content-type");
  return { status: res.status, body: type?.includes("json") ? await res.json() : await res.arrayBuffer() };
}

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/api/config`); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
  assert.equal((await (await fetch(`${base}/api/config`)).json()).cameraRequired, false);
  const [anna, bob, cas] = [randomUUID(), randomUUID(), randomUUID()];
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  const { body: g } = await call(anna, "POST", "/groups", { name: "Test", player: "Anna", isPublic: true });
  assert.ok(g.id, JSON.stringify(g));
  const url = `/groups/${g.id}`;
  assert.equal((await call(bob, "GET", "/public")).body[0].id, g.id);
  assert.equal((await call(bob, "POST", `${url}/join`, { player: "Bob" })).body.status, "pending");
  assert.equal((await call(bob, "GET", url)).status, 403, "niet zonder akkoord");
  await call(cas, "POST", `${url}/join`, { player: "Cas" });
  // Met de link is geen akkoord nodig, en na een nieuwe link werkt de oude niet meer.
  const { body: closed } = await call(anna, "POST", "/groups", { name: "Dicht", player: "Anna" });
  const old = (await call(anna, "GET", `/groups/${closed.id}`)).body.group.invite;
  assert.equal((await call(anna, "POST", `/groups/${closed.id}/invite`)).status, 200);
  const renewed = (await call(anna, "GET", `/groups/${closed.id}`)).body.group.invite;
  assert.notEqual(renewed, old);
  const late = randomUUID();
  assert.equal((await call(late, "POST", `/groups/${closed.id}/join`, { player: "Laat", code: old })).status, 403);
  assert.equal((await call(late, "GET", `/groups/${closed.id}/invite?code=${old}`)).body.expired, true);
  assert.equal((await call(late, "POST", `/groups/${closed.id}/join`, { player: "Laat", code: renewed })).body.status, "active");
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

  const [reviewing, queued] = (await call(anna, "GET", url)).body.photos;
  assert.ok(reviewing.autoAt > reviewing.created && reviewing.points === 1, "aftellen en waarde bij de foto die beoordeeld wordt");
  assert.equal(queued.autoAt, null, "in de wachtrij loopt de klok nog niet");
  assert.equal((await call(bob, "POST", `${url}/photos/${first}/vote`, { up: true })).status, 403);
  assert.equal((await call(anna, "POST", `${url}/photos/${second}/vote`, { up: true })).status, 409, "wachtrij");
  // Bobs foto wordt afgekeurd, daarna is Cas aan de beurt.
  await call(anna, "POST", `${url}/photos/${first}/vote`, { up: false });
  await call(anna, "POST", `${url}/photos/${second}/vote`, { up: true });
  const done = (await call(cas, "GET", url)).body;
  assert.deepEqual(done.players.map((p) => [p.name, p.score]), [["Anna", 1], ["Cas", 1], ["Bob", 0]], "de kiezer deelt mee");
  assert.equal(done.history[0].chooserPoints, 1);
  assert.deepEqual(done.attempts.map((a) => [a.id, a.status]), [[second, "approved"], [first, "rejected"]], "ook na de ronde te zien");
  assert.deepEqual(done.attempts.map((a) => a.votes.map((v) => v.up)), [[true], [false]], "na het oordeel ziet iedereen de stemmen");
  assert.equal(done.canChoose, true);
  assert.equal(done.word, null);
  assert.equal(done.history[0].photoId, second);
  const judged = (await call(anna, "GET", `${url}/chat`)).body.words.at(-1).photos;
  assert.deepEqual(judged.map((f) => [f.id, f.status]), [[first, "rejected"], [second, "approved"]], "ook de winnende foto staat in de chat, op volgorde van oordeel");
  const annaId = (await call(anna, "GET", url)).body.me.id;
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
  // Een woord afkeuren: 2 van de 3 andere spelers nodig, daarna mag iedereen kiezen en telt het eerste.
  const { body: g2 } = await call(anna, "POST", "/groups", { name: "Afkeuren", player: "Anna" }, "6.6.6.6");
  const url2 = `/groups/${g2.id}`;
  await call(bob, "POST", `${url2}/join`, { player: "Bob" });
  await call(cas, "POST", `${url2}/join`, { player: "Cas" });
  const dirk = randomUUID();
  await call(dirk, "POST", `${url2}/join`, { player: "Dirk" });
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
  assert.equal((await call(cas, "POST", `${url2}/photos`, jpeg)).status, 409, "wie afkeurt kan even niets insturen");
  const sent = (await call(dirk, "POST", `${url2}/photos`, jpeg)).body.id;
  assert.equal((await view(bob)).word.canRefuse, false);
  assert.equal(await refuse(bob), 409, "er wacht een foto op een oordeel");
  await call(anna, "POST", `${url2}/photos/${sent}/vote`, { up: false });
  const poker = (await call(dirk, "POST", `${url2}/photos?hold=1`, jpeg)).body.id;
  assert.equal(await refuse(bob), 200);
  const free = await view(cas);
  assert.deepEqual([free.word, free.race, free.canChoose, free.history[0].status, free.history[0].chooserPoints], [null, { why: "refused", word: "iets" }, true, "refused", -3]);
  assert.equal(free.history[0].refusers.length, 2);
  assert.deepEqual(free.players.map((p) => p.score), [0, 0, 0, 0], "nooit onder 0");
  assert.equal((await call(dirk, "POST", `${url2}/photos/${poker}/submit`)).status, 409);
  assert.equal(await refuse(bob), 409, "al afgekeurd");
  const race = await Promise.all([[anna, "a"], [bob, "b"], [cas, "c"]].map(([who, word]) => choose(who, word)));
  assert.deepEqual(race.sort(), [201, 409, 409], "de eerste wint");
  const fresh = await view(bob);
  assert.deepEqual([fresh.race, fresh.canChoose, fresh.word.refusals], [null, false, 0]);

  // Verdwijnt er een speler, dan zijn er meteen minder stemmen nodig: voor een foto, een fake en een woord.
  for (const kind of ["duim", "fake", "woord", "woord na foto"]) {
    const [host, maker, voter, leaver] = Array.from({ length: 4 }, () => randomUUID());
    const u = `/groups/${(await call(host, "POST", "/groups", { name: kind, player: "Host" }, `7.7.7.${kind.length}`)).body.id}`;
    for (const [who, player] of [[maker, "Maker"], [voter, "Voter"], [leaver, "Leaver"]]) await call(who, "POST", `${u}/join`, { player }, "7.7.7.7");
    if (kind === "duim") await call(randomUUID(), "POST", `${u}/join`, { player: "Extra" }, "7.7.7.7"); // met 5 spelers zijn er 2 duimen nodig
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
    if (kind === "duim") assert.equal((await see()).photos[0].down, 1, "gelijke stand: nog geen oordeel");
    await kick("Leaver");
    if (kind === "duim") {
      const [{ status, votes }] = (await see()).attempts;
      assert.deepEqual([status, votes.map((v) => v.up)], ["approved", [true]], "stem van een vertrokken speler telt niet");
      continue;
    }
    const between = await see();
    assert.ok(between.word, `${kind}: nog niet genoeg`);
    if (!onWord) { // de host is straks de enige andere speler, dus zijn eerdere stem beslist
      await kick("Voter");
      assert.equal((await see(maker)).attempts[0]?.status, "fake", kind);
      continue;
    }
    await kick("Maker"); // de voter is nu de enige andere speler; een foto van de maker vervalt
    const after = await see(voter);
    assert.deepEqual([after.word, after.race?.word, after.canChoose], [null, "maan", true], kind);
  }

  // Talen: fouten in de taal van de app, woorden blijven zoals ze zijn, en een andere taal geldt ook voor de meldingen.
  const inLang = async (lang, path, method = "GET", data) => (await (await fetch(`${base}/api${path}`, { method, body: data && JSON.stringify(data),
    headers: { authorization: `Bearer ${bob}`, "x-lang": lang, "cf-connecting-ip": "3.3.3.3" } })).json());
  assert.equal((await inLang("en", "/groups/00000000-0000-0000-0000-000000000000/invite")).error, "This group does not exist (any more).");
  assert.equal((await inLang("xx", "/groups/00000000-0000-0000-0000-000000000000/invite")).error, "Deze groep bestaat niet (meer).");
  assert.match((await inLang("de", `${url2}/words`, "POST", { word: "x" })).error, /^Es läuft schon ein Thema: „[abc]“\.$/);
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: { p256dh: Buffer.alloc(65).toString("base64url"), auth: Buffer.alloc(16).toString("base64url") } };
  assert.deepEqual(await inLang("fr", `${url2}/push`, "POST", { subscription }), { ok: true });
  const pushLang = () => {
    const db = new DatabaseSync(join(state, "picturecheck.db"));
    const rows = db.prepare("SELECT push FROM players WHERE push IS NOT NULL").all().map((r) => JSON.parse(r.push));
    db.close();
    return rows.map((r) => [r.lang, r.endpoint]);
  };
  assert.deepEqual(pushLang(), [["fr", subscription.endpoint]]);
  assert.deepEqual(await inLang("es", "/language", "POST"), { ok: true });
  assert.deepEqual(pushLang(), [["es", subscription.endpoint]]);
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
    assert.equal((await call(young, "GET", u)).body.race?.word, "maan", "stemming meteen herteld");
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
  assert.deepEqual(talked.photos.map((f) => [f.id, f.name, f.status, f.votes.map((v) => v.up)]), [[first, "Bob", "rejected", [false]]], "een afgekeurde foto staat in de chat");
  assert.ok(talked.photos[0].created <= talked.comments[0].created);
  assert.ok(chat.words.every((w) => w.photos.every((f) => f.status === "approved" || f.id !== w.photoId)), "een fake niet dubbel met de woordkaart");
  const short = (await call(anna, "GET", `${url}/chat?words=1`)).body;
  assert.deepEqual([short.more, short.words.map((w) => w.id)], [chat.words.length > 1, [chat.words.at(-1).id]]);
  assert.equal((await call(randomUUID(), "GET", `${url}/chat`)).status, 403);
  assert.equal((await call(bob, "POST", talk, { text: "x".repeat(301) })).status, 400);
  assert.equal((await call(bob, "POST", talk, { text: " " })).status, 400);
  assert.equal((await call(bob, "POST", `${url}/words/${randomUUID()}/comments`, { text: "hoi" })).status, 404);
  assert.equal((await call(bob, "DELETE", `${url}/comments/${fromCas}`)).status, 403);
  assert.equal((await call(anna, "DELETE", `${url}/comments/${fromCas}`)).status, 200);
  assert.equal((await call(bob, "DELETE", `${url}/comments/${list[0].id}`)).status, 200);
  assert.deepEqual((await call(anna, "GET", talk)).body.map((c) => [c.name, c.text, c.deletedBy]), [["Bob", "", "Bob"], ["Cas", "", "Anna"]], "de regel blijft, de inhoud niet");

  // Naam wijzigen geldt in al je groepen. Is de naam in een groep bezet, dan komt er daar een cijfer achter.
  const rename = (who, name) => call(who, "POST", "/name", { name });
  assert.equal((await rename(bob, "ANNA")).status, 200);
  assert.ok((await state2()).players.some((p) => p.name === "ANNA 2"));
  assert.equal((await rename(bob, " ")).status, 400);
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

  {
    assert.deepEqual((await call(anna, "GET", "/deploy-version")).body, { version: "v9.9.9" });
    assert.equal((await call(bob, "POST", `${url}/photos`, new Uint8Array(900_000))).status, 413);
    const page = await fetch(base);
    assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
    const html = await page.text();
    assert.match(html, /rel="canonical" href="https:\/\/voorbeeld\.test\/"/);
    assert.match(html, /og:image" content="https:\/\/voorbeeld\.test\/delen\.png"/);
    // Na een release mag niemand oude schermen uit de cache krijgen: de pagina zelf wordt altijd nagekeken, de rest heeft een hash in de naam.
    assert.equal(page.headers.get("cache-control"), "no-cache");
    const files = [...html.matchAll(/(?:src|href)="(?:\/|\.\/)?((?:main|styles)-[\w-]+\.(?:js|css))"/g)].map((m) => m[1]);
    assert.equal(files.length, 2, "main en styles");
    for (const file of files) {
      const res = await fetch(`${base}/${file}`);
      assert.deepEqual([res.status, res.headers.get("cache-control")], [200, "public, max-age=31536000, immutable"], file);
    }
    assert.equal((await fetch(`${base}/sw.js`)).headers.get("cache-control"), "no-cache");
    // Elke pagina heeft een eigen nonce, anders mogen de stijlen van Angular niet.
    const nonce = html.match(/ngCspNonce="([^"]+)"/i)[1];
    assert.ok(page.headers.get("content-security-policy").includes(`'nonce-${nonce}'`));
    assert.ok(!(await (await fetch(base)).text()).includes(nonce));
    assert.equal((await fetch(`${base}/bestaat-niet.js`)).status, 404);
  }
  assert.equal((await call(anna, "DELETE", url)).status, 200);
  assert.equal((await call(anna, "GET", `${url}/invite`)).status, 404);
  console.log("spel: ok");
} finally {
  server.kill();
  rmSync(state, { recursive: true, force: true });
}
