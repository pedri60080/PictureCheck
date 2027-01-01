import { createVapidKeys, sendPush } from "./push.js";
import { metaValue } from "./guard.js";
import { translate } from "./i18n.js";

export const vapidKeys = async (db) =>
  JSON.parse(await metaValue(db, "vapid", async () => JSON.stringify(await createVapidKeys())));

// Elke ontvanger krijgt de tekst push.<key> in de eigen taal. who: { only: [ids] } of { except: [ids] }. Een nieuwe melding vervangt de vorige met dezelfde tag.
export async function notify(env, group, who, key, params, tag = group.id) {
  const { results } = await env.DB.prepare(
    "SELECT id, push FROM players WHERE group_id = ? AND status = 'active' AND push IS NOT NULL").bind(group.id).all();
  const targets = results.filter((p) => (who.only ? who.only.includes(p.id) : !who.except?.includes(p.id)));
  if (!targets.length) return;
  const vapid = await vapidKeys(env.DB);
  const subject = env.PUSH_CONTACT || "mailto:beheer@example.com";
  await Promise.allSettled(targets.map(async (p) => {
    const sub = JSON.parse(p.push);
    const body = translate(sub.lang, `push.${key}`, params);
    const res = await sendPush(sub, { title: group.name, body, group: group.id, tag }, vapid, subject);
    if (res.status === 404 || res.status === 410)
      await env.DB.prepare("UPDATE players SET push = NULL WHERE id = ?").bind(p.id).run();
  }));
}
