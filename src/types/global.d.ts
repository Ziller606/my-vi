type MediaType = "audio" | "video";
type DownloadFormat = "mp3" | "mp4";
type Quality = "best" | "1080p" | "720p" | "audio-best";

type AppSettings = {
  outputDir: string;
  defaultFormat: DownloadFormat;
  defaultQuality: Quality;
  defaultMediaType: MediaType;
  theme: "green" | "cyan" | "amber" | "white" | "blue" | "rose" | "purple" | "orange";
  faultyBackgroundEnabled: boolean;
  lyricsBackgroundEnabled: boolean;
  backgroundFxLevel: "low" | "medium" | "high";
  backgroundFxMood: "calm" | "normal" | "wild";
  autoSortByType: boolean;
  autoSortMode: "none" | "media" | "idm";
  grabConcurrency: number;
  concurrentFragments: number;
  companionApiEnabled: boolean;
  companionApiPort: number;
  onlineStreamingEnabled: boolean;
  podcastInterests: string[];
  podcastSource: "youtube" | "spotify" | "both";
  podcastAutoRefreshEnabled: boolean;
  spotifyClientId: string;
  spotifyClientSecret: string;
  spotifyAccessToken: string;
  spotifyRefreshToken: string;
  spotifyAccessTokenExpiresAt: number;
  youtubeClientId: string;
  youtubeLoginEnabled: boolean;
  youtubeAccessToken: string;
  youtubeRefreshToken: string;
  youtubeAccessTokenExpiresAt: number;
  playerPinnedByDefault: boolean;
  playerAlwaysOnTop: boolean;
  playerAllWorkspaces: boolean;
  playerWindowBounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
};

type VideoInfo = {
  id: string;
  title: string;
  duration: number | null;
  uploader: string | null;
  webpageUrl: string;
  thumbnail: string | null;
  isPlaylist: boolean;
  entriesCount: number;
  entries: PlaylistEntry[];
};

type PlaylistEntry = {
  id: string;
  title: string;
  url: string;
};

type SearchResult = {
  id: string;
  title: string;
  url: string;
  uploader: string | null;
  duration: number | null;
};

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

type RuntimeQueueTask = {
  id: string;
  title: string;
  url: string;
  outputDir: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
  createdAt: number;
  videoId: string | null;
  taskType: "yt-dlp" | "grab";
  grabConcurrency?: number;
  playlistGroupDir?: string;
};

type RuntimeQueueState = {
  activeTaskId: string | null;
  items: RuntimeQueueTask[];
};

type RuntimeCommandHistory = {
  id: string;
  ts: number;
  command: string;
};

type RuntimeDownloadHistory = {
  id: string;
  ts: number;
  title: string;
  url: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
  status: "queued" | "running" | "done" | "error" | "stopped" | "deduped";
  outputPath: string | null;
  message: string | null;
  videoId: string | null;
};

type RuntimeLog = {
  id: string;
  ts: number;
  level: "info" | "warn" | "error";
  message: string;
  context?: Record<string, string>;
};

type MediaFileEntry = {
  absolutePath: string;
  relativePath: string;
  type: "audio" | "video";
  downloadedAt: number;
};

type SpotifyPlaylistTrack = {
  id: string;
  title: string;
  artist: string;
  query: string;
};

type SpotifyPlaylistSummary = {
  id: string;
  name: string;
  owner: string;
  url: string;
  tracksTotal: number;
};

type PodcastSuggestion = {
  id: string;
  source: "youtube" | "spotify";
  title: string;
  url: string;
  publisher: string | null;
  durationSec: number | null;
  topic: string;
};

type DownloadOptions = {
  requestId: string;
  title?: string;
  url: string;
  outputDir: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
  playlistGroupDir?: string;
};

