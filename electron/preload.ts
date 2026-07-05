import { contextBridge, ipcRenderer } from "electron";
import type {
  DownloadOptions,
  PlaylistEntry,
  SearchResult,
  VideoInfo,
} from "./services/downloadService.js";
import type { AppSettings } from "./services/settingsService.js";

type DownloadProgressEvent = {
  requestId: string;
  percent: number;
  speed: string | null;
  eta: string | null;
  message: string;
};

type DownloadCompleteEvent = {
  requestId: string;
  outputPath: string | null;
};

type DownloadErrorEvent = {
  requestId: string;
  message: string;
};
type DownloadStateEvent = {
  requestId: string;
};

type PlayerStateSnapshot = {
  visible: boolean;
  label: string | null;
  source: "local" | "youtube" | null;
  isPlaying: boolean;
  isAudio: boolean;
  artworkUrl: string | null;
  onlineStreamingEnabled: boolean;
  mediaShuffle: boolean;
  repeatMode: "all" | "one";
  canDownloadStream: boolean;
  streamSuggestions: Array<{ id: string; title: string; uploader: string | null; url: string }>;
  streamSuggestionsLoading: boolean;
};

type QueueTask = {
  id: string;
  title: string;
  url: string;
  outputDir: string;
  mediaType: "audio" | "video";
  format: "mp3" | "mp4";
  quality: "best" | "1080p" | "720p" | "audio-best";
  createdAt: number;
  videoId: string | null;
};

type QueueStateEvent = {
  activeTaskId: string | null;
  items: QueueTask[];
};

type MediaFileEntry = {
  absolutePath: string;
  relativePath: string;
  type: "audio" | "video";
  downloadedAt: number;
};

type VideoInfoWithEntries = VideoInfo & { entries: PlaylistEntry[] };

