type MediaType = "audio" | "video";
type DownloadFormat = "mp3" | "mp4";
type Quality = "best" | "1080p" | "720p" | "audio-best";

type AppSettings = {
  outputDir: string;
  defaultFormat: DownloadFormat;
  defaultQuality: Quality;
  defaultMediaType: MediaType;
  theme: "green" | "cyan" | "amber" | "white";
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

type DownloadOptions = {
  requestId: string;
  url: string;
  outputDir: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
};

interface Window {
  ytCliApi: {
    requirements: () => Promise<{ ytDlpInstalled: boolean }>;
    loadSettings: () => Promise<AppSettings>;
    saveSettings: (settings: AppSettings) => Promise<AppSettings>;
    pickFolder: () => Promise<string | null>;
    listDir: (targetPath: string) => Promise<
      | { ok: true; entries: Array<{ name: string; isDirectory: boolean }> }
      | { ok: false; message: string }
    >;
    openPath: (targetPath: string) => Promise<void>;
    getInfo: (url: string) => Promise<VideoInfo>;
    startDownload: (options: DownloadOptions) => Promise<{ started: boolean }>;
    cancelDownload: (requestId: string) => Promise<{ cancelled: boolean }>;
    pauseDownload: (requestId: string) => Promise<{ paused: boolean }>;
    resumeDownload: (requestId: string) => Promise<{ resumed: boolean }>;
    stopDownload: (requestId: string) => Promise<{ stopped: boolean }>;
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
  };
}
