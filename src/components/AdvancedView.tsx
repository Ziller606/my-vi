type DownloadItem = {
  requestId: string;
  title: string;
  percent: number;
  status: "running" | "paused" | "done" | "error" | "cancelled" | "stopped";
  outputPath: string | null;
};

type AdvancedViewProps = {
  settings: AppSettings;
  downloads: DownloadItem[];
  folderEntries: Array<{ name: string; isDirectory: boolean }>;
  nowPlayingPath: string | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPickFolder: () => void;
  onCancelDownload: (requestId: string) => void;
  onOpenOutput: () => void;
};

export function AdvancedView({
  settings,
  downloads,
  folderEntries,
  nowPlayingPath,
  onUpdateSettings,
  onPickFolder,
  onCancelDownload,
  onOpenOutput,
}: AdvancedViewProps) {
  const mediaSrc = nowPlayingPath ? `file://${encodeURI(nowPlayingPath)}` : null;
  const isAudio = nowPlayingPath?.toLowerCase().endsWith(".mp3");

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
            onChange={(event) =>
              onUpdateSettings({
                defaultFormat: event.target.value as AppSettings["defaultFormat"],
              })
            }
          >
            <option value="mp4">mp4</option>
            <option value="mp3">mp3</option>
          </select>
          <select
            value={settings.defaultQuality}
            onChange={(event) =>
              onUpdateSettings({
                defaultQuality: event.target.value as AppSettings["defaultQuality"],
              })
            }
          >
            <option value="best">best</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="audio-best">audio-best</option>
          </select>
        </div>
      </section>

      <section className="card">
        <h3>Download Queue</h3>
        {downloads.length === 0 ? (
          <p className="small">No active downloads.</p>
        ) : (
          downloads.map((download) => (
            <div key={download.requestId} className="queue-row">
              <p>{download.title}</p>
              <progress max={100} value={download.percent} />
              <div className="field-row">
                <span className="small">{download.status}</span>
                {download.status === "running" && (
                  <button onClick={() => onCancelDownload(download.requestId)}>
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </section>

      <section className="card">
        <h3>Folder Explorer</h3>
        <div className="explorer">
          {folderEntries.map((entry) => (
            <p key={entry.name} className="small">
              {entry.isDirectory ? "[DIR]" : "[FILE]"} {entry.name}
            </p>
          ))}
        </div>
      </section>

      <section className="card">
        <h3>Media Player</h3>
        {!mediaSrc ? (
          <p className="small">Complete a download to preview media.</p>
        ) : isAudio ? (
          <audio controls src={mediaSrc} />
        ) : (
          <video controls src={mediaSrc} />
        )}
      </section>
    </aside>
  );
}
