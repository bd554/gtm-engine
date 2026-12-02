/**
 * Apply SQL migrations in ./drizzle to the database.
 *   npm run db:migrate            (local embedded database in ./.data/pglite)
 *   DATABASE_URL=... npm run db:migrate   (hosted Postgres)
 */
import path from "node:path";

async function main() {
  const folder = path.resolve(process.cwd(), "drizzle");
  // Neon's direct (unpooled) connection is safer for schema changes; fall back to the pooled one.
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (url) {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const postgres = (await import("postgres")).default;
    const client = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(client), { migrationsFolder: folder });
    await client.end();
    console.log("Migrations applied to DATABASE_URL.");
  } else {
    if (process.env.VERCEL) throw new Error("DATABASE_URL is not set in Vercel.");
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dir = process.env.PGLITE_DIR ?? "./.data/pglite";
    (await import("node:fs")).mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir);
    await migrate(drizzle(client), { migrationsFolder: folder });
    await client.close();
    console.log(`Migrations applied to the local database (${dir}).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