type GrabOptions = {
  requestId?: string;
  url: string;
  filename?: string;
  outputDir?: string;
  concurrency?: number;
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

interface Window {
  ytCliApi: {
    requirements: () => Promise<{ ytDlpInstalled: boolean; aria2cInstalled: boolean }>;
    loadSettings: () => Promise<AppSettings>;
    saveSettings: (settings: AppSettings) => Promise<AppSettings>;
    pickFolder: () => Promise<string | null>;
    listDir: (targetPath: string) => Promise<
      | { ok: true; entries: Array<{ name: string; isDirectory: boolean }> }
      | { ok: false; message: string }
    >;
    listMediaFiles: (rootPath: string) => Promise<
      | { ok: true; files: MediaFileEntry[] }
      | { ok: false; message: string }
    >;
    openPath: (targetPath: string) => Promise<void>;
    getInfo: (url: string) => Promise<VideoInfo>;
    search: (query: string, limit?: number) => Promise<SearchResult[]>;
    resolveYoutubePlayable: (url: string) => Promise<string>;
    spotifyCurrentTrack: () => Promise<{
      title: string;
      artist: string;
      album: string | null;
      query: string;
    }>;
    spotifyPlaylistTracks: (
      playlistUrl: string
    ) => Promise<{ playlistName: string; tracks: SpotifyPlaylistTrack[] }>;
    spotifySearchPlaylists: (query: string, limit?: number) => Promise<SpotifyPlaylistSummary[]>;
    spotifyUserPlaylists: (limit?: number) => Promise<SpotifyPlaylistSummary[]>;
    spotifyLogin: () => Promise<{ ok: boolean }>;
    youtubeLogin: () => Promise<{ ok: boolean }>;
    podcastsRecommend: (options?: {
      topics?: string[];
      source?: "youtube" | "spotify" | "both";
      limit?: number;
    }) => Promise<PodcastSuggestion[]>;
    pinPlayerWindow: () => Promise<{ pinned: boolean }>;
    unpinPlayerWindow: () => Promise<{ pinned: boolean }>;
    isPlayerPinned: () => Promise<{ pinned: boolean }>;
    setPlayerWindowBounds: (bounds: { x: number; y: number; width: number; height: number }) => Promise<{ ok: boolean }>;
    sendPlayerState: (payload: PlayerStateSnapshot) => void;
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
    }) => void;
    startDownload: (options: DownloadOptions) => Promise<{ started: boolean }>;
    startGrab: (options: GrabOptions) => Promise<{ started: boolean; requestId: string }>;
    refreshUrl: (requestId: string, newUrl: string, force?: boolean) => Promise<{ ok: boolean; message?: string; canForce?: boolean }>;
    cancelDownload: (requestId: string) => Promise<{ cancelled: boolean }>;
    pauseDownload: (requestId: string) => Promise<{ paused: boolean }>;
    resumeDownload: (requestId: string) => Promise<{ resumed: boolean }>;
    stopDownload: (requestId: string) => Promise<{ stopped: boolean }>;
    queueGet: () => Promise<RuntimeQueueState>;
    queueMove: (fromIndex: number, toIndex: number) => Promise<{ ok: boolean }>;
    queueRemove: (index: number) => Promise<{ ok: boolean }>;
    queueClear: () => Promise<{ ok: boolean }>;
    queueRun: () => Promise<{ ok: boolean }>;
    queueRunCount: (count: number) => Promise<{ ok: boolean; count: number }>;
    queueRunSelected: (indices: number[]) => Promise<{ ok: boolean; count: number }>;
    historyGet: (
      kind: "commands" | "downloads" | "all",
      limit?: number
    ) => Promise<{ commands?: RuntimeCommandHistory[]; downloads?: RuntimeDownloadHistory[] }>;
    logsGet: (
      level: "all" | "info" | "warn" | "error",
      limit?: number
    ) => Promise<RuntimeLog[]>;
    appendCommand: (command: string) => Promise<{ ok: boolean }>;
    dedupeGet: () => Promise<"off" | "id-only" | "id-and-path">;
    dedupeSet: (mode: "off" | "id-only" | "id-and-path") => Promise<"off" | "id-only" | "id-and-path">;
    autotagGet: () => Promise<boolean>;
    autotagSet: (enabled: boolean) => Promise<boolean>;
    onDownloadProgress: (
      callback: (event: DownloadProgressEvent) => void
    ) => () => void;
    onDownloadComplete: (
      callback: (event: DownloadCompleteEvent) => void
    ) => () => void;
    onDownloadError: (callback: (event: DownloadErrorEvent) => void) => () => void;
    onDownloadPaused: (callback: (event: DownloadStateEvent) => void) => () => void;
    onDownloadResumed: (callback: (event: DownloadStateEvent) => void) => () => void;
    onDownloadStopped: (callback: (event: DownloadStateEvent) => void) => () => void;
    onQueueState: (callback: (event: RuntimeQueueState) => void) => () => void;
    onCompanionCommand: (callback: (event: { command: string; source: "rest" | "ws" }) => void) => () => void;
    onPlayerState: (callback: (event: PlayerStateSnapshot) => void) => () => void;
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
    }) => void) => () => void;
    onPlayerPinned: (callback: (event: { pinned: boolean }) => void) => () => void;
  };
}
