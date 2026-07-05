import { app, BrowserWindow, dialog, ipcMain, screen, session, shell } from "electron";
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import {
  checkYtDlpExists,
  getVideoInfo,
  resolveYoutubePlayableUrl,
  searchYoutube,
  startDownload,
  type DownloadOptions,
  type ManagedDownload,
} from "./services/downloadService.js";
import {
  checkAria2cExists,
  detectFilenameFromUrl,
  startGrab,
  type GrabOptions,
  type ManagedGrab,
} from "./services/grabService.js";
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./services/settingsService.js";
import {
  hydrateSpotifySecrets,
  persistSpotifySecrets,
} from "./services/secretService.js";
import {
  loadRuntimeState,
  saveRuntimeState,
  type DedupeMode,
  type DownloadHistoryEntry,
  type QueueTask,
  type RuntimeLogLevel,
  type RuntimeState,
} from "./services/runtimeStateService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const isDev = !app.isPackaged;
if (process.platform === "linux") {
  app.commandLine.appendSwitch("no-sandbox");
}
const settingsFile = join(app.getPath("userData"), "yt-cli-settings.json");
const runtimeFile = join(app.getPath("userData"), "yt-cli-runtime.json");
const VI_DOWNLOADS = join(app.getPath("home"), "VI-Downloads");
const VI_TEMP = join(VI_DOWNLOADS, ".tmp");
mkdirSync(VI_DOWNLOADS, { recursive: true });
mkdirSync(VI_TEMP, { recursive: true });
const managedDownloads = new Map<string, ManagedDownload>();
const managedGrabs = new Map<string, ManagedGrab>();
let runtimeState: RuntimeState = loadRuntimeState(runtimeFile);
let queue: QueueTask[] = [...runtimeState.queue];
let activeTask: QueueTask | null = null;
let queueRunRemaining: number | null = null;
const spotifyCallbackPort = 43821;
const spotifyRedirectUri = `http://127.0.0.1:${spotifyCallbackPort}/callback`;
const youtubeCallbackPort = 43823;
const youtubeRedirectUri = `http://127.0.0.1:${youtubeCallbackPort}/callback`;
let companionHttpServer: ReturnType<typeof createServer> | null = null;
let companionWsServer: WebSocketServer | null = null;
let mainWindow: BrowserWindow | null = null;
let pinnedPlayerWindow: BrowserWindow | null = null;
let pinnedTopmostInterval: ReturnType<typeof setInterval> | null = null;
let latestPlayerState: {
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
} | null = null;

type MediaFileEntry = {
  absolutePath: string;
  relativePath: string;
  type: "audio" | "video";
  downloadedAt: number;
};

const audioExtensions = new Set([
  ".mp3",
  ".m4a",
  ".aac",
  ".wav",
  ".flac",
  ".ogg",
  ".opus",
]);
const videoExtensions = new Set([
  ".mp4",
  ".mkv",
  ".webm",
  ".mov",
  ".avi",
  ".m4v",
]);

function persistRuntimeState(): void {
  runtimeState.queue = queue;
  saveRuntimeState(runtimeFile, runtimeState);
}

function broadcast(channel: string, payload: unknown): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    win.webContents.send(channel, payload);
  });
}

function broadcastExcept(senderId: number, channel: string, payload: unknown): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (win.webContents.id === senderId) {
      return;
    }
    win.webContents.send(channel, payload);
  });
}

function logRuntime(
  level: RuntimeLogLevel,
  message: string,
  context?: Record<string, string>
): void {
  runtimeState.logs.push({
    id: crypto.randomUUID(),
    ts: Date.now(),
    level,
    message,
    context,
  });
  persistRuntimeState();
}

function appendCommandHistory(command: string): void {
  runtimeState.commandHistory.push({
    id: crypto.randomUUID(),
    ts: Date.now(),
    command,
  });
  persistRuntimeState();
}

function extractVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("youtu.be")) {
      const id = parsed.pathname.replace("/", "").trim();
      return id || null;
    }
    const id = parsed.searchParams.get("v");
    return id?.trim() ? id : null;
  } catch {
    return null;
  }
}

