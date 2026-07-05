import { useEffect, useRef } from "react";

type LogLine = {
  id: string;
  text: string;
  tone: "normal" | "error" | "system";
};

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
};

type TerminalViewProps = {
  logs: LogLine[];
  input: string;
  promptHint: string | null;
  downloads: DownloadItem[];
  playlistPicker: {
    open: boolean;
    items: PlaylistEntry[];
    activeIndex: number;
    selectedIndexes: Set<number>;
  };
  promptMenu: {
    open: boolean;
    title: string;
    help: string;
    items: string[];
    activeIndex: number;
  };
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  onPlaylistKey: (key: string) => void;
  onPromptMenuKey: (key: string) => void;
  onHistoryNav: (direction: "up" | "down") => void;
  historyNavEnabled: boolean;
  onCancelSequence: () => void;
  hasActiveSequence: boolean;
};

export function TerminalView({
  logs,
  input,
  promptHint,
  downloads,
  playlistPicker,
  promptMenu,
  onInputChange,
  onSubmit,
  onPlaylistKey,
  onPromptMenuKey,
  onHistoryNav,
  historyNavEnabled,
  onCancelSequence,
  hasActiveSequence,
}: TerminalViewProps) {
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const playlistListRef = useRef<HTMLDivElement | null>(null);
  const promptMenuListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = logContainerRef.current;
    if (!element) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [logs]);

  useEffect(() => {
    if (!playlistPicker.open) {
      return;
    }
    const container = playlistListRef.current;
    if (!container) {
      return;
    }
    const active = container.querySelector<HTMLElement>(
      `[data-playlist-item-index="${playlistPicker.activeIndex}"]`
    );
    if (!active) {
      return;
    }
    active.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [playlistPicker.activeIndex, playlistPicker.open]);

  useEffect(() => {
    if (!promptMenu.open) {
      return;
    }
    const container = promptMenuListRef.current;
    if (!container) {
      return;
    }
    const active = container.querySelector<HTMLElement>(
      `[data-prompt-item-index="${promptMenu.activeIndex}"]`
    );
    if (!active) {
      return;
    }
    active.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [promptMenu.activeIndex, promptMenu.open]);

  return (
    <section className="terminal">
      <div className="log" ref={logContainerRef}>
        {logs.map((line) => (
          <p key={line.id} className={`line tone-${line.tone}`}>
            {line.text}
          </p>
        ))}
      </div>

      {downloads.length > 0 && (
        <div className="progress-panel">
          {downloads.map((download) => (
            <div key={download.requestId} className="progress-row">
              <span className="progress-label">
                {download.title} [{download.status}] [{Math.floor(download.percent)}%]
              </span>
              <progress max={100} value={download.percent} />
            </div>
          ))}
        </div>
      )}

      {playlistPicker.open && (
        <div className="picker-panel">
          <p className="picker-help">
            playlist picker: up/down move, space toggle, enter confirm, a all, n none, esc cancel
          </p>
          <div className="picker-list" ref={playlistListRef}>
            {playlistPicker.items.map((item, index) => {
              const active = index === playlistPicker.activeIndex;
              const selected = playlistPicker.selectedIndexes.has(index);
              return (
                <p
                  key={`${item.id}-${index}`}
                  data-playlist-item-index={index}
                  className={`picker-item ${active ? "is-active" : ""}`}
                >
                  [{selected ? "x" : " "}] {item.title}
                </p>
              );
            })}
          </div>
        </div>
      )}

      {promptMenu.open && (
        <div className="picker-panel">
          <p className="picker-help">{promptMenu.help}</p>
          <p className="picker-help">menu: {promptMenu.title}</p>
          <div className="picker-list" ref={promptMenuListRef}>
            {promptMenu.items.map((item, index) => {
              const active = index === promptMenu.activeIndex;
              return (
                <p
                  key={`${item}-${index}`}
                  data-prompt-item-index={index}
                  className={`picker-item ${active ? "is-active" : ""}`}
                >
                  [{active ? "x" : " "}] {item}
                </p>
              );
            })}
          </div>
        </div>
      )}

      <form
        className="prompt-row"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <span className="prompt-prefix">&gt;_</span>
        <input
          value={input}
          onChange={(event) => onInputChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && hasActiveSequence) {
              event.preventDefault();
              onCancelSequence();
              return;
            }
            if (!playlistPicker.open) {
              if (promptMenu.open) {
                if (
                  event.key === "ArrowUp" ||
                  event.key === "ArrowDown" ||
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowRight" ||
                  event.key === " " ||
                  event.key === "Enter"
                ) {
                  event.preventDefault();
                  onPromptMenuKey(event.key);
                  return;
                }
                return;
              }
              if (historyNavEnabled && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                event.preventDefault();
                onHistoryNav(event.key === "ArrowUp" ? "up" : "down");
                return;
              }
              return;
            }
            if (
              event.key === "ArrowUp" ||
              event.key === "ArrowDown" ||
              event.key === " " ||
              event.key === "Enter" ||
              event.key.toLowerCase() === "a" ||
              event.key.toLowerCase() === "n" ||
              event.key === "Escape"
            ) {
              event.preventDefault();
              onPlaylistKey(event.key);
            }
          }}
          placeholder={promptHint ?? "type a command (help)"}
          autoFocus
        />
      </form>
    </section>
  );
}
