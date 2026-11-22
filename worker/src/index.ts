import { decodeEmbedMetadata, EMBED_METADATA_KEY } from '../../src/embeds.js';
import { MEDIA_MIME_TYPES, isMediaKey, isPosterKey, kindFromKey, type MediaExtension, type MediaKind } from '../../src/media-types.js';

export interface R2HeadResult {
    readonly key: string;
    readonly size?: number;
    readonly httpMetadata?: {
        readonly contentType?: string;
    };
    readonly customMetadata?: Readonly<Record<string, string>>;
}

export interface R2RangedBody {
    arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ReadonlyMediaBucket {
    head(key: string): Promise<R2HeadResult | null>;
    /** Only used to read the first bytes of text/plain files. */
    get(key: string, options: { range: { offset: number; length: number } }): Promise<R2RangedBody | null>;
}

export interface Env {
    readonly MEDIA_BUCKET?: ReadonlyMediaBucket;
    readonly PUBLIC_BASE_URL?: string;
}

interface PreviewData {
    readonly kind: MediaKind;
    readonly color: string | null;
    readonly title: string;
    readonly description: string;
    readonly width?: number;
    readonly height?: number;
    readonly duration?: number;
    readonly posterKey?: string;
    readonly artist?: string;
}

type FileView =
    | { readonly mode: 'text'; readonly text: string; readonly truncated: boolean }
    | { readonly mode: 'pdf' | 'image' | 'video' | 'audio' | 'download' };

const SHARE_PREFIX = '/s/';
const ALLOW_HEADER = 'GET,HEAD';
export const TEXT_PREVIEW_BYTES = 256 * 1024;
const SNIPPET_CHARACTERS = 280;
const SNIPPET_LINES = 8;
const STATIC_STYLE = [
    ':root { color-scheme: light dark; }',
    '* { box-sizing: border-box; }',
    'body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; background: #0b0d12; color: #f5f7ff; }',
    'main { max-width: 920px; margin: 0 auto; padding: 2rem 1rem 3rem; }',
    'h1 { margin: 0 0 1rem; font-size: 1.4rem; line-height: 1.3; overflow-wrap: anywhere; }',
    '.artist { margin: -0.5rem 0 1rem; opacity: 0.8; }',
    '.meta { margin: -0.5rem 0 1rem; opacity: 0.7; font-size: 0.9rem; overflow-wrap: anywhere; }',
    'p { margin: 0 0 1rem; line-height: 1.5; }',
    'figure { margin: 0; border-radius: 12px; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.05); }',
    'img, video { display: block; width: 100%; max-height: 75vh; object-fit: contain; background: #000; }',
    'audio { display: block; width: 100%; padding: 1rem; }',
    'iframe { display: block; width: 100%; height: 80vh; border: 0; background: #fff; }',
    'pre { margin: 0; padding: 1rem; max-height: 75vh; overflow: auto; font: 0.85rem/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; tab-size: 4; white-space: pre; }',
    '.empty { margin: 0; padding: 1rem; opacity: 0.7; }',
    '.download { padding: 2rem 1rem; text-align: center; }',
    '.note { margin: 1rem 0 0; opacity: 0.8; font-size: 0.9rem; }',
    '.links { margin-top: 1rem; }',
    'a { color: #8ab4ff; }',
    'a:hover { color: #b9d0ff; }',
].join('');

// frame-src is only exercised by same-origin PDFs.
const CONTENT_SECURITY_POLICY = "default-src 'none'; img-src 'self'; media-src 'self'; frame-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleRequest(request, env);
    },
};

