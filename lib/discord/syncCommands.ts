// Register the bot's slash commands with Discord (bulk overwrite, idempotent).
import { registry } from '@/lib/commands';
import { buildDiscordCommands, type DiscordCommand } from '@/lib/commands/manifest';

export function getCommandManifest(): DiscordCommand[] {
    return buildDiscordCommands(registry.list());
}

export async function putCommands(opts: { appId: string; token: string; guildId?: string; commands?: DiscordCommand[] }) {
    const commands = opts.commands ?? getCommandManifest();
    const url = opts.guildId
        ? `https://discord.com/api/v10/applications/${opts.appId}/guilds/${opts.guildId}/commands`
        : `https://discord.com/api/v10/applications/${opts.appId}/commands`;
    const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bot ${opts.token}` },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Failed to sync commands: ${res.status} ${text.slice(0, 500)}`);
    }
    const json = await res.json();
    return Array.isArray(json) ? json.length : 0;
}
