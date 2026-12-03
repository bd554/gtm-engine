/**
 * Fill an empty database with the starting data (channels, playbook, social
 * accounts) and make every address in ADMIN_EMAILS an admin. Safe to run
 * twice: it only adds what's missing.
 *
 *   npm run db:seed
 *
 * Fake demo data for local testing: run `npm run dev` and open
 * http://localhost:3000/api/dev/seed-demo (works only locally).
 *
 * Note: When AUTH_ENABLED=false (auth-disabled mode), user seeding is skipped
 * because the synthetic admin provides access without needing a users table.
 */
import { sql } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { SEED_ACCOUNTS, SEED_CHANNELS, SEED_PLAYBOOK } from "../src/db/seed-data";

/** Check if authentication is enabled (reads from env to avoid imports that might fail) */
const AUTH_ENABLED = process.env.AUTH_ENABLED !== "false";

async function connect() {
  // Neon's direct (unpooled) connection is safer for schema visibility after migrations
  const url = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "").trim();
  if (url) {
    console.log("Connecting to Postgres database (using unpooled for schema visibility)...");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const postgres = (await import("postgres")).default;
    const client = postgres(url, {
      max: 1,
      prepare: false,
      connect_timeout: 30,
    });
    return { db: drizzle(client, { schema }), close: () => client.end() };
  }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set in Vercel. Add it in Vercel → Settings → Environment Variables.");
  }
  console.log("DATABASE_URL not set, using local PGlite database...");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { mkdirSync } = await import("node:fs");
  const dir = process.env.PGLITE_DIR ?? "./.data/pglite";
  mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  return { db: drizzle(client, { schema }), close: () => client.close() };
}

async function main() {
  const { db, close } = await connect();

  // Simple insert - rely on ON CONFLICT DO NOTHING for idempotency
  // The channels table should exist after migrations
  try {
    await db
      .insert(schema.channels)
      .values(SEED_CHANNELS.map((c, i) => ({ ...c, sortOrder: i })))
      .onConflictDoNothing();
    console.log(`Channels seeded (upsert with on conflict do nothing).`);
  } catch (err: any) {
    // If channels table doesn't exist, try to create it or wait
    if (err.message?.includes("does not exist")) {
      console.log("Channels table not ready, waiting...");
      await new Promise(r => setTimeout(r, 5000));
      await db
        .insert(schema.channels)
        .values(SEED_CHANNELS.map((c, i) => ({ ...c, sortOrder: i })))
        .onConflictDoNothing();
      console.log(`Channels seeded after retry.`);
    } else {
      throw err;
    }
  }

  try {
    await db
      .insert(schema.playbook)
      .values(SEED_PLAYBOOK.map((p, i) => ({ ...p, sortOrder: i })))
      .onConflictDoNothing();
    console.log(`Playbook seeded (upsert with on conflict do nothing).`);
  } catch (err: any) {
    if (err.message?.includes("does not exist")) {
      console.log("Playbook table not ready, waiting...");
      await new Promise(r => setTimeout(r, 5000));
      await db
        .insert(schema.playbook)
        .values(SEED_PLAYBOOK.map((p, i) => ({ ...p, sortOrder: i })))
        .onConflictDoNothing();
      console.log(`Playbook seeded after retry.`);
    } else {
      throw err;
    }
  }

  try {
    await db
      .insert(schema.socialAccounts)
      .values(SEED_ACCOUNTS.map((a, i) => ({ ...a, sortOrder: i })))
      .onConflictDoNothing();
    console.log(`Social accounts seeded (upsert with on conflict do nothing).`);
  } catch (err: any) {
    if (err.message?.includes("does not exist")) {
      console.log("Social accounts table not ready, waiting...");
      await new Promise(r => setTimeout(r, 5000));
      await db
        .insert(schema.socialAccounts)
        .values(SEED_ACCOUNTS.map((a, i) => ({ ...a, sortOrder: i })))
        .onConflictDoNothing();
      console.log(`Social accounts seeded after retry.`);
    } else {
      throw err;
    }
  }

  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  // In auth-disabled mode, skip creating users - the synthetic admin handles auth
  if (!AUTH_ENABLED) {
    console.log("Auth disabled: skipping user seeding (using synthetic admin)");
  } else {
    for (const email of admins) {
      await db
        .insert(schema.users)
        .values({ email, name: "", role: "admin" })
        .onConflictDoNothing();
    }
    if (admins.length) console.log(`Admins ensured: ${admins.join(", ")}`);
    else console.log("No ADMIN_EMAILS set, no users created");
  }

  await close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});