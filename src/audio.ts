import { chmod, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import { CliError, UnsupportedImageError, UsageError } from './errors.js';
import { type ProcessedMedia, type VideoLimits, MEDIA_MIME_TYPES } from './media-types.js';
import {
    GENERIC_AUDIO_HANDLER,
    GENERIC_LANGUAGE,
    GENERIC_VIDEO_HANDLER,
    SOFTWARE_MARKER,
    createDeadline,
    generatePoster,
    maxDefinedNumber,
    probeMedia,
    readDurationSeconds,
    resolveInputPath,
    resolveVideoLimits,
    runProcess,
    validateNormalizedStreamTags,
    validateTagAllowlist,
    verifyNormalizedDecodability,
    type Deadline,
    type FfprobeResult,
} from './videos.js';

interface AudioFormat {
    // Forcing the demuxer stops ffmpeg from auto-detecting playlist/concat inputs.
    readonly demuxer: string;
    readonly containers: readonly string[];
    readonly codecs: (codec: string) => boolean;
}

const AUDIO_FORMATS: Record<string, AudioFormat> = {
    '.mp3': { demuxer: 'mp3', containers: ['mp3'], codecs: (codec) => codec === 'mp3' },
    '.m4a': { demuxer: 'mov', containers: ['mov', 'mp4', 'm4a'], codecs: (codec) => codec === 'aac' || codec === 'alac' },
    '.wav': { demuxer: 'wav', containers: ['wav'], codecs: (codec) => codec.startsWith('pcm_') },
    '.flac': { demuxer: 'flac', containers: ['flac'], codecs: (codec) => codec === 'flac' },
    '.ogg': { demuxer: 'ogg', containers: ['ogg'], codecs: (codec) => ['vorbis', 'opus', 'flac'].includes(codec) },
    '.opus': { demuxer: 'ogg', containers: ['ogg'], codecs: (codec) => codec === 'opus' },
};

const FRAME_WIDTH = 1280;
const FRAME_HEIGHT = 720;
const WAVE_HEIGHT = 360;
const FRAME_RATE = 15;
const BACKGROUND_COLOR = '0x0b0d12';
const UNPLAYED_COLOR = '0x4a5068';
const PLAYED_COLOR = '0x8ab4ff';
const MAX_OUTPUT_SAMPLE_RATE = 48_000;
// Source durations can be estimates (VBR MP3), so only gross drift is rejected.
const DURATION_DRIFT_SECONDS = 1;
const DURATION_DRIFT_RATIO = 0.05;
const DURATION_LIMIT_TOLERANCE_SECONDS = 0.05;

interface SourceAudioProfile {
    readonly duration: number;
    readonly channels: number;
    readonly sampleRate: number;
}

export async function processAudio(input: string, overrides: Partial<VideoLimits> = {}): Promise<ProcessedMedia> {
    const limits = resolveVideoLimits(overrides);
    const deadline = createDeadline(limits.timeoutSeconds);
    const inputPath = await resolveInputPath(input);
    const format = AUDIO_FORMATS[extname(inputPath).toLowerCase()];
    if (!format) {
        throw new UsageError('Audio uploads support MP3, M4A, WAV, FLAC, OGG, and Opus files.');
    }

    const inputStat = await stat(inputPath);
    if (!inputStat.isFile()) throw new UsageError(`Input path is not a file: ${input}`);
    if (inputStat.size > limits.maxBytes) {
        throw new UsageError(`Input exceeds the file-size limit (${limits.maxBytes} bytes; default 100 MiB).`);
    }

    let temporaryDirectory: string | undefined;
    try {
        const directory = await mkdtemp(join(tmpdir(), 'clxrity-audio-'));
        temporaryDirectory = directory;
        if (process.platform !== 'win32') await chmod(directory, 0o700);

        const source = validateSourceProbe(await probeMedia(inputPath, deadline, format.demuxer), format, limits);
        const wavePath = join(directory, 'wave.png');
        const outputPath = join(directory, 'audio.mp4');

        await renderWaveform(inputPath, wavePath, format, deadline);
        await renderVideo(inputPath, wavePath, outputPath, format, source, limits, deadline);
        if (process.platform !== 'win32') await chmod(outputPath, 0o600);

        const outputStat = await stat(outputPath);
        if (outputStat.size > limits.maxBytes) {
            throw new UsageError(`Processed output exceeds the upload limit (${limits.maxBytes} bytes; default 100 MiB).`);
        }

        const duration = validateOutputProbe(await probeMedia(outputPath, deadline), source.duration, limits.maxDurationSeconds);
        await verifyNormalizedDecodability(outputPath, true, deadline);
        const poster = await generatePoster(outputPath, directory, duration, deadline);

        return {
            kind: 'audio',
            inputPath,
            outputPath,
            extension: 'mp4',
            contentType: MEDIA_MIME_TYPES.mp4,
            size: outputStat.size,
            width: FRAME_WIDTH,
            height: FRAME_HEIGHT,
            warnings: [],
            cleanup: () => rm(directory, { recursive: true, force: true }),
            duration,
            poster,
        };
    } catch (error) {
        if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
        if (error instanceof CliError) throw error;
        throw new UnsupportedImageError('Could not decode or process this audio file. Ensure it is a valid MP3, M4A, WAV, FLAC, OGG, or Opus file.');
    }
}

function validateSourceProbe(probe: FfprobeResult, format: AudioFormat, limits: VideoLimits): SourceAudioProfile {
    const names = (probe.format?.format_name ?? '').toLowerCase().split(',').map((value) => value.trim());
    if (!format.containers.some((container) => names.includes(container))) {
        throw new UnsupportedImageError('The file contents do not match its audio extension.');
    }

    const streams = probe.streams ?? [];
    if (streams.some((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1)) {
        throw new UsageError('This file contains video. Upload it as a video instead.');
    }

    const audio = streams.filter((stream) => stream.codec_type === 'audio');
    const primary = audio[0];
    if (!primary) throw new UnsupportedImageError('No decodable audio stream was found in the input file.');
    if (!format.codecs((primary.codec_name ?? '').toLowerCase())) {
        throw new UnsupportedImageError(`Unsupported audio codec: ${primary.codec_name ?? 'unknown'}.`);
    }

    const duration = maxDefinedNumber([readDurationSeconds(probe.format?.duration), readDurationSeconds(primary.duration)]);
    if (!duration) throw new UnsupportedImageError('Could not determine the audio duration.');
    if (duration > limits.maxDurationSeconds + DURATION_LIMIT_TOLERANCE_SECONDS) {
        throw new UsageError(`Audio duration exceeds the limit (${limits.maxDurationSeconds} seconds; default 600s).`);
    }

    return {
        duration,
        channels: Number.isSafeInteger(primary.channels) ? primary.channels! : 2,
        sampleRate: Number(primary.sample_rate) || MAX_OUTPUT_SAMPLE_RATE,
    };
}

function inputArguments(format: AudioFormat, inputPath: string): string[] {
    return [
        '-protocol_whitelist', 'file,pipe',
        '-f', format.demuxer,
        ...(format.demuxer === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
        '-i', inputPath,
    ];
}

// Pass 1: one image of the whole file's amplitude envelope, so the picture matches the audio.
async function renderWaveform(inputPath: string, wavePath: string, format: AudioFormat, deadline: Deadline): Promise<void> {
    await runProcess('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-threads', '2',
        ...inputArguments(format, inputPath),
        '-filter_complex', `[0:a:0]aformat=channel_layouts=mono,showwavespic=s=${FRAME_WIDTH}x${WAVE_HEIGHT}:colors=white:scale=lin[w]`,
        '-map', '[w]',
        '-frames:v', '1',
        '-c:v', 'png',
        '-an',
        wavePath,
    ], deadline, 'rendering the waveform');
    if (process.platform !== 'win32') await chmod(wavePath, 0o600);
}

// Pass 2: the played region is a bright copy of the waveform revealed by a mask sliding in with time.
async function renderVideo(
    inputPath: string,
    wavePath: string,
    outputPath: string,
    format: AudioFormat,
    source: SourceAudioProfile,
    limits: VideoLimits,
    deadline: Deadline,
): Promise<void> {
    const waveY = (FRAME_HEIGHT - WAVE_HEIGHT) / 2;
    const wave = `${FRAME_WIDTH}x${WAVE_HEIGHT}`;
    const graph = [
        '[1:v]format=gray,split=2[w1][w2]',
        `color=c=${BACKGROUND_COLOR}:s=${FRAME_WIDTH}x${FRAME_HEIGHT}:r=${FRAME_RATE},format=yuv420p[bg]`,
        `color=c=${UNPLAYED_COLOR}:s=${wave}:r=${FRAME_RATE},format=yuva420p[dimc]`,
        `color=c=${PLAYED_COLOR}:s=${wave}:r=${FRAME_RATE},format=yuva420p[brc]`,
        `color=c=black:s=${wave}:r=${FRAME_RATE},format=gray[mb]`,
        `color=c=white:s=${wave}:r=${FRAME_RATE},format=gray[mw]`,
        `[mb][mw]overlay=x=-w+w*min(t/${source.duration.toFixed(3)}\\,1):eval=frame,format=gray[mask]`,
        '[dimc][w1]alphamerge[dim]',
        '[w2][mask]blend=all_mode=multiply[wm]',
        '[brc][wm]alphamerge[bright]',
        `[bg][dim]overlay=0:${waveY}[a]`,
        `[a][bright]overlay=0:${waveY},format=yuv420p[v]`,
    ].join(';');

    await runProcess('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-threads', '4',
        ...inputArguments(format, inputPath),
        '-f', 'image2', '-c:v', 'png', '-loop', '1', '-framerate', String(FRAME_RATE), '-i', wavePath,
        '-filter_complex', graph,
        '-map', '[v]',
        '-map', '0:a:0',
        '-map_metadata', '-1',
        '-map_metadata:s', '-1',
        '-map_chapters', '-1',
        '-dn',
        '-sn',
        '-shortest',
        // One extra second lets the output check reject an over-long file instead of silently truncating it.
        '-t', String(limits.maxDurationSeconds + 1),
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-g', String(FRAME_RATE * 2),
        '-bsf:v', 'filter_units=remove_types=6',
        '-fflags', '+bitexact',
        '-flags:v', '+bitexact',
        '-movflags', '+faststart+use_metadata_tags',
        '-write_tmcd', '0',
        '-metadata', `software=${SOFTWARE_MARKER}`,
        '-metadata', `encoder=${SOFTWARE_MARKER}`,
        '-metadata:s:v:0', `encoder=${SOFTWARE_MARKER}`,
        '-metadata:s:v:0', `handler_name=${GENERIC_VIDEO_HANDLER}`,
        '-metadata:s:v:0', `language=${GENERIC_LANGUAGE}`,
        '-c:a', 'aac',
        '-b:a', '192k',
        '-flags:a', '+bitexact',
        ...(source.channels > 2 ? ['-ac', '2'] : []),
        ...(source.sampleRate > MAX_OUTPUT_SAMPLE_RATE ? ['-ar', String(MAX_OUTPUT_SAMPLE_RATE)] : []),
        '-metadata:s:a:0', `encoder=${SOFTWARE_MARKER}`,
        '-metadata:s:a:0', `handler_name=${GENERIC_AUDIO_HANDLER}`,
        '-metadata:s:a:0', `language=${GENERIC_LANGUAGE}`,
        '-fs', String(limits.maxBytes + 1),
        outputPath,
    ], deadline, 'rendering the audio video');
}

function validateOutputProbe(probe: FfprobeResult, sourceDuration: number, maxDurationSeconds: number): number {
    const names = new Set((probe.format?.format_name ?? '').toLowerCase().split(',').map((value) => value.trim()));
    if (!names.has('mp4') && !names.has('mov')) throw new UsageError('Rendered output must be an MP4-compatible container.');
    if (Array.isArray(probe.chapters) && probe.chapters.length > 0) throw new UsageError('Rendered output still contains chapters.');

    const streams = probe.streams ?? [];
    if (streams.some((stream) => stream.disposition?.attached_pic === 1)) throw new UsageError('Rendered output must not include cover art.');
    const video = streams.filter((stream) => stream.codec_type === 'video');
    const audio = streams.filter((stream) => stream.codec_type === 'audio');
    if (streams.length !== 2 || video.length !== 1 || audio.length !== 1) {
        throw new UsageError('Rendered output must contain exactly one video and one audio stream.');
    }

    const [videoStream, audioStream] = [video[0]!, audio[0]!];
    if ((videoStream.codec_name ?? '').toLowerCase() !== 'h264' || (videoStream.pix_fmt ?? '').toLowerCase() !== 'yuv420p') {
        throw new UsageError('Rendered output must use H.264 yuv420p video.');
    }
    if (videoStream.width !== FRAME_WIDTH || videoStream.height !== FRAME_HEIGHT) throw new UsageError('Rendered output has unexpected dimensions.');
    if ((audioStream.codec_name ?? '').toLowerCase() !== 'aac') throw new UsageError('Rendered output must use AAC audio.');

    validateTagAllowlist(probe.format?.tags ?? {}, new Set(['software', 'encoder', 'major_brand', 'minor_version', 'compatible_brands']), 'container');
    validateNormalizedStreamTags(videoStream.tags ?? {}, 'video', GENERIC_VIDEO_HANDLER);
    validateNormalizedStreamTags(audioStream.tags ?? {}, 'audio', GENERIC_AUDIO_HANDLER);
    if ((probe.format?.tags?.software ?? '').trim() !== SOFTWARE_MARKER) {
        throw new UsageError('Rendered output is missing the required generic software marker.');
    }

    const duration = maxDefinedNumber([
        readDurationSeconds(probe.format?.duration),
        readDurationSeconds(videoStream.duration),
        readDurationSeconds(audioStream.duration),
    ]);
    if (!duration) throw new UsageError('Rendered output does not include a valid duration.');
    if (duration > maxDurationSeconds + DURATION_LIMIT_TOLERANCE_SECONDS) {
        throw new UsageError(`Audio duration exceeds the limit (${maxDurationSeconds} seconds; default 600s).`);
    }
    if (Math.abs(duration - sourceDuration) > Math.max(DURATION_DRIFT_SECONDS, sourceDuration * DURATION_DRIFT_RATIO)) {
        throw new UsageError('Rendered output duration differs from the source; the audio may be truncated or corrupt.');
    }

    return duration;
}
