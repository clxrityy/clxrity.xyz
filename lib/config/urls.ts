// Centralized external URLs. NEXT_PUBLIC_* values are inlined at build time; the defaults
// are the production URLs because container builds (topnetio, from git) take no build args.
export const INVITE_URL = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL || "https://discord.com/oauth2/authorize?client_id=1211045842362966077&permissions=268438528&scope=bot%20applications.commands";
export const GITHUB_URL = process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/clxrityy/clxrity.xyz/tree/hbd";
export const DISCORD_SERVER_URL = process.env.NEXT_PUBLIC_DISCORD_SERVER_URL || "https://discord.gg/n65AVpTFNf";
// Optional external dashboard override; fall back to internal route
export const DASHBOARD_URL = process.env.NEXT_PUBLIC_DASHBOARD_URL || "/dashboard";

export function isExternalUrl(url: string) {
    return /^https?:\/\//i.test(url);
}
