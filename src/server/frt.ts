import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";

const { complaintPosts, complaintMembers, users, roles } = schema;

/** Branch team (SPV Cabang counts as branch) versus management (Patrel team and management). */
type Side = "branch" | "mgmt";
const sideOf = (team: string): Side => (team === "branch" ? "branch" : "mgmt");

export type FrtFlow = "b2m" | "m2b";
export type FrtSample = { flow: FrtFlow; ms: number; userId: string; name: string; role: string };

/**
 * First Reply Time per hand-off, as in the prototype:
 *  - Branch → Management: from the first branch post to the first management reply after it.
 *  - Management → Branch: from the first management post to the first branch reply after it.
 * Only the first person of the replying side gets the sample; others of that side who were in
 * the case are "skipped" (someone replied first).
 */
export async function frtStats(complaintIds: string[]) {
  if (!complaintIds.length) return { samples: [] as FrtSample[], skipped: new Map<string, { name: string; role: string; flows: Map<FrtFlow, number> }>() };
  const [posts, members] = await Promise.all([
    db
      .select({ complaintId: complaintPosts.complaintId, at: complaintPosts.createdAt, userId: users.id, name: users.name, team: users.team, role: roles.name })
      .from(complaintPosts)
      .innerJoin(users, eq(users.id, complaintPosts.authorId))
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(inArray(complaintPosts.complaintId, complaintIds), eq(complaintPosts.kind, "post")))
      .orderBy(asc(complaintPosts.createdAt)),
    db
      .select({ complaintId: complaintMembers.complaintId, userId: users.id, name: users.name, team: users.team, role: roles.name })
      .from(complaintMembers)
      .innerJoin(users, eq(users.id, complaintMembers.userId))
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(inArray(complaintMembers.complaintId, complaintIds), eq(complaintMembers.pending, false))),
  ]);

  const byCase = new Map<string, typeof posts>();
  for (const p of posts) {
    const list = byCase.get(p.complaintId);
    if (list) list.push(p);
    else byCase.set(p.complaintId, [p]);
  }
  const membersByCase = new Map<string, typeof members>();
  for (const m of members) {
    const list = membersByCase.get(m.complaintId);
    if (list) list.push(m);
    else membersByCase.set(m.complaintId, [m]);
  }
  const samples: FrtSample[] = [];
  const skipped = new Map<string, { name: string; role: string; flows: Map<FrtFlow, number> }>();

  for (const [complaintId, list] of byCase) {
    for (const [flow, from, to] of [
      ["b2m", "branch", "mgmt"],
      ["m2b", "mgmt", "branch"],
    ] as const) {
      const start = list.find((p) => sideOf(p.team) === from);
      const reply = start && list.find((p) => p.at > start.at && sideOf(p.team) === to);
      if (!start || !reply) continue;
      samples.push({ flow, ms: reply.at.getTime() - start.at.getTime(), userId: reply.userId, name: reply.name, role: reply.role });
      for (const m of membersByCase.get(complaintId) ?? []) {
        if (m.userId === reply.userId || sideOf(m.team) !== to || m.role !== reply.role) continue;
        const s = skipped.get(m.userId) ?? { name: m.name, role: m.role, flows: new Map() };
        s.flows.set(flow, (s.flows.get(flow) ?? 0) + 1);
        skipped.set(m.userId, s);
      }
    }
  }
  return { samples, skipped };
}

export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
