import "dotenv/config";
import { defineConfig } from "prisma/config";
import { getDatabaseUrl } from "./lib/db/url";

// `prisma generate` needs no database, so a missing URL is only an error for
// commands that connect (migrate, db pull, ...), which report it themselves.
const url = getDatabaseUrl();

export default defineConfig({
	schema: "prisma/schema.prisma",
	migrations: { path: "prisma/migrations" },
	...(url ? { datasource: { url } } : {}),
});
