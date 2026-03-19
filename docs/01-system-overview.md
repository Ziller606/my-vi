# System Overview

## Purpose

`my-vi` is a terminal-first desktop app for media download and playback automation.

## Tech Stack

- Electron (desktop shell + native integration)
- React + TypeScript (renderer UI)
- Vite (frontend build/dev)
- `yt-dlp` + `ffmpeg` (download and media processing)

## Main Layers

- `electron/main.ts`
  - Creates window
  - Handles IPC
  - Runs downloader, queue, Spotify API helpers
  - Persists settings/runtime state
- `electron/preload.ts`
  - Safe API bridge from renderer to main process
- `src/App.tsx`
  - Command parser flow
  - Prompt state machine
  - Player/background/lyrics UI logic
- `src/components/*`
  - Terminal and advanced panel rendering
- `electron/services/*`
  - `settingsService.ts`
  - `runtimeStateService.ts`
  - `downloadService.ts`

## Persistent Data

Stored in Electron `userData`:

- settings JSON (output folder, defaults, Spotify creds/tokens, visual settings)
- runtime JSON (queue, logs, command/download history, dedupe/autotag state)

Renderer local cache:

- lyrics cache in `localStorage` keyed by track identity.

## Primary User Flows

1. Enter command in terminal prompt
2. Prompt steps collect options
3. Renderer calls preload API
4. Main process executes tasks and emits events
5. Renderer updates logs/progress/UI state
