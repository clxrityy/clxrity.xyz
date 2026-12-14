// Slash command interactions: resolve, dispatch, and reply inline or deferred.
import { after } from 'next/server';
import { registry } from '@/lib/commands';
import {
    dispatch,
    replyToInteractionData,
    CommandNotFoundError,
    CommandUnauthorizedError,
    CommandValidationError,
    type CommandContext,
    type CommandReply,
} from '@/lib/commands/util/types';
import { errorEmbedFromError } from '@/lib/discord/embed/embed';
import { logQuietly } from '@/lib/db/queries/logs';
import { editOriginal } from './respond';
import { EPHEMERAL, ResponseType, interactionUserId, type Interaction, type InteractionResponse } from './types';

const SUB_COMMAND = 1;

export function buildCommandContext(req: Request, body: Interaction): CommandContext {
    return {
        req,
        headers: req.headers,
        ip: req.headers.get('x-forwarded-for'),
        now: () => new Date(),
        discord: {
            applicationId: body.application_id,
            guildId: body.guild_id ?? null,
            channelId: body.channel_id ?? null,
            userId: interactionUserId(body) ?? null,
            memberRoleIds: Array.isArray(body.member?.roles) ? body.member.roles : [],
            signatureTimestamp: req.headers.get('x-signature-timestamp') || undefined,
            permissions: body.member?.permissions,
            resolvedUsers: body.data?.resolved?.users,
        },
    };
}

/** `/birthday set month:1 day:2` → name "birthday set", args { month: 1, day: 2 }. */
export function resolveCommand(body: Interaction): { name: string; args: Record<string, unknown> } {
    const baseName = body.data?.name ?? '';
    let options = body.data?.options ?? [];
    let name = baseName;
    if (options.length === 1 && options[0].type === SUB_COMMAND) {
        name = `${baseName} ${options[0].name}`;
        options = options[0].options ?? [];
    }
    return { name, args: Object.fromEntries(options.map((o) => [o.name, o.value])) };
}

/** User-facing reply for a failed command. Unexpected errors are logged with details. */
function errorReply(err: unknown): CommandReply {
    if (err instanceof CommandUnauthorizedError) {
        return { content: "You don't have permission to use this command.", ephemeral: true };
    }
    if (err instanceof CommandValidationError) {
        const msg = err.issues.map((i) => `• ${i.path.join('.') || 'input'}: ${i.message}`).join('\n');
        return { content: `Invalid options:\n${msg}`.slice(0, 2000), ephemeral: true };
    }
    if (err instanceof CommandNotFoundError) {
        return { content: 'This command is no longer available.', ephemeral: true };
    }
    return { embeds: [errorEmbedFromError(err, { title: 'Command Error' })], ephemeral: true };
}

function isExpectedError(err: unknown) {
    return err instanceof CommandUnauthorizedError || err instanceof CommandValidationError || err instanceof CommandNotFoundError;
}

export async function handleCommandInteraction(req: Request, body: Interaction): Promise<InteractionResponse> {
    const { name, args } = resolveCommand(body);
    const ctx = buildCommandContext(req, body);
    const def = registry.get(name);
    const log = (success: boolean, action: string, t0: number, err?: unknown) => logQuietly({
        guildId: ctx.discord?.guildId || 'dm',
        level: success ? 'INFO' : (isExpectedError(err) ? 'WARN' : 'ERROR'),
        category: 'COMMAND',
        summary: success ? `/${name} executed` : `/${name} failed`,
        command: name,
        action,
        userId: ctx.discord?.userId || null,
        success,
        latencyMs: Date.now() - t0,
        details: err ? { name: (err as any)?.name || 'Error', message: (err as any)?.message || String(err) } : null,
    });

    let shouldDefer = false;
    let deferEphemeral = true;
    if (def?.defer) {
        try {
            shouldDefer = typeof def.defer === 'function' ? await def.defer({ ctx, args: args as any }) : !!def.defer;
            deferEphemeral = typeof def.deferEphemeral === 'function'
                ? def.deferEphemeral({ ctx, args: args as any })
                : def.deferEphemeral ?? true;
        } catch (e) {
            console.error('[defer:decision:error]', (e as any)?.message || e);
        }
    }

    const t0 = Date.now();
    if (!shouldDefer) {
        try {
            const result = await dispatch<CommandReply>(registry, ctx, name, args);
            log(true, 'immediate', t0);
            return { type: ResponseType.CHANNEL_MESSAGE, data: replyToInteractionData(result ?? '✅ Command executed.') };
        } catch (err) {
            if (!isExpectedError(err)) console.error('[command:error]', name, (err as any)?.message || err);
            log(false, 'immediate', t0, err);
            return { type: ResponseType.CHANNEL_MESSAGE, data: replyToInteractionData(errorReply(err)) };
        }
    }

    // Deferred: acknowledge now, run after the response is sent, then edit the "thinking…" message.
    after(async () => {
        let data: Record<string, any>;
        try {
            const result = await dispatch<CommandReply>(registry, ctx, name, args);
            data = replyToInteractionData(result ?? '✅ Done');
            log(true, 'deferred', t0);
        } catch (err) {
            if (!isExpectedError(err)) console.error('[command:error]', name, (err as any)?.message || err);
            data = replyToInteractionData(errorReply(err));
            log(false, 'deferred', t0, err);
        }
        await editOriginal(body, data).catch((e) => console.error('[command:edit-original]', name, e?.message || e));
    });
    return { type: ResponseType.DEFERRED_CHANNEL_MESSAGE, data: deferEphemeral ? { flags: EPHEMERAL } : undefined };
}
