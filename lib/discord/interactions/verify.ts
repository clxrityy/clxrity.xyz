import nacl from 'tweetnacl';

function hexToUint8Array(hex: string): Uint8Array | null {
    if (!/^([0-9a-f]{2})+$/i.test(hex)) return null;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
}

/**
 * Verify Discord's Ed25519 request signature over `timestamp + rawBody`.
 * Returns the raw body when valid, otherwise null.
 */
export async function verifyDiscordRequest(req: Request, publicKey = process.env.DISCORD_PUBLIC_KEY): Promise<string | null> {
    const signature = req.headers.get('x-signature-ed25519');
    const timestamp = req.headers.get('x-signature-timestamp');
    if (!signature || !timestamp || !publicKey) {
        console.warn('[interactions:verify] missing', { hasSignature: !!signature, hasTimestamp: !!timestamp, hasPublicKey: !!publicKey });
        return null;
    }
    const body = await req.text();
    const sig = hexToUint8Array(signature);
    const key = hexToUint8Array(publicKey);
    if (!sig || sig.length !== nacl.sign.signatureLength || !key || key.length !== nacl.sign.publicKeyLength) return null;
    const ok = nacl.sign.detached.verify(new TextEncoder().encode(timestamp + body), sig, key);
    return ok ? body : null;
}
