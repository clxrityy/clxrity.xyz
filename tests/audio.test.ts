import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UnsupportedImageError, UsageError } from '../src/errors.js';
import { processMedia } from '../src/media.js';

const MARKERS = ['private-title-marker', 'private-artist-marker', 'private-comment-marker'];
const CODEC_ARGS: Record<string, string[]> = {
    mp3: ['-c:a', 'libmp3lame'],
    m4a: ['-c:a', 'aac', '-movflags', '+use_metadata_tags'],
    wav: ['-c:a', 'pcm_s16le'],
    flac: ['-c:a', 'flac'],
    // FFmpeg's native Vorbis encoder is experimental and stereo-only.
    ogg: ['-c:a', 'vorbis', '-strict', '-2', '-ac', '2'],
    opus: ['-c:a', 'libopus'],
};

interface ProbeResult {
    readonly streams?: ReadonlyArray<{
        readonly codec_type?: string;
        readonly codec_name?: string;
        readonly pix_fmt?: string;
        readonly width?: number;
        readonly height?: number;
        readonly channels?: number;
        readonly sample_rate?: string;
        readonly disposition?: Record<string, number>;
        readonly tags?: Record<string, string>;
    }>;
    readonly format?: { readonly duration?: string; readonly tags?: Record<string, string> };
    readonly chapters?: ReadonlyArray<unknown>;
}

let directory: string;

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'audio-test-'));
});

afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
});

