import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { Pool } from "@neondatabase/serverless";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import * as schema from "./schema";

/**
 * With DATABASE_URL set (Vercel + Neon) the app talks to Neon over a pooled
 * WebSocket connection. Without it, it falls back to an embedded Postgres
 * (PGlite) stored in ./.pglite, so the app runs locally with no setup.
 */
export type DB = PgliteDatabase<typeof schema>;

const g = globalThis as unknown as { __complaintHubDb?: DB };

function create(): DB {
  const url = process.env.DATABASE_URL;
  if (url) {
    const pool = new Pool({ connectionString: url });
    return drizzleNeon(pool, { schema }) as unknown as DB;
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Connect a Neon database to this Vercel project.");
  const client = new PGlite(process.env.PGLITE_DIR ?? ".pglite");
  return drizzlePglite(client, { schema });
}

/** Opened on first use, not on import, so `next build` never touches the database. */
export const db: DB = new Proxy({} as DB, {
  get(_target, prop) {
    const real = g.__complaintHubDb ?? (g.__complaintHubDb = create());
    const value = Reflect.get(real, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
export const usingNeon = Boolean(process.env.DATABASE_URL);
export { schema };
