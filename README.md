# my-vi

`my-vi` is a terminal-first Electron desktop app for media download and playback workflows on Linux.

It combines CLI-style commands with modern UI conveniences like progress bars, queue management, media browser, mini-player, background effects, Spotify-assisted flows, and lyric overlays.

## What It Does

- Command-driven YouTube download/search
- Playlist picking with keyboard multi-select
- Queue, dedupe, history, and runtime logs
- In-app media browser and mini-player
- Spotify helpers:
  - current-track to YouTube (`spotifydownload`)
  - playlist search/fetch (`spotifysearch`, `spotifyplaylist`, `spotifyfetch`)
  - OAuth login (`spotifylogin`)
- Animated terminal-themed backgrounds and lyric overlay
- Linux AppImage packaging (`npm run dist:linux`)

## Quick Start (Development)

```bash
npm install
npm run dev
```

## Build And Package

```bash
npm run build
npm run dist:linux
```

Output artifact:

- `dist/my-vi-0.1.0.AppImage`

## Run Packaged App

```bash
./dist/my-vi-0.1.0.AppImage --no-sandbox
```

## Core Commands

- `help`, `download`, `stream`, `fastdown`, `search`
- `media`, `watchmode`
- `queue`, `list`, `pausedown`, `resumedown`, `stopdown`, `redodown`
- `autotag`, `dedupe`, `history`, `logs`
- `spotifydownload`, `spotifylogin`, `spotifysearch`, `spotifyplaylist`, `spotifyfetch`
- `settings`, `color`, `backgroundfxnext`, `clear`, `cancel`

## Runtime Dependencies (Ubuntu)

```bash
sudo apt update
sudo apt install -y ffmpeg playerctl
python3 -m pip install -U yt-dlp --break-system-packages
```

## Documentation

See `docs/` for full docs:

- `docs/01-system-overview.md`
- `docs/02-how-it-works.md`
- `docs/03-run-and-release.md`
- `docs/04-github-publish.md`

## Troubleshooting

- Blank packaged window: ensure build uses relative asset paths (`base: "./"` already set).
- Linux sandbox crash: launch packaged app with `--no-sandbox` (already in desktop launcher).
- `yt-dlp` errors: update `yt-dlp` and retry.
