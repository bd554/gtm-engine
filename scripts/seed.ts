/**
 * Fill an empty database with the starting data (channels, playbook, social
 * accounts) and make every address in ADMIN_EMAILS an admin. Safe to run
 * twice: it only adds what's missing.
 *
 *   npm run db:seed
 *
 * Fake demo data for local testing: run `npm run dev` and open
 * http://localhost:3000/api/dev/seed-demo (works only locally).
 */
import { sql } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { SEED_ACCOUNTS, SEED_CHANNELS, SEED_PLAYBOOK } from "../src/db/seed-data";

async function connect() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const postgres = (await import("postgres")).default;
    const client = postgres(url, { max: 1, prepare: false });
    return { db: drizzle(client, { schema }), close: () => client.end() };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite(process.env.PGLITE_DIR ?? "./.data/pglite");
  return { db: drizzle(client, { schema }), close: () => client.close() };
}

async function main() {
  const { db, close } = await connect();
  const count = async (table: typeof schema.channels | typeof schema.playbook | typeof schema.socialAccounts | typeof schema.users) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(table))[0].n;

  if ((await count(schema.channels)) === 0) {
    await db.insert(schema.channels).values(SEED_CHANNELS.map((c, i) => ({ ...c, sortOrder: i })));
    console.log(`Added ${SEED_CHANNELS.length} channels.`);
  }
  if ((await count(schema.playbook)) === 0) {
    await db.insert(schema.playbook).values(SEED_PLAYBOOK.map((p, i) => ({ ...p, sortOrder: i })));
    console.log(`Added ${SEED_PLAYBOOK.length} playbook rows.`);
  }
  if ((await count(schema.socialAccounts)) === 0) {
    await db.insert(schema.socialAccounts).values(SEED_ACCOUNTS.map((a, i) => ({ ...a, sortOrder: i })));
    console.log(`Added ${SEED_ACCOUNTS.length} social accounts.`);
  }

  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  for (const email of admins) {
    await db
      .insert(schema.users)
      .values({ email, name: "", role: "admin" })
      .onConflictDoNothing();
  }
  if (admins.length) console.log(`Admins ensured: ${admins.join(", ")}`);

  await close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
