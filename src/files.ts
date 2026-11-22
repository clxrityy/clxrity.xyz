import { chmod, copyFile, constants, mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { CliError, UsageError } from './errors.js';
import { DEFAULT_FILE_LIMITS, isFileExtension, type FileLimits, type ProcessedMedia } from './media-types.js';
import { resolveInputPath } from './videos.js';

export const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8';
const SNIFF_BYTES = 64 * 1024;

// Types the browser renders natively, served inline. Anything that could execute
// script on this origin (HTML, SVG, XML, JS) is never listed: if it is text it
// is served as text/plain, otherwise it downloads.
const INLINE_TYPES: Readonly<Record<string, string>> = {
    pdf: 'application/pdf',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    apng: 'image/apng',
    webm: 'video/webm',
    ogv: 'video/ogg',
    m4v: 'video/mp4',
    aac: 'audio/aac',
    weba: 'audio/webm',
};

// Known binary formats: skip text sniffing and download with an accurate type.
const DOWNLOAD_TYPES: Readonly<Record<string, string>> = {
    zip: 'application/zip',
    gz: 'application/gzip',
    tgz: 'application/gzip',
    bz2: 'application/x-bzip2',
    xz: 'application/x-xz',
    zst: 'application/zstd',
    tar: 'application/x-tar',
    '7z': 'application/x-7z-compressed',
    rar: 'application/vnd.rar',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    epub: 'application/epub+zip',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    wasm: 'application/wasm',
};

export interface FileOptions {
    /** Lowercase extension requested through the custom name; overrides the source's. */
    readonly extension?: string;
}

export async function processFile(input: string, limits: FileLimits = DEFAULT_FILE_LIMITS, options: FileOptions = {}): Promise<ProcessedMedia> {
    const inputPath = await resolveInputPath(input);
    const warnings: string[] = [];
    const extension = pickExtension(inputPath, options.extension, warnings);

    const inputStat = await stat(inputPath);
    if (!inputStat.isFile()) throw new UsageError(`Input path is not a file: ${input}`);
    if (inputStat.size > limits.maxBytes) {
        throw new UsageError(`Input exceeds the file-size limit (${limits.maxBytes} bytes; default 100 MiB).`);
    }

    const directory = await mkdtemp(join(tmpdir(), 'clxrity-file-'));
    try {
        if (process.platform !== 'win32') await chmod(directory, 0o700);
        // Upload a private snapshot so the sniffed bytes are exactly the uploaded bytes.
        const outputPath = join(directory, 'file');
        await copyFile(inputPath, outputPath, constants.COPYFILE_EXCL);
        if (process.platform !== 'win32') await chmod(outputPath, 0o600);
        const { size } = await stat(outputPath);
        if (size > limits.maxBytes) {
            throw new UsageError(`Input exceeds the file-size limit (${limits.maxBytes} bytes; default 100 MiB).`);
        }

        const type = describeFile(extension, await readHead(outputPath, SNIFF_BYTES));
        if (!type.text) {
            warnings.push('Files other than plain text are uploaded byte-for-byte: embedded metadata (document author, EXIF, archive paths, etc.) is NOT removed.');
        }

        return {
            kind: 'file',
            inputPath,
            outputPath,
            extension: type.extension,
            contentType: type.contentType,
            contentDisposition: type.inline ? 'inline' : 'attachment',
            size,
            warnings,
            cleanup: () => rm(directory, { recursive: true, force: true }),
        };
    } catch (error) {
        await rm(directory, { recursive: true, force: true });
        if (error instanceof CliError) throw error;
        throw new UsageError(`Cannot read the input file: ${input}`);
    }
}

function pickExtension(inputPath: string, requested: string | undefined, warnings: string[]): string | undefined {
    if (requested !== undefined) {
        if (!isFileExtension(requested)) {
            throw new UsageError(`.${requested} is reserved for converted image/video/audio uploads (or is not 1-12 letters/digits); choose another extension for a raw file.`);
        }
        return requested;
    }
    const name = basename(inputPath);
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return undefined;
    const extension = name.slice(dot + 1).toLowerCase();
    if (isFileExtension(extension)) return extension;
    warnings.push(`The extension ".${name.slice(dot + 1)}" cannot be used in a public filename; it was replaced based on the file's contents.`);
    return undefined;
}

export interface FileType {
    readonly extension: string;
    readonly contentType: string;
    readonly inline: boolean;
    readonly text: boolean;
}

export function describeFile(extension: string | undefined, head: Uint8Array): FileType {
    if (extension !== undefined) {
        const inline = INLINE_TYPES[extension];
        if (inline) return { extension, contentType: inline, inline: true, text: false };
        const download = DOWNLOAD_TYPES[extension];
        if (download) return { extension, contentType: download, inline: false, text: false };
    }
    if (isProbablyText(head)) {
        return { extension: extension ?? 'txt', contentType: TEXT_CONTENT_TYPE, inline: true, text: true };
    }
    return { extension: extension ?? 'bin', contentType: 'application/octet-stream', inline: false, text: false };
}

/** UTF-8 without NULs and with almost no stray control characters (tabs, newlines and ANSI escapes are fine). */
export function isProbablyText(head: Uint8Array): boolean {
    if (head.includes(0)) return false;
    try {
        // `stream` tolerates a multi-byte character split at the sniff boundary.
        new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    } catch {
        return false;
    }
    let controls = 0;
    for (const byte of head) {
        if (byte < 0x20 && ![0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b].includes(byte)) controls += 1;
    }
    return controls <= head.length / 100;
}

export async function readHead(path: string, length: number): Promise<Uint8Array> {
    const handle = await open(path, 'r');
    try {
        const buffer = new Uint8Array(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        return buffer.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

/** Magic bytes for formats the image pipeline accepts, so extensionless images keep being converted. */
export function looksLikeImage(head: Uint8Array): boolean {
    const ascii = (start: number, end: number) => String.fromCharCode(...head.subarray(start, end));
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
    if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return true;
    if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return true;
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return true;
    if (ascii(0, 4) === 'II*\0' || ascii(0, 4) === 'MM\0*') return true;
    return ascii(4, 8) === 'ftyp' && ['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'mif1', 'msf1'].includes(ascii(8, 12));
}
