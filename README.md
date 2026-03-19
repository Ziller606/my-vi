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
- `search` - search YouTube by song/artist/both, then multi-select results and download
- `media` - open clickable media tile browser (recursive output folder scan), click to play in-app
- `media open|close|now|stop` - open/close browser quickly, print playback state, or stop playback and hide mini-player
- `spotifydownload` - read currently playing Spotify track and download selected YouTube match
- `spotifylogin` - open Spotify OAuth login and save user tokens for profile playlist fetch
- `spotifysearch` - search Spotify playlists, pick one, then choose fetch mode
- `spotifyplaylist` - load a Spotify playlist URL, select tracks, and queue downloads
- `spotifyfetch` - fetch playlists from your Spotify profile (use `spotifylogin` or `spotifytoken`)
- `stream` - URL + confirm, then download with defaults
- `fastdown` - URL and immediate download using saved defaults
- `list` - show indexed download list with status and quality
- `pausedown` - pause item by index from `list`
- `resumedown` - resume item by index from `list`
- `stopdown` - stop item by index from `list`
- `redodown` - pick existing item and re-download at selected quality
- `autotag` - toggle automatic metadata tagging for audio downloads (`on|off|show`)
- `dedupe` - configure duplicate policy (`off|id-only|id-and-path|show`)
- `queue` - manage queue (`show|move|remove|clear|run|run N|select`)
- `history` - show persistent command/download history (`commands|downloads|all`)
- `logs` - show persistent runtime logs (`all|info|warn|error`)
- `watchmode` - open media player for a selected completed history item
- `settings` - set defaults (`folder`, `format`, `quality`, `media`, `spotifyid`, `spotifysecret`, `spotifytoken`, `show`)
- `settings` - set defaults (`folder`, `format`, `quality`, `media`, `backgroundfx`, `backgroundfxlevel`, `spotifyid`, `spotifysecret`, `spotifytoken`, `show`)
- `color` - set terminal color theme (`green`, `cyan`, `amber`, `white`)
- `clear` - clear terminal output log
- `cancel` - abort the current interactive sequence (download/search/settings/picker)
- `Esc` (while input focused) - abort current interactive sequence, does not stop active downloads

Playback UX:
- mini player stays in the same app window (top-right), no popup window
- terminal remains usable while media keeps playing
- symbol controls: shuffle, prev, play/pause, next, repeat-all/repeat-one, online-streaming on/off, close (X), and `download` for current YouTube stream
- when online, player auto-fetches related YouTube suggestions from the current track
- click a suggestion to stream it in-app (YouTube embed), even if not downloaded locally
- animated bars follow terminal theme color

## Quality behavior
## Spotify playlist fetch modes

After loading a Spotify playlist (`spotifyplaylist` directly or via `spotifysearch`), choose:
- `select` - manual multi-select track list
- `count` - fetch N tracks from a start entry
- `random` - fetch N deterministic-random tracks from a start entry range
- each chosen Spotify track is searched on YouTube and the best close match is queued (with low-confidence logs)


- `best` uses best available video+audio and merges to `mp4` for video downloads
- `1080p`/`720p` cap max height while still choosing the best available streams
- `audio-best` keeps audio-focused extraction behavior
- audio path uses `bestaudio` extraction + MP3 conversion (`--audio-quality 0`)
- if autotag is on, metadata + cover art embedding are attempted for MP3 outputs

## Ubuntu requirements

Install runtime dependencies:

```bash
sudo apt update
sudo apt install -y ffmpeg playerctl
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

- YouTube download/search is fully supported.
- Spotify support in this version is **MPRIS current-track capture only** via desktop Spotify + `playerctl`.
- Spotify OAuth/account-auth flows are not included in this version.

## Terminal examples

```text
>_ queue
queue action? (show|move|remove|clear|run)
>_ move
queue from index:
>_ 3
queue to index:
>_ 1
```

```text
>_ dedupe
dedupe mode? (off|id-only|id-and-path|show)
>_ id-and-path
```

```text
>_ watchmode
choose history download item number to play:
>_ 2
```
