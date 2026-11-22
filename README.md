# img.clxrity.xyz

Standalone Node 24+ CLI for uploading, listing, and deleting publicly hosted images, videos, audio, and arbitrary files, backed by Cloudflare R2. A small read-only Cloudflare Worker supplies rich share-link previews; raw media remains served directly by R2.

**The media is public.** Removing file metadata does not anonymize visible/audio content, your chosen public filename, or the server's upload time.

## Commands

```bash
pnpm upload ~/path/to/image
pnpm upload ~/path/to/image sunset
pnpm run list --limit 10
pnpm run remove sunset.jpg
```

after a [global install](#global-install), the same commands become:

```bash
clxrity-img upload ~/path/to/image
clxrity-img upload ~/Movies/clip.mov clip --color coral --title coral --description
clxrity-img upload ~/Movies/clip.mp4 --color
clxrity-img upload ~/Music/song.flac song --title "My song" --artist "Me"
clxrity-img upload ~/logs/build.log --title "CI build #42"
clxrity-img upload ~/Documents/report.pdf report
clxrity-img list --limit 10
clxrity-img remove sunset.jpg
```

successful uploads print two labeled lines: a share link and a raw URL.

```txt
Share: https://img.clxrity.xyz/s/clip.mp4
Raw: https://img.clxrity.xyz/clip.mp4
```

> [!TIP]
>
> The share link requires the Worker setup [below](#preview-worker-setup). Existing raw URLs remain unchanged, including direct video playback, HEAD, and byte-range seeking.

### Preview flags

| Flag | Meaning |
| --- | --- |
| omitted | inherit the configured default |
| `--color coral` | use a CSS named color, `blurple`, `#RGB`, or `#RRGGBB` |
| `--color` / `--color transparent` / `--color ""` | transparent: omit the color hint |
| `--title "My title"` | replace the title; `--title ""` clears a configured title |
| `--description "My description"` | replace the description |
| `--description` / `--description ""` | clear a configured description |
| `--artist "Name"` | audio only: artist shown on the preview page; `--artist ""` clears the configured default |

`--title` is **required** for audio; a configured default title does not satisfy it.

### User config

you can also place a JSON config file at:

- `$XDG_CONFIG_HOME/clxrity-img/config.json`, or
- `~/.config/clxrity-img/config.json`

example:

```json
{
  "r2AccountId": "your-cloudflare-account-id",
  "r2AccessKeyId": "your-r2-access-key-id",
  "r2SecretAccessKey": "your-r2-secret-access-key",
  "r2Bucket": "your-r2-bucket-name",
  "publicBaseUrl": "https://img.clxrity.xyz",
  "embedDefaults": {
    "color": "blurple",
    "title": "",
    "description": ""
  },
  "audioDefaults": {
    "artist": ""
  },
  "videoLimits": {
    "maxBytes": 104857600,
    "maxDurationSeconds": 600,
    "timeoutSeconds": 600
  },
  "fileLimits": {
    "maxBytes": 104857600
  }
}
```

```bash
chmod 700 ~/.config/clxrity-img
chmod 600 ~/.config/clxrity-img/config.json
```

### Listing

`list` shows the latest 20 objects by default. Use `--limit N`, `--all`, `--prefix sunset`, or `--json`. `--all` and `--limit` are mutually exclusive. each item shows its kind (`image`, `video`, `audio`, or `file`); `.mp4` items cost one extra metadata request each, because audio and video share that extension. text times include the timezone; JSON uses UTC ISO timestamps. the displayed filename is the authoritative removable ID (including its extension).

### Supported inputs

<details>
  <summary>videos</summary>

- install **[FFmpeg](https://ffmpeg.org/)** and [**FFprobe**](https://ffmpeg.org/ffprobe.html) on `PATH`, with `libx264` and AAC support.

macOS:
```bash
brew install ffmpeg
```

- MOV / MP4 -> MP4, fully re-encoded H.264/yuv420p with optional AAC audio and faststart.
- default **100 MiB** input/output, **10 minutes** duration, **10 minutes** processing timeout; configurable through `videoLimits` above.
- safety guards: at most **33,177,600 pixels/frame** and **120 fps**. invalid/corrupt files and HDR/unsupported transfer characteristics are rejected rather than silently changed.
- preserve resolution, orientation, aspect, frame rate, and audio, except padding odd dimensions for codec compatibility. encoding is lossy; no automatic downscaling or silent truncation.
- remove source global/stream descriptive tags, author/device/location/dates, chapters, attachments, telemetry/timecode and extra streams. only a generic `clxrity-img` software/encoder marker is added; structural codec/timing/color fields remain necessary.
- each video receives a scrubbed JPEG poster. preview title/description/color stay in object metadata, not in the file.

</details>

<details>
  <summary>audio</summary>

- requires the same FFmpeg/FFprobe install as video.
- MP3, M4A (AAC/ALAC), WAV (PCM), FLAC, OGG (Vorbis/Opus/FLAC) and Opus input. file contents must match the extension; files containing real video are rejected (use a video upload).
- **the raw URL is a video, not an audio file.** every upload is rendered to a 1280x720 H.264/AAC `.mp4` so Discord and similar services play it inline. the picture is the file's own waveform; the portion already played is highlighted as playback progresses. the stored audio is lossy AAC (192 kbps; surround is downmixed to stereo and rates above 48 kHz are resampled).
- same limits as video: **100 MiB**, **10 minutes**, **10-minute** processing timeout (`videoLimits`).
- all source tags, cover art, and chapters are removed. title and artist are stored only in object metadata (never in the file) and shown on the preview page. the preview poster is a still of the waveform.
- deploy the updated Worker **before** uploading audio; older Workers answer `422` for audio previews.

</details>

<details>
  <summary>other files (<code>.txt</code>, <code>.log</code>, <code>.pdf</code>, …)</summary>

any input that is not one of the image, video, or audio formats here is uploaded **as-is**. extensionless inputs that turn out to be images (by their magic bytes) are still converted as images.

- **text** (any UTF-8 file without NULs, whatever its extension: `.txt`, `.log`, `.md`, `.json`, `.csv`, source code, `LICENSE`, …) is served as `text/plain; charset=utf-8`. the share page shows up to the first **256 KiB** in a monospaced block, with ANSI color codes removed; the first few lines become the link-preview description unless you pass `--description`.
- **HTML, SVG-as-XML, JS and other markup are served as plain text**, never as their real type, so nothing uploaded can run script on the media domain.
- **embedded natively** on the share page: PDF (`.pdf`), images (`.bmp`, `.ico`, `.apng`), video (`.webm`, `.ogv`, `.m4v`), and audio (`.aac`, `.weba`).
- **everything else** (archives, office documents, fonts, unknown binaries) is stored with `Content-Disposition: attachment` and gets a download card.
- the file keeps its extension (lowercased). an extensionless file becomes `.txt` or `.bin` from its contents. a custom name may change a raw file's extension (`upload app.log.1 app.log`), except to one reserved for converted media (`.jpg`, `.png`, `.gif`, `.mp4`, or any image/video/audio input extension).
- default limit is **100 MiB**, configurable via `fileLimits.maxBytes` up to 5 GiB (R2's single-upload limit).
- ⚠️ **metadata is NOT removed from non-text files.** PDFs, office documents, archives, etc. may carry author names, software, timestamps, file paths or EXIF. the CLI prints a warning for each such upload.
- deploy the updated Worker **before** uploading files; older Workers answer `404` for file share links (raw URLs still work).

</details>

<details>
  <summary>images</summary>

original identifying EXIF/GPS/XMP/IPTC metadata is stripped. JPEG receives fresh generic software metadata; PNG receives only a generic software text marker. GIF may omit the marker. existing GIF animation timing and loops are preserved.

#### Limits

- **100 MiB** per image
- **512** frames
- **60-second** processing timeout
- **100 million** cumulative decoded pixels

##### Same output format (re-encoded, not byte-for-byte unchanged)

- JPEG / JPG
- PNG
- GIF

##### Converted for compatibility

- SVG -> PNG
- WebP -> PNG
- AVIF -> PNG
- TIFF -> PNG
- Animated WebP -> GIF

</details>

### Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm verify:package
pnpm worker:test
pnpm worker:typecheck
```

### Global install

```bash
pnpm install
pnpm build
npm link --ignore-scripts
clxrity-img --version
```

> [!TIP]
> 
> to exercise an actual package/global-bin install without touching your real global packages or shell config: `pnpm verify:package --install`. it creates and removes a temporary isolated installation, may download dependencies, and contacts no image bucket.

---

#### References

- [R2 custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/)
- [R2 credentials](https://developers.cloudflare.com/r2/api/s3/tokens/)
- [consistency/caching](https://developers.cloudflare.com/r2/reference/consistency/)
- [Sharp formats](https://sharp.pixelplumbing.com/install/).
