# my-vi

`my-vi` is a minimal Electron + React desktop app for Ubuntu that behaves like a CLI downloader with a terminal-first UI.

It is built for keyboard-driven YouTube downloading, not flashy UI.

## What it can do

- Terminal-style command interface (`>_`) with command history output
- Download single YouTube videos with interactive prompts
- Detect playlist links and ask if you want playlist mode
- Playlist selector with keyboard controls:
  - `ArrowUp` / `ArrowDown` move
  - `Space` toggle selection
  - `Enter` confirm
  - `a` select all, `n` clear all, `Esc` cancel
- Live progress updates in terminal and advanced panel
- Pause/resume/stop active downloads
- Re-download previous items at different quality
- Embedded media preview player (advanced mode)
- Output folder explorer (advanced mode)
- Persistent settings (output folder, quality, format defaults, theme color)

## Command reference

- `help` - list commands and usage
- `download` - guided download flow:
  - URL -> playlist prompt (if needed) -> confirm -> media -> quality
  - format is auto-selected: `audio -> mp3`, `video -> mp4`
- `stream` - URL + confirm, then download with defaults
- `fastdown` - URL and immediate download using saved defaults
- `list` - show indexed download list with status and quality
- `pausedown` - pause item by index from `list`
- `resumedown` - resume item by index from `list`
- `stopdown` - stop item by index from `list`
- `redodown` - pick existing item and re-download at selected quality
- `settings` - set defaults (`folder`, `format`, `quality`, `media`, `show`)
- `color` - set terminal color theme (`green`, `cyan`, `amber`, `white`)
- `clear` - clear terminal output log

## Quality behavior

- `best` uses best available video+audio and merges to `mp4` for video downloads
- `1080p`/`720p` cap max height while still choosing the best available streams
- `audio-best` keeps audio-focused extraction behavior

## Ubuntu requirements

Install runtime dependencies:

```bash
sudo apt update
sudo apt install -y ffmpeg
```

Install latest `yt-dlp` (recommended to reduce YouTube 403/cipher issues):

```bash
python3 -m pip install -U yt-dlp --break-system-packages
```

## Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Troubleshooting

- **yt-dlp warning shown in app:** run `yt-dlp --version` in your terminal; if missing, install/update it.
- **403 / video unavailable:** update `yt-dlp` to latest and retry.
- **Playlist URL downloaded wrong item:** in `download`, answer `no` to playlist mode for single-video behavior.
- **Player preview not opening:** verify file exists in the output folder and is supported by system codecs.

## Scope

- Current scope is YouTube-focused.
- Spotify and auth-based provider support are not included in this version.
