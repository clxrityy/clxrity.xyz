// Message component (buttons/selects) and modal submit interactions.
import { after } from 'next/server';
import { replyToInteractionData, type CommandReply } from '@/lib/commands/util/types';
import { getGuildConfig, upsertGuildConfig, type GuildConfigRow } from '@/lib/db/queries/config';
import { hasAdminPermission, hasRole } from '@/lib/discord/permissions';
import { errorEmbedFromError } from '@/lib/discord/embed/embed';
import { DEFAULT_BIRTHDAY_MESSAGE } from '@/lib/discord/announce';
import { logQuietly } from '@/lib/db/queries/logs';
import { editOriginal, followup } from './respond';
import { EPHEMERAL, InteractionType, ResponseType, ephemeralMessage, interactionUserId, type Interaction, type InteractionResponse } from './types';

/** Discord requires a response within 3s; past this budget we defer and finish in the background. */
const SYNC_BUDGET_MS = 2500;

function update(reply: CommandReply): InteractionResponse {
    // An update keeps the message's existing visibility; flags like EPHEMERAL can't be changed.
    const { flags: _flags, ...data } = replyToInteractionData(reply);
    return { type: ResponseType.UPDATE_MESSAGE, data };
}

async function handleHelpPage(customId: string): Promise<InteractionResponse> {
    const pageStr = customId.split(':')[2];
    if (pageStr === 'noop') return { type: ResponseType.DEFERRED_UPDATE_MESSAGE };
    const page = Math.max(1, parseInt(pageStr, 10) || 1);
    const [{ registry }, { buildHelpPageResponse }] = await Promise.all([
        import('@/lib/commands'),
        import('@/lib/commands/util/helpEmbed'),
    ]);
    return update(buildHelpPageResponse(registry.list(), page));
}

async function handleHoroscope(customId: string, body: Interaction): Promise<InteractionResponse> {
    const [, period, zodiacKey] = customId.split(':');
    const userId = interactionUserId(body);
    if (!userId || !zodiacKey) return ephemeralMessage('This horoscope menu has expired. Run `/horoscope` again.');
    // On a public message, only the person who ran /horoscope may use its buttons.
    const ownerId = body.message?.interaction_metadata?.user?.id;
    if (ownerId && ownerId !== userId) return ephemeralMessage('Run `/horoscope` to see your own horoscope.');
    const { handleHoroscopeButton, isHoroscopePeriod } = await import('@/lib/discord/horoscopeButtonHandler');
    if (!isHoroscopePeriod(period)) return ephemeralMessage('Unknown horoscope period.');
    const result = await handleHoroscopeButton({ userId, period, zodiacKey });
    // Cooldown notices go to the clicker only; readings update the menu in place.
    if (!result.components) return { type: ResponseType.CHANNEL_MESSAGE, data: replyToInteractionData({ ...result, ephemeral: true }) };
    return update(result);
}

function configPatch(key: string, body: Interaction, cfg: GuildConfigRow | null): Partial<GuildConfigRow> | null {
    const first = body.data?.values?.[0] ?? null;
    switch (key) {
        case 'admin_role': return { adminRoleId: first };
        case 'birthday_role': return { birthdayRoleId: first };
        case 'birthday_channel': return { birthdayChannel: first };
        case 'changeable_toggle': return { changeable: !cfg?.changeable };
        case 'message_reset': return { birthdayMessage: null };
        default: return null;
    }
}

function messageModal(current: string): InteractionResponse {
    return {
        type: ResponseType.MODAL,
        data: {
            custom_id: 'config:message_modal',
            title: 'Edit Birthday Message',
            components: [{
                type: 1,
                components: [{
                    type: 4, // Text input
                    custom_id: 'message_template',
                    label: 'Message Template',
                    style: 2, // paragraph
                    min_length: 1,
                    max_length: 500,
                    required: true,
                    value: current,
                    placeholder: 'Use {user} for mentions and {@} for birthday role',
                }],
            }],
        },
    };
}

async function handleConfig(customId: string, body: Interaction, guildId: string): Promise<InteractionResponse> {
    const key = customId.split(':')[1];
    const cfg = await getGuildConfig(guildId);
    const authorized = hasAdminPermission(body.member?.permissions) || hasRole(body.member?.roles ?? [], cfg?.adminRoleId);
    if (!authorized) {
        const embed = errorEmbedFromError(new Error('Unauthorized'), { title: 'Access Denied' });
        return { type: ResponseType.CHANNEL_MESSAGE, data: { embeds: [embed], flags: EPHEMERAL } };
    }
    const { buildConfigMenuResponse, buildConfigSummary } = await import('@/lib/discord/components/config');

    if (key === 'confirm') {
        return update({ content: '✅ Settings confirmed.', embeds: [buildConfigSummary(cfg)], components: [] });
    }
    if (key === 'message_edit') {
        return messageModal(cfg?.birthdayMessage || DEFAULT_BIRTHDAY_MESSAGE);
    }

    let patch: Partial<GuildConfigRow> | null;
    if (key === 'message_modal' && body.type === InteractionType.MODAL_SUBMIT) {
        const val = body.data?.components?.[0]?.components?.[0]?.value;
        const template = (typeof val === 'string' ? val : '').trim().slice(0, 500);
        patch = { birthdayMessage: template || null };
    } else {
        patch = configPatch(key, body, cfg);
    }
    if (!patch) return ephemeralMessage('Unknown configuration action.');

    const updated = await upsertGuildConfig({ guildId, ...patch });
    logQuietly({ guildId, level: 'INFO', category: 'INTERACTION', summary: `config updated: ${key}`, action: 'update', userId: interactionUserId(body) ?? null, success: true });
    return update(buildConfigMenuResponse(updated));
}

async function routeComponent(body: Interaction): Promise<InteractionResponse> {
    const customId = body.data?.custom_id;
    const guildId = body.guild_id;
    if (!customId) return ephemeralMessage('Bad interaction');
    if (customId.startsWith('help:page:')) return handleHelpPage(customId);
    if (!guildId) return ephemeralMessage('This can only be used in a server.');
    if (customId.startsWith('horoscope:')) return handleHoroscope(customId, body);
    if (customId.startsWith('config:')) return handleConfig(customId, body, guildId);
    // Old birthday picker menus from before /birthday set took options
    if (customId.startsWith('bday')) return ephemeralMessage('This menu has expired. Use `/birthday set` instead.');
    return ephemeralMessage('This button is no longer supported.');
}

/** Send a response that finished after we already acknowledged with a deferred update. */
async function deliverLate(body: Interaction, res: InteractionResponse) {
    if (res.type === ResponseType.UPDATE_MESSAGE && res.data) return editOriginal(body, res.data);
    if (res.type === ResponseType.CHANNEL_MESSAGE && res.data) return followup(body, res.data);
    // Deferred-update/pong need nothing further; a modal can't be opened after deferring.
}

export async function handleComponentInteraction(body: Interaction): Promise<InteractionResponse> {
    const work = routeComponent(body);
    work.catch(() => { /* handled below; avoids an unhandled rejection if it fails after the budget */ });
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), SYNC_BUDGET_MS));
    const finished = await Promise.race([work, timeout]);
    if (finished) return finished;

    after(async () => {
        try {
            await deliverLate(body, await work);
        } catch (err: any) {
            console.error('[component:late]', body.data?.custom_id, err?.message || err);
            await followup(body, { embeds: [errorEmbedFromError(err, { title: 'Interaction Error' })], flags: EPHEMERAL }).catch(() => { });
        }
    });
    return { type: ResponseType.DEFERRED_UPDATE_MESSAGE };
}