export async function handleRequest(request: Request, env: Env): Promise<Response> {
    const headOnly = request.method === 'HEAD';
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return createTextResponse(405, 'Method Not Allowed', headOnly, { Allow: ALLOW_HEADER });
    }

    const origin = parsePublicBaseUrl(env.PUBLIC_BASE_URL);
    if (!origin) return createTextResponse(500, 'Internal Server Error', headOnly);

    if (!env.MEDIA_BUCKET) return createTextResponse(500, 'Internal Server Error', headOnly);

    const path = new URL(request.url).pathname;
    const key = extractCanonicalKey(path);
    if (!key || !isMediaKey(key)) return createTextResponse(404, 'Not Found', headOnly);

    const mediaKind = kindFromKey(key);

    try {
        const objectHead = await env.MEDIA_BUCKET.head(key);
        if (!objectHead) return createTextResponse(404, 'Not Found', headOnly);

        const hasEmbedMetadata = Object.prototype.hasOwnProperty.call(objectHead.customMetadata ?? {}, EMBED_METADATA_KEY);
        let preview: PreviewData = { kind: mediaKind, color: null, title: '', description: '' };

        if (hasEmbedMetadata) {
            let decoded;
            try {
                decoded = decodeEmbedMetadata(objectHead.customMetadata);
            } catch {
                return createTextResponse(422, 'Unprocessable Metadata', headOnly);
            }

            // Audio is stored as an MP4 (waveform video), so its key looks like a video.
            const kindMatchesKey = decoded?.kind === mediaKind || (decoded?.kind === 'audio' && mediaKind === 'video');
            if (!decoded || !kindMatchesKey) {
                return createTextResponse(422, 'Unprocessable Metadata', headOnly);
            }

            preview = {
                kind: decoded.kind,
                color: decoded.color,
                title: decoded.title,
                description: decoded.description,
                ...(decoded.width !== undefined ? { width: decoded.width } : {}),
                ...(decoded.height !== undefined ? { height: decoded.height } : {}),
                ...(decoded.duration !== undefined ? { duration: decoded.duration } : {}),
                ...(decoded.posterKey !== undefined ? { posterKey: decoded.posterKey } : {}),
                ...(decoded.artist !== undefined ? { artist: decoded.artist } : {}),
            };
        }

        if (preview.kind === 'file') {
            const contentType = normalizeContentType(objectHead.httpMetadata?.contentType);
            const view = await loadFileView(env.MEDIA_BUCKET, key, contentType, objectHead.size, headOnly);
            const html = renderFileHtml({
                key, origin, preview, contentType, view,
                ...(objectHead.size !== undefined ? { size: objectHead.size } : {}),
            });
            return createHtmlResponse(200, html, headOnly);
        }

        let posterUrl: string | undefined;
        if (preview.kind !== 'image' && preview.posterKey && isPosterKey(preview.posterKey)) {
            const posterHead = await env.MEDIA_BUCKET.head(preview.posterKey);
            if (posterHead) posterUrl = `${origin}/${preview.posterKey}`;
        }

        const html = renderPreviewHtml({
            key,
            origin,
            mediaMime: mimeFromKey(key),
            preview,
            ...(posterUrl ? { posterUrl } : {}),
        });

        return createHtmlResponse(200, html, headOnly);
    } catch {
        return createTextResponse(500, 'Internal Server Error', headOnly);
    }
}

function extractCanonicalKey(pathname: string): string | null {
    if (!pathname.startsWith(SHARE_PREFIX)) return null;
    const encoded = pathname.slice(SHARE_PREFIX.length);
    if (!encoded || encoded.includes('/')) return null;

    let decoded: string;
    try {
        decoded = decodeURIComponent(encoded);
    } catch {
        return null;
    }

    if (!decoded || decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) return null;
    return decoded;
}

function parsePublicBaseUrl(value: string | undefined): string | null {
    if (typeof value !== 'string' || value.trim() === '') return null;

    try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:') return null;
        if (parsed.username || parsed.password) return null;
        if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
        if (parsed.search || parsed.hash) return null;
        return parsed.origin;
    } catch {
        return null;
    }
}

function mimeFromKey(key: string): string {
    const extension = key.slice(key.lastIndexOf('.') + 1) as MediaExtension;
    return MEDIA_MIME_TYPES[extension] ?? 'application/octet-stream';
}

function normalizeContentType(value: string | undefined): string {
    const type = (value ?? '').split(';')[0]!.trim().toLowerCase();
    return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : 'application/octet-stream';
}

