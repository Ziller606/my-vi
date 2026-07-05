import { useState, useEffect, type CSSProperties } from "react";

type MediaFileEntry = {
  absolutePath: string;
  relativePath: string;
  type: "audio" | "video";
  downloadedAt: number;
};

type Props = {
  accentColor: string;
  outputDir: string;
  onPlay: (path: string) => void;
  onOpenFile: (path: string) => void;
  listMediaFiles: (rootPath: string) => Promise<{ ok: true; files: MediaFileEntry[] } | { ok: false; message: string }>;
};

type FolderGroup = {
  folder: string;   // e.g. "Videos", "Music", or "" for root
  files: MediaFileEntry[];
};

function friendlyDate(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

function parentFolder(relativePath: string): string {
  const parts = relativePath.split("/");
  return parts.length > 1 ? parts[0] : "";
}

function fileTag(type: MediaFileEntry["type"]): string {
  return type === "audio" ? "[AUD]" : "[VID]";
}

export function MediaView({ accentColor, outputDir, onPlay, onOpenFile, listMediaFiles }: Props) {
  const [files, setFiles] = useState<MediaFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);

  const dim = `${accentColor}55`;
  const faint = `${accentColor}22`;
  const mid = `${accentColor}88`;

  async function load() {
    setLoading(true);
    setError(null);
    const result = await listMediaFiles(outputDir);
    setLoading(false);
    if (result.ok) {
      setFiles(result.files);
    } else {
      setError(result.message);
    }
  }

  useEffect(() => { void load(); }, [outputDir]);

  // Group into folders
  const folderMap = new Map<string, MediaFileEntry[]>();
  for (const f of files) {
    const folder = parentFolder(f.relativePath);
    if (!folderMap.has(folder)) folderMap.set(folder, []);
    folderMap.get(folder)!.push(f);
  }
  const folders: FolderGroup[] = [...folderMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([folder, files]) => ({ folder, files }));

  const displayFiles = selectedFolder !== null
    ? folderMap.get(selectedFolder) ?? []
    : files;

  const s: Record<string, CSSProperties> = {
    root: {
      fontFamily: "monospace", fontSize: 12, color: accentColor,
      display: "flex", height: "100%", overflow: "hidden",
    },
    sidebar: {
      width: 180, flexShrink: 0, borderRight: `1px solid ${faint}`,
      overflowY: "auto", padding: "12px 0",
    },
    sideHead: {
      fontSize: 10, letterSpacing: 2, color: dim,
      textTransform: "uppercase", padding: "0 14px 8px",
    },
    folderBtn: {
      display: "flex", justifyContent: "space-between", alignItems: "center",
      width: "100%", background: "transparent", border: "none",
      padding: "6px 14px", fontFamily: "monospace", fontSize: 11,
      cursor: "pointer", textAlign: "left" as const,
    },
    main: { flex: 1, overflowY: "auto", padding: "12px 18px" },
    topbar: {
      display: "flex", justifyContent: "space-between", alignItems: "center",
      marginBottom: 12, borderBottom: `1px solid ${faint}`, paddingBottom: 8,
    },
    heading: { fontSize: 10, letterSpacing: 2, color: dim, textTransform: "uppercase" },
    refreshBtn: {
      background: "transparent", border: `1px solid ${faint}`, color: dim,
      fontFamily: "monospace", fontSize: 10, padding: "3px 8px", cursor: "pointer",
    },
    fileRow: {
      display: "flex", alignItems: "center", gap: 8,
      padding: "7px 0", borderBottom: `1px solid ${faint}`,
    },
    fileTag: { fontSize: 10, color: dim, flexShrink: 0, width: 36 },
    fileName: {
      flex: 1, overflow: "hidden", textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
    fileDate: { fontSize: 10, color: dim, flexShrink: 0 },
    btn: {
      background: "transparent", border: `1px solid ${faint}`, color: accentColor,
      fontFamily: "monospace", fontSize: 10, padding: "2px 7px",
      cursor: "pointer", flexShrink: 0,
    },
    empty: { color: dim, textAlign: "center" as const, padding: "40px 0", fontSize: 11 },
  };

  return (
    <div style={s.root}>
      {/* Left folder sidebar */}
      <div style={s.sidebar}>
        <div style={s.sideHead}>folders</div>

        <button
          style={{
            ...s.folderBtn,
            color: selectedFolder === null ? accentColor : dim,
            background: selectedFolder === null ? `${accentColor}10` : "transparent",
          }}
          onClick={() => setSelectedFolder(null)}
        >
          <span>all files</span>
          <span style={{ fontSize: 10, color: dim }}>{files.length}</span>
        </button>

        {folders.map(({ folder, files: folderFiles }) => {
          const label = folder || "root";
          const isActive = selectedFolder === folder;
          return (
            <button
              key={folder}
              style={{
                ...s.folderBtn,
                color: isActive ? accentColor : mid,
                background: isActive ? `${accentColor}10` : "transparent",
              }}
              onClick={() => setSelectedFolder(folder)}
            >
              <span>{label}</span>
              <span style={{ fontSize: 10, color: dim }}>{folderFiles.length}</span>
            </button>
          );
        })}
      </div>

      {/* Right file list */}
      <div style={s.main}>
        <div style={s.topbar}>
          <span style={s.heading}>
            {selectedFolder !== null
              ? (selectedFolder || "root")
              : `all media · ${files.length} files`}
          </span>
          <button style={s.refreshBtn} onClick={load} disabled={loading}>
            {loading ? "scanning…" : "↻ refresh"}
          </button>
        </div>

        {error && <div style={{ color: "#ff6b6b", fontSize: 11, marginBottom: 8 }}>{error}</div>}

        {!loading && displayFiles.length === 0 && (
          <div style={s.empty}>
            {files.length === 0
              ? "no media found — download something first"
              : "no files in this folder"}
          </div>
        )}

        {displayFiles.map((file) => (
          <div key={file.absolutePath} style={s.fileRow}>
            <span style={s.fileTag}>{fileTag(file.type)}</span>
            <span style={s.fileName} title={basename(file.relativePath)}>
              {basename(file.relativePath)}
            </span>
            <span style={s.fileDate}>{friendlyDate(file.downloadedAt)}</span>
            <button style={s.btn} onClick={() => onPlay(file.absolutePath)}>▶</button>
            <button style={{ ...s.btn, color: dim }} onClick={() => onOpenFile(file.absolutePath)}>↗</button>
          </div>
        ))}
      </div>
    </div>
  );
}
