import { randomBytes, createCipheriv } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';

export type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
export type LogCategory =
	| 'COMMAND'
	| 'INTERACTION'
	| 'CRON'
	| 'DISCORD_API'
	| 'DATABASE'
	| 'AUTH'
	| 'SYSTEM';

function getLogKey(): { key: Buffer; keyId: string } {
	const base64 = process.env.LOG_ENCRYPTION_KEY || '';
	const keyId = process.env.LOG_ENCRYPTION_KEY_ID || 'default';
	if (!base64) throw new Error('LOG_ENCRYPTION_KEY missing');
	let key: Buffer;
	try {
		key = Buffer.from(base64, 'base64');
	} catch {
		throw new Error('LOG_ENCRYPTION_KEY must be base64-encoded');
	}
	if (key.length !== 32) throw new Error('LOG_ENCRYPTION_KEY must decode to 32 bytes (AES-256)');
	return { key, keyId };
}

// AES-256-GCM: returns iv(12) || ciphertext || authTag(16)
function encryptAes256Gcm(plaintext: string, key: Buffer): Buffer {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', key, iv);
	const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([iv, enc, tag]);
}

export type GuildLogInput = {
	guildId: string;
	level: LogLevel;
	category: LogCategory;
	summary?: string | null;
	command?: string | null;
	action?: string | null;
	userId?: string | null;
	success?: boolean | null;
	latencyMs?: number | null;
	message?: string | null; // sensitive -> encrypted
	details?: string | object | null; // sensitive -> encrypted (object will be JSON.stringified)
};

export async function writeGuildLog(input: GuildLogInput) {
	const { guildId, level, category, summary, command, action, userId, success, latencyMs } = input;
	let messageCiphertext: Uint8Array<ArrayBuffer> | null = null;
	let detailsCiphertext: Uint8Array<ArrayBuffer> | null = null;
	let keyId: string | null = null;

	// The key is only required when there is something sensitive to encrypt.
	// Without a key, sensitive fields are dropped rather than stored in plaintext.
	const hasSensitive = input.message != null || input.details != null;
	const logKey = hasSensitive ? tryGetLogKey() : null;
	if (logKey) {
		keyId = logKey.keyId;
		if (input.message != null) {
			// Explicitly typed to ArrayBuffer to satisfy Prisma's Uint8Array<ArrayBuffer> constraint
			messageCiphertext = Uint8Array.from(encryptAes256Gcm(input.message, logKey.key)) as Uint8Array<ArrayBuffer>;
		}
		if (input.details != null) {
			const text = typeof input.details === 'string' ? input.details : JSON.stringify(input.details);
			detailsCiphertext = Uint8Array.from(encryptAes256Gcm(text, logKey.key)) as Uint8Array<ArrayBuffer>;
		}
	}

	return prisma.guildLog.create({
		data: {
			guildId,
			level,
			category,
			summary: summary ?? null,
			command: command ?? null,
			action: action ?? null,
			userId: userId ?? null,
			success: success ?? null,
			latencyMs: latencyMs ?? null,
			messageCiphertext,
			detailsCiphertext,
			keyId,
			encVer: 1,
		}
	});
}

// Fire-and-forget variant: logging must never break a command.
export function logQuietly(input: GuildLogInput): void {
	writeGuildLog(input).catch((err) => console.warn('[logs] write failed', err?.message || err));
}

let warnedMissingKey = false;
function tryGetLogKey(): { key: Buffer; keyId: string } | null {
	try {
		return getLogKey();
	} catch (err: any) {
		if (!warnedMissingKey) {
			warnedMissingKey = true;
			console.warn('[logs] sensitive log fields dropped:', err?.message || err);
		}
		return null;
	}
}
