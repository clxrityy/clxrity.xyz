# Preview Worker (`/s/*`)

This Worker renders read-only share pages for canonical media keys on `/s/<key>`. Audio uploads are stored as `.mp4` (waveform video) with `kind: "audio"` metadata, and raw files keep their own extension with `kind: "file"` metadata; this Worker must understand both before they are uploaded.

Raw files are rendered from their stored `Content-Type`: `text/plain` in a `<pre>`, PDF in a same-origin `<iframe>`, and browser-native image/video/audio types in the matching element. Any other type, including active types such as HTML or SVG, gets a download card only.

## Scope

- Allowed methods: `GET`, `HEAD`
- Uses `MEDIA_BUCKET.head(key)`, plus a ranged `get` of at most the first 256 KiB for `text/plain` files (never on HEAD); no list/write
- Uses trusted `PUBLIC_BASE_URL` for canonical/raw URLs (never `Host`)
- Shared modules: `src/media-types.ts`, `src/embeds.ts`

## Local checks

Typecheck:

```bash
pnpm tsc -p worker/tsconfig.json
```

Tests:

```bash
pnpm vitest run --config worker/vitest.config.ts
```