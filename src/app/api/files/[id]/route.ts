/**
 * Serves an uploaded analytics screenshot or export (weekly review) to
 * signed-in people who can see posts and metrics. Uploads are private: never
 * cached by shared caches. Images open in the browser; spreadsheets, CSVs and
 * PDFs always download (never rendered here), under their own name.
 */
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const DOWNLOAD_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
]);

/** attachment; filename="..." with a plain-ASCII fallback and the real name for browsers that read filename*. */
function attachment(name: string): string {
  const base = name.replace(/[\r\n"\\/]/g, "").trim().slice(0, 150) || "download";
  const ascii = base.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(base).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function text(body: string, status: number) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(_req: Request, ctx: RouteContext<"/api/files/[id]">) {
  const user = await getCurrentUser();
  if (!user) return text("Sign in to see this file.", 401);
  if (!user.permissions.has("inbound.view")) return text("You don't have access to this file.", 403);

  const { id: raw } = await ctx.params;
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0 || id > 2_000_000_000) return text("Not found.", 404);

  const db = await getDb();
  const row = await db.query.screenshots.findFirst({
    columns: { mime: true, data: true, filename: true },
    where: eq(schema.screenshots.id, id),
  });
  if (!row) return text("Not found.", 404);

  const isImage = IMAGE_TYPES.has(row.mime);
  return new Response(new Uint8Array(row.data), {
    status: 200,
    headers: {
      "Content-Type": isImage || DOWNLOAD_TYPES.has(row.mime) ? row.mime : "application/octet-stream",
      "Content-Length": String(row.data.length),
      "Content-Disposition": isImage ? "inline" : attachment(row.filename),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
