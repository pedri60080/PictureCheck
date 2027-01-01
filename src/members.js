// Spelers die een groep verlaten.
import { deleteGroup } from "./cleanup.js";
import { tick } from "./game.js";
import { notify } from "./notify.js";

// Haalt een speler uit de groep. Is het de spelleider, dan neemt de langst deelnemende speler het over.
export async function takeOut(c, group, playerId, status) {
  const db = c.env.DB;
  await db.batch([
    db.prepare("UPDATE players SET status = ?, push = NULL WHERE id = ? AND group_id = ?").bind(status, playerId, group.id),
    db.prepare("UPDATE photos SET status = 'late' WHERE player_id = ? AND group_id = ? AND status IN ('pending', 'held')")
      .bind(playerId, group.id),
    db.prepare(`UPDATE groups SET host_id = COALESCE(
        (SELECT id FROM players WHERE group_id = ?1 AND status = 'active' ORDER BY joined, rowid LIMIT 1), host_id)
      WHERE id = ?1 AND host_id = ?2`).bind(group.id, playerId),
    db.prepare("UPDATE groups SET picker_id = host_id, picker_since = ?, picker_open = 0 WHERE id = ? AND picker_id = ?")
      .bind(Date.now(), group.id, playerId),
  ]);
  await tick(c.env, c.ctx, group.id); // met minder spelers zijn er minder stemmen nodig
}

// Een speler vertrekt zelf. De laatste ruimt de groep op.
export async function leaveGroup(c, group, me) {
  const db = c.env.DB;
  await takeOut(c, group, me.id, "left");
  const left = await db.prepare("SELECT COUNT(*) AS n FROM players WHERE group_id = ? AND status = 'active'").bind(group.id).first();
  if (!left.n) return deleteGroup(c.env, group.id);
  await db.prepare("UPDATE groups SET active = ? WHERE id = ?").bind(Date.now(), group.id).run();
  const { host_id } = await db.prepare("SELECT host_id FROM groups WHERE id = ?").bind(group.id).first();
  if (host_id !== group.host_id)
    c.ctx.waitUntil(notify(c.env, group, { only: [host_id] }, "hostLeft", { name: me.name }, `${group.id}:spelleider`));
}
