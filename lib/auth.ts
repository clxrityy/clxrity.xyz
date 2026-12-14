import NextAuth, { type DefaultSession } from "next-auth";
import Discord from "next-auth/providers/discord";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db/prisma";

declare module "next-auth" {
    interface Session extends DefaultSession {
        user: DefaultSession["user"] & { id: string };
    }
}

function sanitizeAuthEnv() {
    const keys = ["AUTH_URL", "NEXTAUTH_URL"] as const;
    for (const key of keys) {
        const val = process.env[key];
        if (!val) continue;
        let urlStr = val;
        if (!/^https?:\/\//i.test(urlStr)) urlStr = `https://${urlStr}`;
        try {
            const u = new URL(urlStr);
            // Force origin only; drop any path like /api/auth/callback/*
            const origin = u.origin;
            process.env[key] = origin;
        } catch {
            // If invalid, unset to allow Auth.js to infer from request when trustHost is true
            delete process.env[key];
        }
    }
}

sanitizeAuthEnv();

export const { auth, signIn, signOut, handlers } = NextAuth({
    adapter: PrismaAdapter(prisma),
    providers: [
        Discord({
            clientId: process.env.DISCORD_CLIENT_ID!,
            clientSecret: process.env.DISCORD_CLIENT_SECRET!,
            // Discord now sends `iss` on the OAuth callback (RFC 9207). Without a matching
            // issuer Auth.js compares it to its "https://authjs.dev" fallback and rejects it.
            issuer: "https://discord.com",
            // Request guilds scope to list user guilds on dashboard
            // Force consent to add scopes to existing grant, and request refresh if supported
            authorization: "https://discord.com/oauth2/authorize?scope=identify%20guilds&prompt=consent",
        }),
    ],
    session: { strategy: "database" },
    callbacks: {
        session({ session, user }) {
            if (session.user) (session.user).id = user.id;
            return session;
        },
    },
    debug: process.env.NODE_ENV === "development",
    // Behind the Cloudflare Tunnel the forwarded host is trusted; AUTH_URL (origin only) pins the public URL.
    // We sanitize AUTH_URL/NEXTAUTH_URL to origin-only above to avoid path mismatches.
    trustHost: true,
    secret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
});
