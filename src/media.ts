import { processAudio } from './audio.js';
import { looksLikeImage, processFile, readHead } from './files.js';
import { processImage } from './images.js';
import { classifyInputPath, type FileLimits, type ProcessedMedia, type VideoLimits } from './media-types.js';
import { processVideo, resolveInputPath } from './videos.js';

export interface ProcessOptions {
    readonly videoLimits?: Partial<VideoLimits>;
    readonly fileLimits?: FileLimits;
    /** Extension from the custom name; only honored for raw files. */
    readonly fileExtension?: string;
}

export async function processMedia(input: string, options: ProcessOptions = {}): Promise<ProcessedMedia> {
    const route = classifyInputPath(input);
    if (route === 'video') return processVideo(input, options.videoLimits);
    if (route === 'audio') return processAudio(input, options.videoLimits);
    if (route === 'image' || await hasImageSignature(input)) return processAnyImage(input);
    return processFile(input, options.fileLimits, options.fileExtension !== undefined ? { extension: options.fileExtension } : {});
}

async function hasImageSignature(input: string): Promise<boolean> {
    const path = await resolveInputPath(input);
    try {
        return looksLikeImage(await readHead(path, 16));
    } catch {
        // Directories and unreadable paths get their specific error from processFile.
        return false;
    }
}

async function processAnyImage(input: string): Promise<ProcessedMedia> {
    const image = await processImage(input);
    return {
        kind: 'image',
        inputPath: image.inputPath,
        outputPath: image.outputPath,
        extension: image.extension,
        contentType: image.contentType,
        size: image.size,
        width: image.width,
        height: image.height,
        warnings: image.warnings,
        cleanup: image.cleanup,
    };
}
