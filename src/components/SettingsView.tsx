import type { CSSProperties, ChangeEvent } from "react";

type AppSettings = {
  outputDir: string;
  defaultFormat: "mp3" | "mp4";
  defaultQuality: "best" | "1080p" | "720p" | "audio-best";
  defaultMediaType: "audio" | "video";
  theme: "green" | "cyan" | "amber" | "white" | "blue" | "rose" | "purple" | "orange";
  faultyBackgroundEnabled: boolean;
  lyricsBackgroundEnabled: boolean;
  backgroundFxLevel: "low" | "medium" | "high";
  backgroundFxMood: "calm" | "normal" | "wild";
  autoSortMode: "none" | "media" | "idm";
  grabConcurrency: number;
  concurrentFragments: number;
  companionApiEnabled: boolean;
  companionApiPort: number;
  onlineStreamingEnabled: boolean;
  playerPinnedByDefault: boolean;
  playerAlwaysOnTop: boolean;
};

type Props = {
  settings: AppSettings;
  accentColor: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPickFolder: () => void;
  onYoutubeLogin: () => void;
  onSpotifyLogin: () => void;
};

const THEME_COLORS: Record<AppSettings["theme"], string> = {
  green:  "#4cff88",
  cyan:   "#57f2ff",
  amber:  "#ffd166",
  white:  "#f2f2f2",
  blue:   "#6699ff",
  rose:   "#ff6b9d",
  purple: "#b47fff",
  orange: "#ff9f43",
};

