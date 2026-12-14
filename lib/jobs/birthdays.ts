// Daily birthday job: post announcements and sync birthday roles.
// Shared by the in-process scheduler, the manual cron route, and the /hbd command.
import { buildAnnouncements, formatBirthdayMessage, postDiscordMessage, type BirthdayAnnouncement } from '@/lib/discord/announce';
import { listGuildsWithBirthdayRole } from '@/lib/db/queries/config';
import { listGuildBirthdays, listTodayBirthdays } from '@/lib/db/queries/birthday/birthdays';
import { addRole, removeRole, type RoleOpResult } from '@/lib/discord/roles';
import { hasGuildRun, markGuildRunIfAbsent } from '@/lib/db/queries/runMarkers';
import { logQuietly } from '@/lib/db/queries/logs';

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

type Retriable = { ok: boolean; status: number; retryAfterMs?: number };

export async function withRetry<T extends Retriable>(fn: () => Promise<T>, maxAttempts = 3, baseDelayMs = 250): Promise<T> {
    let last: T | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const res = await fn();
        if (res.ok) return res;
        last = res;
        const retriable = res.status === 429 || res.status >= 500 || res.status === 0;
        if (!retriable) return res;
        const backoff = baseDelayMs * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 100);
        await sleep(Math.max(res.retryAfterMs ?? 0, backoff) + jitter);
    }
    return last as T;
}

export async function mapWithConcurrency<I, O>(items: I[], limit: number, worker: (item: I, index: number) => Promise<O>): Promise<O[]> {
    const results: O[] = new Array(items.length);
    let next = 0;
    async function run() {
        while (true) {
            const i = next++;
            if (i >= items.length) break;
            results[i] = await worker(items[i], i);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
}

export type RoleSyncResult = { added: number; removed: number; errors: number; simulated?: boolean; failures: RoleOpResult[] };

/** Give today's birthday users the role and take it from everyone else with a saved birthday. */
export async function syncGuildBirthdayRole(guildId: string, roleId: string, todayUserIds: string[]): Promise<RoleSyncResult> {
    const all = await listGuildBirthdays(guildId);
    const todaySet = new Set(todayUserIds);
    const toRemove = all.map((b) => b.userId).filter((uid) => !todaySet.has(uid));
    const concurrency = 3;
    const addResults = await mapWithConcurrency(todayUserIds, concurrency, (uid) => withRetry(() => addRole(guildId, uid, roleId)));
    const removeResults = await mapWithConcurrency(toRemove, concurrency, (uid) => withRetry(() => removeRole(guildId, uid, roleId)));
    const results = [...addResults, ...removeResults];
    // 404 on remove means the member left or never had the role: not an error worth reporting.
    const failures = results.filter((r) => !r.ok && r.status !== 404);
    return {
        added: addResults.filter((r) => r.ok).length,
        removed: removeResults.filter((r) => r.ok).length,
        errors: failures.length,
        simulated: results.some((r) => r.simulated) || undefined,
        failures,
    };
}

/** Format and post one guild's announcement, then record today's run marker. */
export async function postAnnouncement(ann: BirthdayAnnouncement, today: Date) {
    const month = today.getUTCMonth() + 1;
    const day = today.getUTCDate();
    const mentions = ann.userIds.map((id) => `<@${id}>`).join(', ');
    const content = formatBirthdayMessage(ann.template, {
        mentions,
        count: ann.userIds.length,
        date: `${month}/${day}`,
        month,
        day,
        roleMention: ann.roleId ? `<@&${ann.roleId}>` : '',
    });
    const posted = await withRetry(() => postDiscordMessage(ann.channelId, content, { userIds: ann.userIds, roleId: ann.roleId }));
    // Only mark the day as done when the post landed, so a failed post is retried by the next run.
    const marked = posted.ok ? await markGuildRunIfAbsent(ann.guildId, today) : false;
    return { posted, marked, mentions };
}

export type BirthdayJobResult = {
    ok: boolean;
    announcements: number;
    results: Array<{ guildId: string; channelId: string; count: number; status: number; ok: boolean; marked: boolean }>;
    skipped: string[];
    roleOps: Record<string, Omit<RoleSyncResult, 'failures'>>;
    force: boolean;
    ms: number;
};

let running: Promise<BirthdayJobResult> | null = null;

/** Run the daily job. Concurrent calls share one run; run markers make repeated runs on one day safe. */
export function runBirthdayJob(opts: { force?: boolean; now?: Date } = {}): Promise<BirthdayJobResult> {
    if (running) return running;
    running = doRun(opts).finally(() => { running = null; });
    return running;
}

async function doRun({ force = false, now = new Date() }: { force?: boolean; now?: Date }): Promise<BirthdayJobResult> {
    const start = Date.now();
    const results: BirthdayJobResult['results'] = [];
    const skipped: string[] = [];
    const roleOps: BirthdayJobResult['roleOps'] = {};

    for (const ann of await buildAnnouncements(now)) {
        if (!force && (await hasGuildRun(ann.guildId, now))) {
            skipped.push(ann.guildId);
            continue;
        }
        const { posted, marked } = await postAnnouncement(ann, now);
        results.push({ guildId: ann.guildId, channelId: ann.channelId, count: ann.userIds.length, status: posted.status, ok: posted.ok, marked });
        logQuietly({
            guildId: ann.guildId,
            level: posted.ok ? 'INFO' : 'ERROR',
            category: 'CRON',
            summary: posted.ok ? `Announced ${ann.userIds.length} birthday(s)` : `Announcement failed (${posted.status})`,
            action: 'announce',
            success: posted.ok,
            details: posted.ok ? null : { status: posted.status, error: posted.error },
        });
    }

    for (const cfg of await listGuildsWithBirthdayRole()) {
        if (!cfg.birthdayRoleId) continue;
        try {
            const todays = (await listTodayBirthdays(cfg.guildId, now)).map((b) => b.userId);
            const { failures, ...summary } = await syncGuildBirthdayRole(cfg.guildId, cfg.birthdayRoleId, todays);
            roleOps[cfg.guildId] = summary;
            if (failures.length) {
                logQuietly({
                    guildId: cfg.guildId,
                    level: 'WARN',
                    category: 'DISCORD_API',
                    summary: `Birthday role sync: ${failures.length} error(s)`,
                    action: 'role-sync',
                    success: false,
                    details: failures.slice(0, 10).map((f) => ({ userId: f.userId, status: f.status })),
                });
            }
        } catch (err: any) {
            console.error('[birthdays] role sync failed', cfg.guildId, err?.message || err);
            roleOps[cfg.guildId] = { added: 0, removed: 0, errors: 1 };
        }
    }

    return { ok: true, announcements: results.length, results, skipped, roleOps, force, ms: Date.now() - start };
}
