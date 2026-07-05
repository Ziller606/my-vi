import { useState, type CSSProperties } from "react";

type DownloadItem = {
  requestId: string;
  title: string;
  url: string;
  percent: number;
  status: "queued" | "running" | "paused" | "done" | "error" | "cancelled" | "stopped";
  outputPath: string | null;
  speed: string | null;
  eta: string | null;
  taskType: "yt-dlp" | "grab";
};

type Props = {
  downloads: DownloadItem[];
  accentColor: string;
  onPause: (requestId: string) => void;
  onResume: (requestId: string) => void;
  onStop: (requestId: string) => void;
  onOpenFile: (path: string) => void;
  onRefreshUrl: (requestId: string, newUrl: string, force?: boolean) => Promise<{ ok: boolean; message?: string; canForce?: boolean }>;
};

const ACTIVE_STATUSES = new Set(["queued", "running", "paused"]);
const FINISHED_STATUSES = new Set(["done", "error", "cancelled", "stopped"]);

function statusIcon(status: DownloadItem["status"]): string {
  switch (status) {
    case "queued": return "○";
    case "running": return "▶";
    case "paused": return "‖";
    case "done": return "✓";
    case "error": return "!";
    case "cancelled":
    case "stopped": return "×";
  }
}

function taskTag(taskType: DownloadItem["taskType"]): string {
  return taskType === "grab" ? "[GET]" : "[YT]";
}

