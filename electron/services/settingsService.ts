import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type AppSettings = {
  outputDir: string;
  defaultFormat: "mp3" | "mp4";
  defaultQuality: "best" | "1080p" | "720p" | "audio-best";
  defaultMediaType: "audio" | "video";
  theme: "green" | "cyan" | "amber" | "white";
  faultyBackgroundEnabled: boolean;
  lyricsBackgroundEnabled: boolean;
  backgroundFxLevel: "low" | "medium" | "high";
  onlineStreamingEnabled: boolean;
  spotifyClientId: string;
  spotifyClientSecret: string;
  spotifyAccessToken: string;
  spotifyRefreshToken: string;
  spotifyAccessTokenExpiresAt: number;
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
  onlineStreamingEnabled: true,
  spotifyClientId: "",
  spotifyClientSecret: "",
  spotifyAccessToken: "",
  spotifyRefreshToken: "",
  spotifyAccessTokenExpiresAt: 0,
});

export function loadSettings(
  filePath: string,
  downloadsPath: string
): AppSettings {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...defaultSettings(downloadsPath),
      ...parsed,
      outputDir: parsed.outputDir || downloadsPath,
    };
  } catch {
    return defaultSettings(downloadsPath);
  }
}

export function saveSettings(filePath: string, settings: AppSettings): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(settings, null, 2), "utf8");
}