// Only types the CLI serves inline (and that cannot run script here) get an embedded viewer.
function fileModeFromType(contentType: string): FileView['mode'] {
    if (contentType === 'text/plain') return 'text';
    if (contentType === 'application/pdf') return 'pdf';
    if (/^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|apng)$/.test(contentType)) return 'image';
    if (/^video\/(mp4|webm|ogg)$/.test(contentType)) return 'video';
    if (/^audio\/(aac|mp4|mpeg|ogg|webm|wav|flac)$/.test(contentType)) return 'audio';
    return 'download';
}

async function loadFileView(bucket: ReadonlyMediaBucket, key: string, contentType: string, size: number | undefined, headOnly: boolean): Promise<FileView> {
    const mode = fileModeFromType(contentType);
    if (mode !== 'text') return { mode };
    // HEAD responses carry no body, so skip the read.
    if (headOnly || size === 0) return { mode, text: '', truncated: false };
    try {
        const body = await bucket.get(key, { range: { offset: 0, length: TEXT_PREVIEW_BYTES } });
        if (!body) return { mode: 'download' };
        const bytes = new Uint8Array(await body.arrayBuffer());
        // `stream` drops a multi-byte character cut by the range instead of emitting U+FFFD.
        const text = cleanText(new TextDecoder('utf-8').decode(bytes.subarray(0, TEXT_PREVIEW_BYTES), { stream: true }));
        const truncated = size !== undefined ? size > TEXT_PREVIEW_BYTES : bytes.byteLength >= TEXT_PREVIEW_BYTES;
        return { mode, text, truncated };
    } catch {
        // A failed body read still leaves a useful download page.
        return { mode: 'download' };
    }
}

