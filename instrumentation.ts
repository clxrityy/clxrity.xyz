// Runs once when the Next.js server starts (https://nextjs.org/docs/app/guides/instrumentation).
export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;
    // Skip background work during `next build` and in development unless explicitly enabled.
    if (process.env.NEXT_PHASE === 'phase-production-build') return;
    const isProd = process.env.NODE_ENV === 'production';

    const syncOnStart = process.env.SYNC_COMMANDS_ON_START ?? (isProd ? 'true' : 'false');
    if (syncOnStart !== 'false') {
        const appId = process.env.DISCORD_APP_ID;
        const token = process.env.DISCORD_BOT_TOKEN;
        if (appId && token) {
            import('@/lib/discord/syncCommands')
                .then(({ putCommands }) => putCommands({ appId, token }))
                .then((n) => console.log(`[startup] synced ${n} commands globally`))
                .catch((err) => console.error('[startup] command sync failed', err?.message || err));
        }
    }

    const schedulerEnabled = process.env.BIRTHDAY_SCHEDULER ?? (isProd ? 'true' : 'false');
    if (schedulerEnabled !== 'false') {
        const { startScheduler } = await import('@/lib/jobs/scheduler');
        startScheduler();
    }
}