describe('processMedia audio pipeline (real FFmpeg)', () => {
    it.each(['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus'])('renders a scrubbed waveform MP4 and poster from .%s', async (extension) => {
        const sourcePath = join(directory, `source.${extension.toUpperCase()}`);
        await createAudio(sourcePath, extension, 2, ['-metadata', 'title=private-title-marker', '-metadata', 'artist=private-artist-marker', '-metadata', 'comment=private-comment-marker']);
        const sourceBytes = await readFile(sourcePath);
        // Prove the source holds each private tag before asserting that the output has none.
        for (const marker of MARKERS) expect(sourceBytes.includes(Buffer.from(marker)), marker).toBe(true);

        const processed = await processMedia(sourcePath);
        try {
            expect(processed).toMatchObject({ kind: 'audio', extension: 'mp4', contentType: 'video/mp4', width: 1280, height: 720 });
            expect(processed.duration).toBeGreaterThan(1.5);
            expect(processed.duration).toBeLessThan(2.5);

            const outputBytes = await readFile(processed.outputPath);
            for (const marker of MARKERS) expect(outputBytes.includes(Buffer.from(marker)), marker).toBe(false);
            expect(outputBytes.includes(Buffer.from('clxrity-img'))).toBe(true);
            expect(outputBytes.indexOf(Buffer.from('moov'))).toBeLessThan(outputBytes.indexOf(Buffer.from('mdat')));

            const probe = await ffprobe(processed.outputPath);
            expect(probe.streams?.map((stream) => stream.codec_type).sort()).toEqual(['audio', 'video']);
            expect(probe.streams?.find((stream) => stream.codec_type === 'video')).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 1280, height: 720 });
            expect(probe.streams?.find((stream) => stream.codec_type === 'audio')?.codec_name).toBe('aac');
            expect(probe.chapters ?? []).toHaveLength(0);
            for (const forbidden of ['title', 'artist', 'comment', 'creation_time', 'date']) expect(probe.format?.tags?.[forbidden]).toBeUndefined();

            expect((await sharp(processed.poster!.outputPath).metadata()).format).toBe('jpeg');
            expect(processed.poster!.size).toBe((await stat(processed.poster!.outputPath)).size);
        } finally {
            await processed.cleanup();
        }
        await expect(stat(processed.outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('draws the played waveform up to the current playback position', async () => {
        const sourcePath = join(directory, 'progress.mp3');
        await createAudio(sourcePath, 'mp3', 4);
        const processed = await processMedia(sourcePath);
        try {
            const duration = processed.duration!;
            const early = await playedRegion(processed.outputPath, duration * 0.25);
            const late = await playedRegion(processed.outputPath, duration * 0.75);

            expect(early.rightmost).toBeGreaterThan(1280 * 0.25 - 60);
            expect(early.rightmost).toBeLessThan(1280 * 0.25 + 60);
            expect(late.rightmost).toBeGreaterThan(1280 * 0.75 - 60);
            expect(late.rightmost).toBeLessThan(1280 * 0.75 + 60);
            expect(late.count).toBeGreaterThan(early.count * 2);
            // The unplayed remainder stays visible as a dim waveform.
            expect(early.dimBeyondEdge).toBeGreaterThan(1000);
        } finally {
            await processed.cleanup();
        }
    });

    it('removes cover art and its tags', async () => {
        const sourcePath = join(directory, 'cover.mp3');
        await createAudio(sourcePath, 'mp3', 1, [], true);
        expect((await readFile(sourcePath)).includes(Buffer.from('private-cover-marker'))).toBe(true);

        const processed = await processMedia(sourcePath);
        try {
            expect((await readFile(processed.outputPath)).includes(Buffer.from('private-cover-marker'))).toBe(false);
            const probe = await ffprobe(processed.outputPath);
            expect(probe.streams).toHaveLength(2);
            expect(probe.streams?.some((stream) => stream.disposition?.attached_pic === 1)).toBe(false);
        } finally {
            await processed.cleanup();
        }
    });

    it('downmixes surround and high sample rates for browser playback', async () => {
        const sourcePath = join(directory, 'surround.wav');
        await runExternal('ffmpeg', [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=96000', '-t', '1',
            '-af', 'pan=5.1|FL=c0|FR=c0|FC=c0|LFE=c0|BL=c0|BR=c0', '-c:a', 'pcm_s16le', sourcePath,
        ]);
        const processed = await processMedia(sourcePath);
        try {
            const audio = (await ffprobe(processed.outputPath)).streams?.find((stream) => stream.codec_type === 'audio');
            expect(audio?.channels).toBe(2);
            expect(audio?.sample_rate).toBe('48000');
        } finally {
            await processed.cleanup();
        }
    });

    it('rejects video hidden behind an audio extension', async () => {
        const sourcePath = join(directory, 'clip.m4a');
        await runExternal('ffmpeg', [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440',
            '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', sourcePath,
        ]);
        await expect(processMedia(sourcePath)).rejects.toThrow(/contains video/);
    });

    it('rejects non-audio content, mismatched containers, and missing files', async () => {
        const fake = join(directory, 'fake.mp3');
        await writeFile(fake, 'not audio at all');
        await expect(processMedia(fake)).rejects.toBeInstanceOf(UnsupportedImageError);

        const wavAsMp3 = join(directory, 'wav-as.mp3');
        await createAudio(join(directory, 'real.wav'), 'wav', 1);
        await writeFile(wavAsMp3, await readFile(join(directory, 'real.wav')));
        await expect(processMedia(wavAsMp3)).rejects.toBeInstanceOf(UnsupportedImageError);

        await expect(processMedia(join(directory, 'missing.flac'))).rejects.toBeInstanceOf(UsageError);
    });

    it('enforces the size and duration limits', async () => {
        const sourcePath = join(directory, 'long.wav');
        await createAudio(sourcePath, 'wav', 3);
        await expect(processMedia(sourcePath, { videoLimits: { maxBytes: 100 } })).rejects.toThrow(/file-size limit/);
        await expect(processMedia(sourcePath, { videoLimits: { maxDurationSeconds: 1 } })).rejects.toThrow(/duration exceeds/);
    });
});

async function playedRegion(videoPath: string, seconds: number): Promise<{ rightmost: number; count: number; dimBeyondEdge: number }> {
    const framePath = join(directory, `frame-${String(seconds)}.png`);
    await runExternal('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(seconds), '-i', videoPath, '-frames:v', '1', framePath]);
    const { data, info } = await sharp(framePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let rightmost = 0;
    let count = 0;
    let dimBeyondEdge = 0;
    for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
            const offset = (y * info.width + x) * 3;
            const [red, green, blue] = [data[offset]!, data[offset + 1]!, data[offset + 2]!];
            // Played colour is #8AB4FF; unplayed is #4A5068.
            if (blue > 200 && red > 100) {
                count += 1;
                rightmost = Math.max(rightmost, x);
            } else if (red > 55 && red < 95 && blue > 85 && blue < 125 && green < 100) {
                dimBeyondEdge += 1;
            }
        }
    }
    return { rightmost, count, dimBeyondEdge };
}

async function createAudio(path: string, extension: string, seconds: number, metadata: string[] = [], withCover = false): Promise<void> {
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
    if (withCover) {
        args.push('-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1', '-map', '0:a', '-map', '1:v', '-c:v', 'mjpeg',
            '-disposition:v', 'attached_pic', '-metadata:s:v', 'title=private-cover-marker', '-id3v2_version', '3');
    }
    args.push('-t', String(seconds), ...CODEC_ARGS[extension]!, ...metadata, path);
    await runExternal('ffmpeg', args);
}

async function ffprobe(path: string): Promise<ProbeResult> {
    const { stdout } = await runExternal('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', path]);
    return JSON.parse(stdout) as ProbeResult;
}

async function runExternal(command: string, args: readonly string[]): Promise<{ stdout: string; stderr: string }> {
    const child = spawn(command, [...args], { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    const code = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
    });
    if (code !== 0) throw new Error(`${command} exited with ${String(code)}: ${stderr || stdout}`);
    return { stdout, stderr };
}
