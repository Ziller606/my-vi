import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export type MediaType = "audio" | "video";
export type DownloadFormat = "mp3" | "mp4";
export type Quality = "best" | "1080p" | "720p" | "audio-best";

export type PlaylistEntry = {
  id: string;
  title: string;
  url: string;
};

export type SearchResult = {
  id: string;
  title: string;
  url: string;
  uploader: string | null;
  duration: number | null;
};

export type VideoInfo = {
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

export type DownloadOptions = {
  requestId: string;
  title?: string;
  url: string;
  outputDir: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
  autotag?: boolean;
  concurrentFragments?: number;
  playlistGroupDir?: string;
};

type ProgressEvent = {
  requestId: string;
  percent: number;
  speed: string | null;
  eta: string | null;
  message: string;
};

type CompleteEvent = {
  requestId: string;
  outputPath: string | null;
};

export type DownloadEvents = {
  onProgress: (event: ProgressEvent) => void;
  onComplete: (event: CompleteEvent) => void;
  onPaused: (requestId: string) => void;
  onResumed: (requestId: string) => void;
  onStopped: (requestId: string) => void;
  onError: (requestId: string, message: string) => void;
};

export type ManagedDownload = {
  pause: () => boolean;
  resume: () => boolean;
  stop: () => boolean;
};

const percentRegex = /\[download\]\s+(\d+(?:\.\d+)?)%.*?(?:at\s+([^\s]+))?.*?(?:ETA\s+([^\s]+))?/;
const destinationRegex = /\[download\]\s+Destination:\s+(.+)$/;

function parseVideoInfo(raw: unknown): VideoInfo {
  const json = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(json.entries) ? json.entries : [];
  const entries: PlaylistEntry[] = rawEntries
    .map((entry) => {
      const row = entry as Record<string, unknown>;
      const id = typeof row.id === "string" ? row.id : "";
      const title =
        typeof row.title === "string" && row.title.trim()
          ? row.title
          : "Untitled";
      const inputUrl =
        typeof row.url === "string"
          ? row.url
          : typeof row.webpage_url === "string"
            ? row.webpage_url
            : "";
      const url =
        inputUrl.startsWith("http://") || inputUrl.startsWith("https://")
          ? inputUrl
          : id
            ? `https://www.youtube.com/watch?v=${id}`
            : "";
      if (!url) {
        return null;
      }
      return { id, title, url };
    })
    .filter((entry): entry is PlaylistEntry => entry !== null);
  const id = typeof json.id === "string" ? json.id : "";
  const title = typeof json.title === "string" ? json.title : "Unknown title";
  const duration = typeof json.duration === "number" ? json.duration : null;
  const uploader = typeof json.uploader === "string" ? json.uploader : null;
  const webpageUrl =
    typeof json.webpage_url === "string" ? json.webpage_url : "";
  const thumbnail = typeof json.thumbnail === "string" ? json.thumbnail : null;
  const isPlaylist = entries.length > 0;
  return {
    id,
    title,
    duration,
    uploader,
    webpageUrl,
    thumbnail,
    isPlaylist,
    entriesCount: entries.length,
    entries,
  };
}

function buildFormatArgs(
  mediaType: MediaType,
  format: DownloadFormat,
  quality: Quality
): string[] {
  if (mediaType === "audio" || format === "mp3") {
    return [
      "-f",
      "bestaudio/best",
      "-x",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "0",
    ];
  }
  const mp4Best = "bestvideo+bestaudio/best";
  if (quality === "1080p") {
    return [
      "-f",
      "bestvideo[height<=1080]+bestaudio/best[height<=1080]",
      "--merge-output-format",
      "mp4",
    ];
  }
  if (quality === "720p") {
    return [
      "-f",
      "bestvideo[height<=720]+bestaudio/best[height<=720]",
      "--merge-output-format",
      "mp4",
    ];
  }
  return ["-f", mp4Best, "--merge-output-format", "mp4"];
}

export function checkYtDlpExists(): boolean {
  if (existsSync("/usr/bin/yt-dlp") || existsSync("/bin/yt-dlp")) {
    return true;
  }
  const probe = spawnSync("yt-dlp", ["--version"], { stdio: "ignore" });
  return probe.status === 0;
}

export async function getVideoInfo(url: string): Promise<VideoInfo> {
  return new Promise<VideoInfo>((resolve, reject) => {
    const proc = spawn("yt-dlp", ["-J", "--flat-playlist", url], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to start yt-dlp: ${err.message}`));
    });

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || "yt-dlp returned non-zero exit code."));
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parseVideoInfo(parsed));
      } catch (error) {
        reject(new Error(`Unable to parse metadata: ${String(error)}`));
      }
    });
  });
}

export async function searchYoutube(
  query: string,
  limit = 20
): Promise<SearchResult[]> {
  const boundedLimit = Math.max(1, Math.min(limit, 50));
  const expression = `ytsearch${boundedLimit}:${query}`;

  return new Promise<SearchResult[]>((resolve, reject) => {
    const proc = spawn("yt-dlp", ["-J", "--flat-playlist", expression], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to start yt-dlp search: ${err.message}`));
    });

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || "yt-dlp search failed."));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as Record<string, unknown>;
        const rows = Array.isArray(parsed.entries) ? parsed.entries : [];
        const results = rows
          .map((row) => {
            const item = row as Record<string, unknown>;
            const id = typeof item.id === "string" ? item.id : "";
            if (!id) {
              return null;
            }
            const title =
              typeof item.title === "string" && item.title.trim()
                ? item.title
                : "Untitled";
            const uploader =
              typeof item.uploader === "string" ? item.uploader : null;
            const duration =
              typeof item.duration === "number" ? item.duration : null;
            return {
              id,
              title,
              url: `https://www.youtube.com/watch?v=${id}`,
              uploader,
              duration,
            } satisfies SearchResult;
          })
          .filter((entry): entry is SearchResult => entry !== null);
        resolve(results);
      } catch (error) {
        reject(new Error(`Unable to parse search results: ${String(error)}`));
      }
    });
  });
}

