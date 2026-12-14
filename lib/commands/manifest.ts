// Build Discord application command payloads from the typed command registry.
// Uses z.toJSONSchema() so no zod internals are touched.
import { z } from 'zod';
import type { RegisteredCommand } from './util/types';

export const OptionType = {
    SUB_COMMAND: 1,
    SUB_COMMAND_GROUP: 2,
    STRING: 3,
    INTEGER: 4,
    BOOLEAN: 5,
    USER: 6,
    CHANNEL: 7,
    ROLE: 8,
    MENTIONABLE: 9,
    NUMBER: 10,
    ATTACHMENT: 11,
} as const;

/** Interaction contexts: 0 = guild, 1 = bot DM, 2 = private channel. */
const GUILD_ONLY = [0];
const ANYWHERE = [0, 1];

export type DiscordOption = {
    type: number;
    name: string;
    description: string;
    required?: boolean;
    choices?: Array<{ name: string; value: string | number }>;
    min_value?: number;
    max_value?: number;
    min_length?: number;
    max_length?: number;
    options?: DiscordOption[];
};

export type DiscordCommand = {
    name: string;
    description: string;
    type: 1; // CHAT_INPUT
    options?: DiscordOption[];
    contexts: number[];
    integration_types: number[];
    default_member_permissions?: string | null;
};

type JsonSchema = {
    type?: string;
    description?: string;
    enum?: Array<string | number>;
    minimum?: number;
    maximum?: number;
    minLength?: number;
    maxLength?: number;
    discordType?: string;
    properties?: Record<string, JsonSchema>;
    required?: string[];
};

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function clampDescription(text: string | undefined, fallback: string): string {
    return (text?.trim() || fallback).slice(0, 100);
}

export function schemaToJson(schema: z.ZodType | undefined): JsonSchema | null {
    if (!schema) return null;
    try {
        return z.toJSONSchema(schema, { unrepresentable: 'any' }) as JsonSchema;
    } catch {
        return null;
    }
}

function optionFromJson(name: string, prop: JsonSchema, required: boolean): DiscordOption {
    const description = clampDescription(prop.description, name);
    if (prop.discordType === 'user') return { type: OptionType.USER, name, description, required };
    if (prop.type === 'boolean') return { type: OptionType.BOOLEAN, name, description, required };
    if (prop.type === 'integer' || prop.type === 'number') {
        const opt: DiscordOption = { type: prop.type === 'integer' ? OptionType.INTEGER : OptionType.NUMBER, name, description, required };
        if (typeof prop.minimum === 'number' && Math.abs(prop.minimum) < MAX_SAFE) opt.min_value = prop.minimum;
        if (typeof prop.maximum === 'number' && Math.abs(prop.maximum) < MAX_SAFE) opt.max_value = prop.maximum;
        return opt;
    }
    const opt: DiscordOption = { type: OptionType.STRING, name, description, required };
    if (Array.isArray(prop.enum)) {
        opt.choices = prop.enum.slice(0, 25).map((v) => ({ name: String(v).slice(0, 100), value: v }));
    }
    if (typeof prop.minLength === 'number') opt.min_length = Math.max(0, Math.min(6000, prop.minLength));
    if (typeof prop.maxLength === 'number') opt.max_length = Math.max(1, Math.min(6000, prop.maxLength));
    return opt;
}

/** Discord options for a command's argument schema (required options first, as Discord requires). */
export function schemaToOptions(schema: z.ZodType | undefined): DiscordOption[] | undefined {
    const json = schemaToJson(schema);
    if (!json?.properties) return undefined;
    const required = new Set(json.required ?? []);
    const opts = Object.entries(json.properties).map(([key, prop]) => optionFromJson(key, prop, required.has(key)));
    opts.sort((a, b) => Number(!!b.required) - Number(!!a.required));
    return opts.length ? opts : undefined;
}

/** Descriptions for parent commands that only exist as a container for subcommands. */
const PARENT_DESCRIPTIONS: Record<string, string> = {
    birthday: 'Set, view, or count down to birthdays',
};

/** Commands usable outside a server (everything else is guild-only). */
const DM_ALLOWED = new Set(['ping', 'help']);

type Parent = { standalone?: RegisteredCommand; subs: RegisteredCommand[] };

export function buildDiscordCommands(commands: RegisteredCommand[]): DiscordCommand[] {
    const parents = new Map<string, Parent>();
    for (const def of commands) {
        const [root, sub] = def.name.trim().split(/\s+/);
        const entry = parents.get(root) ?? { subs: [] };
        if (sub) entry.subs.push(def);
        else entry.standalone = def;
        parents.set(root, entry);
    }

    const out: DiscordCommand[] = [];
    for (const [name, data] of parents) {
        const base = {
            name,
            type: 1 as const,
            contexts: DM_ALLOWED.has(name) ? ANYWHERE : GUILD_ONLY,
            integration_types: [0], // guild install
        };
        if (data.subs.length) {
            out.push({
                ...base,
                description: clampDescription(PARENT_DESCRIPTIONS[name] ?? data.standalone?.description, `${name} commands`),
                options: data.subs.map((s) => ({
                    type: OptionType.SUB_COMMAND,
                    name: s.name.trim().split(/\s+/)[1],
                    description: clampDescription(s.description, s.name),
                    options: schemaToOptions(s.schema),
                })),
            });
        } else if (data.standalone) {
            const def = data.standalone;
            out.push({
                ...base,
                description: clampDescription(def.description, name),
                options: schemaToOptions(def.schema),
                ...(def.defaultMemberPermissions ? { default_member_permissions: def.defaultMemberPermissions } : {}),
            });
        }
    }

    // `help` gets a choice list of every other command
    const help = out.find((c) => c.name === 'help');
    const helpOpt = help?.options?.find((o) => o.name === 'command' && o.type === OptionType.STRING);
    if (helpOpt) {
        helpOpt.choices = commands
            .map((d) => d.name)
            .filter((n) => n !== 'help')
            .slice(0, 25)
            .map((n) => ({ name: n, value: n }));
    }
    return out;
}
