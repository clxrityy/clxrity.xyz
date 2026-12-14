export const startedAt = Date.now();

export type CoreStatus = {
    online: boolean;
    guilds: number;
    startedAt: number;
};

let cache: CoreStatus = { online: true, guilds: 0, startedAt };
type Listener = (s: CoreStatus) => void;
const listeners = new Set<Listener>();

export function getCoreStatus(): CoreStatus { return cache; }

export function subscribe(fn: Listener): () => void {
    listeners.add(fn);
    // Immediate invoke with current cache (so subscribers always see something first)
    try { fn(cache); } catch { /* ignore listener error */ }
    return () => { listeners.delete(fn); };
}

function broadcast(next: CoreStatus) {
    for (const l of listeners) {
        try { l(next); } catch { /* ignore individual listener errors */ }
    }
}

function update(partial: Partial<Omit<CoreStatus, 'startedAt'>>) {
    const next: CoreStatus = { ...cache, ...partial };
    if (next.guilds === cache.guilds && next.online === cache.online) return; // no observable change
    cache = next;
    broadcast(cache);
}

// Guild count: Discord Bot API first (servers the bot is in); falls back to configured guilds in the DB.
async function fetchGuildCount(): Promise<number> {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (token) {
        let after: string | undefined = undefined;
        let total = 0;
        let complete = false;
        for (let page = 0; page < 50; page++) {
            const qs = new URLSearchParams({ limit: '200' });
            if (after) qs.set('after', after);
            try {
                const res = await fetch(`https://discord.com/api/v10/users/@me/guilds?${qs}`, {
                    headers: { Authorization: `Bot ${token}` },
                    cache: 'no-store',
                    signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) throw new Error(`Discord ${res.status}`);
                const arr: Array<{ id: string }> = await res.json();
                total += arr.length;
                after = arr[arr.length - 1]?.id;
                if (arr.length < 200 || !after) { complete = true; break; }
            } catch {
                break; // fall back
            }
        }
        if (complete) return total;
    }

    try {
        const { prisma } = await import('@/lib/db/prisma');
        return await prisma.guildConfig.count();
    } catch { /* ignore */ }

    return cache.guilds || 0;
}

const REFRESH_INTERVAL_MS = 60_000; // 1 minute polling for changes
async function refreshLoop() {
    while (true) {
        try {
            const guilds = await fetchGuildCount();
            update({ guilds });
        } catch {
            // silent failure retains prior cache
        }
        await new Promise(r => setTimeout(r, REFRESH_INTERVAL_MS));
    }
}

// Kick off background loop once per process (non-blocking); skipped during `next build`.
const globalForStatus = globalThis as unknown as { hbdStatusLoop?: boolean };
if (process.env.NEXT_PHASE !== 'phase-production-build' && !globalForStatus.hbdStatusLoop) {
    globalForStatus.hbdStatusLoop = true;
    void refreshLoop();
}
