import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";

export type GrabOptions = {
  requestId: string;
  url: string;
  filename?: string;
  outputDir: string;
  concurrency: number;
};

type GrabProgressEvent = {
  requestId: string;
  percent: number;
  speed: string | null;
  eta: string | null;
  message: string;
};

type GrabCompleteEvent = {
  requestId: string;
  outputPath: string | null;
};

export type GrabEvents = {
  onProgress: (event: GrabProgressEvent) => void;
  onComplete: (event: GrabCompleteEvent) => void;
  onPaused: (requestId: string) => void;
  onResumed: (requestId: string) => void;
  onStopped: (requestId: string) => void;
  onError: (requestId: string, message: string) => void;
};

export type ManagedGrab = {
  pause: () => Promise<boolean>;
  resume: () => Promise<boolean>;
  stop: () => Promise<boolean>;
  etag: string | null;
  contentLength: number | null;
  outputPath: string | null;
  filename: string;
};

// Matches aria2c progress lines:
// [#abc123  500MiB/1GiB(50%) CN:8 DL:2.5MiB ETA:4m0s]
const progressRegex =
  /\[#[0-9a-f]+\s+([^\s]+)\/([^\s]+)\((\d+)%\)(?:\s+CN:\d+)?(?:\s+DL:([^\s]+))?(?:\s+ETA:([^\s]+))?\]/;
const completeRegex = /\[download complete\]\s*(.+)$/;
const gidRegex = /GID#([0-9a-f]+)/i;

async function rpcCall(port: number, method: string, params: unknown[]): Promise<void> {
  try {
    await fetch(`http://localhost:${port}/jsonrpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method, params }),
    });
  } catch {
    // RPC call failed — process may already be gone
  }
}

async function findFreePort(start: number, end: number): Promise<number> {
  for (let port = start; port <= end; port++) {
    const free = await new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once("error", () => resolve(false));
      server.once("listening", () => {
        server.close(() => resolve(true));
      });
      server.listen(port, "127.0.0.1");
    });
    if (free) return port;
  }
  return start; // fallback — aria2c will pick whatever is available
}

export function detectFilenameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const parts = pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1] ?? "";
    const decoded = decodeURIComponent(last);
    if (decoded && decoded.includes(".")) return decoded;
  } catch {
    // ignore
  }
  return `grab-${Date.now()}`;
}

export function checkAria2cExists(): boolean {
  const probe = spawnSync("aria2c", ["--version"], { stdio: "ignore" });
  return probe.status === 0;
}

export async function startGrab(
  options: GrabOptions,
  events: GrabEvents
): Promise<ManagedGrab> {
  mkdirSync(options.outputDir, { recursive: true });

  // Probe file metadata before starting aria2c
  let etag: string | null = null;
  let contentLength: number | null = null;
  try {
    const headRes = await fetch(options.url, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    etag = headRes.headers.get("etag");
    const cl = headRes.headers.get("content-length");
    if (cl) contentLength = Number(cl) || null;
  } catch {
    // non-fatal — proceed without metadata
  }

  const rpcPort = await findFreePort(47000, 47999);
  const filename = options.filename ?? detectFilenameFromUrl(options.url);
  const concurrency = Math.max(1, Math.min(options.concurrency, 16));

  const args = [
    `--dir=${options.outputDir}`,
    `--out=${filename}`,
    `--split=${concurrency}`,
    `--max-connection-per-server=${concurrency}`,
    "--min-split-size=2M",
    "--enable-rpc",
    `--rpc-listen-port=${rpcPort}`,
    "--rpc-allow-origin-all",
    "--summary-interval=1",
    "--console-log-level=warn",
    "--no-conf",
    options.url,
  ];

  const proc = spawn("aria2c", args, { stdio: ["ignore", "pipe", "pipe"] });

  let gid: string | null = null;
  let outputPath: string | null = null;
  let manuallyStopped = false;
  let paused = false;
  let lastLine = "";

  const onData = (chunk: Buffer) => {
    const text = chunk.toString();
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      lastLine = trimmed;

      if (!gid) {
        const gidMatch = trimmed.match(gidRegex);
        if (gidMatch?.[1]) gid = gidMatch[1];
      }

      const completeMatch = trimmed.match(completeRegex);
      if (completeMatch?.[1]) {
        outputPath = completeMatch[1].trim();
      }

      const m = trimmed.match(progressRegex);
      if (m) {
        const percent = Number.parseInt(m[3] ?? "0", 10);
        events.onProgress({
          requestId: options.requestId,
          percent: Number.isFinite(percent) ? percent : 0,
          speed: m[4] ?? null,
          eta: m[5] ?? null,
          message: trimmed,
        });
      }
    }
  };

  proc.stdout.on("data", onData);
  proc.stderr.on("data", onData);

  proc.on("error", (err) => {
    events.onError(options.requestId, `aria2c process error: ${err.message}`);
  });

  proc.on("close", (code) => {
    if (manuallyStopped) {
      events.onStopped(options.requestId);
      return;
    }
    if (code === 0) {
      events.onComplete({ requestId: options.requestId, outputPath });
      return;
    }
    events.onError(
      options.requestId,
      `aria2c exited with code ${code ?? "unknown"}${lastLine ? `: ${lastLine}` : ""}`
    );
  });

  return {
    etag,
    contentLength,
    get outputPath() { return outputPath; },
    filename,
    pause: async () => {
      if (paused || proc.killed) return false;
      if (gid) {
        await rpcCall(rpcPort, "aria2.pause", [gid]);
      } else {
        proc.kill("SIGSTOP");
      }
      paused = true;
      events.onPaused(options.requestId);
      return true;
    },
    resume: async () => {
      if (!paused || proc.killed) return false;
      if (gid) {
        await rpcCall(rpcPort, "aria2.unpause", [gid]);
      } else {
        proc.kill("SIGCONT");
      }
      paused = false;
      events.onResumed(options.requestId);
      return true;
    },
    stop: async () => {
      if (proc.killed) return false;
      manuallyStopped = true;
      paused = false;
      if (gid) {
        await rpcCall(rpcPort, "aria2.remove", [gid]);
      }
      proc.kill("SIGTERM");
      return true;
    },
  };
}
