import { describe, expect, it } from 'vitest';
import { EMBED_METADATA_KEY, encodeEmbedMetadata, type EmbedRecord } from '../../src/embeds.js';
import { handleRequest, TEXT_PREVIEW_BYTES, type Env, type R2HeadResult, type R2RangedBody, type ReadonlyMediaBucket } from '../src/index.js';

class FakeBucket implements ReadonlyMediaBucket {
    readonly calls: string[] = [];
    private readonly heads = new Map<string, R2HeadResult | null>();
    private readonly throwKeys = new Set<string>();

    setHead(key: string, head: R2HeadResult | null): void {
        this.heads.set(key, head);
    }

    throwOnHead(key: string): void {
        this.throwKeys.add(key);
    }

    readonly gets: Array<{ key: string; offset: number; length: number }> = [];
    private readonly bodies = new Map<string, Uint8Array>();
    failGets = false;

    setBody(key: string, body: string | Uint8Array): void {
        this.bodies.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body);
    }

    async head(key: string): Promise<R2HeadResult | null> {
        this.calls.push(key);
        if (this.throwKeys.has(key)) throw new Error('private stack/path should never leak');
        return this.heads.get(key) ?? null;
    }

    async get(key: string, options: { range: { offset: number; length: number } }): Promise<R2RangedBody | null> {
        this.gets.push({ key, ...options.range });
        if (this.failGets) throw new Error('private stack/path should never leak');
        const body = this.bodies.get(key);
        if (!body) return null;
        const slice = body.slice(options.range.offset, options.range.offset + options.range.length);
        return { arrayBuffer: async () => slice.buffer };
    }
}

function makeEnv(bucket: ReadonlyMediaBucket, publicBaseUrl = 'https://img.clxrity.xyz'): Env {
    return {
        MEDIA_BUCKET: bucket,
        PUBLIC_BASE_URL: publicBaseUrl,
    };
}

function request(path: string, method = 'GET'): Request {
    return new Request(`https://attacker.example${path}`, { method });
}

function makeEmbed(record: EmbedRecord): string {
    return encodeEmbedMetadata(record)[EMBED_METADATA_KEY] ?? '';
}

