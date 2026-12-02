import { defineConfig } from "drizzle-kit";

// `npm run db:generate` turns src/db/schema.ts into SQL migrations in ./drizzle.
// Migrations are applied by scripts/migrate.ts (works for both the local
// embedded database and the hosted Postgres).
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
});