export function SettingsView({ settings, accentColor, onUpdateSettings, onPickFolder, onYoutubeLogin, onSpotifyLogin }: Props) {
  const dim = `${accentColor}55`;
  const faint = `${accentColor}22`;

  const s: Record<string, CSSProperties> = {
    root: { fontFamily: "monospace", fontSize: 12, color: accentColor, padding: "20px 24px", overflowY: "auto", height: "100%", boxSizing: "border-box" },
    section: { marginBottom: 28 },
    heading: { fontSize: 10, letterSpacing: 2, color: dim, textTransform: "uppercase", marginBottom: 12, borderBottom: `1px solid ${faint}`, paddingBottom: 4 },
    row: { display: "flex", alignItems: "center", gap: 12, marginBottom: 10 },
    label: { width: 180, color: dim, fontSize: 11, flexShrink: 0 },
    select: { background: "#0a0a0a", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 11, padding: "4px 8px", outline: "none" },
    input: { background: "#0a0a0a", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 11, padding: "4px 8px", outline: "none", width: 60 },
    pathInput: { background: "#0a0a0a", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 11, padding: "4px 8px", outline: "none", flex: 1 },
    btn: { background: "transparent", border: `1px solid ${faint}`, color: accentColor, fontFamily: "monospace", fontSize: 10, padding: "4px 10px", cursor: "pointer" },
    toggle: { cursor: "pointer", userSelect: "none" as const },
    swatch: { width: 20, height: 20, borderRadius: 2, cursor: "pointer", border: "2px solid transparent", flexShrink: 0 },
    swatchRow: { display: "flex", gap: 6, flexWrap: "wrap" as const },
  };

  function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
    return (
      <span
        style={{ ...s.toggle, color: value ? accentColor : dim }}
        onClick={() => onChange(!value)}
      >
        [{value ? "ON" : "OFF"}]
      </span>
    );
  }

  return (
    <div style={s.root}>

      {/* Theme */}
      <div style={s.section}>
        <div style={s.heading}>theme &amp; appearance</div>

        <div style={s.row}>
          <span style={s.label}>color theme</span>
          <div style={s.swatchRow}>
            {(Object.entries(THEME_COLORS) as [AppSettings["theme"], string][]).map(([name, hex]) => (
              <span
                key={name}
                title={name}
                style={{
                  ...s.swatch,
                  background: hex,
                  borderColor: settings.theme === name ? "#fff" : "transparent",
                  opacity: settings.theme === name ? 1 : 0.6,
                }}
                onClick={() => onUpdateSettings({ theme: name })}
              />
            ))}
          </div>
          <span style={{ color: dim, fontSize: 10 }}>{settings.theme}</span>
        </div>

        <div style={s.row}>
          <span style={s.label}>background effects</span>
          <Toggle value={settings.faultyBackgroundEnabled} onChange={v => onUpdateSettings({ faultyBackgroundEnabled: v })} />
        </div>

        <div style={s.row}>
          <span style={s.label}>fx intensity</span>
          <select
            style={s.select}
            value={settings.backgroundFxLevel}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateSettings({ backgroundFxLevel: e.target.value as AppSettings["backgroundFxLevel"] })}
          >
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
          </select>
        </div>

        <div style={s.row}>
          <span style={s.label}>fx mood</span>
          <select
            style={s.select}
            value={settings.backgroundFxMood}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateSettings({ backgroundFxMood: e.target.value as AppSettings["backgroundFxMood"] })}
          >
            <option value="calm">calm</option>
            <option value="normal">normal</option>
            <option value="wild">wild</option>
          </select>
        </div>

        <div style={s.row}>
          <span style={s.label}>lyrics background</span>
          <Toggle value={settings.lyricsBackgroundEnabled} onChange={v => onUpdateSettings({ lyricsBackgroundEnabled: v })} />
        </div>
      </div>

      {/* Output */}
      <div style={s.section}>
        <div style={s.heading}>download output</div>

        <div style={s.row}>
          <span style={s.label}>output folder</span>
          <input style={s.pathInput} value={settings.outputDir} readOnly />
          <button style={s.btn} onClick={onPickFolder}>Browse</button>
        </div>

        <div style={s.row}>
          <span style={s.label}>sort mode</span>
          <select
            style={s.select}
            value={settings.autoSortMode}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateSettings({ autoSortMode: e.target.value as AppSettings["autoSortMode"] })}
          >
            <option value="none">none — no sorting</option>
            <option value="media">media — Music / Videos only</option>
            <option value="idm">idm — all categories</option>
          </select>
        </div>

        <div style={s.row}>
          <span style={s.label}>default format</span>
          <select
            style={s.select}
            value={settings.defaultFormat}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateSettings({ defaultFormat: e.target.value as AppSettings["defaultFormat"] })}
          >
            <option value="mp4">mp4</option>
            <option value="mp3">mp3</option>
          </select>
        </div>

        <div style={s.row}>
          <span style={s.label}>default quality</span>
          <select
            style={s.select}
            value={settings.defaultQuality}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateSettings({ defaultQuality: e.target.value as AppSettings["defaultQuality"] })}
          >
            <option value="best">best</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="audio-best">audio-best</option>
          </select>
        </div>
      </div>

      {/* Performance */}
      <div style={s.section}>
        <div style={s.heading}>performance</div>

        <div style={s.row}>
          <span style={s.label}>yt-dlp fragments</span>
          <input
            style={s.input}
            type="number"
            min={1}
            max={32}
            value={settings.concurrentFragments}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const v = Math.max(1, Math.min(32, Number(e.target.value)));
              if (Number.isFinite(v)) onUpdateSettings({ concurrentFragments: v });
            }}
          />
          <span style={{ color: dim, fontSize: 10 }}>parallel fragments (1–32)</span>
        </div>

        <div style={s.row}>
          <span style={s.label}>aria2c splits</span>
          <input
            style={s.input}
            type="number"
            min={1}
            max={16}
            value={settings.grabConcurrency}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const v = Math.max(1, Math.min(16, Number(e.target.value)));
              if (Number.isFinite(v)) onUpdateSettings({ grabConcurrency: v });
            }}
          />
          <span style={{ color: dim, fontSize: 10 }}>parallel connections (1–16)</span>
        </div>
      </div>

      {/* Player */}
      <div style={s.section}>
        <div style={s.heading}>player</div>

        <div style={s.row}>
          <span style={s.label}>always on top</span>
          <Toggle value={settings.playerAlwaysOnTop} onChange={v => onUpdateSettings({ playerAlwaysOnTop: v })} />
        </div>

        <div style={s.row}>
          <span style={s.label}>pin by default</span>
          <Toggle value={settings.playerPinnedByDefault} onChange={v => onUpdateSettings({ playerPinnedByDefault: v })} />
        </div>

        <div style={s.row}>
          <span style={s.label}>online streaming</span>
          <Toggle value={settings.onlineStreamingEnabled} onChange={v => onUpdateSettings({ onlineStreamingEnabled: v })} />
        </div>
      </div>

      {/* Integrations */}
      <div style={s.section}>
        <div style={s.heading}>integrations</div>

        <div style={s.row}>
          <span style={s.label}>companion API</span>
          <Toggle value={settings.companionApiEnabled} onChange={v => onUpdateSettings({ companionApiEnabled: v })} />
          <span style={{ color: dim, fontSize: 10 }}>port {settings.companionApiPort}</span>
        </div>

        <div style={s.row}>
          <span style={s.label}>youtube account</span>
          <button style={s.btn} onClick={onYoutubeLogin}>Login / Refresh</button>
        </div>

        <div style={s.row}>
          <span style={s.label}>spotify account</span>
          <button style={s.btn} onClick={onSpotifyLogin}>Login / Refresh</button>
        </div>
      </div>

    </div>
  );
}