export async function resolveYoutubePlayableUrl(url: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const proc = spawn(
      "yt-dlp",
      [
        "-f",
        "best[ext=mp4]/best",
        "-g",
        "--no-playlist",
        "--extractor-args",
        "youtube:player_client=android,web",
        url,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    proc.on("error", (err) => {
      reject(new Error(`Failed to start yt-dlp stream resolver: ${err.message}`));
    });
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || "yt-dlp stream resolver failed."));
        return;
      }
      const firstUrl = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith("http://") || line.startsWith("https://"));
      if (!firstUrl) {
        reject(new Error("No playable stream URL resolved."));
        return;
      }
      resolve(firstUrl);
    });
  });
}

export function startDownload(
  options: DownloadOptions,
  events: DownloadEvents
): ManagedDownload {
  const baseDir = options.playlistGroupDir
    ? `${options.outputDir}/${options.playlistGroupDir}`
    : options.outputDir;
  const outputTemplate = `${baseDir}/%(title)s [%(id)s].%(ext)s`;
  const formatArgs = buildFormatArgs(
    options.mediaType,
    options.format,
    options.quality
  );

  const args = [
    ...formatArgs,
    ...(options.autotag && (options.mediaType === "audio" || options.format === "mp3")
      ? ["--add-metadata", "--embed-thumbnail"]
      : []),
    "--extractor-args",
    "youtube:player_client=android,web",
    "--extractor-retries",
    "3",
    "--fragment-retries",
    "10",
    "--concurrent-fragments",
    String(options.concurrentFragments ?? 16),
    "--retries",
    "10",
    "--no-playlist",
    "--newline",
    "-o",
    outputTemplate,
    options.url,
  ];

  const proc = spawn("yt-dlp", args, {
    stdio: ["ignore", "ignore", "pipe"],
  });

  let outputPath: string | null = null;
  let manuallyStopped = false;
  let paused = false;
  let lastErrorLine = "";

  proc.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    for (const line of text.split("\n")) {
      if (!line.trim()) {
        continue;
      }
      const destination = line.match(destinationRegex);
      if (destination?.[1]) {
        outputPath = destination[1].trim();
      }

      const match = line.match(percentRegex);
      if (match) {
        const percent = Number.parseFloat(match[1] ?? "0");
        events.onProgress({
          requestId: options.requestId,
          percent: Number.isFinite(percent) ? percent : 0,
          speed: match[2] ?? null,
          eta: match[3] ?? null,
          message: line.trim(),
        });
      } else {
        lastErrorLine = line.trim();
      }
    }
  });

  proc.on("error", (err) => {
    events.onError(options.requestId, `Download process error: ${err.message}`);
  });

  proc.on("close", (code) => {
    if (code === 0) {
      events.onComplete({ requestId: options.requestId, outputPath });
      return;
    }
    if (manuallyStopped) {
      events.onStopped(options.requestId);
      return;
    }
    const lowerError = lastErrorLine.toLowerCase();
    const hint = lowerError.includes("http error 403")
      ? " Hint: update yt-dlp (`pipx upgrade yt-dlp` or reinstall latest), and retry."
      : "";
    events.onError(
      options.requestId,
      `Download failed with exit code ${code ?? "unknown"}${
        lastErrorLine ? `: ${lastErrorLine}` : ""
      }.${hint}`
    );
  });

  return {
    pause: () => {
      if (proc.killed || paused) {
        return false;
      }
      const ok = proc.kill("SIGSTOP");
      if (ok) {
        paused = true;
        events.onPaused(options.requestId);
      }
      return ok;
    },
    resume: () => {
      if (proc.killed || !paused) {
        return false;
      }
      const ok = proc.kill("SIGCONT");
      if (ok) {
        paused = false;
        events.onResumed(options.requestId);
      }
      return ok;
    },
    stop: () => {
      if (proc.killed) {
        return false;
      }
      manuallyStopped = true;
      paused = false;
      return proc.kill("SIGTERM");
    },
  };
}
