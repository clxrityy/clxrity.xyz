import { createRegistry, type RegisteredCommand } from './util/types';
import { z } from 'zod';
import { buildPingEmbed } from './util/pingUtil';
import { hasAdminPermission, hasRole } from '../discord/permissions';
import { embedArgsSchema } from '../discord/embed/embedBuilder';
import { horoscopeSchema } from '@/lib/commands/registry/horoscope/schema';
import { hbdSchema } from '@/lib/commands/registry/hbd/schema';
import { discordUser } from './util/options';
// Heavy helpers (config DB, components, help builders, embed builder) are lazy-loaded in execute paths

const MANAGE_GUILD = String(1 << 5);

const commands: RegisteredCommand[] = [
    // Utility: ping
    {
        name: 'ping',
        category: 'Utility',
        description: 'Respond with pong and latency',
        schema: z.object({}),
        execute: ({ ctx }) => ({ embeds: [buildPingEmbed({ signatureTimestamp: ctx.discord?.signatureTimestamp })], ephemeral: true })
    },
    // Utility: embed
    {
        name: 'embed',
        category: 'Utility',
        description: 'Create a custom embed (admin only)',
        schema: embedArgsSchema,
        defaultMemberPermissions: MANAGE_GUILD,
        authorize: ({ ctx }) => hasAdminPermission(ctx.discord?.permissions),
        execute: async ({ args }) => {
            const { buildEmbed } = await import('../discord/embed/embedBuilder');
            const embed = buildEmbed(args);
            if (!Object.keys(embed).length) return { content: 'No fields provided', ephemeral: true };
            return { embeds: [embed] };
        }
    },
    // General: sign (zodiac)
    {
        name: 'sign',
        category: 'General',
        description: 'Show your zodiac sign based on your saved birthday',
        schema: z.object({ public: z.boolean().optional().describe('Respond publicly') }),
        execute: async ({ ctx, args }) => {
            const guildId = ctx.discord?.guildId;
            const userId = ctx.discord?.userId;
            if (!guildId || !userId) return { content: 'Must be used in a server.', ephemeral: true };
            const [{ getBirthday }, { getZodiacSign }] = await Promise.all([
                import('@/lib/db/queries/birthday/birthdays'),
                import('@/lib/astrology/zodiac')
            ]);
            const bday = await getBirthday(guildId, userId);
            if (!bday) {
                return { content: 'You haven\'t set your birthday yet. Use `/birthday set` to set it!', ephemeral: true };
            }
            const sign = getZodiacSign(bday.month, bday.day);
            if (!sign) return { content: 'Could not determine your zodiac sign.', ephemeral: true };
            const embed = {
                title: `${sign.emoji} ${sign.name}`,
                description: `Based on your birthday (${bday.month}/${bday.day}).`,
                color: sign.color,
                thumbnail: { url: sign.thumbnail },
            };
            return { embeds: [embed], ephemeral: !args.public };
        }
    },
    // General: horoscope (delegated module)
    {
        name: 'horoscope',
        category: 'General',
        description: 'View your horoscope based on your saved birthday',
        schema: horoscopeSchema,
        defer: true,
        deferEphemeral: ({ args }) => !args.public,
        execute: async ({ ctx, args }) => {
            const { executeHoroscope } = await import('@/lib/commands/registry/horoscope');
            return executeHoroscope({ ctx, args });
        }
    },
    // General: help
    {
        name: 'help',
        category: 'General',
        description: 'List commands or get help for one',
        schema: z.object({ command: z.string().optional().describe('Specific command name') }),
        execute: async ({ args }) => {
            const { buildHelpDetailEmbed, buildHelpPageResponse } = await import('./util/helpEmbed');
            if (args.command) {
                const cmd = commands.find(c => c.name === args.command);
                if (!cmd) return { content: `Command not found: ${args.command}`, ephemeral: true };
                return { embeds: [buildHelpDetailEmbed(cmd)], ephemeral: true };
            }
            return buildHelpPageResponse(commands, 1);
        }
    },
    // Admin: config
    {
        name: 'config',
        category: 'Admin',
        description: 'Open interactive menu to configure guild settings',
        schema: z.object({}),
        authorize: async ({ ctx }) => {
            const guildId = ctx.discord?.guildId;
            if (!guildId) return false;
            if (hasAdminPermission(ctx.discord?.permissions)) return true;
            const { getGuildConfig } = await import('@/lib/db/queries/config');
            const cfg = await getGuildConfig(guildId);
            return hasRole(ctx.discord?.memberRoleIds || [], cfg?.adminRoleId);
        },
        execute: async ({ ctx }) => {
            const guildId = ctx.discord?.guildId;
            if (!guildId) return { content: 'This can only be used in a server.', ephemeral: true };
            const [{ getGuildConfig }, { buildConfigMenuResponse }] = await Promise.all([
                import('@/lib/db/queries/config'),
                import('@/lib/discord/components/config')
            ]);
            const cfg = (await getGuildConfig(guildId)) || { adminRoleId: null, birthdayRoleId: null, birthdayChannel: null, birthdayMessage: null, changeable: false };
            return { ...buildConfigMenuResponse(cfg), ephemeral: true };
        }
    },
    // General: birthday subcommands (registered on Discord as /birthday set|view|countdown)
    {
        name: 'birthday set',
        category: 'General',
        description: 'Set your birthday',
        schema: z.object({
            month: z.coerce.number().int().min(1).max(12).describe('Birth month (1-12)'),
            day: z.coerce.number().int().min(1).max(31).describe('Birth day (1-31)')
        }),
        execute: async ({ ctx, args }) => {
            const { executeBirthdaySet } = await import('@/lib/commands/registry/birthday');
            return executeBirthdaySet({ ctx, args });
        }
    },
    {
        name: 'birthday view',
        category: 'General',
        description: 'View your saved birthday',
        schema: z.object({
            user: discordUser().optional().describe('User to view birthday for (optional)')
        }),
        execute: async ({ ctx, args }) => {
            const { executeBirthdayView } = await import('@/lib/commands/registry/birthday');
            return executeBirthdayView({ ctx, args });
        }
    },
    {
        name: 'birthday countdown',
        category: 'General',
        description: 'Show countdown to your next birthday',
        schema: z.object({
            user: discordUser().optional().describe('User to show countdown for (optional)')
        }),
        execute: async ({ ctx, args }) => {
            const { executeBirthdayCountdown } = await import('@/lib/commands/registry/birthday');
            return executeBirthdayCountdown({ ctx, args });
        }
    },
    // General: manual birthday announcement (/hbd) delegated
    {
        name: 'hbd',
        category: 'General',
        description: 'Announce today\'s birthdays now (once per UTC day, optional admin force)',
        schema: hbdSchema,
        defer: ({ ctx }) => !!ctx.discord?.guildId, // only defer in guild context
        // The summary reply is ephemeral; the announcement itself is posted publicly to the channel.
        deferEphemeral: true,
        execute: async ({ ctx, args }) => {
            const { executeHbd } = await import('@/lib/commands/registry/hbd');
            return executeHbd({ ctx, args });
        }
    }
];

export const registry = createRegistry(commands);