describe('preview worker', () => {
    it('renders a rich image preview and escapes untrusted content', async () => {
        const bucket = new FakeBucket();
        const key = 'a1b2c3.jpg';
        bucket.setHead(key, {
            key,
            httpMetadata: { contentType: 'image/jpeg' },
            customMetadata: {
                [EMBED_METADATA_KEY]: makeEmbed({
                    version: 1,
                    kind: 'image',
                    color: '#FF7F50',
                    title: 'Title <unsafe> "quotes" 你好',
                    description: 'Desc with <b>tag</b> & symbols',
                    width: 640,
                    height: 480,
                }),
                'upload-id': 'secret-source-info',
            },
        });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/html');
        expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(body).toContain('<meta property="og:image" content="https://img.clxrity.xyz/a1b2c3.jpg">');
        expect(body).toContain('<meta property="og:image:type" content="image/jpeg">');
        expect(body).toContain('<meta property="og:image:width" content="640">');
        expect(body).toContain('<meta property="og:image:height" content="480">');
        expect(body).toContain('<meta name="theme-color" content="#FF7F50">');
        expect(body).toContain('Title &lt;unsafe&gt; &quot;quotes&quot; 你好');
        expect(body).toContain('Desc with &lt;b&gt;tag&lt;/b&gt; &amp; symbols');
        expect(body).not.toContain('<script>');
        expect(body).not.toContain('secret-source-info');
    });

    it('renders a rich video preview with poster and OG video tags', async () => {
        const bucket = new FakeBucket();
        const key = 'deadbeef.mp4';
        const posterKey = '_previews/01234567-89ab-cdef-0123-456789abcdef.jpg';
        bucket.setHead(key, {
            key,
            customMetadata: {
                [EMBED_METADATA_KEY]: makeEmbed({
                    version: 1,
                    kind: 'video',
                    color: '#5865F2',
                    title: 'Video preview',
                    description: 'Watch me',
                    width: 1920,
                    height: 1080,
                    duration: 12.3,
                    posterKey,
                }),
            },
        });
        bucket.setHead(posterKey, { key: posterKey, httpMetadata: { contentType: 'image/jpeg' } });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(body).toContain('<video src="https://img.clxrity.xyz/deadbeef.mp4" controls playsinline preload="metadata" poster="https://img.clxrity.xyz/_previews/01234567-89ab-cdef-0123-456789abcdef.jpg"></video>');
        expect(body).toContain('<meta property="og:video" content="https://img.clxrity.xyz/deadbeef.mp4">');
        expect(body).toContain('<meta property="og:video:type" content="video/mp4">');
        expect(body).toContain('<meta property="og:video:width" content="1920">');
        expect(body).toContain('<meta property="og:video:height" content="1080">');
        expect(body).toContain('<meta property="og:image" content="https://img.clxrity.xyz/_previews/01234567-89ab-cdef-0123-456789abcdef.jpg">');
        expect(body).toContain('<meta name="twitter:card" content="summary_large_image">');
        expect(bucket.calls).toEqual([key, posterKey]);
    });

    it('omits theme color and OG title/description when metadata has empty text and null color', async () => {
        const bucket = new FakeBucket();
        const key = 'null-style.png';
        bucket.setHead(key, {
            key,
            customMetadata: {
                [EMBED_METADATA_KEY]: makeEmbed({
                    version: 1,
                    kind: 'image',
                    color: null,
                    title: '',
                    description: '',
                    width: 300,
                    height: 200,
                }),
            },
        });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(body).toContain('<title>Media preview</title>');
        expect(body).not.toContain('theme-color');
        expect(body).not.toContain('og:title');
        expect(body).not.toContain('og:description');
    });

    it('keeps direct raw routes outside /s/ unhandled as 404', async () => {
        const bucket = new FakeBucket();
        const response = await handleRequest(request('/raw.jpg'), makeEnv(bucket));

        expect(response.status).toBe(404);
        expect(bucket.calls).toEqual([]);
    });

    it('supports legacy image objects with no embed metadata', async () => {
        const bucket = new FakeBucket();
        const key = 'legacy.gif';
        bucket.setHead(key, { key });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(body).toContain('<img src="https://img.clxrity.xyz/legacy.gif" alt="">');
        expect(body).toContain('<meta property="og:image" content="https://img.clxrity.xyz/legacy.gif">');
        expect(body).not.toContain('og:title');
        expect(body).not.toContain('og:description');
    });

    it('supports legacy videos with minimal preview when metadata is absent', async () => {
        const bucket = new FakeBucket();
        const key = 'legacy.mp4';
        bucket.setHead(key, { key });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(body).toContain('<video src="https://img.clxrity.xyz/legacy.mp4" controls playsinline preload="metadata"></video>');
        expect(body).toContain('<meta property="og:video" content="https://img.clxrity.xyz/legacy.mp4">');
        expect(body).not.toContain(' poster="');
    });

    it('rejects malformed stored metadata with 422', async () => {
        const bucket = new FakeBucket();
        const key = 'bad.jpg';
        bucket.setHead(key, {
            key,
            customMetadata: {
                [EMBED_METADATA_KEY]: '!!!invalid!!!',
            },
        });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(422);
        expect(body).toBe('Unprocessable Metadata');
    });

    it('rejects metadata key/type mismatch with 422', async () => {
        const bucket = new FakeBucket();
        const key = 'mismatch.mp4';
        bucket.setHead(key, {
            key,
            customMetadata: {
                [EMBED_METADATA_KEY]: makeEmbed({
                    version: 1,
                    kind: 'image',
                    color: '#FFFFFF',
                    title: '',
                    description: '',
                    width: 1,
                    height: 1,
                }),
            },
        });

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        expect(response.status).toBe(422);
    });

    it('returns safe 500 responses on unexpected exceptions', async () => {
        const bucket = new FakeBucket();
        const key = 'explode.jpg';
        bucket.throwOnHead(key);

        const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
        const body = await response.text();

        expect(response.status).toBe(500);
        expect(body).toBe('Internal Server Error');
        expect(body).not.toContain('private stack/path');
    });

    it('returns GET-equivalent headers for HEAD with an empty body', async () => {
        const bucket = new FakeBucket();
        const key = 'head-check.jpg';
        bucket.setHead(key, { key });

        const getResponse = await handleRequest(request(`/s/${key}`, 'GET'), makeEnv(bucket));
        const headResponse = await handleRequest(request(`/s/${key}`, 'HEAD'), makeEnv(bucket));

        expect(headResponse.status).toBe(getResponse.status);
        expect(headResponse.headers.get('content-type')).toBe(getResponse.headers.get('content-type'));
        expect(headResponse.headers.get('content-security-policy')).toBe(getResponse.headers.get('content-security-policy'));
        expect(await headResponse.text()).toBe('');
    });

    it('returns 405 with Allow header for non-GET/HEAD methods', async () => {
        const bucket = new FakeBucket();
        const response = await handleRequest(request('/s/some.jpg', 'POST'), makeEnv(bucket));

        expect(response.status).toBe(405);
        expect(response.headers.get('allow')).toBe('GET,HEAD');
    });

    it('rejects traversal and encoded slash paths after one decode pass', async () => {
        const bucket = new FakeBucket();
        const response = await handleRequest(request('/s/%2e%2e%2Fsecret.jpg'), makeEnv(bucket));

        expect(response.status).toBe(404);
        expect(bucket.calls).toEqual([]);
    });

    it('returns 500 when PUBLIC_BASE_URL is missing or non-canonical https origin', async () => {
        const bucket = new FakeBucket();
        const key = 'ok.jpg';
        bucket.setHead(key, { key });

        const insecure = await handleRequest(request(`/s/${key}`), makeEnv(bucket, 'http://img.clxrity.xyz'));
        const withPath = await handleRequest(request(`/s/${key}`), makeEnv(bucket, 'https://img.clxrity.xyz/path'));
        const missing = await handleRequest(request(`/s/${key}`), { MEDIA_BUCKET: bucket });

        expect(insecure.status).toBe(500);
        expect(withPath.status).toBe(500);
        expect(missing.status).toBe(500);
    });

    it('returns 404 for invalid or missing keys', async () => {
        const bucket = new FakeBucket();

        const missing = await handleRequest(request('/s/'), makeEnv(bucket));
        const invalid = await handleRequest(request('/s/not-supported.webp'), makeEnv(bucket));
        const absent = await handleRequest(request('/s/absent.jpg'), makeEnv(bucket));

        expect(missing.status).toBe(404);
        expect(invalid.status).toBe(404);
        expect(absent.status).toBe(404);
        expect(bucket.calls).toEqual(['absent.jpg']);
    });

    describe('audio previews', () => {
        const key = 'song0001.mp4';
        const posterKey = '_previews/01234567-89ab-cdef-0123-456789abcdef.jpg';
        const record: EmbedRecord = {
            version: 1, kind: 'audio', color: '#5865F2', title: 'My <song>', description: 'Live take',
            width: 1280, height: 720, duration: 205, posterKey, artist: 'Band & Co',
        };

        it('renders a playable video tag, artist, formatted duration and OG video tags', async () => {
            const bucket = new FakeBucket();
            bucket.setHead(key, { key, customMetadata: { [EMBED_METADATA_KEY]: makeEmbed(record) } });
            bucket.setHead(posterKey, { key: posterKey });

            const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
            const body = await response.text();

            expect(response.status).toBe(200);
            expect(body).toContain('<meta property="og:video" content="https://img.clxrity.xyz/song0001.mp4">');
            expect(body).toContain('<meta property="og:video:type" content="video/mp4">');
            expect(body).toContain(`<meta property="og:image" content="https://img.clxrity.xyz/${posterKey}">`);
            expect(body).toContain('<meta property="video:duration" content="205">');
            expect(body).toContain('<meta property="og:description" content="Band &amp; Co — Live take">');
            expect(body).toContain('<p class="artist">Band &amp; Co</p>');
            expect(body).toContain('<p>3:25</p>');
            expect(body).toContain('<h1>My &lt;song&gt;</h1>');
            expect(body).toContain('<video src="https://img.clxrity.xyz/song0001.mp4" controls');
            expect(bucket.calls).toEqual([key, posterKey]);
        });

        it('rejects audio metadata on a non-mp4 key', async () => {
            const bucket = new FakeBucket();
            bucket.setHead('song0001.jpg', { key: 'song0001.jpg', customMetadata: { [EMBED_METADATA_KEY]: makeEmbed(record) } });
            expect((await handleRequest(request('/s/song0001.jpg'), makeEnv(bucket))).status).toBe(422);
        });

        it('renders ordinary video previews without audio-only fields', async () => {
            const bucket = new FakeBucket();
            bucket.setHead('video0001.mp4', {
                key: 'video0001.mp4',
                customMetadata: { [EMBED_METADATA_KEY]: makeEmbed({ ...record, kind: 'video', artist: undefined } as unknown as EmbedRecord) },
            });
            const response = await handleRequest(request('/s/video0001.mp4'), makeEnv(bucket));
            expect(response.status).toBe(200);
            expect(await response.text()).not.toContain('class="artist"');
        });
    });

    describe('file previews', () => {
        const TEXT = 'text/plain; charset=utf-8';
        const fileEmbed = (title = '', description = '') => ({ [EMBED_METADATA_KEY]: makeEmbed({ version: 1, kind: 'file', color: '#5865F2', title, description }) });

        function textFile(key: string, body: string | Uint8Array, size?: number, metadata = fileEmbed()): FakeBucket {
            const bucket = new FakeBucket();
            const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
            bucket.setHead(key, { key, size: size ?? bytes.byteLength, httpMetadata: { contentType: TEXT }, customMetadata: metadata });
            bucket.setBody(key, bytes);
            return bucket;
        }

        it('renders escaped text, strips ANSI escapes, and uses the first lines as the description', async () => {
            const bucket = textFile('build.log', '\uFEFF\u001b[32mok\u001b[0m <script>alert(1)</script>\r\n\r\nline 2\n');
            const response = await handleRequest(request('/s/build.log'), makeEnv(bucket));
            const body = await response.text();
            expect(response.status).toBe(200);
            expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
            expect(body).toContain('<pre>ok &lt;script&gt;alert(1)&lt;/script&gt;\n\nline 2\n</pre>');
            expect(body).not.toContain('<script>');
            expect(body).not.toContain('\u001b');
            expect(body).toContain('<meta property="og:description" content="ok &lt;script&gt;alert(1)&lt;/script&gt;\nline 2">');
            expect(body).toContain('<title>build.log</title>');
            expect(body).toContain('<meta name="twitter:card" content="summary">');
            expect(body).toContain('<p class="meta">build.log · 51 B · text/plain</p>');
            expect(bucket.gets).toEqual([{ key: 'build.log', offset: 0, length: TEXT_PREVIEW_BYTES }]);
        });

        it('prefers the stored title and description over the snippet', async () => {
            const bucket = textFile('notes.txt', 'body text', undefined, fileEmbed('My notes', 'Read me'));
            const body = await (await handleRequest(request('/s/notes.txt'), makeEnv(bucket))).text();
            expect(body).toContain('<h1>My notes</h1>');
            expect(body).toContain('<meta property="og:description" content="Read me">');
        });

        it('reads only a bounded range and says when the preview is truncated', async () => {
            const big = 'a'.repeat(TEXT_PREVIEW_BYTES) + 'TAIL';
            const bucket = textFile('big.txt', big, 3 * 1024 * 1024);
            const body = await (await handleRequest(request('/s/big.txt'), makeEnv(bucket))).text();
            expect(body).not.toContain('TAIL');
            expect(body).toContain('Showing the first 256 KiB of 3 MiB.');
        });

        it('drops a multi-byte character cut by the range instead of showing a replacement character', async () => {
            const bytes = new TextEncoder().encode('a'.repeat(TEXT_PREVIEW_BYTES - 1) + '你');
            const bucket = textFile('cut.txt', bytes);
            const body = await (await handleRequest(request('/s/cut.txt'), makeEnv(bucket))).text();
            expect(body).not.toContain('\uFFFD');
            expect(body).toContain('Showing the first');
        });

        it('shows an empty-file message without reading the body', async () => {
            const bucket = textFile('empty.txt', '');
            const body = await (await handleRequest(request('/s/empty.txt'), makeEnv(bucket))).text();
            expect(body).toContain('This file is empty.');
            expect(bucket.gets).toEqual([]);
        });

        it('falls back to a download page when the body read fails, and skips the read for HEAD', async () => {
            const bucket = textFile('notes.txt', 'hello');
            bucket.failGets = true;
            const response = await handleRequest(request('/s/notes.txt'), makeEnv(bucket));
            const body = await response.text();
            expect(response.status).toBe(200);
            expect(body).toContain('No inline preview');
            expect(body).not.toContain('private stack');

            const quiet = textFile('notes.txt', 'hello');
            const head = await handleRequest(request('/s/notes.txt', 'HEAD'), makeEnv(quiet));
            expect(head.status).toBe(200);
            expect(await head.text()).toBe('');
            expect(quiet.gets).toEqual([]);
        });

        it.each([
            ['report.pdf', 'application/pdf', '<iframe src="https://img.clxrity.xyz/report.pdf" title="report.pdf"></iframe>'],
            ['icon.ico', 'image/x-icon', '<img src="https://img.clxrity.xyz/icon.ico" alt="">'],
            ['clip.webm', 'video/webm', '<video src="https://img.clxrity.xyz/clip.webm" controls playsinline preload="metadata"></video>'],
            ['tune.aac', 'audio/aac', '<audio src="https://img.clxrity.xyz/tune.aac" controls preload="metadata"></audio>'],
            ['bundle.zip', 'application/zip', '<a href="https://img.clxrity.xyz/bundle.zip" download>Download bundle.zip</a>'],
        ])('embeds %s natively by its stored type', async (key, contentType, element) => {
            const bucket = new FakeBucket();
            bucket.setHead(key, { key, size: 2048, httpMetadata: { contentType }, customMetadata: fileEmbed() });
            const response = await handleRequest(request(`/s/${key}`), makeEnv(bucket));
            const body = await response.text();
            expect(response.status).toBe(200);
            expect(body).toContain(element);
            expect(body).toContain('2 KiB');
            expect(bucket.gets).toEqual([]);
        });

        it('adds OG media tags for embeddable file types', async () => {
            const bucket = new FakeBucket();
            bucket.setHead('clip.webm', { key: 'clip.webm', httpMetadata: { contentType: 'video/webm' }, customMetadata: fileEmbed() });
            const body = await (await handleRequest(request('/s/clip.webm'), makeEnv(bucket))).text();
            expect(body).toContain('<meta property="og:video" content="https://img.clxrity.xyz/clip.webm">');
            expect(body).toContain('<meta property="og:video:type" content="video/webm">');
        });

        it('allows same-origin PDF frames only', async () => {
            const bucket = new FakeBucket();
            bucket.setHead('report.pdf', { key: 'report.pdf', httpMetadata: { contentType: 'application/pdf' }, customMetadata: fileEmbed() });
            const response = await handleRequest(request('/s/report.pdf'), makeEnv(bucket));
            expect(response.headers.get('content-security-policy')).toContain("frame-src 'self'");
            expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
        });

        it('never embeds active content types, even if an object was stored with one', async () => {
            for (const contentType of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/javascript', 'garbage<>"', undefined]) {
                const bucket = new FakeBucket();
                bucket.setHead('page.html', { key: 'page.html', ...(contentType ? { httpMetadata: { contentType } } : {}), customMetadata: fileEmbed() });
                const body = await (await handleRequest(request('/s/page.html'), makeEnv(bucket))).text();
                expect(body).toContain('No inline preview');
                expect(body).not.toContain('<iframe');
                expect(body).not.toContain('garbage<>');
                expect(bucket.gets).toEqual([]);
            }
        });

        it('rejects file metadata on media keys and media metadata on file keys', async () => {
            const bucket = new FakeBucket();
            bucket.setHead('photo.png', { key: 'photo.png', customMetadata: fileEmbed() });
            bucket.setHead('notes.txt', { key: 'notes.txt', customMetadata: { [EMBED_METADATA_KEY]: makeEmbed({ version: 1, kind: 'image', color: null, title: '', description: '', width: 1, height: 1 }) } });
            expect((await handleRequest(request('/s/photo.png'), makeEnv(bucket))).status).toBe(422);
            expect((await handleRequest(request('/s/notes.txt'), makeEnv(bucket))).status).toBe(422);
        });
    });
});
