import type { z } from 'zod';
import type { CommandContext, CommandReply } from '@/lib/commands/util/types';
import { hasAdminPermission, hasRole } from '@/lib/discord/permissions';
import type { hbdSchema } from './schema';

function buildPostStatus(posted: { ok: boolean; status: number; simulated?: boolean }): string {
    if (!posted.ok) return `Failed (${posted.status})`;
    return String(posted.status) + (posted.simulated ? ' (simulated)' : '');
}

export async function executeHbd({ ctx, args }: { ctx: CommandContext; args: z.infer<typeof hbdSchema> }): Promise<CommandReply> {
    const guildId = ctx.discord?.guildId;
    if (!guildId) return { content: 'Must be used in a server.', ephemeral: true };
    const today = ctx.now();

    const [{ buildSingleGuildAnnouncement }, { hasGuildRun }, { postAnnouncement, syncGuildBirthdayRole }] = await Promise.all([
        import('@/lib/discord/announce'),
        import('@/lib/db/queries/runMarkers'),
        import('@/lib/jobs/birthdays'),
    ]);

    const force = !!args.force;
    const alreadyRan = await hasGuildRun(guildId, today);
    if (alreadyRan && !force) {
        return { content: 'Birthday announcements already sent for today. (UTC reset at 00:00) Use force if needed (admins only).', ephemeral: true };
    }
    if (force && alreadyRan) {
        const { getGuildConfig } = await import('@/lib/db/queries/config');
        const cfg = await getGuildConfig(guildId);
        const isAdmin = hasAdminPermission(ctx.discord?.permissions) || hasRole(ctx.discord?.memberRoleIds || [], cfg?.adminRoleId);
        if (!isAdmin) return { content: 'You are not allowed to force a re-run.', ephemeral: true };
    }

    const ann = await buildSingleGuildAnnouncement(guildId, today);
    if (!ann) return { content: 'No birthdays to announce today or channel not configured.', ephemeral: true };

    const { posted, marked, mentions } = await postAnnouncement(ann, today);

    let roleSummary = 'N/A';
    let roleErrors: string[] = [];
    if (ann.roleId) {
        try {
            const r = await syncGuildBirthdayRole(guildId, ann.roleId, ann.userIds);
            roleErrors = r.failures.map((f) => `${f.userId}:${f.status}`);
            roleSummary = `${r.added} added, ${r.removed} removed${r.simulated ? ' (simulated)' : ''}`;
        } catch (e: any) {
            roleSummary = 'Error during sync';
            roleErrors.push(e?.message || String(e));
        }
    }

    return {
        embeds: [{
            title: posted.ok ? 'Birthday Announcement Sent' : 'Birthday Announcement Failed',
            description: `${ann.userIds.length} birthday${ann.userIds.length === 1 ? '' : 's'} ${posted.ok ? 'announced' : 'not announced'}.${force && alreadyRan ? ' (Forced re-run)' : ''}`,
            fields: [
                { name: 'Channel', value: `<#${ann.channelId}>`, inline: true },
                { name: 'Users', value: (mentions || '—').slice(0, 1024), inline: false },
                { name: 'Marked Today', value: marked ? 'Yes' : (posted.ok ? 'Already marked' : 'No'), inline: true },
                { name: 'Post Status', value: buildPostStatus(posted), inline: true },
                { name: 'Role Sync', value: roleSummary, inline: true },
                { name: 'Forced', value: force ? 'Yes' : 'No', inline: true },
                { name: 'Previously Ran', value: alreadyRan ? 'Yes' : 'No', inline: true },
                ...(roleErrors.length ? [{ name: 'Role Errors', value: roleErrors.slice(0, 5).join(', ').slice(0, 256), inline: false }] : [])
            ],
            timestamp: new Date().toISOString()
        }],
        ephemeral: true
    };
}
