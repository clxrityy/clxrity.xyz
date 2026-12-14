import { prisma } from "@/lib/db/prisma";

export type DiscordPartialGuild = {
    id: string;
    name: string;
    icon?: string | null;
    owner: boolean;
    permissions: number; // fits into BigInt
};

// ADMINISTRATOR bit in Discord permissions
const ADMINISTRATOR = 1n << 3n; // 0x00000008

export async function syncUserGuilds(userId: string, guilds: DiscordPartialGuild[]) {
    if (!userId || !Array.isArray(guilds) || guilds.length === 0) return;
    const ops = guilds.map((g) => {
        const perms = BigInt(g.permissions ?? 0);
        const adminPerm = (perms & ADMINISTRATOR) === ADMINISTRATOR;
        const isAdmin = adminPerm || g.owner;
        return prisma.userGuild.upsert({
            where: { userId_guildId: { userId, guildId: g.id } },
            update: {
                name: g.name,
                icon: g.icon ?? null,
                owner: g.owner,
                permissions: perms,
                adminPerm,
                isAdmin,
            },
            create: {
                userId,
                guildId: g.id,
                name: g.name,
                icon: g.icon ?? null,
                owner: g.owner,
                permissions: perms,
                adminPerm,
                isAdmin,
            },
        });
    });
    // Best-effort: run in parallel; if many, consider batching
    await Promise.allSettled(ops);
}

const ENRICH_TTL_MS = 24 * 60 * 60 * 1000;

// Upsert membership from an interaction payload, enriching name/icon/owner via the Bot token
// at most once per ENRICH_TTL_MS per (user, guild). Intended to run after the response is sent.
export async function upsertUserGuildFromInteraction(
    userId: string,
    guildId: string,
    memberPermissions?: string | number,
) {
    if (!userId || !guildId) return;

    // Compute admin flag from member permissions bitfield
    let perms = 0n;
    try {
        if (memberPermissions !== undefined) perms = BigInt(memberPermissions as any);
    } catch { perms = 0n; }
    const adminPerm = (perms & ADMINISTRATOR) === ADMINISTRATOR;

    const existing = await prisma.userGuild.findUnique({
        where: { userId_guildId: { userId, guildId } },
        select: { owner: true, updatedAt: true, name: true },
    });
    const stale = !existing || existing.name === guildId || Date.now() - existing.updatedAt.getTime() > ENRICH_TTL_MS;

    let name: string | undefined;
    let icon: string | null | undefined;
    let owner = existing?.owner ?? false;
    if (stale && process.env.DISCORD_BOT_TOKEN) {
        try {
            const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}`, {
                headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` },
                cache: 'no-store',
                signal: AbortSignal.timeout(5000),
            });
            if (res.ok) {
                const g = await res.json();
                name = g?.name;
                icon = g?.icon ?? null;
                owner = g?.owner_id === userId;
            }
        } catch { /* ignore enrichment errors */ }
    }
    const isAdmin = owner || adminPerm;

    await prisma.userGuild.upsert({
        where: { userId_guildId: { userId, guildId } },
        update: {
            ...(name !== undefined ? { name } : {}),
            ...(icon !== undefined ? { icon } : {}),
            owner,
            permissions: perms,
            adminPerm,
            isAdmin,
        },
        create: {
            userId,
            guildId,
            name: name ?? guildId, // replaced on the next successful enrichment
            icon: icon ?? null,
            owner,
            permissions: perms,
            adminPerm,
            isAdmin,
        },
    });
}
