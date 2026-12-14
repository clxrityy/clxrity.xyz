import { after } from 'next/server';
import { buildPingEmbed } from '@/lib/commands/util/pingUtil';
import { errorEmbedFromError } from '@/lib/discord/embed/embed';
import { verifyDiscordRequest } from '@/lib/discord/interactions/verify';
import { handleCommandInteraction } from '@/lib/discord/interactions/commands';
import { handleComponentInteraction } from '@/lib/discord/interactions/components';
import { EPHEMERAL, InteractionType, ResponseType, interactionUserId, type Interaction } from '@/lib/discord/interactions/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Discord HTTP interactions endpoint (set as "Interactions Endpoint URL" in the Developer Portal).
export async function POST(req: Request) {
    const bodyText = await verifyDiscordRequest(req);
    if (!bodyText) return new Response('Bad request signature', { status: 401 });

    let body: Interaction;
    try {
        body = JSON.parse(bodyText);
    } catch {
        return new Response('Invalid JSON', { status: 400 });
    }

    if (body.type === InteractionType.PING) return Response.json({ type: ResponseType.PONG });

    // Record the user's guild membership in the background; never delays the reply.
    const userId = interactionUserId(body);
    if (userId && body.guild_id) {
        const guildId = body.guild_id;
        after(async () => {
            const { upsertUserGuildFromInteraction } = await import('@/lib/db/queries/userGuilds');
            await upsertUserGuildFromInteraction(userId, guildId, body.member?.permissions).catch((e) =>
                console.warn('[userGuild:upsert]', e?.message || e));
        });
    }

    try {
        if (body.type === InteractionType.APPLICATION_COMMAND) {
            // Fast path: /ping measures latency from Discord's signature timestamp
            if (body.data?.name === 'ping') {
                const embed = buildPingEmbed({ signatureTimestamp: req.headers.get('x-signature-timestamp'), nowMs: Date.now() });
                return Response.json({ type: ResponseType.CHANNEL_MESSAGE, data: { embeds: [embed], flags: EPHEMERAL } });
            }
            return Response.json(await handleCommandInteraction(req, body));
        }
        if (body.type === InteractionType.MESSAGE_COMPONENT || body.type === InteractionType.MODAL_SUBMIT) {
            return Response.json(await handleComponentInteraction(body));
        }
        return Response.json({ type: ResponseType.CHANNEL_MESSAGE, data: { content: 'Unsupported interaction.', flags: EPHEMERAL } });
    } catch (err: any) {
        console.error('[interactions:error]', err?.message || err);
        const embed = errorEmbedFromError(err, { title: 'Interaction Error' });
        return Response.json({ type: ResponseType.CHANNEL_MESSAGE, data: { embeds: [embed], flags: EPHEMERAL } });
    }
}
