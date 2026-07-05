import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type AppSettings = {
  outputDir: string;
  defaultFormat: "mp3" | "mp4";
  defaultQuality: "best" | "1080p" | "720p" | "audio-best";
  defaultMediaType: "audio" | "video";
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

export const defaultSettings = (downloadsPath: string): AppSettings => ({
  outputDir: downloadsPath,
  defaultFormat: "mp4",
  defaultQuality: "best",
  defaultMediaType: "video",
  theme: "green",
  faultyBackgroundEnabled: true,
  lyricsBackgroundEnabled: true,
  backgroundFxLevel: "medium",
  backgroundFxMood: "normal",
  autoSortByType: true,
  autoSortMode: "media",
  grabConcurrency: 8,
  concurrentFragments: 16,
  companionApiEnabled: false,
  companionApiPort: 43822,
  onlineStreamingEnabled: true,
  podcastInterests: ["technology", "business", "ai"],
  podcastSource: "both",
  podcastAutoRefreshEnabled: true,
  spotifyClientId: "",
  spotifyClientSecret: "",
  spotifyAccessToken: "",
  spotifyRefreshToken: "",
  spotifyAccessTokenExpiresAt: 0,
  youtubeClientId: "",
  youtubeLoginEnabled: false,
  youtubeAccessToken: "",
  youtubeRefreshToken: "",
  youtubeAccessTokenExpiresAt: 0,
  playerPinnedByDefault: false,
  playerAlwaysOnTop: true,
  playerAllWorkspaces: true,
  playerWindowBounds: null,
});

export function loadSettings(
  filePath: string,
  downloadsPath: string
): AppSettings {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = {
      ...defaultSettings(downloadsPath),
      ...parsed,
      outputDir: parsed.outputDir || downloadsPath,
    };
    // Migrate legacy autoSortByType to autoSortMode
    if (!parsed.autoSortMode) {
      merged.autoSortMode = parsed.autoSortByType ? "media" : "none";
    }
    return merged;
  } catch {
    return defaultSettings(downloadsPath);
  }
}

export function saveSettings(filePath: string, settings: AppSettings): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(settings, null, 2), "utf8");
}
