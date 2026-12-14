// In-process daily scheduler for the birthday job (replaces Vercel cron).
// Runs at BIRTHDAY_RUN_HOUR_UTC (default 00:00 UTC) and once at startup to catch up
// on a missed run; run markers make extra runs on the same day harmless.
import { runBirthdayJob } from './birthdays';

const globalForScheduler = globalThis as unknown as { hbdSchedulerStarted?: boolean };

function runHourUtc(): number {
    const h = Number(process.env.BIRTHDAY_RUN_HOUR_UTC ?? 0);
    return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 0;
}

export function msUntilNextRun(now = new Date(), hour = runHourUtc()): number {
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 5));
    if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
    return next.getTime() - now.getTime();
}

async function runAndLog(reason: string) {
    try {
        const r = await runBirthdayJob();
        console.log(`[scheduler] birthday job (${reason})`, { announcements: r.announcements, skipped: r.skipped.length, roleGuilds: Object.keys(r.roleOps).length, ms: r.ms });
    } catch (err: any) {
        console.error(`[scheduler] birthday job failed (${reason})`, err?.message || err);
    }
}

function scheduleNext() {
    const delay = msUntilNextRun();
    // Timers longer than ~24.8 days overflow; ours are always < 24h.
    setTimeout(async () => {
        await runAndLog('daily');
        scheduleNext();
    }, delay).unref?.();
    console.log(`[scheduler] next birthday run in ${Math.round(delay / 60000)} min`);
}

export function startScheduler() {
    if (globalForScheduler.hbdSchedulerStarted) return;
    globalForScheduler.hbdSchedulerStarted = true;
    // Catch up shortly after boot (if today's run already happened, guilds are skipped).
    // Before today's run hour, wait for the scheduled run instead.
    const now = new Date();
    if (now.getUTCHours() >= runHourUtc()) setTimeout(() => void runAndLog('startup'), 15_000).unref?.();
    scheduleNext();
}
