// Inloggen met een wachtwoord en met een code per e-mail, tegen de gebouwde server en een nagemaakte mailserver.
import assert from "node:assert";
import { randomUUID, createHmac } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startServer } from "./server.js";

const mails = [];
let refuse = false;
const smtp = createServer((socket) => {
  let data = null, buffer = "", mail = {};
  socket.on("error", () => {});
  socket.write("220 test\r\n");
  socket.on("data", (chunk) => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\r\n")) >= 0;) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (data) {
        if (line !== ".") { data.push(line); continue; }
        const raw = data.join("\n"), header = raw.match(/^Subject: (.*)$/m)[1], encoded = header.match(/^=\?UTF-8\?B\?(.+)\?=$/);
        const body = raw.slice(raw.indexOf("\n\n") + 2).replace(/=\n/g, "").replace(/(=[0-9A-F]{2})+/g, (hex) => Buffer.from(hex.replaceAll("=", ""), "hex").toString());
        mails.push({ ...mail, raw, subject: encoded ? Buffer.from(encoded[1], "base64").toString() : header, text: body });
        data = null;
        socket.write("250 ok\r\n");
      } else if (line.startsWith("EHLO")) socket.write("250-test\r\n250-SIZE 1000\r\n250 AUTH PLAIN\r\n");
      else if (line.startsWith("AUTH PLAIN ")) { mail.auth = Buffer.from(line.slice(11), "base64").toString().split("\0"); socket.write(refuse ? "535 nee\r\n" : "235 ok\r\n"); }
      else if (line.startsWith("RCPT")) { mail.to = line; socket.write("250 ok\r\n"); }
      else if (line === "DATA") { data = []; socket.write("354 ga door\r\n"); }
      else if (line === "QUIT") socket.end("221 dag\r\n");
      else socket.write("250 ok\r\n");
    }
  });
});
await new Promise((resolve) => smtp.listen(0, "127.0.0.1", resolve));

const state = mkdtempSync(join(tmpdir(), "picturecheck-"));
const server = startServer({ PORT: "8798", DATA_DIR: state,
  SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port), SMTP_TLS: "false", SMTP_USER: "app@example.com", SMTP_PASS: "aaaa bbbb cccc" });
const call = async (token, method, path, data, ip = "1.1.1.1", lang = "nl") => {
  const res = await fetch(`http://127.0.0.1:8798/api${path}`, { method, body: data && JSON.stringify(data),
    headers: { authorization: `Bearer ${token}`, "cf-connecting-ip": ip, "x-lang": lang, "content-type": "application/json" } });
  return { status: res.status, body: await res.json() };
};
const ask = (token, email, ip, lang) => call(token, "POST", "/login", { email }, ip, lang);
const secret = "een goed wachtwoord";
const verify = (token, email, code, password = secret) => call(token, "POST", "/login/verify", { email, code, password });
const login = (token, email, password = secret, ip = randomUUID()) => call(token, "POST", "/login/password", { email, password }, ip);
const lastCode = () => mails.at(-1).text.match(/\d{6}/)[0];
const signIn = async (token, email) => {
  assert.equal((await ask(token, email, randomUUID())).status, 200);
  const res = await verify(token, email, lastCode());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.dropped;
};

