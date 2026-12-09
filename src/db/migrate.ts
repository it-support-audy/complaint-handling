import "./env";
import { db, usingNeon } from "./index";

async function main() {
  const folder = { migrationsFolder: "drizzle" };
  if (usingNeon) {
    const { migrate } = await import("drizzle-orm/neon-serverless/migrator");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migrate(db as any, folder);
  } else {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db, folder);
  }
  console.log(`Migrations applied (${usingNeon ? "Neon" : "local PGlite"}).`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
