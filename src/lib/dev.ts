/** True only for `next dev` on the local embedded database. Never true in production. */
export function devOnly(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.DATABASE_URL && !process.env.VERCEL;
}
