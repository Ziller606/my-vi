type DownloadItem = {
  requestId: string;
  title: string;
  percent: number;
  status:
    | "queued"
    | "running"
    | "paused"
    | "done"
    | "error"
    | "cancelled"
    | "stopped";
  outputPath: string | null;
  speed: string | null;
  eta: string | null;
  taskType: "yt-dlp" | "grab";
};

type AdvancedViewProps = {
  settings: AppSettings;
  downloads: DownloadItem[];
  folderEntries: Array<{ name: string; isDirectory: boolean }>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPickFolder: () => void;
  onCancelDownload: (requestId: string) => void;
  onPauseDownload: (requestId: string) => void;
  onResumeDownload: (requestId: string) => void;
  onOpenOutput: () => void;
};

function taskIcon(item: DownloadItem): string {
  return item.taskType === "grab" ? "[GET]" : "[YT]";
}

function statusIcon(status: DownloadItem["status"]): string {
  switch (status) {
    case "queued":   return "[ ]";
    case "running":  return "[▶]";
    case "paused":   return "[‖]";
    case "done":     return "[✓]";
    case "error":    return "[!]";
    default:         return "[✕]";
  }
}

export function AdvancedView({
  settings,
  downloads,
  folderEntries,
  onUpdateSettings,
  onPickFolder,
  onCancelDownload,
  onPauseDownload,
  onResumeDownload,
  onOpenOutput,
}: AdvancedViewProps) {
  const active = downloads.filter(
    (d) => d.status === "queued" || d.status === "running" || d.status === "paused"
  );
  const finished = downloads.filter(
    (d) => d.status === "done" || d.status === "error" || d.status === "stopped" || d.status === "cancelled"
  );

  return (
    <aside className="advanced">
      <section className="card">
        <h3>Quick Settings</h3>
        <div className="field-row">
          <button onClick={onPickFolder}>Pick Folder</button>
          <button onClick={onOpenOutput}>Open Folder</button>
        </div>
        <p className="small">{settings.outputDir}</p>
        <div className="field-row">
          <select
            value={settings.defaultFormat}
            onChange={(e) =>
              onUpdateSettings({ defaultFormat: e.target.value as AppSettings["defaultFormat"] })
            }
          >
            <option value="mp4">mp4</option>
            <option value="mp3">mp3</option>
          </select>
          <select
            value={settings.defaultQuality}
            onChange={(e) =>
              onUpdateSettings({ defaultQuality: e.target.value as AppSettings["defaultQuality"] })
            }
          >
            <option value="best">best</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="audio-best">audio-best</option>
          </select>
        </div>
        <div className="field-row" style={{ marginTop: 6 }}>
          <label className="small">Sort</label>
          <select
            value={settings.autoSortMode ?? "none"}
            onChange={(e) =>
              onUpdateSettings({ autoSortMode: e.target.value as AppSettings["autoSortMode"] })
            }
          >
            <option value="none">Off</option>
            <option value="media">Media</option>
            <option value="idm">IDM</option>
          </select>
        </div>
        <div className="field-row" style={{ marginTop: 4 }}>
          <label className="small">Fragments</label>
          <input
            type="number" min={1} max={32} style={{ width: 48 }}
            value={settings.concurrentFragments ?? 16}
            onChange={(e) => onUpdateSettings({ concurrentFragments: Number(e.target.value) })}
          />
          <label className="small">Splits</label>
          <input
            type="number" min={1} max={16} style={{ width: 48 }}
            value={settings.grabConcurrency ?? 8}
            onChange={(e) => onUpdateSettings({ grabConcurrency: Number(e.target.value) })}
          />
        </div>
      </section>

      <section className="card">
        <h3>Download Queue {active.length > 0 && <span className="small">({active.length})</span>}</h3>
        {active.length === 0 ? (
          <p className="small">No active downloads.</p>
        ) : (
          active.map((item) => (
            <div key={item.requestId} className="queue-row">
              <div className="queue-row-header">
                <span className="small" style={{ opacity: 0.5, marginRight: 4 }}>
                  {taskIcon(item)} {statusIcon(item.status)}
                </span>
                <span className="small queue-title" title={item.title}>{item.title}</span>
              </div>
              <progress max={100} value={item.percent} />
              <div className="queue-row-meta field-row">
                <span className="small">{item.percent.toFixed(0)}%</span>
                {item.speed && <span className="small">{item.speed}</span>}
                {item.eta && <span className="small">ETA {item.eta}</span>}
                <span className="small" style={{ marginLeft: "auto", opacity: 0.6 }}>{item.status}</span>
              </div>
              <div className="field-row" style={{ gap: 4 }}>
                {item.status === "running" && (
                  <button onClick={() => onPauseDownload(item.requestId)}>Pause</button>
                )}
                {item.status === "paused" && (
                  <button onClick={() => onResumeDownload(item.requestId)}>Resume</button>
                )}
                <button onClick={() => onCancelDownload(item.requestId)}>Stop</button>
              </div>
            </div>
          ))
        )}
      </section>

      {finished.length > 0 && (
        <section className="card">
          <h3>Recent</h3>
          {finished.slice(-8).reverse().map((item) => (
            <div key={item.requestId} className="queue-row">
              <div className="queue-row-header">
                <span className="small" style={{ opacity: 0.5, marginRight: 4 }}>
                  {taskIcon(item)} {statusIcon(item.status)}
                </span>
                <span className="small queue-title" title={item.title}>{item.title}</span>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h3>Folder</h3>
        <div className="explorer">
          {folderEntries.map((entry) => (
            <p key={entry.name} className="small">
              {entry.isDirectory ? "[DIR]" : "     "} {entry.name}
            </p>
          ))}
        </div>
      </section>
    </aside>
  );
}