export function cleanText(value: string): string {
    return value
        .replace(/^﻿/, '')
        // ANSI CSI and OSC escape sequences, common in logs.
        .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

function textSnippet(text: string): string {
    const lines = text.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').slice(0, SNIPPET_LINES);
    let snippet = lines.join('\n');
    if (snippet.length > SNIPPET_CHARACTERS) snippet = `${snippet.slice(0, SNIPPET_CHARACTERS - 1).trimEnd()}…`;
    return snippet;
}

function renderFileHtml(input: {
    key: string;
    origin: string;
    preview: PreviewData;
    contentType: string;
    view: FileView;
    size?: number;
}): string {
    const rawUrl = `${input.origin}/${input.key}`;
    const shareUrl = `${input.origin}${SHARE_PREFIX}${input.key}`;
    const title = input.preview.title.trim() !== '' ? input.preview.title : input.key;
    const description = input.preview.description.trim();
    const { view } = input;
    const summary = description !== '' ? description : view.mode === 'text' ? textSnippet(view.text) : '';

    const metadata: string[] = [
        `<meta property="og:url" content="${escapeHtml(shareUrl)}">`,
        `<meta property="og:title" content="${escapeHtml(title)}">`,
        `<meta name="twitter:title" content="${escapeHtml(title)}">`,
        `<meta property="og:site_name" content="${escapeHtml(new URL(input.origin).host)}">`,
    ];
    if (input.preview.color && /^#[A-F0-9]{6}$/.test(input.preview.color)) {
        metadata.push(`<meta name="theme-color" content="${escapeHtml(input.preview.color)}">`);
    }
    if (summary !== '') {
        metadata.push(`<meta property="og:description" content="${escapeHtml(summary)}">`);
        metadata.push(`<meta name="twitter:description" content="${escapeHtml(summary)}">`);
    }

    const type = escapeHtml(input.contentType);
    const raw = escapeHtml(rawUrl);
    if (view.mode === 'image') {
        metadata.push('<meta property="og:type" content="website">', `<meta property="og:image" content="${raw}">`, `<meta property="og:image:type" content="${type}">`);
        metadata.push('<meta name="twitter:card" content="summary_large_image">', `<meta name="twitter:image" content="${raw}">`);
    } else if (view.mode === 'video') {
        metadata.push('<meta property="og:type" content="video.other">', `<meta property="og:video" content="${raw}">`, `<meta property="og:video:type" content="${type}">`);
        metadata.push('<meta name="twitter:card" content="summary_large_image">');
    } else if (view.mode === 'audio') {
        metadata.push('<meta property="og:type" content="music.song">', `<meta property="og:audio" content="${raw}">`, `<meta property="og:audio:type" content="${type}">`);
        metadata.push('<meta name="twitter:card" content="summary">');
    } else {
        metadata.push('<meta property="og:type" content="website">', '<meta name="twitter:card" content="summary">');
    }

    let content: string;
    let note = '';
    switch (view.mode) {
        case 'text':
            content = view.text === '' ? '<p class="empty">This file is empty.</p>' : `<pre>${escapeHtml(view.text)}</pre>`;
            if (view.truncated) {
                note = `<p class="note">Showing the first ${formatBytes(TEXT_PREVIEW_BYTES)}${input.size !== undefined ? ` of ${formatBytes(input.size)}` : ''}. <a href="${raw}">Open the full file</a>.</p>`;
            }
            break;
        case 'pdf':
            content = `<iframe src="${raw}" title="${escapeHtml(input.key)}"></iframe>`;
            break;
        case 'image':
            content = `<img src="${raw}" alt="">`;
            break;
        case 'video':
            content = `<video src="${raw}" controls playsinline preload="metadata"></video>`;
            break;
        case 'audio':
            content = `<audio src="${raw}" controls preload="metadata"></audio>`;
            break;
        case 'download':
            content = `<div class="download"><p>No inline preview for this file type.</p><a href="${raw}" download>Download ${escapeHtml(input.key)}</a></div>`;
            break;
    }

    const details = [input.key, input.size !== undefined ? formatBytes(input.size) : '', input.contentType].filter((part) => part !== '');

    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(title)}</title>`,
        `<link rel="canonical" href="${escapeHtml(shareUrl)}">`,
        ...metadata,
        `<style>${STATIC_STYLE}${input.preview.color ? `figure { border-color: ${input.preview.color}; }` : ''}</style>`,
        '</head>',
        '<body>',
        '<main>',
        `<h1>${escapeHtml(title)}</h1>`,
        `<p class="meta">${details.map(escapeHtml).join(' · ')}</p>`,
        description !== '' ? `<p>${escapeHtml(description)}</p>` : '',
        `<figure>${content}</figure>`,
        note,
        '<p class="links">',
        `<a href="${raw}">Open raw file</a> · <a href="${raw}" download>Download</a>`,
        '</p>',
        '</main>',
        '</body>',
        '</html>',
    ].join('');
}

function renderPreviewHtml(input: {
    key: string;
    origin: string;
    mediaMime: string;
    preview: PreviewData;
    posterUrl?: string;
}): string {
    const rawUrl = `${input.origin}/${input.key}`;
    const shareUrl = `${input.origin}${SHARE_PREFIX}${input.key}`;
    const browserTitle = input.preview.title.trim() !== '' ? input.preview.title : 'Media preview';

    const metadata: string[] = [
        `<meta property="og:url" content="${escapeHtml(shareUrl)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
    ];

    if (input.preview.color && /^#[A-F0-9]{6}$/.test(input.preview.color)) {
        metadata.push(`<meta name="theme-color" content="${escapeHtml(input.preview.color)}">`);
    }

    if (input.preview.title.trim() !== '') {
        const escapedTitle = escapeHtml(input.preview.title);
        metadata.push(`<meta property="og:title" content="${escapedTitle}">`);
        metadata.push(`<meta name="twitter:title" content="${escapedTitle}">`);
    }

    const artist = input.preview.artist?.trim() ?? '';
    const summary = [artist, input.preview.description.trim()].filter((part) => part !== '').join(' — ');
    if (summary !== '') {
        const escapedDescription = escapeHtml(summary);
        metadata.push(`<meta property="og:description" content="${escapedDescription}">`);
        metadata.push(`<meta name="twitter:description" content="${escapedDescription}">`);
    }

    if (input.preview.kind === 'image') {
        metadata.push('<meta property="og:type" content="website">');
        metadata.push(`<meta property="og:image" content="${escapeHtml(rawUrl)}">`);
        metadata.push(`<meta property="og:image:type" content="${escapeHtml(input.mediaMime)}">`);
        metadata.push(`<meta name="twitter:image" content="${escapeHtml(rawUrl)}">`);
        if (input.preview.width && input.preview.height) {
            metadata.push(`<meta property="og:image:width" content="${String(input.preview.width)}">`);
            metadata.push(`<meta property="og:image:height" content="${String(input.preview.height)}">`);
        }
    } else {
        metadata.push('<meta property="og:type" content="video.other">');
        metadata.push(`<meta property="og:video" content="${escapeHtml(rawUrl)}">`);
        metadata.push(`<meta property="og:video:type" content="${escapeHtml(input.mediaMime)}">`);
        if (input.preview.width && input.preview.height) {
            metadata.push(`<meta property="og:video:width" content="${String(input.preview.width)}">`);
            metadata.push(`<meta property="og:video:height" content="${String(input.preview.height)}">`);
        }
        if (input.preview.kind === 'audio' && input.preview.duration) {
            metadata.push(`<meta property="video:duration" content="${String(Math.ceil(input.preview.duration))}">`);
        }
        if (input.posterUrl) {
            metadata.push(`<meta property="og:image" content="${escapeHtml(input.posterUrl)}">`);
            metadata.push('<meta property="og:image:type" content="image/jpeg">');
            metadata.push(`<meta name="twitter:image" content="${escapeHtml(input.posterUrl)}">`);
        }
    }

    const mediaElement = input.preview.kind === 'image'
        ? `<img src="${escapeHtml(rawUrl)}" alt="">`
        : `<video src="${escapeHtml(rawUrl)}" controls playsinline preload="metadata"${input.posterUrl ? ` poster="${escapeHtml(input.posterUrl)}"` : ''}></video>`;

    const heading = input.preview.title.trim() !== '' ? `<h1>${escapeHtml(input.preview.title)}</h1>` : '<h1>Media preview</h1>';
    const description = input.preview.description.trim() !== '' ? `<p>${escapeHtml(input.preview.description)}</p>` : '';
    const artistLine = artist !== '' ? `<p class="artist">${escapeHtml(artist)}</p>` : '';
    const durationLine = input.preview.kind === 'audio' && input.preview.duration ? `<p>${formatDuration(input.preview.duration)}</p>` : '';

    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(browserTitle)}</title>`,
        `<link rel="canonical" href="${escapeHtml(shareUrl)}">`,
        ...metadata,
        `<style>${STATIC_STYLE}${input.preview.color ? `figure { border-color: ${input.preview.color}; }` : ''}</style>`,
        '</head>',
        '<body>',
        '<main>',
        heading,
        artistLine,
        durationLine,
        description,
        `<figure>${mediaElement}</figure>`,
        '<p class="links">',
        `<a href="${escapeHtml(rawUrl)}">Open raw media</a>`,
        input.posterUrl ? ` · <a href="${escapeHtml(input.posterUrl)}">Open poster</a>` : '',
        '</p>',
        '</main>',
        '</body>',
        '</html>',
    ].join('');
}

function formatDuration(seconds: number): string {
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, '0');
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

function formatBytes(value: number): string {
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1).replace(/\.0$/, '')} KiB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MiB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, '')} GiB`;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function createHtmlResponse(status: number, html: string, headOnly: boolean): Response {
    return createResponse(status, html, 'text/html; charset=utf-8', headOnly);
}

function createTextResponse(status: number, body: string, headOnly: boolean, extraHeaders?: Readonly<Record<string, string>>): Response {
    return createResponse(status, body, 'text/plain; charset=utf-8', headOnly, extraHeaders);
}

function createResponse(status: number, body: string, contentType: string, headOnly: boolean, extraHeaders?: Readonly<Record<string, string>>): Response {
    const headers = new Headers(extraHeaders);
    headers.set('Content-Type', contentType);
    headers.set('Cache-Control', 'no-store');
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    return new Response(headOnly ? null : body, { status, headers });
}
