import { z } from 'zod';

// Schema helpers that carry Discord-specific option metadata through z.toJSONSchema().
// The manifest builder (lib/commands/manifest.ts) reads `discordType` to pick the option type.

/** A Discord USER option. Discord sends the selected user's ID as a string. */
export function discordUser() {
    return z.string().regex(/^\d{17,20}$/, 'Invalid user').meta({ discordType: 'user' });
}
