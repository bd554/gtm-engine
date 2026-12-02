/**
 * Database connection.
 *
 * - With DATABASE_URL set (production: Neon / Supabase / any Postgres), uses postgres-js.
 * - Without it (local development), uses PGlite: a real Postgres compiled to
 *   WebAssembly, stored in ./.data/pglite. No accounts or installs needed.
 *
 * Both expose the same Drizzle API, so the rest of the app doesn't care.
 */
import "server-only";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type DB = ReturnType<typeof drizzlePostgres<typeof schema>>;

type PGliteClient = InstanceType<typeof import("@electric-sql/pglite").PGlite>;

const globalForDb = globalThis as unknown as {
  __gtmDb?: Promise<DB>;
  /** The schema the cached Drizzle wrapper was built with (dev: a schema edit reloads this module). */
  __gtmSchema?: unknown;
  /** Local only: the embedded database itself, kept across hot reloads (it allows one opener). */
  __gtmPglite?: Promise<PGliteClient>;
};

async function pglite(): Promise<PGliteClient> {
  if (!globalForDb.__gtmPglite) {
    globalForDb.__gtmPglite = (async () => {
      const { PGlite } = await import("@electric-sql/pglite");
      const dir = process.env.PGLITE_DIR ?? "./.data/pglite";
      const { mkdirSync } = await import("node:fs");
      mkdirSync(dir, { recursive: true });
      const client = new PGlite(dir);
      await client.waitReady;
      return client;
    })().catch((err) => {
      globalForDb.__gtmPglite = undefined;
      throw err;
    });
  }
  return globalForDb.__gtmPglite;
}

async function connect(prev?: Promise<DB>): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const client = postgres(url, {
      // Serverless functions: few connections, no prepared statements (works with poolers).
      max: Number(process.env.DATABASE_POOL_MAX ?? 3),
      prepare: false,
      idle_timeout: 20,
    });
    return drizzlePostgres(client, { schema });
  }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set. Add it in Vercel → Settings → Environment Variables.");
  }
  if (!globalForDb.__gtmPglite && prev) {
    // Reuse the database the previous wrapper opened: PGlite allows one opener per folder.
    const old = (await prev.catch(() => undefined)) as unknown as { $client?: PGliteClient } | undefined;
    if (old?.$client) globalForDb.__gtmPglite = Promise.resolve(old.$client);
  }
  const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
  return drizzlePglite(await pglite(), { schema }) as unknown as DB;
}

/** Shared connection (kept across hot reloads in development). */
export function getDb(): Promise<DB> {
  // A schema edit in development reloads this module: rebuild the Drizzle wrapper
  // (not the database connection) so new columns are read and written.
  if (!globalForDb.__gtmDb || globalForDb.__gtmSchema !== schema) {
    const prev = globalForDb.__gtmDb;
    globalForDb.__gtmSchema = schema;
    globalForDb.__gtmDb = connect(prev).catch((err) => {
      globalForDb.__gtmDb = undefined;
      throw err;
    });
  }
  return globalForDb.__gtmDb;
}

export { schema };
