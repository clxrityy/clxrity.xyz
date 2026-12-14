// Discord interaction and callback type constants (HTTP interactions)
export const InteractionType = {
    PING: 1,
    APPLICATION_COMMAND: 2,
    MESSAGE_COMPONENT: 3,
    AUTOCOMPLETE: 4,
    MODAL_SUBMIT: 5,
} as const;

export const ResponseType = {
    PONG: 1,
    CHANNEL_MESSAGE: 4,
    DEFERRED_CHANNEL_MESSAGE: 5,
    DEFERRED_UPDATE_MESSAGE: 6,
    UPDATE_MESSAGE: 7,
    MODAL: 9,
} as const;

export const EPHEMERAL = 1 << 6;

export type InteractionResponse = { type: number; data?: Record<string, any> };

// The parts of the interaction payload this bot reads (Discord sends much more).
export type Interaction = {
    type: number;
    id: string;
    application_id: string;
    token: string;
    guild_id?: string;
    channel_id?: string;
    member?: { user?: { id: string }; roles?: string[]; permissions?: string };
    user?: { id: string };
    message?: { interaction_metadata?: { user?: { id: string } }; [key: string]: any };
    data?: {
        name?: string;
        custom_id?: string;
        values?: string[];
        options?: Array<{ name: string; type: number; value?: unknown; options?: any[] }>;
        resolved?: { users?: Record<string, any> };
        components?: any[];
    };
};

export function interactionUserId(body: Interaction): string | undefined {
    return body.member?.user?.id ?? body.user?.id;
}

export function ephemeralMessage(content: string): InteractionResponse {
    return { type: ResponseType.CHANNEL_MESSAGE, data: { content, flags: EPHEMERAL } };
}