try {
  for (let i = 0; ; i++) try { await fetch("http://127.0.0.1:8798/api/config"); break; } catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 250)); }
  const db = new DatabaseSync(join(state, "picturecheck.db"));
  const [phone, tablet, friend] = Array.from({ length: 3 }, () => randomUUID());
  assert.equal((await call(phone, "GET", "/config")).body.mail, true);

  // De maker speelt eerst zonder account.
  const g = `/groups/${(await call(phone, "POST", "/groups", { name: "Skatjes", player: "Anna" })).body.id}`;
  await call(friend, "POST", `${g}/join`, { player: "Bob" });
  const names = async (token) => (await call(token, "GET", "/mine")).body.map((x) => x.name);

  for (const bad of ["", "geen adres", "a@b", "a@b.nl\r\nBcc: x@y.nl", "<a@b.nl>", "a@b.nl,c@d.nl"]) assert.equal((await ask(phone, bad)).status, 400, bad);
  assert.equal(mails.length, 0);
  assert.equal((await ask(phone, " Anna@Example.com ", "1.1.1.1", "de")).status, 200);
  const mail = mails.at(-1);
  assert.deepEqual([mail.to, mail.auth], ["RCPT TO:<anna@example.com>", ["", "app@example.com", "aaaabbbbcccc"]]);
  assert.match(mail.subject, /^Dein Anmeldecode/);
  assert.match(mail.text, new RegExp(`ist ${lastCode()}\\.`));
  assert.equal((await ask(phone, "anna@example.com")).status, 429, "niet twee codes vlak na elkaar");

  // Fout, op een ander toestel, te vaak en verlopen.
  const code = lastCode(), wrong = code === "000000" ? "111111" : "000000";
  assert.equal((await verify(tablet, "anna@example.com", code)).status, 400, "de code hoort bij het toestel");
  assert.equal((await verify(phone, "anna@example.com", wrong)).status, 400);
  assert.equal((await call(phone, "GET", "/me")).body.email, null);
  for (let i = 0; i < 6; i++) assert.equal((await verify(phone, "anna@example.com", code, "1234567")).status, 400, "te kort, maar kost geen poging");
  assert.equal((await login(phone, "anna@example.com")).status, 400, "nog geen account");
  const both = await Promise.all([1, 2].map(() => verify(phone, "anna@example.com", ` ${code.slice(0, 3)} ${code.slice(3)}`)));
  assert.deepEqual(both.map((r) => r.status).sort()[0], 200);
  assert.equal(both.filter((r) => r.status === 200).length, 1, "een code werkt een keer");
  assert.deepEqual((await call(phone, "GET", "/me")).body, { email: "anna@example.com", name: "Anna", admin: false });
  assert.equal((await ask(phone, "anna@example.com")).status, 409);
  const mine = (await call(phone, "GET", g)).body;
  assert.deepEqual([mine.me.isHost, mine.me.email, mine.players.length], [true, "anna@example.com", 2], "zelfde speler na het inloggen");
  assert.ok(!JSON.stringify((await call(friend, "GET", g)).body).includes("example.com"), "anderen zien het adres niet");

  await ask(friend, "bob@example.com", "2.2.2.2");
  const bobs = lastCode();
  for (let i = 0; i < 5; i++) await verify(friend, "bob@example.com", bobs === "000000" ? "111111" : "000000");
  assert.equal((await verify(friend, "bob@example.com", bobs)).status, 400, "na 5 pogingen is de code op");
  db.prepare("UPDATE codes SET sent = sent - 61000").run();
  await ask(friend, "bob@example.com", "2.2.2.2");
  db.prepare("UPDATE codes SET sent = sent - 601000").run();
  assert.equal((await verify(friend, "bob@example.com", lastCode())).status, 400, "verlopen");

  // Een tweede toestel: eigen groep gaat mee, en dubbel meedoen wordt een speler die de taken houdt.
  const other = `/groups/${(await call(tablet, "POST", "/groups", { name: "Tablet", player: "Anna" }, "3.3.3.3")).body.id}`;
  await call(tablet, "POST", `${g}/join`, { player: "Anna 2" }, "3.3.3.3");
  const second = (await call(tablet, "GET", g)).body.me.id;
  await call(phone, "POST", `${g}/players/${second}`, { action: "host" });
  assert.deepEqual(await signIn(tablet, "anna@example.com"), ["Skatjes"]);
  for (const token of [phone, tablet]) assert.deepEqual((await names(token)).sort(), ["Skatjes", "Tablet"]);
  const merged = (await call(tablet, "GET", g)).body;
  assert.deepEqual([merged.me.id, merged.me.isHost, merged.players.map((p) => p.name).sort()], [mine.me.id, true, ["Anna", "Bob"]]);
  assert.equal((await call(tablet, "GET", other)).body.me.isHost, true);

  // Met het wachtwoord kom je overal binnen zonder code. Een nieuw wachtwoord logt de andere toestellen uit.
  const sent = mails.length, [laptop, thief] = [randomUUID(), randomUUID()];
  assert.equal((await login(laptop, "anna@example.com", "Een goed wachtwoord")).status, 400, "hoofdletters tellen");
  assert.equal((await login(laptop, " ANNA@example.com ")).status, 200);
  assert.deepEqual([(await call(laptop, "GET", "/me")).body.email, (await names(laptop)).length, mails.length], ["anna@example.com", 2, sent]);
  await call(laptop, "POST", "/logout", {});
  assert.equal((await call(laptop, "GET", "/me")).body.email, null);
  db.prepare("UPDATE codes SET sent = sent - 61000").run();
  assert.equal((await ask(laptop, "anna@example.com", "6.6.6.6")).status, 200);
  assert.equal((await verify(laptop, "anna@example.com", lastCode(), "iets heel anders")).status, 200);
  assert.deepEqual([(await call(phone, "GET", "/me")).body.email, (await call(laptop, "GET", "/me")).body.email], [null, "anna@example.com"]);
  assert.equal((await login(phone, "anna@example.com")).status, 400, "het oude wachtwoord werkt niet meer");
  for (const token of [phone, tablet]) assert.equal((await login(token, "anna@example.com", "iets heel anders")).status, 200);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM passwords").all()).includes("iets heel anders"));
  for (let i = 0; i < 35; i++) await login(thief, "druk@example.com", "raden maar");
  assert.equal((await login(thief, "druk@example.com", "raden maar")).status, 429);

  // Uitloggen: dit toestel kan nergens meer bij, het andere wel.
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/tablet", keys: { p256dh: Buffer.alloc(65).toString("base64url"), auth: Buffer.alloc(16).toString("base64url") } };
  await call(tablet, "POST", `${g}/push`, { subscription });
  await call(tablet, "POST", "/logout", { endpoint: subscription.endpoint });
  assert.equal((await call(tablet, "GET", g)).status, 403);
  assert.deepEqual([(await call(phone, "GET", g)).status, (await call(phone, "GET", g)).body.me.push], [200, false]);

  // Een mislukte mail laat geen code achter, zodat je het meteen opnieuw kunt proberen.
  refuse = true;
  const late = randomUUID();
  assert.equal((await ask(late, "late@example.com", "4.4.4.4")).status, 502);
  refuse = false;
  assert.equal((await ask(late, "late@example.com", "4.4.4.4")).status, 200);

  // Maximum per adres.
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await ask(randomUUID(), "druk@example.com", `5.5.5.${i}`)).status);
  assert.deepEqual([codes.filter((s) => s === 200).length, codes.at(-1)], [10, 429]);

  // Weigert de mailprovider de mail, dan ziet alleen het aanvragende toestel dat.
  const hook = async (body, key = "geheim-voor-de-test") => {
    const id = "msg_1", stamp = String(Math.floor(Date.now() / 1000)), text = JSON.stringify(body);
    const signature = "v1," + createHmac("sha256", key).update(`${id}.${stamp}.${text}`).digest("base64");
    return (await fetch("http://127.0.0.1:8798/api/mail/events", { method: "POST", body: text,
      headers: { "svix-id": id, "svix-timestamp": stamp, "svix-signature": signature } })).status;
  };
  const dicht = randomUUID(), email = "dicht@example.com";
  const refused = async (token) => (await call(token, "POST", "/login/status", { email })).body.refused;
  assert.equal((await ask(dicht, email, randomUUID())).status, 200);
  // De sleutel staat in een bestand en werkt zonder herstart.
  const bounce = { type: "email.bounced", data: { to: [email] } }, keyFile = join(state, "resend-webhook.txt");
  assert.equal(await hook(bounce), 404, "zonder sleutel bestaat de ingang niet");
  writeFileSync(keyFile, "whsec_geen-sleutel!");
  assert.equal(await hook(bounce), 404);
  writeFileSync(keyFile, `whsec_${Buffer.from("geheim-voor-de-test").toString("base64")}\n`);
  assert.equal(await hook(bounce, "verkeerd"), 401);
  assert.equal(await refused(dicht), false);
  assert.equal(await hook(bounce), 200);
  assert.deepEqual([await refused(dicht), await refused(randomUUID())], [true, false]);

  // Account verwijderen: adres en naam weg, groep gaat door met Bob, lege groep verdwijnt.
  assert.equal((await call(friend, "DELETE", "/account")).status, 401);
  assert.equal((await call(phone, "DELETE", "/account")).status, 200);
  assert.equal((await call(phone, "GET", g)).status, 403);
  const rest = (await call(friend, "GET", g)).body;
  assert.deepEqual([rest.me.isHost, rest.players.map((p) => p.name)], [true, ["Bob"]]);
  assert.equal((await call(phone, "GET", `${other}/invite`)).status, 404);
  const dump = ["accounts", "sessions", "codes", "players", "names", "passwords"].map((table) => JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all())).join();
  assert.ok(!dump.includes("anna@example.com") && !dump.includes('"Anna"'), "niets meer te vinden");
  db.close();
  console.log("account: ok");
} finally {
  server.kill();
  smtp.close();
  rmSync(state, { recursive: true, force: true });
}