function scanMediaFiles(rootPath: string): MediaFileEntry[] {
  const results: MediaFileEntry[] = [];

  function walk(currentPath: string): void {
    const entries = readdirSync(currentPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(currentPath, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const extension = extname(entry.name).toLowerCase();
      if (audioExtensions.has(extension)) {
        const downloadedAt = statSync(fullPath).mtimeMs;
        results.push({
          absolutePath: fullPath,
          relativePath: relative(rootPath, fullPath),
          type: "audio",
          downloadedAt,
        });
        continue;
      }
      if (videoExtensions.has(extension)) {
        const downloadedAt = statSync(fullPath).mtimeMs;
        results.push({
          absolutePath: fullPath,
          relativePath: relative(rootPath, fullPath),
          type: "video",
          downloadedAt,
        });
      }
    }
  }

  walk(rootPath);
  return results.sort((a, b) => b.downloadedAt - a.downloadedAt);
}

const PARTIAL_EXTENSIONS = new Set([
  ".part", ".aria2", ".ytdl", ".crdownload",
  ".tmp", ".download", ".incomplete", ".!qb", ".opdownload",
]);
const PARTIAL_PREFIXES = [".~"];

const IDM_SORT_RULES: Array<{ folder: string; extensions: Set<string> }> = [
  { folder: "Videos",     extensions: new Set([".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".flv", ".wmv", ".ts", ".vob", ".3gp", ".m2ts"]) },
  { folder: "Music",      extensions: new Set([".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus", ".wma", ".aiff", ".alac", ".mid", ".midi"]) },
  { folder: "Programs",   extensions: new Set([".exe", ".msi", ".deb", ".rpm", ".appimage", ".dmg", ".pkg", ".snap", ".flatpak", ".sh", ".run", ".bin", ".apk"]) },
  { folder: "Documents",  extensions: new Set([".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".odt", ".csv", ".epub", ".mobi", ".rtf", ".md", ".pages", ".numbers"]) },
  { folder: "Compressed", extensions: new Set([".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar", ".zst", ".lz4", ".cab", ".iso", ".img"]) },
  { folder: "Images",     extensions: new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp", ".tiff", ".heic", ".avif", ".raw", ".psd", ".xcf"]) },
];

function autoSortFiles(rootPath: string, mode: "media" | "idm", destRoot?: string): void {
  const outputRoot = destRoot ?? rootPath;
  const entries = readdirSync(rootPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const extension = extname(entry.name).toLowerCase();

    // Never move partial/temp files
    if (PARTIAL_EXTENSIONS.has(extension)) continue;
    if (PARTIAL_PREFIXES.some((p) => entry.name.startsWith(p))) continue;
    if (entry.name.endsWith("~")) continue;

    let targetFolder: string | null = null;
    if (mode === "media") {
      if (audioExtensions.has(extension)) targetFolder = "Music";
      else if (videoExtensions.has(extension)) targetFolder = "Videos";
    } else {
      for (const rule of IDM_SORT_RULES) {
        if (rule.extensions.has(extension)) {
          targetFolder = rule.folder;
          break;
        }
      }
    }

    if (!targetFolder) continue;
    const targetDir = join(outputRoot, targetFolder);
    mkdirSync(targetDir, { recursive: true });
    const source = join(rootPath, entry.name);
    let target = join(targetDir, entry.name);
    if (source === target) continue;
    if (existsSync(target)) {
      const dot = entry.name.lastIndexOf(".");
      const base = dot > 0 ? entry.name.slice(0, dot) : entry.name;
      const ext = dot > 0 ? entry.name.slice(dot) : "";
      target = join(targetDir, `${base}-${Date.now()}${ext}`);
    }
    renameSync(source, target);
  }
}

function normalizeSpotifyArtist(raw: string): string {
  return raw
    .replace(/^variant\s+string\s+/, "")
    .replace(/^array\s+\[/, "")
    .replace(/\]$/, "")
    .replace(/'/g, "")
    .replace(/"/g, "")
    .trim();
}

function getSpotifyCurrentTrack(): {
  title: string;
  artist: string;
  album: string | null;
  query: string;
} {
  const titleRaw = spawnSync("playerctl", ["-p", "spotify", "metadata", "xesam:title"], {
    encoding: "utf8",
  });
  const artistRaw = spawnSync("playerctl", ["-p", "spotify", "metadata", "xesam:artist"], {
    encoding: "utf8",
  });
  const albumRaw = spawnSync("playerctl", ["-p", "spotify", "metadata", "xesam:album"], {
    encoding: "utf8",
  });

  if (titleRaw.status !== 0 || artistRaw.status !== 0) {
    const err = (titleRaw.stderr || artistRaw.stderr || "").trim();
    throw new Error(
      err ||
        "Unable to read Spotify metadata. Ensure Spotify desktop app is running and playerctl is installed."
    );
  }
  const title = titleRaw.stdout.trim();
  const artist = normalizeSpotifyArtist(artistRaw.stdout.trim());
  const album = albumRaw.status === 0 ? albumRaw.stdout.trim() : null;

  if (!title || !artist) {
    throw new Error("Spotify track metadata incomplete.");
  }
  return {
    title,
    artist,
    album,
    query: `${artist} - ${title}`,
  };
}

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

function extractSpotifyPlaylistId(input: string): string {
  const trimmed = input.trim();
  const uriMatch = trimmed.match(/^spotify:playlist:([A-Za-z0-9]+)$/i);
  if (uriMatch?.[1]) {
    return uriMatch[1];
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname.includes("spotify.com")) {
      throw new Error("Not a Spotify URL.");
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    const playlistIndex = parts.findIndex((part) => part === "playlist");
    if (playlistIndex < 0 || !parts[playlistIndex + 1]) {
      throw new Error("Spotify playlist id not found in URL.");
    }
    return parts[playlistIndex + 1];
  } catch {
    throw new Error("Invalid Spotify playlist URL. Use open.spotify.com/playlist/<id>.");
  }
}

function isSpotifyLikedReference(input: string): boolean {
  const trimmed = input.trim().toLowerCase();
  const likedAliases = new Set([
    "spotify:liked",
    "liked",
    "liked songs",
    "likes",
    "my likes",
    "saved",
    "saved tracks",
  ]);
  if (likedAliases.has(trimmed)) {
    return true;
  }
  if (trimmed.includes("open.spotify.com/collection/tracks")) {
    return true;
  }
  return false;
}

async function getSpotifyAccessToken(settings: AppSettings): Promise<string> {
  const clientId = settings.spotifyClientId?.trim();
  const clientSecret = settings.spotifyClientSecret?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      "Spotify credentials missing. Set them using: settings -> spotifyid and settings -> spotifysecret."
    );
  }
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Spotify auth failed (${response.status}): ${text || "unknown error"}`);
  }
  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) {
    throw new Error("Spotify auth response missing access token.");
  }
  return payload.access_token;
}

function toBase64Url(input: Buffer): string {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function createPkceChallenge(verifier: string): string {
  return toBase64Url(createHash("sha256").update(verifier).digest());
}

async function spotifyOAuthLogin(settings: AppSettings): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const clientId = settings.spotifyClientId?.trim();
  if (!clientId) {
    throw new Error("Spotify client id missing. Set it using: settings -> spotifyid.");
  }

  const state = toBase64Url(randomBytes(16));
  const codeVerifier = toBase64Url(randomBytes(64));
  const codeChallenge = createPkceChallenge(codeVerifier);
  const scope = [
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-read-private",
    "user-library-read",
  ].join(" ");
  const authUrl =
    "https://accounts.spotify.com/authorize?" +
    new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: spotifyRedirectUri,
      code_challenge_method: "S256",
      code_challenge: codeChallenge,
      state,
      scope,
    }).toString();

  const authCode = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url ?? "/", spotifyRedirectUri);
        if (reqUrl.pathname !== "/callback") {
          res.statusCode = 404;
          res.end("Not found.");
          return;
        }
        const returnedState = reqUrl.searchParams.get("state") ?? "";
        const code = reqUrl.searchParams.get("code") ?? "";
        const error = reqUrl.searchParams.get("error");

        if (error) {
          res.statusCode = 400;
          res.end("Spotify login failed. You can close this window.");
          reject(new Error(`Spotify login rejected: ${error}`));
          return;
        }
        if (!code || returnedState !== state) {
          res.statusCode = 400;
          res.end("Spotify login invalid state/code. You can close this window.");
          reject(new Error("Spotify callback state validation failed."));
          return;
        }
        res.statusCode = 200;
        res.end("Spotify login successful. Return to the app.");
        resolve(code);
      } catch (error) {
        reject(error);
      } finally {
        setTimeout(() => server.close(), 50);
      }
    });

    server.on("error", (error) => {
      reject(new Error(`Spotify callback server failed: ${String(error)}`));
    });

    server.listen(spotifyCallbackPort, "127.0.0.1", () => {
      void shell.openExternal(authUrl);
    });

    setTimeout(() => {
      reject(new Error("Spotify login timed out. Retry spotifylogin."));
      server.close();
    }, 2 * 60 * 1000);
  });

  const tokenResponse = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authCode,
      redirect_uri: spotifyRedirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    }).toString(),
  });
  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Spotify token exchange failed (${tokenResponse.status}): ${text || "unknown error"}`);
  }
  const payload = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token || !payload.refresh_token) {
    throw new Error("Spotify token exchange missing access/refresh token.");
  }
  const expiresIn = payload.expires_in ?? 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function refreshSpotifyUserAccess(settings: AppSettings): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const refreshToken = settings.spotifyRefreshToken?.trim();
  const clientId = settings.spotifyClientId?.trim();
  if (!refreshToken || !clientId) {
    throw new Error("Spotify refresh unavailable. Run spotifylogin.");
  }
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
    }).toString(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Spotify token refresh failed (${response.status}): ${text || "unknown error"}`);
  }
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token) {
    throw new Error("Spotify token refresh missing access token.");
  }
  const expiresIn = payload.expires_in ?? 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function ensureSpotifyUserAccess(settings: AppSettings): Promise<{
  accessToken: string;
  updatedSettings?: AppSettings;
}> {
  const token = settings.spotifyAccessToken?.trim();
  const expiresAt = settings.spotifyAccessTokenExpiresAt ?? 0;
  if (token && expiresAt > Date.now() + 60_000) {
    return { accessToken: token };
  }
  if (settings.spotifyRefreshToken?.trim()) {
    const refreshed = await refreshSpotifyUserAccess(settings);
    return {
      accessToken: refreshed.accessToken,
      updatedSettings: {
        ...settings,
        spotifyAccessToken: refreshed.accessToken,
        spotifyRefreshToken: refreshed.refreshToken,
        spotifyAccessTokenExpiresAt: refreshed.expiresAt,
      },
    };
  }
  if (token) {
    return { accessToken: token };
  }
  throw new Error("Spotify user token missing. Run spotifylogin (or set settings -> spotifytoken).");
}

async function youtubeOAuthLogin(settings: AppSettings): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const clientId = settings.youtubeClientId?.trim();
  if (!clientId) {
    throw new Error("YouTube client id missing. Set it using: settings -> youtubeid.");
  }
  const state = toBase64Url(randomBytes(16));
  const codeVerifier = toBase64Url(randomBytes(64));
  const codeChallenge = createPkceChallenge(codeVerifier);
  const scope = ["https://www.googleapis.com/auth/youtube.readonly"].join(" ");
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: youtubeRedirectUri,
      code_challenge_method: "S256",
      code_challenge: codeChallenge,
      access_type: "offline",
      include_granted_scopes: "true",
      prompt: "consent",
      scope,
      state,
    }).toString();

  const authCode = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url ?? "/", youtubeRedirectUri);
        if (reqUrl.pathname !== "/callback") {
          res.statusCode = 404;
          res.end("Not found.");
          return;
        }
        const returnedState = reqUrl.searchParams.get("state") ?? "";
        const code = reqUrl.searchParams.get("code") ?? "";
        const error = reqUrl.searchParams.get("error");

        if (error) {
          res.statusCode = 400;
          res.end("YouTube login failed. You can close this window.");
          reject(new Error(`YouTube login rejected: ${error}`));
          return;
        }
        if (!code || returnedState !== state) {
          res.statusCode = 400;
          res.end("YouTube login invalid state/code. You can close this window.");
          reject(new Error("YouTube callback state validation failed."));
          return;
        }
        res.statusCode = 200;
        res.end("YouTube login successful. Return to the app.");
        resolve(code);
      } catch (error) {
        reject(error);
      } finally {
        setTimeout(() => server.close(), 50);
      }
    });

    server.on("error", (error) => {
      reject(new Error(`YouTube callback server failed: ${String(error)}`));
    });

    server.listen(youtubeCallbackPort, "127.0.0.1", () => {
      void shell.openExternal(authUrl);
    });

    setTimeout(() => {
      reject(new Error("YouTube login timed out. Retry youtubelogin."));
      server.close();
    }, 2 * 60 * 1000);
  });

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authCode,
      redirect_uri: youtubeRedirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    }).toString(),
  });
  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`YouTube token exchange failed (${tokenResponse.status}): ${text || "unknown error"}`);
  }
  const payload = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token || !payload.refresh_token) {
    throw new Error("YouTube token exchange missing access/refresh token.");
  }
  const expiresIn = payload.expires_in ?? 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function refreshYoutubeUserAccess(settings: AppSettings): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const refreshToken = settings.youtubeRefreshToken?.trim();
  const clientId = settings.youtubeClientId?.trim();
  if (!refreshToken || !clientId) {
    throw new Error("YouTube refresh unavailable. Run youtubelogin.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
    }).toString(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`YouTube token refresh failed (${response.status}): ${text || "unknown error"}`);
  }
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token) {
    throw new Error("YouTube token refresh missing access token.");
  }
  const expiresIn = payload.expires_in ?? 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function ensureYoutubeUserAccess(settings: AppSettings): Promise<{
  accessToken: string;
  updatedSettings?: AppSettings;
}> {
  const token = settings.youtubeAccessToken?.trim();
  const expiresAt = settings.youtubeAccessTokenExpiresAt ?? 0;
  if (token && expiresAt > Date.now() + 60_000) {
    return { accessToken: token };
  }
  if (settings.youtubeRefreshToken?.trim()) {
    const refreshed = await refreshYoutubeUserAccess(settings);
    return {
      accessToken: refreshed.accessToken,
      updatedSettings: {
        ...settings,
        youtubeAccessToken: refreshed.accessToken,
        youtubeRefreshToken: refreshed.refreshToken,
        youtubeAccessTokenExpiresAt: refreshed.expiresAt,
        youtubeLoginEnabled: true,
      },
    };
  }
  if (token) {
    return { accessToken: token };
  }
  throw new Error("YouTube user token missing. Run youtubelogin.");
}

async function fetchSpotifyPlaylistTracksByToken(
  playlistInput: string,
  accessToken: string
): Promise<{ playlistName: string; tracks: SpotifyPlaylistTrack[] }> {
  if (isSpotifyLikedReference(playlistInput)) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const tracks: SpotifyPlaylistTrack[] = [];
    let nextPage = "https://api.spotify.com/v1/me/tracks?limit=50";
    while (nextPage && tracks.length < 600) {
      const response = await fetch(nextPage, { headers });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(
          `Spotify liked songs fetch failed (${response.status}): ${text || "unknown error"}`
        );
      }
      const payload = (await response.json()) as {
        items?: Array<{
          track?: {
            id?: string | null;
            name?: string;
            artists?: Array<{ name?: string }>;
          } | null;
        }>;
        next?: string | null;
      };
      for (const row of payload.items ?? []) {
        const track = row.track;
        if (!track?.name) {
          continue;
        }
        const artist = (track.artists ?? [])
          .map((entry) => entry.name?.trim())
          .filter((name): name is string => Boolean(name))
          .join(", ");
        if (!artist) {
          continue;
        }
        tracks.push({
          id: track.id ?? `${artist}-${track.name}`,
          title: track.name,
          artist,
          query: `${artist} - ${track.name}`,
        });
        if (tracks.length >= 600) {
          break;
        }
      }
      nextPage = payload.next ?? "";
    }
    return {
      playlistName: "Liked Songs",
      tracks,
    };
  }

  const playlistId = extractSpotifyPlaylistId(playlistInput);
  const headers = { Authorization: `Bearer ${accessToken}` };

  let playlistResponse: Response;
  try {
    playlistResponse = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}`, {
      headers,
    });
  } catch (error) {
    // one retry for transient network failures
    playlistResponse = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}`, {
      headers,
    });
    if (!playlistResponse) {
      throw error;
    }
  }
  if (!playlistResponse.ok) {
    const text = await playlistResponse.text();
    throw new Error(
      `Spotify playlist fetch failed (${playlistResponse.status}): ${text || "unknown error"}`
    );
  }
  const playlistJson = (await playlistResponse.json()) as {
    name?: string;
    tracks?: {
      items?: Array<{
        track?: {
          id?: string | null;
          name?: string;
          artists?: Array<{ name?: string }>;
        } | null;
      }>;
      next?: string | null;
    };
  };

  const tracks: SpotifyPlaylistTrack[] = [];
  const pushRows = (
    rows: Array<{
      track?: {
        id?: string | null;
        name?: string;
        artists?: Array<{ name?: string }>;
      } | null;
    }>
  ) => {
    for (const row of rows) {
      const track = row.track;
      if (!track?.name) {
        continue;
      }
      const artist = (track.artists ?? [])
        .map((entry) => entry.name?.trim())
        .filter((name): name is string => Boolean(name))
        .join(", ");
      if (!artist) {
        continue;
      }
      tracks.push({
        id: track.id ?? `${artist}-${track.name}`,
        title: track.name,
        artist,
        query: `${artist} - ${track.name}`,
      });
    }
  };

  pushRows(playlistJson.tracks?.items ?? []);
  let nextPage = playlistJson.tracks?.next ?? null;

  while (nextPage && tracks.length < 600) {
    const pageResponse = await fetch(nextPage, { headers });
    if (!pageResponse.ok) {
      break;
    }
    const pageJson = (await pageResponse.json()) as {
      items?: Array<{
        track?: {
          id?: string | null;
          name?: string;
          artists?: Array<{ name?: string }>;
        } | null;
      }>;
      next?: string | null;
    };
    pushRows(pageJson.items ?? []);
    nextPage = pageJson.next ?? null;
  }

  return {
    playlistName: playlistJson.name?.trim() || "Spotify playlist",
    tracks,
  };
}

async function fetchSpotifyPlaylistTracks(
  playlistInput: string,
  settings: AppSettings
): Promise<{ playlistName: string; tracks: SpotifyPlaylistTrack[] }> {
  if (isSpotifyLikedReference(playlistInput)) {
    try {
      const ensured = await ensureSpotifyUserAccess(settings);
      const result = await fetchSpotifyPlaylistTracksByToken(playlistInput, ensured.accessToken);
      if (ensured.updatedSettings) {
        await saveAppSettings(ensured.updatedSettings);
      }
      return result;
    } catch (error) {
      throw new Error(
        `Liked Songs require a Spotify user login. Run spotifylogin (or set a valid spotifytoken with library access). ${String(error)}`
      );
    }
  }

  const errors: string[] = [];

  try {
    const ensured = await ensureSpotifyUserAccess(settings);
    const result = await fetchSpotifyPlaylistTracksByToken(playlistInput, ensured.accessToken);
    if (ensured.updatedSettings) {
      await saveAppSettings(ensured.updatedSettings);
    }
    return result;
  } catch (error) {
    errors.push(String(error));
  }

  try {
    const appToken = await getSpotifyAccessToken(settings);
    return await fetchSpotifyPlaylistTracksByToken(playlistInput, appToken);
  } catch (error) {
    errors.push(String(error));
  }

  throw new Error(
    `Unable to load Spotify playlist details. ${errors[errors.length - 1] ?? "Unknown error."}`
  );
}

async function searchSpotifyPlaylists(
  query: string,
  settings: AppSettings,
  limit = 15
): Promise<SpotifyPlaylistSummary[]> {
  const token = await getSpotifyAccessToken(settings);
  const bounded = Math.max(1, Math.min(limit, 30));
  const response = await fetch(
    `https://api.spotify.com/v1/search?type=playlist&limit=${bounded}&q=${encodeURIComponent(query)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Spotify search failed (${response.status}): ${text || "unknown error"}`
    );
  }
  const payload = (await response.json()) as {
    playlists?: {
      items?: Array<{
        id?: string;
        name?: string;
        external_urls?: { spotify?: string };
        owner?: { display_name?: string };
        tracks?: { total?: number };
      }>;
    };
  };
  const rows = payload.playlists?.items ?? [];
  return rows
    .map((row) => {
      const id = row.id?.trim();
      const url = row.external_urls?.spotify?.trim();
      if (!id || !url) {
        return null;
      }
      return {
        id,
        name: row.name?.trim() || "Spotify playlist",
        owner: row.owner?.display_name?.trim() || "unknown",
        url,
        tracksTotal: row.tracks?.total ?? 0,
      } satisfies SpotifyPlaylistSummary;
    })
    .filter((row): row is SpotifyPlaylistSummary => row !== null);
}

