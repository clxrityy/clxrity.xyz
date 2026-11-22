import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UsageError } from '../src/errors.js';
import { describeFile, isProbablyText, looksLikeImage, processFile, TEXT_CONTENT_TYPE } from '../src/files.js';
import { processMedia } from '../src/media.js';
import type { ProcessedMedia } from '../src/media-types.js';

let directory: string;
const processed: ProcessedMedia[] = [];
const encode = (value: string) => new TextEncoder().encode(value);

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'files-test-'));
});

afterEach(async () => {
    await Promise.all(processed.splice(0).map((item) => item.cleanup()));
    await rm(directory, { recursive: true, force: true });
});

async function upload(name: string, contents: string | Uint8Array, options: Parameters<typeof processFile>[2] = {}, maxBytes = 1024 * 1024): Promise<ProcessedMedia> {
    const path = join(directory, name);
    await writeFile(path, contents);
    const result = await processFile(path, { maxBytes }, options);
    processed.push(result);
    return result;
}

describe('text detection', () => {
    it('accepts UTF-8 text, tabs, CRLF and ANSI-colored logs, and a character split at the sniff boundary', () => {
        expect(isProbablyText(encode('hello\tworld\r\n\u001b[31mERROR\u001b[0m 你好\n'))).toBe(true);
        expect(isProbablyText(encode('你').subarray(0, 2))).toBe(true);
        expect(isProbablyText(new Uint8Array())).toBe(true);
    });

    it('rejects NULs, invalid UTF-8, and control-character-heavy data', () => {
        expect(isProbablyText(Uint8Array.of(0x68, 0x00, 0x69))).toBe(false);
        expect(isProbablyText(Uint8Array.of(0xff, 0xfe, 0x41))).toBe(false);
        expect(isProbablyText(Uint8Array.from({ length: 200 }, (_, index) => (index % 10 === 0 ? 0x01 : 0x41)))).toBe(false);
    });

    it('recognizes image magic bytes for extensionless uploads', () => {
        expect(looksLikeImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
        expect(looksLikeImage(encode('\x89PNG\r\n\x1a\n'))).toBe(false); // TextEncoder turns 0x89 into two bytes
        expect(looksLikeImage(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(true);
        expect(looksLikeImage(encode('GIF89a'))).toBe(true);
        expect(looksLikeImage(encode('RIFF\0\0\0\0WEBP'))).toBe(true);
        expect(looksLikeImage(encode('\0\0\0\x1cftypheic'))).toBe(true);
        expect(looksLikeImage(encode('\0\0\0\x1cftypisom'))).toBe(false);
        expect(looksLikeImage(encode('%PDF-1.7'))).toBe(false);
    });
});

describe('file typing', () => {
    it.each([
        ['log', 'x', TEXT_CONTENT_TYPE, true],
        ['html', '<script>alert(1)</script>', TEXT_CONTENT_TYPE, true],
        ['xml', '<svg xmlns="http://www.w3.org/2000/svg"/>', TEXT_CONTENT_TYPE, true],
        ['js', 'alert(1)', TEXT_CONTENT_TYPE, true],
        ['pdf', '%PDF-1.7', 'application/pdf', true],
        ['webm', '\u001aE', 'video/webm', true],
        ['zip', 'PK', 'application/zip', false],
        ['dat', '\0\0\0', 'application/octet-stream', false],
    ] as const)('serves .%s safely', (extension, contents, contentType, inline) => {
        const type = describeFile(extension, encode(contents));
        expect(type).toMatchObject({ extension, contentType, inline });
    });

    it('never serves a markup or script type that could execute on the media origin', () => {
        for (const extension of ['html', 'htm', 'xhtml', 'svgz', 'xml', 'js', 'mjs', 'css']) {
            const type = describeFile(extension, encode('<x/>'));
            expect(type.contentType).toBe(TEXT_CONTENT_TYPE);
            expect(describeFile(extension, Uint8Array.of(0, 1, 2)).inline).toBe(false);
        }
    });

    it('names extensionless files from their contents', () => {
        expect(describeFile(undefined, encode('MIT License'))).toMatchObject({ extension: 'txt', contentType: TEXT_CONTENT_TYPE });
        expect(describeFile(undefined, Uint8Array.of(0, 1))).toMatchObject({ extension: 'bin', contentType: 'application/octet-stream', inline: false });
    });
});

describe('processFile', () => {
    it('uploads a private byte-for-byte snapshot and cleans it up', async () => {
        const result = await upload('server.LOG', 'line one\nline two\n');
        expect(result).toMatchObject({ kind: 'file', extension: 'log', contentType: TEXT_CONTENT_TYPE, contentDisposition: 'inline', size: 18, warnings: [] });
        expect(result.width).toBeUndefined();
        expect(await readFile(result.outputPath, 'utf8')).toBe('line one\nline two\n');
        if (process.platform !== 'win32') expect((await stat(result.outputPath)).mode & 0o777).toBe(0o600);
        await result.cleanup();
        await expect(stat(dirname(result.outputPath))).rejects.toThrow();
    });

    it('warns that binary files keep their embedded metadata', async () => {
        const result = await upload('report.pdf', '%PDF-1.7 /Author (Someone)');
        expect(result).toMatchObject({ extension: 'pdf', contentType: 'application/pdf', contentDisposition: 'inline' });
        expect(result.warnings.join(' ')).toMatch(/metadata .*NOT removed/);
        const archive = await upload('bundle.zip', 'PK\u0003\u0004');
        expect(archive.contentDisposition).toBe('attachment');
    });

    it('treats dotfiles and extensionless files by content', async () => {
        expect((await upload('.env', 'KEY=value\n')).extension).toBe('txt');
        expect((await upload('LICENSE', 'MIT License\n')).extension).toBe('txt');
        expect((await upload('blob', Uint8Array.of(0, 159, 146, 150))).extension).toBe('bin');
    });

    it('replaces an unusable source extension with a warning, but rejects a bad requested one', async () => {
        const result = await upload('notes.my-ext', 'text');
        expect(result.extension).toBe('txt');
        expect(result.warnings[0]).toMatch(/\.my-ext/);
        for (const extension of ['webp', 'mp3', 'jpg', 'mp4', 'mov', 'a-b', 'x'.repeat(13)]) {
            await expect(upload('notes.txt', 'text', { extension })).rejects.toThrow(/reserved/);
        }
        expect((await upload('app.log.1', 'text', { extension: 'log' })).extension).toBe('log');
    });

    it('enforces the size limit and rejects directories', async () => {
        await expect(upload('big.txt', 'x'.repeat(11), {}, 10)).rejects.toThrow(/file-size limit/);
        await mkdir(join(directory, 'folder'));
        await expect(processFile(join(directory, 'folder'))).rejects.toThrow(/not a file/);
        await expect(processFile(join(directory, 'missing.txt'))).rejects.toBeInstanceOf(UsageError);
    });
});

describe('processMedia routing', () => {
    it('keeps converting extensionless images and sends everything else to raw files', async () => {
        const imagePath = join(directory, 'photo');
        await sharp({ create: { width: 4, height: 3, channels: 3, background: '#f00' } }).png().toFile(imagePath);
        const image = await processMedia(imagePath);
        processed.push(image);
        expect(image).toMatchObject({ kind: 'image', extension: 'png', width: 4, height: 3 });

        const textPath = join(directory, 'notes.md');
        await writeFile(textPath, '# Notes');
        const text = await processMedia(textPath, { fileLimits: { maxBytes: 1024 } });
        processed.push(text);
        expect(text).toMatchObject({ kind: 'file', extension: 'md', contentType: TEXT_CONTENT_TYPE });

        const renamed = await processMedia(textPath, { fileExtension: 'txt' });
        processed.push(renamed);
        expect(renamed.extension).toBe('txt');
    });
});
