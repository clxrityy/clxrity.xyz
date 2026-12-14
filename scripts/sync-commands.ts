#!/usr/bin/env -S node
// Sync Discord slash commands from the typed registry and zod schemas.
// Usage:
//   pnpm sync:cmds --dry-run            # print JSON only
//   pnpm sync:cmds --guild <GUILD_ID>   # sync to a guild (instant, for testing)
//   pnpm sync:cmds                      # sync globally
//   pnpm sync:cmds --prod               # read .env.production instead of .env.local/.env
// Env required to sync: DISCORD_APP_ID, DISCORD_BOT_TOKEN
// In production the server also syncs globally at startup (see instrumentation.ts).

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

function loadEnv() {
    const cwd = process.cwd();
    const candidates = process.argv.includes('--prod')
        ? [path.join(cwd, '.env.production')]
        : [path.join(cwd, '.env.local'), path.join(cwd, '.env')];
    for (const p of candidates) {
        if (fs.existsSync(p)) {
            dotenv.config({ path: p, quiet: true });
            break;
        }
    }
}

async function main() {
    loadEnv();
    // Import after env is loaded
    const { getCommandManifest, putCommands } = await import('../lib/discord/syncCommands');

    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const guildIndex = args.indexOf('--guild');
    const guildId = guildIndex !== -1 ? args[guildIndex + 1] : undefined;
    const appId = process.env.DISCORD_APP_ID;
    const token = process.env.DISCORD_BOT_TOKEN;

    const commands = getCommandManifest();
    if (dryRun || !appId || !token) {
        if (!dryRun) console.error('Missing DISCORD_APP_ID or DISCORD_BOT_TOKEN. Printing JSON only.');
        console.log(JSON.stringify(commands, null, 2));
        return;
    }

    const count = await putCommands({ appId, token, guildId, commands });
    console.log('Synced', count, 'commands', guildId ? `to guild ${guildId}` : 'globally');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