const api = {
  requirements: () => ipcRenderer.invoke("env:requirements") as Promise<{ ytDlpInstalled: boolean }>,
  loadSettings: () => ipcRenderer.invoke("settings:load") as Promise<AppSettings>,
  saveSettings: (settings: AppSettings) =>
    ipcRenderer.invoke("settings:save", settings) as Promise<AppSettings>,
  pickFolder: () => ipcRenderer.invoke("system:pickFolder") as Promise<string | null>,
  listDir: (targetPath: string) =>
    ipcRenderer.invoke("system:listDir", targetPath) as Promise<
      | { ok: true; entries: Array<{ name: string; isDirectory: boolean }> }
      | { ok: false; message: string }
    >,
  openPath: (targetPath: string) => ipcRenderer.invoke("system:openPath", targetPath) as Promise<void>,
  listMediaFiles: (rootPath: string) =>
    ipcRenderer.invoke("media:list", rootPath) as Promise<
      | { ok: true; files: MediaFileEntry[] }
      | { ok: false; message: string }
    >,
  getInfo: (url: string) =>
    ipcRenderer.invoke("download:getInfo", url) as Promise<VideoInfoWithEntries>,
  search: (query: string, limit = 20) =>
    ipcRenderer.invoke("download:search", query, limit) as Promise<SearchResult[]>,
  resolveYoutubePlayable: (url: string) =>
    ipcRenderer.invoke("youtube:resolvePlayable", url) as Promise<string>,
  spotifyCurrentTrack: () =>
    ipcRenderer.invoke("spotify:currentTrack") as Promise<{
      title: string;
      artist: string;
      album: string | null;
      query: string;
    }>,
  spotifyPlaylistTracks: (playlistUrl: string) =>
    ipcRenderer.invoke("spotify:playlistTracks", playlistUrl) as Promise<{
      playlistName: string;
      tracks: Array<{ id: string; title: string; artist: string; query: string }>;
    }>,
  spotifySearchPlaylists: (query: string, limit = 15) =>
    ipcRenderer.invoke("spotify:searchPlaylists", query, limit) as Promise<
      Array<{ id: string; name: string; owner: string; url: string; tracksTotal: number }>
    >,
  spotifyUserPlaylists: (limit = 50) =>
    ipcRenderer.invoke("spotify:userPlaylists", limit) as Promise<
      Array<{ id: string; name: string; owner: string; url: string; tracksTotal: number }>
    >,
  spotifyLogin: () => ipcRenderer.invoke("spotify:login") as Promise<{ ok: boolean }>,
  youtubeLogin: () => ipcRenderer.invoke("youtube:login") as Promise<{ ok: boolean }>,
  podcastsRecommend: (options?: {
    topics?: string[];
    source?: "youtube" | "spotify" | "both";
    limit?: number;
  }) =>
    ipcRenderer.invoke("podcasts:recommend", options) as Promise<
      Array<{
        id: string;
        source: "youtube" | "spotify";
        title: string;
        url: string;
        publisher: string | null;
        durationSec: number | null;
        topic: string;
      }>
    >,
  pinPlayerWindow: () => ipcRenderer.invoke("player:pin") as Promise<{ pinned: boolean }>,
  unpinPlayerWindow: () => ipcRenderer.invoke("player:unpin") as Promise<{ pinned: boolean }>,
  isPlayerPinned: () => ipcRenderer.invoke("player:isPinned") as Promise<{ pinned: boolean }>,
  setPlayerWindowBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke("player:setBounds", bounds) as Promise<{ ok: boolean }>,
  sendPlayerState: (payload: PlayerStateSnapshot) =>
    ipcRenderer.send("player:state:update", payload),
  sendPlayerControl: (payload: {
    action:
      | "playPause"
      | "next"
      | "previous"
      | "toggleShuffle"
      | "toggleRepeat"
      | "toggleOnline"
      | "stop"
      | "downloadCurrentStream"
      | "playSuggestion";
    suggestionUrl?: string;
  }) => ipcRenderer.send("player:control", payload),
  startDownload: (options: DownloadOptions) =>
    ipcRenderer.invoke("download:start", options) as Promise<{ started: boolean }>,
  startGrab: (options: { requestId?: string; url: string; filename?: string; outputDir?: string }) =>
    ipcRenderer.invoke("download:grab", options) as Promise<{ started: boolean; requestId: string }>,
  refreshUrl: (requestId: string, newUrl: string, force?: boolean) =>
    ipcRenderer.invoke("download:refreshUrl", { requestId, newUrl, force }) as Promise<{ ok: boolean; message?: string; canForce?: boolean }>,
  cancelDownload: (requestId: string) =>
    ipcRenderer.invoke("download:cancel", requestId) as Promise<{ cancelled: boolean }>,
  pauseDownload: (requestId: string) =>
    ipcRenderer.invoke("download:pause", requestId) as Promise<{ paused: boolean }>,
  resumeDownload: (requestId: string) =>
    ipcRenderer.invoke("download:resume", requestId) as Promise<{ resumed: boolean }>,
  stopDownload: (requestId: string) =>
    ipcRenderer.invoke("download:stop", requestId) as Promise<{ stopped: boolean }>,
  queueGet: () =>
    ipcRenderer.invoke("runtime:queueGet") as Promise<QueueStateEvent>,
  queueMove: (fromIndex: number, toIndex: number) =>
    ipcRenderer.invoke("runtime:queueMove", fromIndex, toIndex) as Promise<{ ok: boolean }>,
  queueRemove: (index: number) =>
    ipcRenderer.invoke("runtime:queueRemove", index) as Promise<{ ok: boolean }>,
  queueClear: () =>
    ipcRenderer.invoke("runtime:queueClear") as Promise<{ ok: boolean }>,
  queueRun: () => ipcRenderer.invoke("runtime:queueRun") as Promise<{ ok: boolean }>,
  queueRunCount: (count: number) =>
    ipcRenderer.invoke("runtime:queueRunCount", count) as Promise<{ ok: boolean; count: number }>,
  queueRunSelected: (indices: number[]) =>
    ipcRenderer.invoke("runtime:queueRunSelected", indices) as Promise<{ ok: boolean; count: number }>,
  historyGet: (kind: "commands" | "downloads" | "all", limit = 100) =>
    ipcRenderer.invoke("runtime:historyGet", kind, limit) as Promise<{
      commands?: Array<{ id: string; ts: number; command: string }>;
      downloads?: Array<{
        id: string;
        ts: number;
        title: string;
        url: string;
        mediaType: "audio" | "video";
        format: "mp3" | "mp4";
        quality: "best" | "1080p" | "720p" | "audio-best";
        status: "queued" | "running" | "done" | "error" | "stopped" | "deduped";
        outputPath: string | null;
        message: string | null;
        videoId: string | null;
      }>;
    }>,
  logsGet: (level: "all" | "info" | "warn" | "error", limit = 100) =>
    ipcRenderer.invoke("runtime:logsGet", level, limit) as Promise<
      Array<{
        id: string;
        ts: number;
        level: "info" | "warn" | "error";
        message: string;
        context?: Record<string, string>;
      }>
    >,
  appendCommand: (command: string) =>
    ipcRenderer.invoke("runtime:appendCommand", command) as Promise<{ ok: boolean }>,
  dedupeGet: () =>
    ipcRenderer.invoke("runtime:dedupeGet") as Promise<"off" | "id-only" | "id-and-path">,
  dedupeSet: (mode: "off" | "id-only" | "id-and-path") =>
    ipcRenderer.invoke("runtime:dedupeSet", mode) as Promise<"off" | "id-only" | "id-and-path">,
  autotagGet: () => ipcRenderer.invoke("runtime:autotagGet") as Promise<boolean>,
  autotagSet: (enabled: boolean) =>
    ipcRenderer.invoke("runtime:autotagSet", enabled) as Promise<boolean>,
  onDownloadProgress: (callback: (event: DownloadProgressEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadProgressEvent) => callback(payload);
    ipcRenderer.on("download:progress", listener);
    return () => ipcRenderer.off("download:progress", listener);
  },
  onDownloadComplete: (callback: (event: DownloadCompleteEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadCompleteEvent) => callback(payload);
    ipcRenderer.on("download:complete", listener);
    return () => ipcRenderer.off("download:complete", listener);
  },
  onDownloadError: (callback: (event: DownloadErrorEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadErrorEvent) => callback(payload);
    ipcRenderer.on("download:error", listener);
    return () => ipcRenderer.off("download:error", listener);
  },
  onDownloadPaused: (callback: (event: DownloadStateEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadStateEvent) => callback(payload);
    ipcRenderer.on("download:paused", listener);
    return () => ipcRenderer.off("download:paused", listener);
  },
  onDownloadResumed: (callback: (event: DownloadStateEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadStateEvent) => callback(payload);
    ipcRenderer.on("download:resumed", listener);
    return () => ipcRenderer.off("download:resumed", listener);
  },
  onDownloadStopped: (callback: (event: DownloadStateEvent) => void) => {
    const listener = (_evt: unknown, payload: DownloadStateEvent) => callback(payload);
    ipcRenderer.on("download:stopped", listener);
    return () => ipcRenderer.off("download:stopped", listener);
  },
  onQueueState: (callback: (event: QueueStateEvent) => void) => {
    const listener = (_evt: unknown, payload: QueueStateEvent) => callback(payload);
    ipcRenderer.on("runtime:queueState", listener);
    return () => ipcRenderer.off("runtime:queueState", listener);
  },
  onCompanionCommand: (
    callback: (event: { command: string; source: "rest" | "ws" }) => void
  ) => {
    const listener = (
      _evt: unknown,
      payload: { command: string; source: "rest" | "ws" }
    ) => callback(payload);
    ipcRenderer.on("companion:command", listener);
    return () => ipcRenderer.off("companion:command", listener);
  },
  onPlayerState: (callback: (event: PlayerStateSnapshot) => void) => {
    const listener = (_evt: unknown, payload: PlayerStateSnapshot) => callback(payload);
    ipcRenderer.on("player:state", listener);
    return () => ipcRenderer.off("player:state", listener);
  },
  onPlayerControl: (callback: (event: {
    action:
      | "playPause"
      | "next"
      | "previous"
      | "toggleShuffle"
      | "toggleRepeat"
      | "toggleOnline"
      | "stop"
      | "downloadCurrentStream"
      | "playSuggestion";
    suggestionUrl?: string;
  }) => void) => {
    const listener = (
      _evt: unknown,
      payload: {
        action:
          | "playPause"
          | "next"
          | "previous"
          | "toggleShuffle"
          | "toggleRepeat"
          | "toggleOnline"
          | "stop"
          | "downloadCurrentStream"
          | "playSuggestion";
        suggestionUrl?: string;
      }
    ) => callback(payload);
    ipcRenderer.on("player:control", listener);
    return () => ipcRenderer.off("player:control", listener);
  },
  onPlayerPinned: (callback: (event: { pinned: boolean }) => void) => {
    const listener = (_evt: unknown, payload: { pinned: boolean }) => callback(payload);
    ipcRenderer.on("player:pinned", listener);
    return () => ipcRenderer.off("player:pinned", listener);
  },
};

contextBridge.exposeInMainWorld("ytCliApi", api);
