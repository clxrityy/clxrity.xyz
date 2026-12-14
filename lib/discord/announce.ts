import { listGuildsWithBirthdayChannel, getGuildConfig } from '@/lib/db/queries/config';
import { listTodayBirthdays, listTodaysBirthdaysAllGuilds } from '@/lib/db/queries/birthday/birthdays';

export type BirthdayAnnouncement = {
    guildId: string;
    channelId: string;
    userIds: string[];
    roleId: string | null;
    template: string | null;
};

export const DEFAULT_BIRTHDAY_MESSAGE = '🎉 Happy Birthday {user}! Enjoy your day! {@}';

export type PostResult = { ok: boolean; status: number; simulated?: boolean; error?: string; retryAfterMs?: number };

// Post a message to a Discord channel. If DISCORD_BOT_TOKEN is missing, we log and simulate success.
// Mentions are restricted to the birthday users and role so a template can't ping @everyone.
export async function postDiscordMessage(
    channelId: string,
    content: string,
    mentions: { userIds?: string[]; roleId?: string | null } = {},
): Promise<PostResult> {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) {
        console.log('[announce][simulate:no-token] channel', channelId, 'content:', content);
        return { ok: true, status: 299, simulated: true };
    }
    try {
        const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
            method: 'POST',
            headers: {
                'Authorization': `Bot ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                content: content.slice(0, 2000),
                allowed_mentions: {
                    parse: [],
                    users: (mentions.userIds ?? []).slice(0, 100),
                    roles: mentions.roleId ? [mentions.roleId] : [],
                },
            }),
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            const retryAfter = Number(res.headers.get('retry-after'));
            return { ok: false, status: res.status, error: text.slice(0, 300), retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined };
        }
        return { ok: true, status: res.status };
    } catch (err: any) {
        return { ok: false, status: 0, error: err?.message || String(err) };
    }
}

export function formatBirthdayMessage(rawTemplate: string | null | undefined, data: { mentions: string; count: number; date: string; month: number; day: number; roleMention?: string }): string {
    const base = rawTemplate && rawTemplate.trim().length > 0 ? rawTemplate : DEFAULT_BIRTHDAY_MESSAGE;
    // Backward compatibility: {mentions} behaves same as {user}
    return base
        .replace(/\{mentions\}/g, data.mentions)
        .replace(/\{user\}/g, data.mentions)
        .replace(/\{@\}/g, data.roleMention ?? '')
        .replace(/\{count\}/g, String(data.count))
        .replace(/\{date\}/g, data.date)
        .replace(/\{month\}/g, String(data.month))
        .replace(/\{day\}/g, String(data.day));
}

export async function buildAnnouncements(today = new Date()): Promise<BirthdayAnnouncement[]> {
    const todays = await listTodaysBirthdaysAllGuilds(today);
    if (!todays.length) return [];
    const configs = await listGuildsWithBirthdayChannel();
    const byGuild = new Map<string, BirthdayAnnouncement>();
    for (const cfg of configs) {
        if (!cfg.birthdayChannel) continue;
        byGuild.set(cfg.guildId, {
            guildId: cfg.guildId,
            channelId: cfg.birthdayChannel,
            roleId: cfg.birthdayRoleId,
            template: cfg.birthdayMessage,
            userIds: []
        });
    }
    for (const row of todays) byGuild.get(row.guildId)?.userIds.push(row.userId);
    return [...byGuild.values()].filter((a) => a.userIds.length > 0);
}

// Build a single guild announcement (without posting) if birthdays & channel configured; returns null if none.
export async function buildSingleGuildAnnouncement(guildId: string, today = new Date()): Promise<BirthdayAnnouncement | null> {
    const cfg = await getGuildConfig(guildId);
    if (!cfg?.birthdayChannel) return null;
    const todays = await listTodayBirthdays(guildId, today);
    if (!todays.length) return null;
    return {
        guildId,
        channelId: cfg.birthdayChannel,
        userIds: todays.map(b => b.userId),
        roleId: cfg.birthdayRoleId,
        template: cfg.birthdayMessage
    };
}
