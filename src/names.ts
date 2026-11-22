import { randomInt } from 'node:crypto';

import { UsageError } from './errors.js';
import {
    AUDIO_INPUT_EXTENSIONS, IMAGE_INPUT_EXTENSIONS, VIDEO_INPUT_EXTENSIONS,
    isFileExtension, isMediaKey, isPosterKey, type MediaKind,
} from './media-types.js';

export const OUTPUT_EXTENSIONS = ['jpg', 'png', 'gif'] as const;
export type OutputExtension = (typeof OUTPUT_EXTENSIONS)[number];

export const MIME_TYPES: Record<OutputExtension, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
};

const RANDOM_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SAFE_STEM_PATTERN = /^[A-Za-z0-9_-]+$/;
const INPUT_EXTENSIONS: ReadonlySet<string> = new Set([
    ...IMAGE_INPUT_EXTENSIONS, ...VIDEO_INPUT_EXTENSIONS, ...AUDIO_INPUT_EXTENSIONS, 'bmp', 'ico', 'psd', 'raw',
]);

export function normalizeOutputExtension(value: string): OutputExtension {
    const lower = value.toLowerCase();
    if (lower === 'jpeg' || lower === 'jpg') {
        return 'jpg';
    }

    if (lower === 'png' || lower === 'gif') {
        return lower;
    }

    throw new UsageError(`Unsupported output extension \"${value}\".`);
}

export function createRandomId(length = 8): string {
    let output = '';
    for (let index = 0; index < length; index += 1) {
        output += RANDOM_ALPHABET[randomInt(RANDOM_ALPHABET.length)];
    }
    return output;
}

export function createGeneratedKey(extension: string): string {
    return `${createRandomId()}.${extension}`;
}

export function normalizeRequestedName(requestedName: string, outputExtension: string, kind: MediaKind = 'image'): string {
    const { stem, extension } = parseRequestedName(requestedName);
    if (extension !== undefined) {
        const lower = extension.toLowerCase();
        // Media names may carry any recognized input extension (it is replaced by the
        // converted output's); a raw file keeps its extension, so it must match.
        const allowed = kind === 'file' ? lower === outputExtension : INPUT_EXTENSIONS.has(lower);
        if (!allowed) {
            throw new UsageError(kind === 'file'
                ? `A custom filename for this file must end in .${outputExtension}, or have no extension.`
                : 'A custom filename must have a recognized image/video/audio extension, or no extension.');
        }
    }
    return `${stem}.${outputExtension}`;
}

/** Syntax checks only; the final extension rule depends on how the upload is processed. */
export function parseRequestedName(requestedName: string): { readonly stem: string; readonly extension?: string } {
    if (requestedName.trim() !== requestedName || requestedName.length === 0) {
        throw new UsageError('Media names cannot be empty or padded with whitespace.');
    }

    if (requestedName.length > 120) {
        throw new UsageError('Media names must be 120 characters or fewer.');
    }

    if (/[\\/\s%?#:&]/.test(requestedName)) {
        throw new UsageError('Media names may only contain letters, numbers, underscores, hyphens, and an optional extension.');
    }

    const lastDot = requestedName.lastIndexOf('.');
    const stem = lastDot === -1 ? requestedName : requestedName.slice(0, lastDot);
    const extension = lastDot === -1 ? undefined : requestedName.slice(lastDot + 1);

    if (!SAFE_STEM_PATTERN.test(stem)) {
        throw new UsageError('Media names may only contain letters, numbers, underscores, and hyphens.');
    }

    if (extension !== undefined && !/^[A-Za-z0-9]{1,12}$/.test(extension)) {
        throw new UsageError('A custom filename extension may only contain 1-12 letters or digits.');
    }

    return extension === undefined ? { stem } : { stem, extension };
}

export function normalizeExistingKey(key: string): string {
    const lastDot = key.lastIndexOf('.');
    if (lastDot <= 0 || lastDot === key.length - 1) {
        throw new UsageError('Media identifiers must include a filename extension such as .jpg, .png, .gif, .mp4, or .txt.');
    }

    const stem = key.slice(0, lastDot);
    const extension = key.slice(lastDot + 1);

    if (!SAFE_STEM_PATTERN.test(stem)) {
        throw new UsageError('Media identifiers may only contain letters, numbers, underscores, and hyphens.');
    }

    const lower = extension.toLowerCase();
    if (lower === 'mp4' || lower === 'jpeg' || lower === 'jpg' || lower === 'png' || lower === 'gif') {
        return `${stem}.${lower === 'mp4' ? 'mp4' : normalizeOutputExtension(lower)}`;
    }
    if (!isFileExtension(lower)) {
        throw new UsageError(`Unsupported extension "${extension}". Converted uploads are stored as .jpg, .png, .gif, or .mp4.`);
    }
    return `${stem}.${lower}`;
}

export function buildPublicUrl(baseUrl: string, key: string): string {
    const path = isPosterKey(key) ? key.split('/').map(encodeURIComponent).join('/') : encodeURIComponent(key);
    return new URL(path, `${baseUrl.replace(/\/$/, '')}/`).toString();
}

export function buildShareUrl(baseUrl: string, key: string): string {
    return new URL(`s/${encodeURIComponent(key)}`, `${baseUrl.replace(/\/$/, '')}/`).toString();
}

export function isImageKey(key: string): boolean {
    return /^[A-Za-z0-9_-]+\.(jpg|png|gif)$/.test(key);
}

export function validateIdentifier(identifier: string): void {
    if (identifier.includes('.')) {
        normalizeExistingKey(identifier);
    } else if (!SAFE_STEM_PATTERN.test(identifier)) {
        throw new UsageError('Media IDs may only contain letters, numbers, underscores, and hyphens.');
    }
}

export function resolveIdentifierFromKeys(identifier: string, keys: string[]): string[] {
    if (identifier.includes('.')) {
        const normalized = normalizeExistingKey(identifier);
        return keys.filter((key) => key === normalized);
    }

    if (!SAFE_STEM_PATTERN.test(identifier)) {
        throw new UsageError('Media IDs may only contain letters, numbers, underscores, and hyphens.');
    }

    return keys.filter((key) => key.startsWith(`${identifier}.`) && !key.slice(identifier.length + 1).includes('.') && isMediaKey(key));
}
