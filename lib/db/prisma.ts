import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getDatabaseUrl } from "./url";

const globalForPrisma = globalThis as unknown as {
	prisma: PrismaClient | undefined;
};

function createPrismaClient() {
	const connectionString = getDatabaseUrl();
	if (!connectionString) throw new Error("DATABASE_URL (or PGHOST/PGUSER/PGPASSWORD/PGDATABASE) not set");

	// Prisma 7 uses the TypeScript query engine, which talks to Postgres through a driver adapter.
	const adapter = new PrismaPg({ connectionString, max: Number(process.env.PG_POOL_MAX) || 10 });

	return new PrismaClient({
		adapter,
		log:
			process.env.NODE_ENV === "development"
				? ["error", "warn"]
				: ["error"],
	});
}

// Lazily created so importing this module (e.g. at build time) never needs a database.
export function getPrisma(): PrismaClient {
	if (!globalForPrisma.prisma) globalForPrisma.prisma = createPrismaClient();
	return globalForPrisma.prisma;
}

// Proxy keeps the familiar `prisma.model.method()` call style while staying lazy.
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
	get(_target, prop) {
		const client = getPrisma();
		const value = Reflect.get(client, prop);
		return typeof value === "function" ? value.bind(client) : value;
	},
});