async function fetchSpotifyUserPlaylists(
  accessToken: string,
  limit = 50
): Promise<SpotifyPlaylistSummary[]> {
  const maxRows = Math.max(1, Math.min(limit, 300));
  const headers = { Authorization: `Bearer ${accessToken}` };
  let nextUrl = "https://api.spotify.com/v1/me/playlists?limit=50";
  const rows: SpotifyPlaylistSummary[] = [];

  try {
    const likedResponse = await fetch("https://api.spotify.com/v1/me/tracks?limit=1", { headers });
    if (likedResponse.ok && rows.length < maxRows) {
      const liked = (await likedResponse.json()) as { total?: number };
      rows.push({
        id: "liked",
        name: "Liked Songs",
        owner: "you",
        url: "spotify:liked",
        tracksTotal: liked.total ?? 0,
      });
    } else if (rows.length < maxRows) {
      rows.push({
        id: "liked",
        name: "Liked Songs",
        owner: "you",
        url: "spotify:liked",
        tracksTotal: 0,
      });
    }
  } catch {
    if (rows.length < maxRows) {
      rows.push({
        id: "liked",
        name: "Liked Songs",
        owner: "you",
        url: "spotify:liked",
        tracksTotal: 0,
      });
    }
  }

  while (nextUrl && rows.length < maxRows) {
    const response = await fetch(nextUrl, { headers });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `Spotify profile playlist fetch failed (${response.status}): ${text || "unknown error"}`
      );
    }
    const payload = (await response.json()) as {
      items?: Array<{
        id?: string;
        name?: string;
        external_urls?: { spotify?: string };
        owner?: { display_name?: string };
        tracks?: { total?: number };
      }>;
      next?: string | null;
    };
    for (const item of payload.items ?? []) {
      const id = item.id?.trim();
      const url = item.external_urls?.spotify?.trim();
      if (!id || !url) {
        continue;
      }
      rows.push({
        id,
        name: item.name?.trim() || "Spotify playlist",
        owner: item.owner?.display_name?.trim() || "me",
        url,
        tracksTotal: item.tracks?.total ?? 0,
      });
      if (rows.length >= maxRows) {
        break;
      }
    }
    nextUrl = payload.next ?? "";
  }

  return rows.slice(0, maxRows);
}

