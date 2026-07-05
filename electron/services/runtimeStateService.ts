import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  DownloadFormat,
  MediaType,
  Quality,
} from "./downloadService.js";

export type DedupeMode = "off" | "id-only" | "id-and-path";

export type RuntimeLogLevel = "info" | "warn" | "error";

export type RuntimeLog = {
  id: string;
  ts: number;
  level: RuntimeLogLevel;
  message: string;
  context?: Record<string, string>;
};

export type CommandHistoryEntry = {
  id: string;
  ts: number;
  command: string;
};

export type DownloadHistoryEntry = {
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

export type QueueTask = {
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

export type RuntimeState = {
  commandHistory: CommandHistoryEntry[];
  downloadHistory: DownloadHistoryEntry[];
  logs: RuntimeLog[];
  queue: QueueTask[];
  dedupe: {
    mode: DedupeMode;
    byVideoId: string[];
    byPath: string[];
  };
  autotag: {
    enabled: boolean;
  };
};

const HISTORY_LIMIT = 800;
const LOG_LIMIT = 1500;
const DEDUPE_LIMIT = 2500;

export function defaultRuntimeState(): RuntimeState {
  return {
    commandHistory: [],
    downloadHistory: [],
    logs: [],
    queue: [],
    dedupe: {
      mode: "id-only",
      byVideoId: [],
      byPath: [],
    },
    autotag: {
      enabled: true,
    },
  };
}

function clampState(state: RuntimeState): RuntimeState {
  return {
    ...state,
    commandHistory: state.commandHistory.slice(-HISTORY_LIMIT),
    downloadHistory: state.downloadHistory.slice(-HISTORY_LIMIT),
    logs: state.logs.slice(-LOG_LIMIT),
    dedupe: {
      ...state.dedupe,
      byVideoId: state.dedupe.byVideoId.slice(-DEDUPE_LIMIT),
      byPath: state.dedupe.byPath.slice(-DEDUPE_LIMIT),
    },
  };
}

export function loadRuntimeState(filePath: string): RuntimeState {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<RuntimeState>;
    return clampState({
      ...defaultRuntimeState(),
      ...parsed,
      dedupe: {
        ...defaultRuntimeState().dedupe,
        ...(parsed.dedupe ?? {}),
      },
      autotag: {
        ...defaultRuntimeState().autotag,
        ...(parsed.autotag ?? {}),
      },
      commandHistory: parsed.commandHistory ?? [],
      downloadHistory: parsed.downloadHistory ?? [],
      logs: parsed.logs ?? [],
      queue: parsed.queue ?? [],
    });
  } catch {
    return defaultRuntimeState();
  }
}

export function saveRuntimeState(filePath: string, state: RuntimeState): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(clampState(state), null, 2), "utf8");
}