export function DownloadsView({ downloads, accentColor, onPause, onResume, onStop, onOpenFile, onRefreshUrl }: Props) {
  const [refreshInputs, setRefreshInputs] = useState<Record<string, string>>({});
  const [refreshWarnings, setRefreshWarnings] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());

  const active = downloads.filter(d => ACTIVE_STATUSES.has(d.status));
  const finished = downloads.filter(d => FINISHED_STATUSES.has(d.status)).slice(0, 30);
  const errors = downloads.filter(d => d.status === "error");

  const dim = `${accentColor}55`;
  const faint = `${accentColor}22`;

  const s: Record<string, CSSProperties> = {
    root: { fontFamily: "monospace", fontSize: 12, color: accentColor, padding: "16px 20px", overflowY: "auto", height: "100%", boxSizing: "border-box" },
    section: { marginBottom: 24 },
    heading: { fontSize: 10, letterSpacing: 2, color: dim, textTransform: "uppercase", marginBottom: 10, borderBottom: `1px solid ${faint}`, paddingBottom: 4 },
    item: { padding: "10px 12px", marginBottom: 8, border: `1px solid ${faint}`, background: "#0a0a0a" },
    row: { display: "flex", alignItems: "center", gap: 6, marginBottom: 4 },
    tag: { fontSize: 10, color: dim, flexShrink: 0 },
    title: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    meta: { fontSize: 10, color: dim, marginBottom: 6 },
    progress: { width: "100%", height: 3, accentColor, marginBottom: 6 } as CSSProperties,
    btn: { background: "transparent", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 10, padding: "3px 8px", cursor: "pointer", marginRight: 4 },
    input: { background: "#080808", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 11, padding: "3px 6px", flex: 1, outline: "none" },
    warn: { color: "#ffd166", fontSize: 10, marginBottom: 4 },
    emptyMsg: { color: dim, fontSize: 11, textAlign: "center", padding: "40px 0" } as CSSProperties,
    finItem: { display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: `1px solid ${faint}` },
  };

  async function handleRefresh(item: DownloadItem, force?: boolean) {
    const url = refreshInputs[item.requestId]?.trim();
    if (!url) return;
    setRefreshing(prev => new Set([...prev, item.requestId]));
    setRefreshWarnings(prev => ({ ...prev, [item.requestId]: "" }));
    const result = await onRefreshUrl(item.requestId, url, force);
    setRefreshing(prev => { const s = new Set(prev); s.delete(item.requestId); return s; });
    if (!result.ok && result.message) {
      setRefreshWarnings(prev => ({ ...prev, [item.requestId]: result.message! }));
    } else if (result.ok) {
      setRefreshInputs(prev => ({ ...prev, [item.requestId]: "" }));
    }
  }

  return (
    <div style={s.root}>
      {/* Active / queued / paused */}
      <div style={s.section}>
        <div style={s.heading}>active downloads ({active.length})</div>
        {active.length === 0 && <div style={s.emptyMsg}>no active downloads</div>}
        {active.map(item => (
          <div key={item.requestId} style={s.item}>
            <div style={s.row}>
              <span style={s.tag}>{taskTag(item.taskType)}</span>
              <span style={s.tag}>{statusIcon(item.status)}</span>
              <span style={s.title} title={item.title}>{item.title}</span>
            </div>
            <progress style={s.progress} value={item.percent} max={100} />
            <div style={s.meta}>
              {item.percent}%
              {item.speed && ` · ${item.speed}`}
              {item.eta && ` · ETA ${item.eta}`}
            </div>
            <div>
              {item.status === "running" && (
                <button style={s.btn} onClick={() => onPause(item.requestId)}>Pause</button>
              )}
              {item.status === "paused" && (
                <button style={s.btn} onClick={() => onResume(item.requestId)}>Resume</button>
              )}
              {item.status !== "queued" || true ? null : null}
              <button style={{ ...s.btn, color: "#ff6b6b", borderColor: "#ff6b6b33" }} onClick={() => onStop(item.requestId)}>Stop</button>
            </div>
          </div>
        ))}
      </div>

      {/* Failed with URL refresh */}
      {errors.length > 0 && (
        <div style={s.section}>
          <div style={s.heading}>failed — refresh URL to resume ({errors.length})</div>
          {errors.map(item => (
            <div key={item.requestId} style={s.item}>
              <div style={s.row}>
                <span style={s.tag}>{taskTag(item.taskType)}</span>
                <span style={{ ...s.tag, color: "#ff6b6b" }}>!</span>
                <span style={s.title} title={item.title}>{item.title}</span>
              </div>
              <progress style={s.progress} value={item.percent} max={100} />
              {refreshWarnings[item.requestId] && (
                <div style={s.warn}>⚠ {refreshWarnings[item.requestId]}</div>
              )}
              <div style={{ ...s.row, marginBottom: 0 }}>
                <input
                  style={s.input}
                  placeholder="paste fresh download URL…"
                  value={refreshInputs[item.requestId] ?? ""}
                  onChange={e => setRefreshInputs(prev => ({ ...prev, [item.requestId]: e.target.value }))}
                />
                <button
                  style={s.btn}
                  disabled={refreshing.has(item.requestId)}
                  onClick={() => handleRefresh(item)}
                >
                  {refreshing.has(item.requestId) ? "…" : "↻ resume"}
                </button>
                {refreshWarnings[item.requestId]?.includes("Force") && (
                  <button style={{ ...s.btn, color: "#ffd166" }} onClick={() => handleRefresh(item, true)}>force</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Completed */}
      <div style={s.section}>
        <div style={s.heading}>completed ({finished.length})</div>
        {finished.length === 0 && <div style={s.emptyMsg}>no completed downloads yet</div>}
        {finished.map(item => (
          <div key={item.requestId} style={s.finItem}>
            <span style={{ color: item.status === "done" ? accentColor : dim, flexShrink: 0 }}>{statusIcon(item.status)}</span>
            <span style={s.tag}>{taskTag(item.taskType)}</span>
            <span style={{ ...s.title, color: item.status === "done" ? accentColor : dim }} title={item.title}>{item.title}</span>
            {item.outputPath && item.status === "done" && (
              <button style={{ ...s.btn, flexShrink: 0 }} onClick={() => onOpenFile(item.outputPath!)}>Open</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
