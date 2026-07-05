import type { CSSProperties } from "react";

type DownloadItem = {
  requestId: string;
  title: string;
  percent: number;
  status: "queued" | "running" | "paused" | "done" | "error" | "cancelled" | "stopped";
  outputPath: string | null;
  taskType: "yt-dlp" | "grab";
};

type Props = {
  downloads: DownloadItem[];
  accentColor: string;
  viDownloadsPath: string;
  onOpenFolder: () => void;
  onStartDownload: () => void;
  onStartGrab: () => void;
  onOpenFile: (path: string) => void;
};


export function HomeView({ downloads, accentColor, viDownloadsPath, onOpenFolder, onStartDownload, onStartGrab, onOpenFile }: Props) {
  const active = downloads.filter(d => d.status === "running" || d.status === "paused");
  const queued = downloads.filter(d => d.status === "queued");
  const done = downloads.filter(d => d.status === "done");
  const recent = done.slice(0, 8);

  const dim = `${accentColor}55`;
  const faint = `${accentColor}22`;
  const mid = `${accentColor}88`;

  const s: Record<string, CSSProperties> = {
    root: { fontFamily: "monospace", fontSize: 12, color: accentColor, padding: "24px 24px", overflowY: "auto", height: "100%", boxSizing: "border-box" },
    logo: { fontSize: 28, fontWeight: "bold", letterSpacing: 6, marginBottom: 2 },
    sub: { fontSize: 10, color: dim, letterSpacing: 2, marginBottom: 28 },
    statsRow: { display: "flex", gap: 16, marginBottom: 28 },
    stat: { flex: 1, padding: "12px 16px", border: `1px solid ${faint}`, background: "#0a0a0a" },
    statVal: { fontSize: 22, fontWeight: "bold", color: accentColor },
    statLabel: { fontSize: 10, color: dim, marginTop: 2, letterSpacing: 1 },
    section: { marginBottom: 24 },
    heading: { fontSize: 10, letterSpacing: 2, color: dim, textTransform: "uppercase", marginBottom: 10, borderBottom: `1px solid ${faint}`, paddingBottom: 4 },
    recentRow: { display: "flex", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: `1px solid ${faint}` },
    recentTitle: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: accentColor },
    tag: { fontSize: 10, color: dim, flexShrink: 0 },
    btn: { background: "transparent", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 10, padding: "3px 8px", cursor: "pointer", marginRight: 4, flexShrink: 0 },
    quickRow: { display: "flex", gap: 10, flexWrap: "wrap" as const },
    quickBtn: { background: `${accentColor}12`, border: `1px solid ${accentColor}33`, color: accentColor, fontFamily: "monospace", fontSize: 11, padding: "8px 16px", cursor: "pointer", letterSpacing: 1 },
    path: { fontSize: 10, color: mid, marginTop: 4, fontStyle: "italic" },
    empty: { color: dim, fontSize: 11, padding: "12px 0" },
    activeItem: { padding: "8px 12px", marginBottom: 6, border: `1px solid ${faint}`, background: "#080808", display: "flex", alignItems: "center", gap: 8 },
    activeBar: { width: "100%", height: 2, accentColor } as CSSProperties,
  };

  return (
    <div style={s.root}>
      <div style={s.logo}>VI</div>
      <div style={s.sub}>DOWNLOAD MANAGER</div>

      <div style={s.statsRow}>
        <div style={s.stat}>
          <div style={s.statVal}>{active.length}</div>
          <div style={s.statLabel}>ACTIVE NOW</div>
        </div>
        <div style={s.stat}>
          <div style={s.statVal}>{queued.length}</div>
          <div style={s.statLabel}>QUEUED</div>
        </div>
        <div style={s.stat}>
          <div style={s.statVal}>{done.length}</div>
          <div style={s.statLabel}>COMPLETED</div>
        </div>
      </div>

      {active.length > 0 && (
        <div style={s.section}>
          <div style={s.heading}>in progress</div>
          {active.map(item => (
            <div key={item.requestId} style={s.activeItem}>
              <span style={s.tag}>{item.taskType === "grab" ? "[GET]" : "[YT]"}</span>
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</span>
              <span style={s.tag}>{item.percent}%</span>
            </div>
          ))}
        </div>
      )}

      <div style={s.section}>
        <div style={s.heading}>recent downloads</div>
        {recent.length === 0 && <div style={s.empty}>no completed downloads yet — start one below</div>}
        {recent.map(item => (
          <div key={item.requestId} style={s.recentRow}>
            <span style={{ color: accentColor, flexShrink: 0 }}>✓</span>
            <span style={s.tag}>{item.taskType === "grab" ? "[GET]" : "[YT]"}</span>
            <span style={s.recentTitle} title={item.title}>{item.title}</span>
            {item.outputPath && (
              <button style={s.btn} onClick={() => onOpenFile(item.outputPath!)}>Open</button>
            )}
          </div>
        ))}
      </div>

      <div style={s.section}>
        <div style={s.heading}>quick actions</div>
        <div style={s.quickRow}>
          <button style={s.quickBtn} onClick={onStartDownload}>▶ YouTube Download</button>
          <button style={s.quickBtn} onClick={onStartGrab}>⬇ Grab File URL</button>
          <button style={s.quickBtn} onClick={onOpenFolder}>📁 Open VI-Downloads</button>
        </div>
        <div style={s.path}>{viDownloadsPath}</div>
      </div>
    </div>
  );
}
