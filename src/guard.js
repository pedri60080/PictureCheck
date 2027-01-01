// Misbruikbeperking: Turnstile en dagtellers.
import { fail, sha256, uuid } from "./util.js";

export async function metaValue(db, key, make) {
  let row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first();
  if (!row) {
    await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").bind(key, await make()).run();
    row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first();
  }
  return row.value;
}

// IP-adressen worden alleen gehasht bewaard. Bij IPv6 telt het /64-blok, anders is elk adres nieuw.
export async function ipKey(db, request) {
  let ip = request.headers.get("cf-connecting-ip") || "lokaal";
  if (ip.includes(":")) {
    const [head, tail = ""] = ip.split("::");
    const h = head ? head.split(":") : [];
    const t = tail ? tail.split(":") : [];
    ip = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t].slice(0, 4).join(":");
  }
  const salt = await metaValue(db, "salt", async () => uuid());
  return (await sha256(salt + ip)).slice(0, 32);
}

export async function limit(db, key, max, message) {
  const day = new Date().toISOString().slice(0, 10);
  const row = await db.prepare(
    `INSERT INTO limits (key, day, n) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET n = CASE WHEN day = ?2 THEN n + 1 ELSE 1 END, day = ?2
     RETURNING n`).bind(key, day).first();
  if (row.n > max) fail(429, message);
}

export async function checkTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY) return; // nog niet ingesteld
  const form = new FormData();
  form.set("secret", env.TURNSTILE_SECRET);
  form.set("response", String(token || ""));
  form.set("remoteip", request.headers.get("cf-connecting-ip") || "");
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  if (!(await res.json()).success) fail(403, "De botcontrole is niet gelukt. Probeer het opnieuw.");
}
