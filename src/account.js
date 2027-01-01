// Optionele accounts: inloggen met een code per e-mail, zonder wachtwoord.
import { ipKey, limit } from "./guard.js";
import { langOf, translate } from "./i18n.js";
import { leaveGroup, takeOut } from "./members.js";
import * as R from "./rules.js";
import { clean, fail, sha256, uuid } from "./util.js";

// Elk toestel heeft een eigen geheim token.
async function device(c) {
  const token = (c.request.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!/^[0-9a-f-]{36}$/.test(token)) fail(401, "unknownPlayer");
  return sha256(token);
}
export const accountOf = async (c) => c.env.DB.prepare(
  "SELECT a.id, a.email FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?").bind(await device(c)).first();
// Waar de spelers van dit toestel onder staan: het account als je bent ingelogd, anders het toestel zelf.
export async function identity(c) {
  const account = await accountOf(c);
  return account ? `account:${account.id}` : device(c);
}

function address(value) {
  const email = clean(value, 254, "email").toLowerCase();
  if (!/^[^\s@<>,;:"()[\]\\]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) fail(400, "badEmail");
  return email;
}
const hashCode = (code, email, token) => sha256(`${code}:${email}:${token}`);

export async function login(c, value) {
  const db = c.env.DB;
  if (!c.env.MAIL) fail(404, "notFound");
  if (await accountOf(c)) fail(409, "loggedIn");
  const email = address(value);
  const token = await device(c), now = Date.now();
  const last = await db.prepare("SELECT sent FROM codes WHERE email = ? AND token_hash = ?").bind(email, token).first();
  if (last && now - last.sent < R.CODE_WAIT) fail(429, "codeWait");
  await limit(db, `mail:${await ipKey(db, c.request)}`, R.LIMITS.mailPerIp, "mailLimit");
  await limit(db, `mail:${await sha256(email)}`, R.LIMITS.mailPerAddress, "mailLimit");
  await limit(db, "mail:all", R.LIMITS.mailGlobal, "mailLimit");
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  // De code hoort bij dit toestel: wie hem ergens anders invult, komt er niet in.
  await db.prepare(`INSERT INTO codes (email, token_hash, code_hash, sent) VALUES (?, ?, ?, ?)
      ON CONFLICT (email, token_hash) DO UPDATE SET code_hash = excluded.code_hash, sent = excluded.sent, tries = 0`)
    .bind(email, token, await hashCode(code, email, token), now).run();
  const lang = langOf(c.request);
  try {
    await c.env.MAIL.send({ to: email, subject: translate(lang, "mail.subject", { code }), text: translate(lang, "mail.text", { code }) });
  } catch (e) {
    console.error(e.message);
    await db.prepare("DELETE FROM codes WHERE email = ? AND token_hash = ?").bind(email, token).run();
    fail(502, "mailFailed");
  }
}

// Geeft de namen terug van groepen waar dit toestel dubbel meedeed.
export async function verify(c, value, input) {
  const db = c.env.DB;
  if (await accountOf(c)) fail(409, "loggedIn");
  const email = address(value), token = await device(c), now = Date.now();
  const row = await db.prepare("UPDATE codes SET tries = tries + 1 WHERE email = ? AND token_hash = ? AND sent > ? AND tries < ? RETURNING code_hash")
    .bind(email, token, now - R.CODE_LIFETIME, R.CODE_TRIES).first();
  if (!row) fail(400, "codeExpired");
  if (row.code_hash !== await hashCode(String(input ?? "").replace(/\s/g, ""), email, token)) fail(400, "codeWrong");
  const used = await db.prepare("DELETE FROM codes WHERE email = ? AND token_hash = ? AND code_hash = ?").bind(email, token, row.code_hash).run();
  if (!used.meta.changes) fail(400, "codeExpired");

  await db.prepare("INSERT INTO accounts (id, email, created) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING").bind(uuid(), email, now).run();
  const account = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first();
  return link(c, account.id, token, now);
}

// Zet de spelers van dit toestel onder het account.
async function link(c, accountId, token, now) {
  const db = c.env.DB, owner = `account:${accountId}`;
  const playersOf = async (hash) => (await db.prepare(
    "SELECT p.id, p.status, p.group_id, g.name AS groupName FROM players p JOIN groups g ON g.id = p.group_id WHERE p.token_hash = ?").bind(hash).all()).results;
  const existing = new Map((await playersOf(owner)).map((p) => [p.group_id, p]));
  const dropped = [], retire = (id) => db.prepare("UPDATE players SET token_hash = ? WHERE id = ?").bind(`oud:${id}`, id);
  for (const mine of await playersOf(token)) {
    const other = existing.get(mine.group_id);
    const move = db.prepare("UPDATE players SET token_hash = ? WHERE id = ?").bind(owner, mine.id);
    if (!other) await move.run();
    else if (other.status !== "active" && mine.status === "active") await db.batch([retire(other.id),
      db.prepare("UPDATE players SET status = 'left' WHERE id = ? AND status = 'pending'").bind(other.id), move]);
    else {
      // Twee keer in dezelfde groep: de speler van het account gaat door en neemt de taken over.
      if (mine.status === "active") {
        await db.batch([
          db.prepare("UPDATE groups SET host_id = ? WHERE id = ? AND host_id = ?").bind(other.id, mine.group_id, mine.id),
          db.prepare("UPDATE groups SET picker_id = ? WHERE id = ? AND picker_id = ?").bind(other.id, mine.group_id, mine.id),
        ]);
        await takeOut(c, { id: mine.group_id }, mine.id, "left");
        dropped.push(mine.groupName);
      } else if (mine.status === "pending") await db.prepare("UPDATE players SET status = 'left' WHERE id = ?").bind(mine.id).run();
      await retire(mine.id).run();
    }
  }
  await db.prepare("INSERT INTO sessions (token_hash, account_id, created) VALUES (?, ?, ?)").bind(token, accountId, now).run();
  return dropped;
}

export async function logout(c, endpoint) {
  const db = c.env.DB, owner = await identity(c);
  // Dit toestel krijgt daarna geen meldingen meer, een ander toestel van hetzelfde account nog wel.
  if (endpoint) await db.prepare("UPDATE players SET push = NULL WHERE token_hash = ? AND json_extract(push, '$.endpoint') = ?")
    .bind(owner, String(endpoint)).run();
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await device(c)).run();
}

// Wist het e-mailadres en verlaat alle groepen. Foto's en reacties blijven van een speler zonder naam.
export async function removeAccount(c) {
  const db = c.env.DB, account = await accountOf(c);
  if (!account) fail(401, "unknownPlayer");
  const { results } = await db.prepare("SELECT * FROM players WHERE token_hash = ?").bind(`account:${account.id}`).all();
  for (const player of results) {
    if (player.status === "active") {
      const group = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(player.group_id).first();
      await leaveGroup(c, group, player);
    }
    await db.prepare("UPDATE players SET name = '👤', push = NULL, token_hash = ?, status = CASE status WHEN 'pending' THEN 'left' ELSE status END WHERE id = ?")
      .bind(`oud:${player.id}`, player.id).run();
  }
  await db.batch([
    db.prepare("DELETE FROM codes WHERE email = ?").bind(account.email),
    db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM accounts WHERE id = ?").bind(account.id),
  ]);
}
