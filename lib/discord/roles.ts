// Discord role assignment helpers with simulation fallback when DISCORD_BOT_TOKEN is absent.

export type RoleOpResult = { userId: string; ok: boolean; status: number; simulated?: boolean; error?: string; retryAfterMs?: number };

function getToken() {
    return process.env.DISCORD_BOT_TOKEN;
}

async function doFetch(url: string, method: string): Promise<Omit<RoleOpResult, 'userId'>> {
    const token = getToken();
    if (!token) {
        console.log(`[roles][simulate:no-token] ${method} ${url}`);
        return { ok: true, status: 299, simulated: true };
    }
    try {
        const res = await fetch(url, {
            method,
            headers: { 'Authorization': `Bot ${token}`, 'X-Audit-Log-Reason': 'hbd birthday role' },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            const retryAfter = Number(res.headers.get('retry-after'));
            return { ok: false, status: res.status, error: text.slice(0, 300), retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined };
        }
        return { ok: true, status: res.status };
    } catch (e: any) {
        return { ok: false, status: 0, error: e?.message || String(e) };
    }
}

export async function addRole(guildId: string, userId: string, roleId: string): Promise<RoleOpResult> {
    const r = await doFetch(`https://discord.com/api/v10/guilds/${guildId}/members/${userId}/roles/${roleId}`, 'PUT');
    return { userId, ...r };
}

export async function removeRole(guildId: string, userId: string, roleId: string): Promise<RoleOpResult> {
    const r = await doFetch(`https://discord.com/api/v10/guilds/${guildId}/members/${userId}/roles/${roleId}`, 'DELETE');
    return { userId, ...r };
}
