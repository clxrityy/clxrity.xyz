import type { Command } from 'commander';

import { loadConfig } from '../config.js';
import { decodeEmbedMetadata } from '../embeds.js';
import { UsageError } from '../errors.js';
import { kindFromKey } from '../media-types.js';
import { buildShareUrl } from '../names.js';
import { R2Storage, type ListedObject } from '../storage.js';

export interface ListCommandOptions {
    readonly limit?: number;
    readonly prefix?: string;
    readonly all?: boolean;
    readonly json?: boolean;
}

export async function runListCommand(command: Command, options: ListCommandOptions): Promise<void> {
    if (options.all && options.limit !== undefined) {
        throw new UsageError('Use either --all or --limit, not both.');
    }

    if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit <= 0)) {
        throw new UsageError('--limit must be a positive integer.');
    }

    const config = await loadConfig({ configPath: command.optsWithGlobals<{ config?: string }>().config });
    const storage = new R2Storage(config);
    try {
        const allObjects = await storage.listObjects(options.prefix);
        const limit = options.all ? allObjects.length : (options.limit ?? 20);
        const selected = allObjects.slice(0, limit);
        const kinds = await resolveKinds(storage, selected);

        if (options.json) {
            process.stdout.write(
                `${JSON.stringify(
                    selected.map((item) => ({
                        id: item.key,
                        key: item.key,
                        kind: kinds.get(item.key),
                        url: item.url,
                        shareUrl: buildShareUrl(config.publicBaseUrl, item.key),
                        size: item.size,
                        uploadedAt: item.lastModified.toISOString(),
                    })),
                    null,
                    2,
                )}\n`,
            );
            return;
        }

        if (selected.length === 0) {
            process.stdout.write('No uploaded media found.\n');
            return;
        }

        const formatter = new Intl.DateTimeFormat(undefined, {
            dateStyle: 'medium',
            timeStyle: 'medium',
        });
        const timeZone = formatter.resolvedOptions().timeZone ?? 'local time';

        process.stdout.write(`Showing ${selected.length} upload(s) (${timeZone})\n\n`);

        for (const item of selected) {
            process.stdout.write(`${item.key}\n`);
            process.stdout.write(`  kind: ${kinds.get(item.key)}\n`);
            process.stdout.write(`  uploaded: ${formatter.format(item.lastModified)}\n`);
            process.stdout.write(`  size: ${formatBytes(item.size)}\n`);
            process.stdout.write(`  share: ${buildShareUrl(config.publicBaseUrl, item.key)}\n`);
            process.stdout.write(`  raw: ${item.url}\n\n`);
        }
    } finally {
        storage.destroy();
    }
}

const KIND_LOOKUP_CONCURRENCY = 8;

// Listing carries no metadata, and audio shares the .mp4 key with video, so HEAD each shown .mp4.
async function resolveKinds(storage: R2Storage, items: readonly ListedObject[]): Promise<Map<string, string>> {
    const kinds = new Map<string, string>();
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const item = items[next++]!;
            kinds.set(item.key, await lookupKind(storage, item));
        }
    };
    await Promise.all(Array.from({ length: Math.min(KIND_LOOKUP_CONCURRENCY, items.length) }, worker));
    return kinds;
}

async function lookupKind(storage: R2Storage, item: ListedObject): Promise<string> {
    const fallback = kindFromKey(item.key);
    if (fallback !== 'video') return fallback;
    try {
        const object = await storage.getObject(item.key);
        return decodeEmbedMetadata(object?.customMetadata)?.kind ?? fallback;
    } catch {
        // A lookup failure must not break listing.
        return fallback;
    }
}

function formatBytes(value: number): string {
    if (value < 1024) {
        return `${value} B`;
    }

    if (value < 1024 * 1024) {
        return `${(value / 1024).toFixed(1)} KiB`;
    }

    return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}
