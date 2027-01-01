import { createVapidKeys, sendPush } from "./push.js";
import { metaValue } from "./guard.js";

export const vapidKeys = async (db) =>
  JSON.parse(await metaValue(db, "vapid", async () => JSON.stringify(await createVapidKeys())));

// who: { only: [ids] } of { except: [ids] }. Een nieuwe melding vervangt de vorige met dezelfde tag.
export async function notify(env, group, who, body, tag = group.id) {
  const { results } = await env.DB.prepare(
    "SELECT id, push FROM players WHERE group_id = ? AND status = 'active' AND push IS NOT NULL").bind(group.id).all();
  const targets = results.filter((p) => (who.only ? who.only.includes(p.id) : !who.except?.includes(p.id)));
  if (!targets.length) return;
  const vapid = await vapidKeys(env.DB);
  const subject = env.PUSH_CONTACT || "mailto:beheer@example.com";
  await Promise.allSettled(targets.map(async (p) => {
    const res = await sendPush(JSON.parse(p.push), { title: group.name, body, group: group.id, tag }, vapid, subject);
    if (res.status === 404 || res.status === 410)
      await env.DB.prepare("UPDATE players SET push = NULL WHERE id = ?").bind(p.id).run();
  }));
}
