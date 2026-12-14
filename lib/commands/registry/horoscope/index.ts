import type { z } from 'zod';
import { getZodiacSign } from '@/lib/astrology/zodiac';
import { buildHoroscopeMenu } from '@/lib/discord/components/horoscope';
import { errorEmbedFromError } from '@/lib/discord/embed/embed';
import type { CommandContext, CommandReply } from '../../util/types';
import type { horoscopeSchema } from './schema';

export { horoscopeSchema } from './schema';

function notice(title: string, value: string): Extract<CommandReply, object> {
    return {
        embeds: [errorEmbedFromError({ title, fields: [{ name: '‎', value }] })],
        ephemeral: true,
    };
}

// /horoscope: show today's horoscope plus buttons for the weekly/monthly readings.
export async function executeHoroscope({ ctx, args }: { ctx: CommandContext; args: z.infer<typeof horoscopeSchema> }): Promise<Extract<CommandReply, object>> {
    const userId = ctx.discord?.userId;
    const guildId = ctx.discord?.guildId;
    if (!userId || !guildId) return notice('Invalid context', 'This command must be used in a server.');

    const { getBirthday } = await import('@/lib/db/queries/birthday/birthdays');
    const bday = await getBirthday(guildId, userId);
    if (!bday) return notice('Birthday not found', "You haven't set your birthday yet. Use `/birthday set` to set it!");

    const zodiac = getZodiacSign(bday.month, bday.day);
    if (!zodiac) return { content: 'Could not determine your zodiac sign.', ephemeral: true };

    const [{ fetchHoroscope }, { getHoroscopeCooldowns }] = await Promise.all([
        import('@/lib/astrology/horoscope'),
        import('@/lib/discord/horoscopeButtonHandler'),
    ]);
    const cooldowns = await getHoroscopeCooldowns(userId);
    let daily = null;
    try {
        daily = await fetchHoroscope(zodiac.key, 'daily');
    } catch (e) {
        console.error('Error fetching horoscope:', e);
    }

    return buildHoroscopeMenu({
        zodiac,
        period: 'daily',
        horoscope: daily,
        cooldowns,
        ephemeral: !args.public,
    });
}
