import { createVapidKeys, sendPush } from "./push.js";
import { metaValue } from "./guard.js";
import { translate } from "./i18n.js";
import { nightUntil } from "./clock.js";

export const vapidKeys = async (db) =>
  JSON.parse(await metaValue(db, "vapid", async () => JSON.stringify(await createVapidKeys())));

// Elke ontvanger krijgt de tekst push.<key> in de eigen taal. who: { only: [ids] } of { except: [ids] }.
// Een nieuwe melding vervangt de vorige met dezelfde tag. Tijdens de nachtrust wacht hij tot de ochtend.
export async function notify(env, group, who, key, params, tag = group.id) {
  const { results } = await env.DB.prepare(
    "SELECT id, push FROM players WHERE group_id = ? AND status = 'active' AND push IS NOT NULL").bind(group.id).all();
  const targets = results.filter((p) => (who.only ? who.only.includes(p.id) : !who.except?.includes(p.id)));
  if (!targets.length) return;
  if (nightUntil(Date.now(), group.zone)) {
    await env.DB.batch(targets.map((p) => env.DB.prepare(
      `INSERT INTO outbox (player_id, tag, group_id, key, params) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (player_id, tag) DO UPDATE SET key = excluded.key, params = excluded.params`)
      .bind(p.id, tag, group.id, key, JSON.stringify(params))));
    return;
  }
  await deliver(env, targets.map((p) => ({ ...p, group, tag, key, params })));
}

async function deliver(env, messages) {
  const vapid = await vapidKeys(env.DB);
  const subject = env.PUSH_CONTACT || "mailto:beheer@example.com";
  await Promise.allSettled(messages.map(async ({ id, push, group, tag, key, params }) => {
    const sub = JSON.parse(push);
    const body = translate(sub.lang, `push.${key}`, params);
    const res = await sendPush(sub, { title: group.name, body, group: group.id, tag }, vapid, subject);
    if (res.status === 404 || res.status === 410)
      await env.DB.prepare("UPDATE players SET push = NULL WHERE id = ?").bind(id).run();
  }));
}

// Stuurt na de nachtrust wat er is blijven liggen.
export async function deliverWaiting(env, now) {
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT g.id, g.name, g.zone FROM outbox o JOIN groups g ON g.id = o.group_id").all();
  for (const group of results) {
    if (nightUntil(now, group.zone)) continue;
    const waiting = (await env.DB.prepare(
      "SELECT o.tag, o.key, o.params, p.id, p.push FROM outbox o JOIN players p ON p.id = o.player_id WHERE o.group_id = ?").bind(group.id).all()).results;
    await env.DB.prepare("DELETE FROM outbox WHERE group_id = ?").bind(group.id).run();
    await deliver(env, waiting.filter((m) => m.push).map((m) => ({ ...m, group, params: JSON.parse(m.params) })));
  }
}
