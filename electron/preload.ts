import { contextBridge, ipcRenderer } from "electron";
import type {
  DownloadOptions,
  PlaylistEntry,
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
  getInfo: (url: string) =>
    ipcRenderer.invoke("download:getInfo", url) as Promise<VideoInfoWithEntries>,
  startDownload: (options: DownloadOptions) =>
    ipcRenderer.invoke("download:start", options) as Promise<{ started: boolean }>,
  cancelDownload: (requestId: string) =>
    ipcRenderer.invoke("download:cancel", requestId) as Promise<{ cancelled: boolean }>,
  pauseDownload: (requestId: string) =>
    ipcRenderer.invoke("download:pause", requestId) as Promise<{ paused: boolean }>,
  resumeDownload: (requestId: string) =>
    ipcRenderer.invoke("download:resume", requestId) as Promise<{ resumed: boolean }>,
  stopDownload: (requestId: string) =>
    ipcRenderer.invoke("download:stop", requestId) as Promise<{ stopped: boolean }>,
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
};

contextBridge.exposeInMainWorld("ytCliApi", api);
