import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkYtDlpExists,
  getVideoInfo,
  searchYoutube,
  startDownload,
  type DownloadOptions,
  type ManagedDownload,
} from "./services/downloadService.js";
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./services/settingsService.js";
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
const managedDownloads = new Map<string, ManagedDownload>();
let runtimeState: RuntimeState = loadRuntimeState(runtimeFile);
let queue: QueueTask[] = [...runtimeState.queue];
let activeTask: QueueTask | null = null;
let queueRunRemaining: number | null = null;
const spotifyCallbackPort = 43821;
const spotifyRedirectUri = `http://127.0.0.1:${spotifyCallbackPort}/callback`;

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
  if (trimmed === "spotify:liked") {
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
  const errors: string[] = [];

  try {
    const ensured = await ensureSpotifyUserAccess(settings);
    const result = await fetchSpotifyPlaylistTracksByToken(playlistInput, ensured.accessToken);
    if (ensured.updatedSettings) {
      saveSettings(settingsFile, ensured.updatedSettings);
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
    }
  } catch {
    // ignore liked-song summary errors, continue with playlists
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

  const managed = startDownload(
    {
      requestId: nextTask.id,
      url: nextTask.url,
      outputDir: nextTask.outputDir,
      mediaType: nextTask.mediaType,
      format: nextTask.format,
      quality: nextTask.quality,
      autotag: runtimeState.autotag.enabled,
    },
    {
      onProgress: (progress) => {
        broadcast("download:progress", progress);
      },
      onComplete: (payload) => {
        if (queueRunRemaining !== null) {
          queueRunRemaining = Math.max(0, queueRunRemaining - 1);
        }
        markTaskCompleted(nextTask, payload.outputPath);
        logRuntime("info", "download completed", { taskId: nextTask.id });
        broadcast("download:complete", payload);
        managedDownloads.delete(nextTask.id);
        activeTask = null;
        broadcastQueueState();
        processQueue();
      },
      onPaused: (requestId) => {
        broadcast("download:paused", { requestId });
      },
      onResumed: (requestId) => {
        broadcast("download:resumed", { requestId });
      },
      onStopped: (requestId) => {
        if (queueRunRemaining !== null) {
          queueRunRemaining = Math.max(0, queueRunRemaining - 1);
        }
        pushDownloadHistory(nextTask, "stopped", null, "Stopped by user");
        logRuntime("warn", "download stopped", { taskId: nextTask.id });
        broadcast("download:stopped", { requestId });
        managedDownloads.delete(nextTask.id);
        activeTask = null;
        broadcastQueueState();
        processQueue();
      },
      onError: (requestId, message) => {
        if (queueRunRemaining !== null) {
          queueRunRemaining = Math.max(0, queueRunRemaining - 1);
        }
        pushDownloadHistory(nextTask, "error", null, message);
        logRuntime("error", "download error", { taskId: nextTask.id, message });
        broadcast("download:error", { requestId, message });
        managedDownloads.delete(nextTask.id);
        activeTask = null;
        broadcastQueueState();
        processQueue();
      },
    }
  );
  managedDownloads.set(nextTask.id, managed);
}

function createWindow(): void {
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

  if (isDev) {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(resolve(__dirname, "../dist/index.html"));
  }
}

app.whenReady().then(() => {
  runtimeState = loadRuntimeState(runtimeFile);
  queue = [...runtimeState.queue];
  createWindow();
  processQueue();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("env:requirements", () => ({
  ytDlpInstalled: checkYtDlpExists(),
}));

ipcMain.handle("settings:load", () => {
  return loadSettings(settingsFile, app.getPath("downloads"));
});

ipcMain.handle("settings:save", (_evt, settings: AppSettings) => {
  saveSettings(settingsFile, settings);
  return settings;
});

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

ipcMain.handle("spotify:currentTrack", () => {
  return getSpotifyCurrentTrack();
});

ipcMain.handle("spotify:playlistTracks", async (_evt, playlistUrl: string) => {
  const currentSettings = loadSettings(settingsFile, app.getPath("downloads"));
  return fetchSpotifyPlaylistTracks(playlistUrl, currentSettings);
});

ipcMain.handle("spotify:searchPlaylists", async (_evt, query: string, limit?: number) => {
  const currentSettings = loadSettings(settingsFile, app.getPath("downloads"));
  return searchSpotifyPlaylists(query, currentSettings, limit ?? 15);
});

ipcMain.handle("spotify:userPlaylists", async (_evt, limit?: number) => {
  const currentSettings = loadSettings(settingsFile, app.getPath("downloads"));
  const ensured = await ensureSpotifyUserAccess(currentSettings);
  if (ensured.updatedSettings) {
    saveSettings(settingsFile, ensured.updatedSettings);
  }
  return fetchSpotifyUserPlaylists(ensured.accessToken, limit ?? 50);
});

ipcMain.handle("spotify:login", async () => {
  const currentSettings = loadSettings(settingsFile, app.getPath("downloads"));
  const tokens = await spotifyOAuthLogin(currentSettings);
  const nextSettings: AppSettings = {
    ...currentSettings,
    spotifyAccessToken: tokens.accessToken,
    spotifyRefreshToken: tokens.refreshToken,
    spotifyAccessTokenExpiresAt: tokens.expiresAt,
  };
  saveSettings(settingsFile, nextSettings);
  return { ok: true };
});

ipcMain.handle("download:start", (_evt, options: DownloadOptions) => {
  const task: QueueTask = {
    id: options.requestId,
    title: options.title ?? options.requestId,
    url: options.url,
    outputDir: options.outputDir,
    mediaType: options.mediaType,
    format: options.format,
    quality: options.quality,
    createdAt: Date.now(),
    videoId: extractVideoId(options.url),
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

ipcMain.handle("download:cancel", (_evt, requestId: string) => {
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

ipcMain.handle("download:pause", (_evt, requestId: string) => {
  const managed = managedDownloads.get(requestId);
  if (!managed) {
    return { paused: false };
  }
  return { paused: managed.pause() };
});

ipcMain.handle("download:resume", (_evt, requestId: string) => {
  const managed = managedDownloads.get(requestId);
  if (!managed) {
    return { resumed: false };
  }
  return { resumed: managed.resume() };
});

ipcMain.handle("download:stop", (_evt, requestId: string) => {
  const managed = managedDownloads.get(requestId);
  if (managed && activeTask?.id === requestId) {
    const stopped = managed.stop();
    if (stopped) {
      managedDownloads.delete(requestId);
    }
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
