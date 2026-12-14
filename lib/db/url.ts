// Resolve the Postgres connection string.
// Prefers DATABASE_URL; otherwise builds one from the standard libpq PG* variables so a
// deployment only needs to provide the password as a secret (PGPASSWORD).
export function getDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
    if (env.DATABASE_URL) return env.DATABASE_URL;
    const host = env.PGHOST;
    if (!host) return undefined;
    const port = env.PGPORT || '5432';
    const user = encodeURIComponent(env.PGUSER || 'postgres');
    const password = env.PGPASSWORD ? `:${encodeURIComponent(env.PGPASSWORD)}` : '';
    const database = encodeURIComponent(env.PGDATABASE || env.PGUSER || 'postgres');
    const params = env.PGSSLMODE ? `?sslmode=${encodeURIComponent(env.PGSSLMODE)}` : '';
    return `postgresql://${user}${password}@${host}:${port}/${database}${params}`;
}
