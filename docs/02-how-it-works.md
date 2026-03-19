# How It Works

## Command Flow

1. User types a command (`download`, `queue`, `spotifyfetch`, etc.)
2. `parseCommand()` validates the command
3. `App.tsx` opens an interactive prompt flow when needed
4. Prompt data is validated and transformed into task options
5. Task is sent through `window.ytCliApi` to Electron main process

## Download Engine

- Main process starts `yt-dlp` child process via `downloadService.ts`
- Progress output is parsed and streamed back to renderer
- Queue manager enforces ordering and supports move/remove/run/select
- Format behavior:
  - audio path targets MP3
  - video path targets MP4

## Spotify Integration

- Current track capture on Linux via `playerctl` (`spotifydownload`)
- OAuth flow for account playlist fetch (`spotifylogin`)
- Playlist search/fetch flows map Spotify tracks to YouTube search results

## Player + UI

- Local files use `<audio>` / `<video>`
- YouTube stream uses embed mode
- Mini-player stays in the same window while terminal remains interactive
- Suggestions can continue playback from related YouTube results

## Lyrics

- Lyrics fetched from LRCLIB with fallback query variants
- Synced LRC lines are parsed and highlighted by playback time
- Auto-scroll follows active line (or progress for plain lyrics)
- Lyrics can be background mode and can be toggled on/off
- Fetched lyrics are cached locally for future playback

## Background System

- Theme-adaptive animated layers keyed to terminal accent color
- Random variant rotation every few minutes
- Extra layers activate based on state:
  - playback-active effects
  - download-active effects
- Layering remains non-blocking (`pointer-events: none`, low z-index)