function normalizePodcastKey(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function rankPodcastSuggestion(item: PodcastSuggestion, topic: string): number {
  const haystack = `${item.title} ${item.publisher ?? ""}`.toLowerCase();
  let score = 0;
  if (haystack.includes("podcast")) score += 5;
  if (haystack.includes(topic.toLowerCase())) score += 4;
  if (item.durationSec && item.durationSec > 600) score += 1;
  return score;
}

async function fetchYoutubeSubscriptionSeeds(accessToken: string): Promise<string[]> {
  const response = await fetch(
    "https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=12",
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!response.ok) {
    return [];
  }
  const payload = (await response.json()) as {
    items?: Array<{ snippet?: { title?: string } }>;
  };
  return (payload.items ?? [])
    .map((item) => item.snippet?.title?.trim() ?? "")
    .filter(Boolean)
    .slice(0, 6);
}

async function fetchYoutubePodcastSuggestions(
  topics: string[],
  settings: AppSettings,
  limit: number
): Promise<PodcastSuggestion[]> {
  const cleanTopics = topics.map((topic) => topic.trim()).filter(Boolean);
  if (cleanTopics.length === 0) {
    return [];
  }
  const sourceRows: PodcastSuggestion[] = [];
  let seedQueries: string[] = [];
  if (settings.youtubeLoginEnabled) {
    try {
      const ensured = await ensureYoutubeUserAccess(settings);
      if (ensured.updatedSettings) {
        await saveAppSettings(ensured.updatedSettings);
      }
      const channels = await fetchYoutubeSubscriptionSeeds(ensured.accessToken);
      seedQueries = channels.map((channel) => `${channel} podcast`).slice(0, 4);
    } catch {
      seedQueries = [];
    }
  }
  const perQuery = Math.max(3, Math.min(8, limit));
  const queries = [...cleanTopics.map((topic) => `podcast ${topic}`), ...seedQueries];
  for (const query of queries.slice(0, 10)) {
    const rows = await searchYoutube(query, perQuery).catch(() => []);
    for (const row of rows) {
      sourceRows.push({
        id: `yt:${row.id}`,
        source: "youtube",
        title: row.title,
        url: row.url,
        publisher: row.uploader,
        durationSec: row.duration,
        topic: cleanTopics.find((topic) => query.toLowerCase().includes(topic.toLowerCase())) ?? "general",
      });
    }
  }
  const dedupe = new Map<string, PodcastSuggestion>();
  for (const row of sourceRows) {
    if (!dedupe.has(row.id)) {
      dedupe.set(row.id, row);
    }
  }
  return [...dedupe.values()]
    .sort((a, b) => rankPodcastSuggestion(b, b.topic) - rankPodcastSuggestion(a, a.topic))
    .slice(0, limit);
}

async function fetchSpotifyPodcastSuggestions(
  topics: string[],
  settings: AppSettings,
  limit: number
): Promise<PodcastSuggestion[]> {
  const cleanTopics = topics.map((topic) => topic.trim()).filter(Boolean);
  if (cleanTopics.length === 0) {
    return [];
  }
  let token = "";
  try {
    token = await getSpotifyAccessToken(settings);
  } catch {
    return [];
  }
  const rows: PodcastSuggestion[] = [];
  const perTopic = Math.max(3, Math.min(7, limit));
  for (const topic of cleanTopics.slice(0, 8)) {
    const response = await fetch(
      `https://api.spotify.com/v1/search?type=episode,show&market=US&limit=${perTopic}&q=${encodeURIComponent(`podcast ${topic}`)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    ).catch(() => null);
    if (!response || !response.ok) {
      continue;
    }
    const payload = (await response.json()) as {
      episodes?: {
        items?: Array<{
          id?: string;
          name?: string;
          external_urls?: { spotify?: string };
          show?: { name?: string };
          duration_ms?: number;
        }>;
      };
      shows?: {
        items?: Array<{
          id?: string;
          name?: string;
          external_urls?: { spotify?: string };
          publisher?: string;
        }>;
      };
    };
    for (const episode of payload.episodes?.items ?? []) {
      const id = episode.id?.trim();
      const url = episode.external_urls?.spotify?.trim();
      const title = episode.name?.trim();
      if (!id || !url || !title) {
        continue;
      }
      rows.push({
        id: `sp-ep:${id}`,
        source: "spotify",
        title,
        url,
        publisher: episode.show?.name?.trim() || null,
        durationSec:
          typeof episode.duration_ms === "number" ? Math.floor(episode.duration_ms / 1000) : null,
        topic,
      });
    }
    for (const show of payload.shows?.items ?? []) {
      const id = show.id?.trim();
      const url = show.external_urls?.spotify?.trim();
      const title = show.name?.trim();
      if (!id || !url || !title) {
        continue;
      }
      rows.push({
        id: `sp-show:${id}`,
        source: "spotify",
        title: `${title} (show)`,
        url,
        publisher: show.publisher?.trim() || null,
        durationSec: null,
        topic,
      });
    }
  }
  const dedupe = new Map<string, PodcastSuggestion>();
  for (const row of rows) {
    if (!dedupe.has(row.id)) {
      dedupe.set(row.id, row);
    }
  }
  return [...dedupe.values()]
    .sort((a, b) => rankPodcastSuggestion(b, b.topic) - rankPodcastSuggestion(a, a.topic))
    .slice(0, limit);
}

async function fetchPodcastRecommendations(
  settings: AppSettings,
  options?: { topics?: string[]; source?: "youtube" | "spotify" | "both"; limit?: number }
): Promise<PodcastSuggestion[]> {
  const topics =
    (options?.topics ?? settings.podcastInterests)
      .map((topic) => topic.trim())
      .filter(Boolean)
      .slice(0, 8) || [];
  if (topics.length === 0) {
    return [];
  }
  const source = options?.source ?? settings.podcastSource;
  const limit = Math.max(4, Math.min(options?.limit ?? 8, 20));
  const [youtubeRows, spotifyRows] = await Promise.all([
    source === "spotify" ? Promise.resolve([]) : fetchYoutubePodcastSuggestions(topics, settings, limit * 2),
    source === "youtube" ? Promise.resolve([]) : fetchSpotifyPodcastSuggestions(topics, settings, limit * 2),
  ]);
  const merged: PodcastSuggestion[] = [];
  if (source === "both") {
    const max = Math.max(youtubeRows.length, spotifyRows.length);
    for (let i = 0; i < max; i += 1) {
      if (youtubeRows[i]) merged.push(youtubeRows[i]);
      if (spotifyRows[i]) merged.push(spotifyRows[i]);
    }
  } else if (source === "youtube") {
    merged.push(...youtubeRows);
  } else {
    merged.push(...spotifyRows);
  }
  const seen = new Set<string>();
  const unique: PodcastSuggestion[] = [];
  for (const item of merged) {
    const key = normalizePodcastKey(`${item.title}|${item.publisher ?? ""}`);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(item);
    if (unique.length >= limit) {
      break;
    }
  }
  return unique.slice(0, limit);
}

function taskPathKey(task: QueueTask): string {
  return `${task.videoId ?? task.url}|${task.outputDir}|${task.mediaType}|${task.format}`;
}

function pushDownloadHistory(
  task: QueueTask,
  status: DownloadHistoryEntry["status"],
  outputPath: string | null,
  message: string | null
): void {
  runtimeState.downloadHistory.push({
    id: task.id,
    ts: Date.now(),
    title: task.title,
    url: task.url,
    mediaType: task.mediaType,
    format: task.format,
    quality: task.quality,
    status,
    outputPath,
    message,
    videoId: task.videoId,
  });
  persistRuntimeState();
}

function isDuplicateTask(task: QueueTask): boolean {
  const mode = runtimeState.dedupe.mode;
  if (mode === "off") {
    return false;
  }
  if (mode === "id-only") {
    return Boolean(task.videoId && runtimeState.dedupe.byVideoId.includes(task.videoId));
  }
  return (
    (task.videoId !== null && runtimeState.dedupe.byVideoId.includes(task.videoId)) ||
    runtimeState.dedupe.byPath.includes(taskPathKey(task))
  );
}

function markTaskCompleted(task: QueueTask, outputPath: string | null): void {
  if (task.videoId) {
    runtimeState.dedupe.byVideoId.push(task.videoId);
  }
  if (runtimeState.dedupe.mode === "id-and-path") {
    runtimeState.dedupe.byPath.push(taskPathKey(task));
  }
  pushDownloadHistory(task, "done", outputPath, null);
  persistRuntimeState();
}

function broadcastQueueState(): void {
  broadcast("runtime:queueState", {
    activeTaskId: activeTask?.id ?? null,
    items: queue,
  });
}

function makeQueueEvents(nextTask: QueueTask, mapDelete: (id: string) => void) {
  return {
    onProgress: (progress: { requestId: string; percent: number; speed: string | null; eta: string | null; message: string }) => {
      broadcast("download:progress", progress);
    },
    onComplete: (payload: { requestId: string; outputPath: string | null }) => {
      if (queueRunRemaining !== null) {
        queueRunRemaining = Math.max(0, queueRunRemaining - 1);
      }
      markTaskCompleted(nextTask, payload.outputPath);
      logRuntime("info", "download completed", { taskId: nextTask.id });

      // Auto-sort: move completed file from .tmp/ into category subfolder
      try {
        const sortSettings = loadSettings(settingsFile, VI_DOWNLOADS);
        const mode = sortSettings.autoSortMode;
        if (mode && mode !== "none") {
          autoSortFiles(VI_TEMP, mode, VI_DOWNLOADS);
        }
      } catch {
        // non-fatal
      }

      broadcast("download:complete", payload);
      mapDelete(nextTask.id);
      activeTask = null;
      broadcastQueueState();
      processQueue();
    },
    onPaused: (requestId: string) => {
      broadcast("download:paused", { requestId });
    },
    onResumed: (requestId: string) => {
      broadcast("download:resumed", { requestId });
    },
    onStopped: (requestId: string) => {
      if (queueRunRemaining !== null) {
        queueRunRemaining = Math.max(0, queueRunRemaining - 1);
      }
      pushDownloadHistory(nextTask, "stopped", null, "Stopped by user");
      logRuntime("warn", "download stopped", { taskId: nextTask.id });
      broadcast("download:stopped", { requestId });
      mapDelete(nextTask.id);
      activeTask = null;
      broadcastQueueState();
      processQueue();
    },
    onError: (requestId: string, message: string) => {
      if (queueRunRemaining !== null) {
        queueRunRemaining = Math.max(0, queueRunRemaining - 1);
      }
      pushDownloadHistory(nextTask, "error", null, message);
      logRuntime("error", "download error", { taskId: nextTask.id, message });
      broadcast("download:error", { requestId, message });
      mapDelete(nextTask.id);
      activeTask = null;
      broadcastQueueState();
      processQueue();
    },
  };
}

function processQueue(): void {
  if (queueRunRemaining === 0) {
    return;
  }
  if (activeTask || queue.length === 0) {
    return;
  }
  const nextTask = queue.shift();
  if (!nextTask) {
    return;
  }
  activeTask = nextTask;
  persistRuntimeState();
  broadcastQueueState();
  logRuntime("info", "download queued item started", { taskId: nextTask.id });
  pushDownloadHistory(nextTask, "running", null, null);

  if (nextTask.taskType === "grab") {
    const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
    void startGrab(
      {
        requestId: nextTask.id,
        url: nextTask.url,
        outputDir: nextTask.outputDir,
        concurrency: nextTask.grabConcurrency ?? currentSettings.grabConcurrency ?? 8,
        filename: nextTask.title !== nextTask.id ? nextTask.title : undefined,
      } as GrabOptions,
      makeQueueEvents(nextTask, (id) => managedGrabs.delete(id))
    ).then((managed) => {
      managedGrabs.set(nextTask.id, managed);
    });
  } else {
    const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
    const managed = startDownload(
      {
        requestId: nextTask.id,
        url: nextTask.url,
        outputDir: nextTask.outputDir,
        mediaType: nextTask.mediaType,
        format: nextTask.format,
        quality: nextTask.quality,
        autotag: runtimeState.autotag.enabled,
        concurrentFragments: currentSettings.concurrentFragments ?? 16,
        playlistGroupDir: nextTask.playlistGroupDir,
      },
      makeQueueEvents(nextTask, (id) => managedDownloads.delete(id))
    );
    managedDownloads.set(nextTask.id, managed);
  }
}

function createMainWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 760,
    backgroundColor: "#050505",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: !isDev,
    },
  });
  mainWindow = win;
  win.on("closed", () => {
    mainWindow = null;
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(resolve(__dirname, "../dist/index.html"));
  }
}

function applyPinnedWindowBehavior(
  win: BrowserWindow,
  options: { alwaysOnTop: boolean; allWorkspaces: boolean }
): void {
  win.setAlwaysOnTop(options.alwaysOnTop, "screen-saver", 1);
  if (options.alwaysOnTop) {
    win.setAlwaysOnTop(true, "pop-up-menu", 1);
  }
  win.setVisibleOnAllWorkspaces(options.allWorkspaces, { visibleOnFullScreen: true });
  if (options.alwaysOnTop) {
    win.moveTop();
  }
}

function stopPinnedTopmostEnforcement(): void {
  if (pinnedTopmostInterval) {
    clearInterval(pinnedTopmostInterval);
    pinnedTopmostInterval = null;
  }
}

function startPinnedTopmostEnforcement(
  win: BrowserWindow,
  options: { alwaysOnTop: boolean; allWorkspaces: boolean }
): void {
  stopPinnedTopmostEnforcement();
  pinnedTopmostInterval = setInterval(() => {
    if (win.isDestroyed()) {
      stopPinnedTopmostEnforcement();
      return;
    }
    if (!win.isVisible()) {
      return;
    }
    applyPinnedWindowBehavior(win, options);
  }, 1200);
}

function clampPlayerBounds(
  bounds: { x: number; y: number; width: number; height: number } | null
): { x: number; y: number; width: number; height: number } {
  const fallback = { x: 24, y: 84, width: 420, height: 360 };
  const source = bounds ?? fallback;
  const display = screen.getDisplayNearestPoint({ x: source.x, y: source.y });
  const area = display.workArea;
  const width = Math.max(360, Math.min(source.width, Math.max(360, area.width)));
  const height = Math.max(280, Math.min(source.height, Math.max(280, area.height)));
  const maxX = area.x + area.width - width;
  const maxY = area.y + area.height - height;
  const x = Math.min(Math.max(source.x, area.x), maxX);
  const y = Math.min(Math.max(source.y, area.y), maxY);
  return { x, y, width, height };
}

function createPinnedPlayerWindow(settings: AppSettings): BrowserWindow {
  if (pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed()) {
    return pinnedPlayerWindow;
  }
  const bounds = clampPlayerBounds(settings.playerWindowBounds);
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 360,
    minHeight: 280,
    backgroundColor: "#050505",
    autoHideMenuBar: true,
    skipTaskbar: true,
    type: "toolbar",
    alwaysOnTop: true,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: !isDev,
    },
  });
  pinnedPlayerWindow = win;
  applyPinnedWindowBehavior(win, {
    alwaysOnTop: settings.playerAlwaysOnTop,
    allWorkspaces: settings.playerAllWorkspaces,
  });
  const reassertTop = () =>
    applyPinnedWindowBehavior(win, {
      alwaysOnTop: settings.playerAlwaysOnTop,
      allWorkspaces: settings.playerAllWorkspaces,
    });
  win.on("show", reassertTop);
  win.on("focus", reassertTop);
  win.on("blur", reassertTop);
  startPinnedTopmostEnforcement(win, {
    alwaysOnTop: settings.playerAlwaysOnTop,
    allWorkspaces: settings.playerAllWorkspaces,
  });
  win.on("closed", () => {
    stopPinnedTopmostEnforcement();
    pinnedPlayerWindow = null;
    broadcast("player:pinned", { pinned: false });
  });
  const persistBounds = () => {
    const currentBounds = win.getBounds();
    void loadAppSettings().then((current) =>
      saveAppSettings({
        ...current,
        playerWindowBounds: {
          x: currentBounds.x,
          y: currentBounds.y,
          width: currentBounds.width,
          height: currentBounds.height,
        },
      })
    );
  };
  win.on("move", persistBounds);
  win.on("resize", persistBounds);

  if (isDev) {
    win.loadURL("http://localhost:5173/?pinnedPlayer=1");
  } else {
    win.loadFile(resolve(__dirname, "../dist/index.html"), { query: { pinnedPlayer: "1" } });
  }
  win.webContents.on("did-finish-load", () => {
    if (latestPlayerState) {
      win.webContents.send("player:state", latestPlayerState);
    }
    win.webContents.send("player:pinned", { pinned: true });
  });
  return win;
}

async function loadAppSettings(): Promise<AppSettings> {
  const settings = loadSettings(settingsFile, VI_DOWNLOADS);
  return hydrateSpotifySecrets(settings);
}

async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
  const sanitized = await persistSpotifySecrets(settings);
  saveSettings(settingsFile, sanitized);
  return hydrateSpotifySecrets(sanitized);
}

function stopCompanionApi(): void {
  if (companionWsServer) {
    companionWsServer.clients.forEach((client) => client.close());
    companionWsServer.close();
    companionWsServer = null;
  }
  if (companionHttpServer) {
    companionHttpServer.close();
    companionHttpServer = null;
  }
}

function startCompanionApi(settings: AppSettings): void {
  stopCompanionApi();
  if (!settings.companionApiEnabled) {
    return;
  }
  const port = Math.max(1024, Math.min(settings.companionApiPort || 43822, 65535));
  const dispatchCommand = (command: string, source: "rest" | "ws") => {
    const trimmed = command.trim();
    if (!trimmed) {
      return;
    }
    appendCommandHistory(`companion:${trimmed}`);
    logRuntime("info", "companion command received", { source, command: trimmed });
    // Handle grab <url> directly in main process without renderer round-trip
    const grabMatch = trimmed.match(/^grab\s+(https?:\/\/\S+)(?:\s+(.+))?$/i);
    if (grabMatch?.[1]) {
      const grabUrl = grabMatch[1];
      const grabFilename = grabMatch[2]?.trim() || undefined;
      const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
      const requestId = crypto.randomUUID();
      const title = grabFilename ?? detectFilenameFromUrl(grabUrl);
      const task: QueueTask = {
        id: requestId,
        title,
        url: grabUrl,
        outputDir: currentSettings.outputDir,
        mediaType: "video",
        format: "mp4",
        quality: "best",
        createdAt: Date.now(),
        videoId: null,
        taskType: "grab",
        grabConcurrency: currentSettings.grabConcurrency ?? 8,
      };
      queue.push(task);
      pushDownloadHistory(task, "queued", null, null);
      persistRuntimeState();
      broadcastQueueState();
      processQueue();
    }
    broadcast("companion:command", { command: trimmed, source });
  };
  companionHttpServer = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (req.method === "GET" && requestUrl.pathname === "/health") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, service: "my-vi-companion", port, aria2cInstalled: checkAria2cExists() }));
      return;
    }
    if (req.method === "POST" && requestUrl.pathname === "/command") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        try {
          const payload = JSON.parse(body || "{}") as { command?: string };
          if (!payload.command?.trim()) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, message: "Missing command" }));
            return;
          }
          dispatchCommand(payload.command, "rest");
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, message: "Invalid JSON body" }));
        }
      });
      return;
    }
    res.statusCode = 404;
    res.end("Not found");
  });
  companionWsServer = new WebSocketServer({ noServer: true });
  companionHttpServer.on("upgrade", (request, socket, head) => {
    const upgradeUrl = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    if (upgradeUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    companionWsServer?.handleUpgrade(request, socket, head, (ws) => {
      companionWsServer?.emit("connection", ws, request);
    });
  });
  companionWsServer.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "ready", ok: true }));
    ws.on("message", (message) => {
      try {
        const payload = JSON.parse(String(message)) as { type?: string; command?: string };
        const command =
          payload.type === "command" && payload.command
            ? payload.command
            : typeof payload.command === "string"
              ? payload.command
              : String(message);
        dispatchCommand(command, "ws");
        ws.send(JSON.stringify({ type: "ack", ok: true }));
      } catch {
        ws.send(JSON.stringify({ type: "error", ok: false, message: "Invalid message" }));
      }
    });
  });
  companionHttpServer.listen(port, "127.0.0.1", () => {
    logRuntime("info", "companion API listening", { port: String(port) });
  });
}

function configureYoutubeEmbedHeaders(): void {
  const ses = session.defaultSession;
  const youtubeUrls = [
    "https://www.youtube.com/*",
    "https://*.youtube.com/*",
    "https://i.ytimg.com/*",
    "https://*.googlevideo.com/*",
  ];
  ses.webRequest.onBeforeSendHeaders({ urls: youtubeUrls }, (details, callback) => {
    const headers = {
      ...details.requestHeaders,
      Referer: "https://www.youtube.com/",
      Origin: "https://www.youtube.com",
    };
    callback({ requestHeaders: headers });
  });
}

app.whenReady().then(() => {
  runtimeState = loadRuntimeState(runtimeFile);
  queue = [...runtimeState.queue];
  configureYoutubeEmbedHeaders();
  createMainWindow();
  void loadAppSettings().then((settings) => {
    startCompanionApi(settings);
    if (settings.playerPinnedByDefault) {
      createPinnedPlayerWindow(settings);
      broadcast("player:pinned", { pinned: true });
    }
  });
  processQueue();
  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  stopCompanionApi();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("env:requirements", () => ({
  ytDlpInstalled: checkYtDlpExists(),
  aria2cInstalled: checkAria2cExists(),
}));

ipcMain.handle("settings:load", async () => {
  return loadAppSettings();
});

ipcMain.handle("settings:save", async (_evt, settings: AppSettings) => {
  const saved = await saveAppSettings(settings);
  startCompanionApi(saved);
  if (pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed()) {
    applyPinnedWindowBehavior(pinnedPlayerWindow, {
      alwaysOnTop: saved.playerAlwaysOnTop,
      allWorkspaces: saved.playerAllWorkspaces,
    });
  }
  return saved;
});

ipcMain.handle("player:isPinned", () => {
  const pinned = Boolean(pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed());
  return { pinned };
});

ipcMain.handle("player:pin", async () => {
  const settings = await loadAppSettings();
  const pinSettings = await saveAppSettings({
    ...settings,
    playerAlwaysOnTop: true,
    playerAllWorkspaces: true,
  });
  createPinnedPlayerWindow(pinSettings);
  if (pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed()) {
    applyPinnedWindowBehavior(pinnedPlayerWindow, {
      alwaysOnTop: true,
      allWorkspaces: true,
    });
  }
  broadcast("player:pinned", { pinned: true });
  return { pinned: true };
});

ipcMain.handle("player:unpin", () => {
  stopPinnedTopmostEnforcement();
  if (pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed()) {
    pinnedPlayerWindow.close();
    pinnedPlayerWindow = null;
  }
  broadcast("player:pinned", { pinned: false });
  return { pinned: false };
});

ipcMain.handle(
  "player:setBounds",
  async (_evt, bounds: { x: number; y: number; width: number; height: number }) => {
    const clamped = clampPlayerBounds(bounds);
    if (pinnedPlayerWindow && !pinnedPlayerWindow.isDestroyed()) {
      pinnedPlayerWindow.setBounds(clamped);
    }
    const current = await loadAppSettings();
    const next = {
      ...current,
      playerWindowBounds: clamped,
    };
    await saveAppSettings(next);
    return { ok: true };
  }
);

ipcMain.on(
  "player:state:update",
  (_evt, payload: NonNullable<typeof latestPlayerState>) => {
    latestPlayerState = payload;
    broadcast("player:state", payload);
  }
);

ipcMain.on(
  "player:control",
  (evt, payload: {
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
  }) => {
    broadcastExcept(evt.sender.id, "player:control", payload);
  }
);

ipcMain.handle("system:pickFolder", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  return result.filePaths[0];
});

ipcMain.handle("system:listDir", (_evt, targetPath: string) => {
  try {
    const entries = readdirSync(targetPath, { withFileTypes: true })
      .slice(0, 80)
      .map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
      }));
    return { ok: true, entries };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Failed to read folder.",
    };
  }
});

ipcMain.handle("media:list", (_evt, rootPath: string) => {
  try {
    const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
    if (currentSettings.autoSortMode && currentSettings.autoSortMode !== "none") {
      autoSortFiles(rootPath, currentSettings.autoSortMode);
    } else if (currentSettings.autoSortByType && !currentSettings.autoSortMode) {
      autoSortFiles(rootPath, "media");
    }
    const files = scanMediaFiles(rootPath).slice(0, 1000);
    return { ok: true, files };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Failed to scan media files.",
    };
  }
});

ipcMain.handle("system:openPath", (_evt, targetPath: string) => {
  shell.openPath(targetPath);
});

ipcMain.handle("download:getInfo", async (_evt, url: string) => {
  return getVideoInfo(url);
});

ipcMain.handle("download:search", async (_evt, query: string, limit?: number) => {
  return searchYoutube(query, limit ?? 20);
});

ipcMain.handle("youtube:resolvePlayable", async (_evt, url: string) => {
  return resolveYoutubePlayableUrl(url);
});

ipcMain.handle("spotify:currentTrack", () => {
  return getSpotifyCurrentTrack();
});

ipcMain.handle("spotify:playlistTracks", async (_evt, playlistUrl: string) => {
  const currentSettings = await loadAppSettings();
  return fetchSpotifyPlaylistTracks(playlistUrl, currentSettings);
});

ipcMain.handle("spotify:searchPlaylists", async (_evt, query: string, limit?: number) => {
  const currentSettings = await loadAppSettings();
  return searchSpotifyPlaylists(query, currentSettings, limit ?? 15);
});

ipcMain.handle("spotify:userPlaylists", async (_evt, limit?: number) => {
  const currentSettings = await loadAppSettings();
  const ensured = await ensureSpotifyUserAccess(currentSettings);
  if (ensured.updatedSettings) {
    await saveAppSettings(ensured.updatedSettings);
  }
  return fetchSpotifyUserPlaylists(ensured.accessToken, limit ?? 50);
});

ipcMain.handle("spotify:login", async () => {
  const currentSettings = await loadAppSettings();
  const tokens = await spotifyOAuthLogin(currentSettings);
  const nextSettings: AppSettings = {
    ...currentSettings,
    spotifyAccessToken: tokens.accessToken,
    spotifyRefreshToken: tokens.refreshToken,
    spotifyAccessTokenExpiresAt: tokens.expiresAt,
  };
  await saveAppSettings(nextSettings);
  return { ok: true };
});

ipcMain.handle("youtube:login", async () => {
  const currentSettings = await loadAppSettings();
  const tokens = await youtubeOAuthLogin(currentSettings);
  const nextSettings: AppSettings = {
    ...currentSettings,
    youtubeAccessToken: tokens.accessToken,
    youtubeRefreshToken: tokens.refreshToken,
    youtubeAccessTokenExpiresAt: tokens.expiresAt,
    youtubeLoginEnabled: true,
  };
  await saveAppSettings(nextSettings);
  return { ok: true };
});

ipcMain.handle(
  "podcasts:recommend",
  async (
    _evt,
    options?: { topics?: string[]; source?: "youtube" | "spotify" | "both"; limit?: number }
  ) => {
    const currentSettings = await loadAppSettings();
    return fetchPodcastRecommendations(currentSettings, options);
  }
);

ipcMain.handle("download:start", (_evt, options: DownloadOptions) => {
  // Always download to .tmp/ — sort-on-complete moves to category
  mkdirSync(VI_TEMP, { recursive: true });
  if (options.playlistGroupDir) {
    mkdirSync(join(VI_TEMP, options.playlistGroupDir), { recursive: true });
  }
  const task: QueueTask = {
    id: options.requestId,
    title: options.title ?? options.requestId,
    url: options.url,
    outputDir: VI_TEMP,
    mediaType: options.mediaType,
    format: options.format,
    quality: options.quality,
    createdAt: Date.now(),
    videoId: extractVideoId(options.url),
    taskType: "yt-dlp",
    playlistGroupDir: options.playlistGroupDir,
  };
  if (isDuplicateTask(task)) {
    const message = "Skipped duplicate download (dedupe active).";
    pushDownloadHistory(task, "deduped", null, message);
    logRuntime("warn", message, { taskId: task.id });
    broadcast("download:error", { requestId: task.id, message });
    return { started: false, deduped: true };
  }
  queue.push(task);
  pushDownloadHistory(task, "queued", null, null);
  persistRuntimeState();
  broadcastQueueState();
  processQueue();
  return { started: true };
});

ipcMain.handle("download:cancel", async (_evt, requestId: string) => {
  const grab = managedGrabs.get(requestId);
  if (grab && activeTask?.id === requestId) {
    await grab.stop();
    managedGrabs.delete(requestId);
    return { cancelled: true };
  }
  const managed = managedDownloads.get(requestId);
  if (managed && activeTask?.id === requestId) {
    managed.stop();
    managedDownloads.delete(requestId);
    return { cancelled: true };
  }
  const queueIndex = queue.findIndex((task) => task.id === requestId);
  if (queueIndex >= 0) {
    const [removed] = queue.splice(queueIndex, 1);
    if (removed) {
      pushDownloadHistory(removed, "stopped", null, "Removed from queue");
    }
    persistRuntimeState();
    broadcastQueueState();
    return { cancelled: true };
  }
  return { cancelled: false };
});

ipcMain.handle("download:pause", async (_evt, requestId: string) => {
  const grab = managedGrabs.get(requestId);
  if (grab) return { paused: await grab.pause() };
  const managed = managedDownloads.get(requestId);
  if (!managed) return { paused: false };
  return { paused: managed.pause() };
});

ipcMain.handle("download:resume", async (_evt, requestId: string) => {
  const grab = managedGrabs.get(requestId);
  if (grab) return { resumed: await grab.resume() };
  const managed = managedDownloads.get(requestId);
  if (!managed) return { resumed: false };
  return { resumed: managed.resume() };
});

ipcMain.handle("download:stop", async (_evt, requestId: string) => {
  const grab = managedGrabs.get(requestId);
  if (grab && activeTask?.id === requestId) {
    const stopped = await grab.stop();
    if (stopped) managedGrabs.delete(requestId);
    return { stopped };
  }
  const managed = managedDownloads.get(requestId);
  if (managed && activeTask?.id === requestId) {
    const stopped = managed.stop();
    if (stopped) managedDownloads.delete(requestId);
    return { stopped };
  }
  const queueIndex = queue.findIndex((task) => task.id === requestId);
  if (queueIndex >= 0) {
    const [removed] = queue.splice(queueIndex, 1);
    if (removed) {
      pushDownloadHistory(removed, "stopped", null, "Removed from queue");
    }
    persistRuntimeState();
    broadcastQueueState();
    return { stopped: true };
  }
  return { stopped: false };
});

ipcMain.handle("download:grab", (_evt, options: { url: string; filename?: string; outputDir?: string; requestId?: string }) => {
  const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
  const requestId = options.requestId ?? crypto.randomUUID();
  const title = options.filename ?? detectFilenameFromUrl(options.url);
  const task: QueueTask = {
    id: requestId,
    title,
    url: options.url,
    outputDir: VI_TEMP, // always land in temp; sort-on-complete moves to category
    mediaType: "video",
    format: "mp4",
    quality: "best",
    createdAt: Date.now(),
    videoId: null,
    taskType: "grab",
    grabConcurrency: currentSettings.grabConcurrency ?? 8,
  };
  queue.push(task);
  pushDownloadHistory(task, "queued", null, null);
  persistRuntimeState();
  broadcastQueueState();
  processQueue();
  return { started: true, requestId };
});

ipcMain.handle("download:refreshUrl", async (_evt, { requestId, newUrl, force }: { requestId: string; newUrl: string; force?: boolean }) => {
  // Find stored grab metadata to validate new URL
  const storedGrab = managedGrabs.get(requestId);
  const storedEtag = storedGrab?.etag ?? null;
  const storedLength = storedGrab?.contentLength ?? null;
  const storedFilename = storedGrab?.filename ?? detectFilenameFromUrl(newUrl);

  if (!force) {
    try {
      const headRes = await fetch(newUrl, {
        method: "HEAD",
        headers: storedEtag ? { "If-Range": storedEtag } : {},
        signal: AbortSignal.timeout(8000),
      });
      const newEtag = headRes.headers.get("etag");
      const newLength = Number(headRes.headers.get("content-length")) || null;
      const sameFile =
        (storedEtag && newEtag && newEtag === storedEtag) ||
        (storedLength && newLength && newLength === storedLength);
      if (!sameFile && storedLength) {
        return { ok: false, message: "File at new URL may differ from original. Force resume?", canForce: true };
      }
    } catch {
      // network probe failed — allow anyway
    }
  }

  // Stop existing grab if still alive
  if (storedGrab) {
    try { await storedGrab.stop(); } catch { /* ignore */ }
    managedGrabs.delete(requestId);
  }

  // Re-queue with new URL but same requestId (aria2c will resume from .aria2 control file)
  const currentSettings = loadSettings(settingsFile, VI_DOWNLOADS);
  const task: QueueTask = {
    id: requestId,
    title: storedFilename,
    url: newUrl,
    outputDir: VI_TEMP,
    mediaType: "video",
    format: "mp4",
    quality: "best",
    createdAt: Date.now(),
    videoId: null,
    taskType: "grab",
    grabConcurrency: currentSettings.grabConcurrency ?? 8,
  };
  queue.unshift(task); // put at front so it starts next
  broadcast("download:progress", { requestId, percent: 0, speed: null, eta: null, message: "Refreshing URL..." });
  persistRuntimeState();
  broadcastQueueState();
  processQueue();
  return { ok: true };
});

ipcMain.handle("runtime:queueGet", () => ({
  activeTaskId: activeTask?.id ?? null,
  items: queue,
}));

ipcMain.handle("runtime:queueMove", (_evt, fromIndex: number, toIndex: number) => {
  const from = fromIndex - 1;
  const to = toIndex - 1;
  if (from < 0 || to < 0 || from >= queue.length || to >= queue.length) {
    return { ok: false };
  }
  const [item] = queue.splice(from, 1);
  if (!item) {
    return { ok: false };
  }
  queue.splice(to, 0, item);
  persistRuntimeState();
  broadcastQueueState();
  return { ok: true };
});

ipcMain.handle("runtime:queueRemove", (_evt, index: number) => {
  const target = index - 1;
  if (target < 0 || target >= queue.length) {
    return { ok: false };
  }
  const [removed] = queue.splice(target, 1);
  if (removed) {
    pushDownloadHistory(removed, "stopped", null, "Removed from queue");
  }
  persistRuntimeState();
  broadcastQueueState();
  return { ok: true };
});

ipcMain.handle("runtime:queueClear", () => {
  const removed = [...queue];
  queue = [];
  queueRunRemaining = null;
  removed.forEach((task) =>
    pushDownloadHistory(task, "stopped", null, "Removed from queue")
  );
  persistRuntimeState();
  broadcastQueueState();
  return { ok: true };
});

ipcMain.handle("runtime:queueRun", () => {
  queueRunRemaining = null;
  processQueue();
  return { ok: true };
});

ipcMain.handle("runtime:queueRunCount", (_evt, count: number) => {
  const bounded = Math.max(1, Math.min(Math.floor(count), queue.length || 1));
  queueRunRemaining = bounded;
  processQueue();
  return { ok: true, count: bounded };
});

ipcMain.handle("runtime:queueRunSelected", (_evt, indices: number[]) => {
  const normalized = [...new Set(indices)]
    .map((value) => Math.floor(value))
    .filter((value) => value >= 1 && value <= queue.length)
    .sort((a, b) => a - b);
  if (normalized.length === 0) {
    return { ok: false, count: 0 };
  }
  const pickSet = new Set(normalized.map((index) => index - 1));
  const selected = queue.filter((_task, index) => pickSet.has(index));
  const remaining = queue.filter((_task, index) => !pickSet.has(index));
  queue = [...selected, ...remaining];
  queueRunRemaining = selected.length;
  persistRuntimeState();
  broadcastQueueState();
  processQueue();
  return { ok: true, count: selected.length };
});

ipcMain.handle("runtime:historyGet", (_evt, kind: "commands" | "downloads" | "all" = "all", limit = 100) => {
  const take = Math.max(1, Math.min(limit, 500));
  if (kind === "commands") {
    return { commands: runtimeState.commandHistory.slice(-take) };
  }
  if (kind === "downloads") {
    return { downloads: runtimeState.downloadHistory.slice(-take) };
  }
  return {
    commands: runtimeState.commandHistory.slice(-take),
    downloads: runtimeState.downloadHistory.slice(-take),
  };
});

ipcMain.handle("runtime:logsGet", (_evt, level: RuntimeLogLevel | "all" = "all", limit = 100) => {
  const take = Math.max(1, Math.min(limit, 500));
  const logs =
    level === "all"
      ? runtimeState.logs
      : runtimeState.logs.filter((log) => log.level === level);
  return logs.slice(-take);
});

ipcMain.handle("runtime:appendCommand", (_evt, command: string) => {
  appendCommandHistory(command);
  return { ok: true };
});

ipcMain.handle("runtime:dedupeGet", () => runtimeState.dedupe.mode);

ipcMain.handle("runtime:dedupeSet", (_evt, mode: DedupeMode) => {
  runtimeState.dedupe.mode = mode;
  persistRuntimeState();
  return mode;
});

ipcMain.handle("runtime:autotagGet", () => runtimeState.autotag.enabled);

ipcMain.handle("runtime:autotagSet", (_evt, enabled: boolean) => {
  runtimeState.autotag.enabled = enabled;
  persistRuntimeState();
  return enabled;
});
