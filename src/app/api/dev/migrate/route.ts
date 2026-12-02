/**
 * LOCAL DEVELOPMENT ONLY: apply pending migrations inside the running dev
 * server. The embedded database (PGlite) allows one process at a time, so
 * `npm run db:migrate` needs the dev server stopped; this doesn't.
 * Returns 404 unless running `next dev` on the local embedded database.
 */
import path from "node:path";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { devOnly } from "@/lib/dev";

export const dynamic = "force-dynamic";

export async function POST() {
  if (!devOnly()) return new NextResponse("Not found", { status: 404 });
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const db = await getDb();
  // In dev without DATABASE_URL, getDb() is the PGlite drizzle instance.
  await migrate(db as unknown as Parameters<typeof migrate>[0], { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  return NextResponse.json({ ok: true });
}
