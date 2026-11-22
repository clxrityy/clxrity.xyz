// Runtime-neutral contracts shared by the Node CLI and the preview Worker.
export const IMAGE_EXTENSIONS = ['jpg', 'png', 'gif'] as const;
export const MEDIA_EXTENSIONS = [...IMAGE_EXTENSIONS, 'mp4'] as const;
export const IMAGE_INPUT_EXTENSIONS = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'svg', 'tif', 'tiff'] as const;
export const VIDEO_INPUT_EXTENSIONS = ['mov', 'mp4'] as const;
export const AUDIO_INPUT_EXTENSIONS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus'] as const;
export type ImageExtension = (typeof IMAGE_EXTENSIONS)[number];
export type MediaExtension = (typeof MEDIA_EXTENSIONS)[number];
export type MediaKind = 'image' | 'video' | 'audio' | 'file';

export const MEDIA_MIME_TYPES: Record<MediaExtension, string> = {
    jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', mp4: 'video/mp4',
};

// Extensions that always go through a processor. A stored key never ends in one
// of these unless it is a processed output (jpg/png/gif/mp4), so a raw file can
// never be mistaken for, or shadow, converted media.
const PROCESSED_EXTENSIONS: ReadonlySet<string> = new Set([
    ...IMAGE_INPUT_EXTENSIONS, ...VIDEO_INPUT_EXTENSIONS, ...AUDIO_INPUT_EXTENSIONS,
]);

/** A lowercase extension that a raw (unprocessed) file may be stored under. */
export function isFileExtension(extension: string): boolean {
    return /^[a-z0-9]{1,12}$/.test(extension) && !PROCESSED_EXTENSIONS.has(extension);
}

export function isMediaKey(key: string): boolean {
    const match = /^[A-Za-z0-9_-]{1,120}\.([a-z0-9]{1,12})$/.exec(key);
    if (!match) return false;
    const extension = match[1]!;
    return (MEDIA_EXTENSIONS as readonly string[]).includes(extension) || isFileExtension(extension);
}

export function kindFromKey(key: string): 'image' | 'video' | 'file' {
    const extension = key.slice(key.lastIndexOf('.') + 1);
    if (extension === 'mp4') return 'video';
    return (IMAGE_EXTENSIONS as readonly string[]).includes(extension) ? 'image' : 'file';
}

export function isPosterKey(key: string): boolean {
    return /^_previews\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.jpg$/.test(key);
}

export interface VideoLimits {
    readonly maxBytes: number;
    readonly maxDurationSeconds: number;
    readonly timeoutSeconds: number;
}

export const DEFAULT_VIDEO_LIMITS: VideoLimits = {
    maxBytes: 100 * 1024 * 1024,
    maxDurationSeconds: 600,
    timeoutSeconds: 600,
};

export interface FileLimits {
    readonly maxBytes: number;
}

// R2 accepts at most 5 GiB in a single PUT.
export const MAX_FILE_BYTES = 5 * 1024 * 1024 * 1024;
export const DEFAULT_FILE_LIMITS: FileLimits = { maxBytes: 100 * 1024 * 1024 };

function inputExtension(path: string): string | undefined {
    const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    const dot = name.lastIndexOf('.');
    // A leading dot (".env") is a hidden name, not an extension.
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

/** Route by extension. `undefined` means the file has no processed extension and must be sniffed. */
export function classifyInputPath(path: string): 'image' | 'video' | 'audio' | undefined {
    const extension = inputExtension(path);
    if (extension === undefined) return undefined;
    if ((VIDEO_INPUT_EXTENSIONS as readonly string[]).includes(extension)) return 'video';
    if ((AUDIO_INPUT_EXTENSIONS as readonly string[]).includes(extension)) return 'audio';
    if ((IMAGE_INPUT_EXTENSIONS as readonly string[]).includes(extension)) return 'image';
    return undefined;
}

export function isAudioInputPath(path: string): boolean {
    return classifyInputPath(path) === 'audio';
}

export interface ProcessedMedia {
    readonly kind: MediaKind;
    readonly inputPath: string;
    readonly outputPath: string;
    readonly extension: string;
    readonly contentType: string;
    readonly contentDisposition?: 'inline' | 'attachment';
    readonly size: number;
    readonly width?: number;
    readonly height?: number;
    readonly warnings: readonly string[];
    readonly cleanup: () => Promise<void>;
    readonly duration?: number;
    readonly poster?: {
        readonly outputPath: string;
        readonly size: number;
        readonly width: number;
        readonly height: number;
    };
}
