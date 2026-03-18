import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "./App.css";
import { AdvancedView } from "./components/AdvancedView";
import { TerminalView } from "./components/TerminalView";
import { commandSpecs, parseCommand } from "./core/commands";
import { createPrompt, withPromptData, type PromptContext } from "./core/promptFlow";
import { loadSettings, saveSettings } from "./core/settingsStore";

type LogLine = {
  id: string;
  text: string;
  tone: "normal" | "error" | "system";
};

type DownloadItem = {
  requestId: string;
  title: string;
  url: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
  percent: number;
  status: "running" | "paused" | "done" | "error" | "cancelled" | "stopped";
  outputPath: string | null;
};

type PlaylistPickerState = {
  open: boolean;
  items: PlaylistEntry[];
  activeIndex: number;
  selectedIndexes: Set<number>;
  command: "download" | "stream";
  url: string;
  title: string;
};

const themeColors: Record<AppSettings["theme"], string> = {
  green: "#4cff88",
  cyan: "#57f2ff",
  amber: "#ffd166",
  white: "#f2f2f2",
};

const qualityOptions: Quality[] = ["best", "1080p", "720p", "audio-best"];

function App() {
  const api = (window as Window & { ytCliApi?: Window["ytCliApi"] }).ytCliApi;
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [input, setInput] = useState("");
  const [prompt, setPrompt] = useState<PromptContext | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [requirements, setRequirements] = useState<{ ytDlpInstalled: boolean } | null>(
    null
  );
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [folderEntries, setFolderEntries] = useState<
    Array<{ name: string; isDirectory: boolean }>
  >([]);
  const [nowPlayingPath, setNowPlayingPath] = useState<string | null>(null);
  const [playlistPicker, setPlaylistPicker] = useState<PlaylistPickerState>({
    open: false,
    items: [],
    activeIndex: 0,
    selectedIndexes: new Set<number>(),
    command: "download",
    url: "",
    title: "",
  });
  const bootedRef = useRef(false);

  const theme = settings?.theme ?? "green";
  const accentColor = themeColors[theme];

  const activeDownloads = useMemo(
    () =>
      downloads.filter(
        (download) => download.status === "running" || download.status === "paused"
      ),
    [downloads]
  );

  const pushLog = useCallback(
    (text: string, tone: LogLine["tone"] = "normal") => {
      setLogs((current) => [
        ...current,
        { id: `${Date.now()}-${Math.random()}`, text, tone },
      ]);
    },
    []
  );

  useEffect(() => {
    if (!api) {
      return;
    }
    if (bootedRef.current) {
      return;
    }
    bootedRef.current = true;
    const boot = async () => {
      try {
        const loadedSettings = await loadSettings();
        setSettings(loadedSettings);
        const env = await api.requirements();
        setRequirements(env);
        pushLog("system ready. type `help` to start.", "system");
        if (!env.ytDlpInstalled) {
          pushLog(
            "yt-dlp not found. install with: sudo apt install yt-dlp ffmpeg",
            "error"
          );
        }
      } catch (error) {
        pushLog(`startup error: ${String(error)}`, "error");
      }
    };
    boot();
  }, [api, pushLog]);

  useEffect(() => {
    if (!api) {
      return;
    }
    const offProgress = api.onDownloadProgress((event) => {
      setDownloads((current) =>
        current.map((download) =>
          download.requestId === event.requestId
            ? { ...download, percent: event.percent, status: "running" }
            : download
        )
      );
    });
    const offComplete = api.onDownloadComplete((event) => {
      setDownloads((current) =>
        current.map((download) =>
          download.requestId === event.requestId
            ? { ...download, percent: 100, status: "done", outputPath: event.outputPath }
            : download
        )
      );
      if (event.outputPath) {
        setNowPlayingPath(event.outputPath);
      }
      pushLog(`download complete: ${event.outputPath ?? "file saved"}`, "system");
    });
    const offError = api.onDownloadError((event) => {
      setDownloads((current) =>
        current.map((download) =>
          download.requestId === event.requestId
            ? { ...download, status: "error" }
            : download
        )
      );
      pushLog(`download error: ${event.message}`, "error");
    });
    const offPaused =
      typeof api.onDownloadPaused === "function"
        ? api.onDownloadPaused((event) => {
            setDownloads((current) =>
              current.map((download) =>
                download.requestId === event.requestId
                  ? { ...download, status: "paused" }
                  : download
              )
            );
            pushLog(`paused: ${event.requestId}`, "system");
          })
        : () => {};
    const offResumed =
      typeof api.onDownloadResumed === "function"
        ? api.onDownloadResumed((event) => {
            setDownloads((current) =>
              current.map((download) =>
                download.requestId === event.requestId
                  ? { ...download, status: "running" }
                  : download
              )
            );
            pushLog(`resumed: ${event.requestId}`, "system");
          })
        : () => {};
    const offStopped =
      typeof api.onDownloadStopped === "function"
        ? api.onDownloadStopped((event) => {
            setDownloads((current) =>
              current.map((download) =>
                download.requestId === event.requestId
                  ? { ...download, status: "stopped" }
                  : download
              )
            );
            pushLog(`stopped: ${event.requestId}`, "system");
          })
        : () => {};
    return () => {
      offProgress();
      offComplete();
      offError();
      offPaused();
      offResumed();
      offStopped();
    };
  }, [api, pushLog]);

  useEffect(() => {
    const loadFolder = async () => {
      if (!settings) {
        return;
      }
      if (!api) {
        return;
      }
      const result = await api.listDir(settings.outputDir);
      if (result.ok) {
        setFolderEntries(result.entries);
      }
    };
    loadFolder();
  }, [api, settings]);

  const promptHint = useMemo(() => {
    if (playlistPicker.open) {
      return "playlist selection active...";
    }
    if (!prompt) {
      return null;
    }
    if (prompt.step === "url") return "paste YouTube URL";
    if (prompt.step === "playlistMode") return "yes or no";
    if (prompt.step === "confirm") return "yes or no";
    if (prompt.step === "media") return "audio or video";
    if (prompt.step === "format") return "mp3 or mp4";
    if (prompt.step === "quality") return "best | 1080p | 720p | audio-best";
    if (prompt.step === "redoQuality") return "best | 1080p | 720p | audio-best";
    if (prompt.step === "settingsKey") return "folder | format | quality | media | show";
    if (prompt.step === "settingsValue") return "type value or `pick` for folder dialog";
    if (prompt.step === "controlItem") return "item number from `list`";
    return "green | cyan | amber | white";
  }, [playlistPicker.open, prompt]);

  async function updateSettings(next: AppSettings) {
    const saved = await saveSettings(next);
    setSettings(saved);
  }

  async function startDownload(
    title: string,
    url: string,
    mediaType: MediaType,
    format: DownloadFormat,
    quality: Quality
  ) {
    if (!settings) {
      return;
    }
    if (!api) {
      pushLog("bridge unavailable.", "error");
      return;
    }
    const requestId = crypto.randomUUID();
    setDownloads((current) => [
      ...current,
      {
        requestId,
        title,
        url,
        mediaType,
        format,
        quality,
        percent: 0,
        status: "running",
        outputPath: null,
      },
    ]);
    await api.startDownload({
      requestId,
      url,
      outputDir: settings.outputDir,
      mediaType,
      format,
      quality,
    });
    pushLog(`starting download: ${title}`, "system");
  }

  async function queuePlaylistDownloads(
    items: PlaylistEntry[],
    mediaType: MediaType,
    format: DownloadFormat,
    quality: Quality
  ) {
    for (const item of items) {
      await startDownload(item.title, item.url, mediaType, format, quality);
    }
    pushLog(`queued ${items.length} playlist item(s).`, "system");
  }

  function resolveFormatForMedia(
    mediaType: MediaType,
    preferred: DownloadFormat
  ): DownloadFormat {
    if (mediaType === "audio") {
      return "mp3";
    }
    if (mediaType === "video") {
      return preferred === "mp4" ? "mp4" : "mp4";
    }
    return preferred;
  }

  function toSingleVideoUrl(inputUrl: string, info: VideoInfo): string {
    try {
      const parsed = new URL(inputUrl);
      const host = parsed.hostname.toLowerCase();
      if (host.includes("youtube.com") || host.includes("youtu.be")) {
        const vParam = parsed.searchParams.get("v");
        if (vParam) {
          return `https://www.youtube.com/watch?v=${vParam}`;
        }
        if (host.includes("youtu.be")) {
          const idFromPath = parsed.pathname.replace("/", "").trim();
          if (idFromPath) {
            return `https://www.youtube.com/watch?v=${idFromPath}`;
          }
        }
      }
    } catch {
      // fall through to metadata-based fallback
    }
    if (info.webpageUrl.includes("watch?v=")) {
      return info.webpageUrl;
    }
    if (info.id) {
      return `https://www.youtube.com/watch?v=${info.id}`;
    }
    return inputUrl;
  }

  function printDownloadList() {
    if (downloads.length === 0) {
      pushLog("no downloads found.", "system");
      return;
    }
    downloads.forEach((download, index) => {
      pushLog(
        `${index + 1}. ${download.title} | ${download.status} | ${download.mediaType}/${download.quality} | ${Math.floor(download.percent)}%`,
        "system"
      );
    });
  }

  function getDownloadByListIndex(raw: string): DownloadItem | null {
    const index = Number.parseInt(raw, 10);
    if (!Number.isFinite(index) || index < 1 || index > downloads.length) {
      return null;
    }
    return downloads[index - 1] ?? null;
  }

  function handlePlaylistKey(key: string) {
    if (!playlistPicker.open) {
      return;
    }
    const current = playlistPicker;
    const count = current.items.length;
    if (count === 0) {
      return;
    }
    if (key === "ArrowDown") {
      setPlaylistPicker({
        ...current,
        activeIndex: (current.activeIndex + 1) % count,
      });
      return;
    }
    if (key === "ArrowUp") {
      setPlaylistPicker({
        ...current,
        activeIndex: (current.activeIndex - 1 + count) % count,
      });
      return;
    }
    if (key === " ") {
      const selected = new Set(current.selectedIndexes);
      if (selected.has(current.activeIndex)) {
        selected.delete(current.activeIndex);
      } else {
        selected.add(current.activeIndex);
      }
      setPlaylistPicker({ ...current, selectedIndexes: selected });
      return;
    }
    if (key.toLowerCase() === "a") {
      setPlaylistPicker({
        ...current,
        selectedIndexes: new Set(current.items.map((_, index) => index)),
      });
      return;
    }
    if (key.toLowerCase() === "n") {
      setPlaylistPicker({ ...current, selectedIndexes: new Set<number>() });
      return;
    }
    if (key === "Escape") {
      setPrompt(null);
      setPlaylistPicker({
        ...current,
        open: false,
        items: [],
        selectedIndexes: new Set<number>(),
      });
      pushLog("playlist selection cancelled.", "system");
      return;
    }
    if (key === "Enter") {
      const picked = [...current.selectedIndexes].sort((a, b) => a - b);
      if (picked.length === 0) {
        pushLog("select at least one item before enter.", "error");
        return;
      }
      const selectedItems = picked
        .map((index) => current.items[index])
        .filter((item): item is PlaylistEntry => Boolean(item));
      setPrompt(
        withPromptData(
          withPromptData(createPrompt("download", "media"), "url", current.url),
          "title",
          current.title
        )
      );
      setPrompt((oldPrompt) =>
        oldPrompt
          ? withPromptData(oldPrompt, "playlistEntries", JSON.stringify(selectedItems))
          : oldPrompt
      );
      setPlaylistPicker({
        ...current,
        open: false,
        items: [],
        selectedIndexes: new Set<number>(),
      });
      pushLog(`selected ${selectedItems.length} item(s). media type? (audio/video)`, "system");
    }
  }

  async function handleSubmit() {
    if (playlistPicker.open) {
      pushLog("use arrow keys + space + enter for playlist selection.", "system");
      return;
    }
    const value = input.trim();
    if (!value) {
      return;
    }
    setInput("");
    pushLog(`>_ ${value}`, "normal");

    if (prompt) {
      await handlePromptInput(prompt, value);
      return;
    }

    const command = parseCommand(value);
    if (!command) {
      pushLog("unknown command. type `help`.", "error");
      return;
    }

    if (command === "clear") {
      setLogs([]);
      return;
    }

    if (command === "help") {
      commandSpecs.forEach((item) => {
        pushLog(`${item.name} - ${item.description}`, "system");
      });
      return;
    }

    if (command === "list") {
      printDownloadList();
      return;
    }

    if (
      command === "pausedown" ||
      command === "resumedown" ||
      command === "stopdown" ||
      command === "redodown"
    ) {
      printDownloadList();
      setPrompt(createPrompt(command, "controlItem"));
      pushLog("select item number:", "system");
      return;
    }

    if (command === "download" || command === "stream" || command === "fastdown") {
      setPrompt(createPrompt(command, "url"));
      pushLog("paste youtube url:", "system");
      return;
    }

    if (command === "settings") {
      setPrompt(createPrompt("settings", "settingsKey"));
      pushLog("settings key? (folder|format|quality|media|show)", "system");
      return;
    }

    if (command === "color") {
      setPrompt(createPrompt("color", "colorValue"));
      pushLog("theme? (green|cyan|amber|white)", "system");
    }
  }

  async function handlePromptInput(ctx: PromptContext, value: string) {
    if (!settings) {
      return;
    }
    const normalized = value.toLowerCase();

    const beginMediaPrompt = (
      data: Record<string, string>,
      includePlaylistEntries: boolean
    ) => {
      let next = withPromptData(createPrompt("download", "media"), "url", data.url ?? "");
      next = withPromptData(next, "title", data.title ?? "download");
      if (includePlaylistEntries && data.playlistEntries) {
        next = withPromptData(next, "playlistEntries", data.playlistEntries);
      }
      setPrompt(next);
      pushLog("media type? (audio/video)", "system");
    };

    if (ctx.step === "url") {
      try {
        if (!api) {
          pushLog("bridge unavailable.", "error");
          return;
        }
        const info = await api.getInfo(value);
        const canonicalUrl = toSingleVideoUrl(value, info);
        pushLog(
          `found: "${info.title}" ${info.uploader ? `by ${info.uploader}` : ""}`,
          "system"
        );
        if (info.isPlaylist) {
          pushLog(`playlist detected (${info.entriesCount} items).`, "system");
        }

        if (ctx.command === "fastdown") {
          await startDownload(
            info.title,
            canonicalUrl,
            settings.defaultMediaType,
            resolveFormatForMedia(settings.defaultMediaType, settings.defaultFormat),
            settings.defaultQuality
          );
          setPrompt(null);
          return;
        }
        if (ctx.command === "download" && info.isPlaylist) {
          let next = withPromptData(createPrompt("download", "playlistMode"), "url", canonicalUrl);
          next = withPromptData(next, "title", info.title);
          next = withPromptData(next, "playlistEntries", JSON.stringify(info.entries));
          next = withPromptData(next, "singleUrl", canonicalUrl);
          setPrompt(next);
          pushLog("playlist detected. download as playlist? (yes/no)", "system");
          return;
        }
        setPrompt(
          withPromptData(
            createPrompt(ctx.command, "confirm"),
            "url",
            canonicalUrl
          )
        );
        setPrompt((current) =>
          current ? withPromptData(current, "title", info.title) : current
        );
        pushLog("continue? (yes/no)", "system");
      } catch (error) {
        pushLog(`metadata error: ${String(error)}`, "error");
        setPrompt(null);
      }
      return;
    }

    if (ctx.step === "playlistMode") {
      if (normalized !== "yes" && normalized !== "no") {
        pushLog("please answer yes or no.", "error");
        return;
      }
      if (normalized === "yes") {
        let entries: PlaylistEntry[] = [];
        try {
          const parsed = JSON.parse(ctx.data.playlistEntries ?? "[]") as PlaylistEntry[];
          entries = Array.isArray(parsed) ? parsed : [];
        } catch {
          entries = [];
        }
        if (entries.length === 0) {
          pushLog("playlist entries not available; continuing as single video.", "error");
          beginMediaPrompt(ctx.data, false);
          return;
        }
        setPlaylistPicker({
          open: true,
          items: entries.slice(0, 200),
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "download",
          url: ctx.data.url ?? "",
          title: ctx.data.title ?? "playlist",
        });
        pushLog("playlist selector open.", "system");
        return;
      }
      beginMediaPrompt(
        {
          ...ctx.data,
          url: ctx.data.singleUrl ?? ctx.data.url ?? "",
        },
        false
      );
      return;
    }

    if (ctx.step === "confirm") {
      if (normalized !== "yes" && normalized !== "no") {
        pushLog("please answer yes or no.", "error");
        return;
      }
      if (normalized === "no") {
        pushLog("cancelled.", "system");
        setPrompt(null);
        return;
      }
      if (ctx.command === "stream") {
        const autoFormat = resolveFormatForMedia(
          settings.defaultMediaType,
          settings.defaultFormat
        );
        await startDownload(
          ctx.data.title ?? "stream-download",
          ctx.data.url ?? "",
          settings.defaultMediaType,
          autoFormat,
          settings.defaultQuality
        );
        setPrompt(null);
        return;
      }
      beginMediaPrompt(ctx.data, Boolean(ctx.data.playlistEntries));
      return;
    }

    if (ctx.step === "media") {
      if (normalized !== "audio" && normalized !== "video") {
        pushLog("media must be audio or video.", "error");
        return;
      }
      const selectedMedia = normalized as MediaType;
      const autoFormat = resolveFormatForMedia(selectedMedia, settings.defaultFormat);
      let next = withPromptData(createPrompt("download", "quality"), "mediaType", selectedMedia);
      next = withPromptData(next, "format", autoFormat);
      next = withPromptData(next, "url", ctx.data.url ?? "");
      next = withPromptData(next, "title", ctx.data.title ?? "download");
      if (ctx.data.playlistEntries) {
        next = withPromptData(next, "playlistEntries", ctx.data.playlistEntries);
      }
      setPrompt(next);
      pushLog(`format auto-selected: ${autoFormat}`, "system");
      pushLog("quality? (best|1080p|720p|audio-best)", "system");
      return;
    }

    if (ctx.step === "format") {
      if (normalized !== "mp3" && normalized !== "mp4") {
        pushLog("format must be mp3 or mp4.", "error");
        return;
      }
      setPrompt(withPromptData(createPrompt("download", "quality"), "format", normalized));
      setPrompt((current) => {
        if (!current) return current;
        return withPromptData(
          withPromptData(
            withPromptData(current, "url", ctx.data.url ?? ""),
            "title",
            ctx.data.title ?? "download"
          ),
          "mediaType",
          ctx.data.mediaType ?? "video"
        );
      });
      pushLog("quality? (best|1080p|720p|audio-best)", "system");
      return;
    }

    if (ctx.step === "quality") {
      if (!qualityOptions.includes(normalized as Quality)) {
        pushLog("invalid quality option.", "error");
        return;
      }
      const mediaType = (ctx.data.mediaType as MediaType) ?? "video";
      const format = (ctx.data.format as DownloadFormat) ?? "mp4";
      const quality = normalized as Quality;
      if (ctx.data.playlistEntries) {
        try {
          const parsed = JSON.parse(ctx.data.playlistEntries) as PlaylistEntry[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            await queuePlaylistDownloads(parsed, mediaType, format, quality);
            setPrompt(null);
            return;
          }
        } catch {
          pushLog("playlist selection parse failed; downloading original url.", "error");
        }
      }
      await startDownload(ctx.data.title ?? "download", ctx.data.url ?? "", mediaType, format, quality);
      setPrompt(null);
      return;
    }

    if (ctx.step === "redoQuality") {
      if (!qualityOptions.includes(normalized as Quality)) {
        pushLog("invalid quality option.", "error");
        return;
      }
      const quality = normalized as Quality;
      const mediaType = (ctx.data.mediaType as MediaType) ?? "video";
      const format = resolveFormatForMedia(
        mediaType,
        (ctx.data.format as DownloadFormat) ?? settings.defaultFormat
      );
      await startDownload(
        ctx.data.title ?? "redownload",
        ctx.data.url ?? "",
        mediaType,
        format,
        quality
      );
      setPrompt(null);
      return;
    }

    if (ctx.step === "settingsKey") {
      if (normalized === "show") {
        pushLog(JSON.stringify(settings), "system");
        setPrompt(null);
        return;
      }
      if (!["folder", "format", "quality", "media"].includes(normalized)) {
        pushLog("unknown settings key.", "error");
        return;
      }
      setPrompt(withPromptData(createPrompt("settings", "settingsValue"), "key", normalized));
      pushLog(`new value for ${normalized}:`, "system");
      return;
    }

    if (ctx.step === "settingsValue") {
      const key = ctx.data.key;
      if (key === "folder") {
        const folder = normalized === "pick" ? await api?.pickFolder() : value;
        if (!folder) {
          pushLog("folder selection cancelled.", "system");
          setPrompt(null);
          return;
        }
        await updateSettings({ ...settings, outputDir: folder });
        pushLog(`output folder set: ${folder}`, "system");
        setPrompt(null);
        return;
      }
      if (key === "format" && (normalized === "mp3" || normalized === "mp4")) {
        await updateSettings({
          ...settings,
          defaultFormat: normalized as DownloadFormat,
        });
        pushLog("default format updated.", "system");
        setPrompt(null);
        return;
      }
      if (key === "quality" && qualityOptions.includes(normalized as Quality)) {
        await updateSettings({ ...settings, defaultQuality: normalized as Quality });
        pushLog("default quality updated.", "system");
        setPrompt(null);
        return;
      }
      if (key === "media" && (normalized === "audio" || normalized === "video")) {
        await updateSettings({
          ...settings,
          defaultMediaType: normalized as MediaType,
        });
        pushLog("default media type updated.", "system");
        setPrompt(null);
        return;
      }
      pushLog("invalid value for selected setting.", "error");
      return;
    }

    if (ctx.step === "colorValue") {
      if (!["green", "cyan", "amber", "white"].includes(normalized)) {
        pushLog("unknown color. use green|cyan|amber|white.", "error");
        return;
      }
      await updateSettings({ ...settings, theme: normalized as AppSettings["theme"] });
      pushLog(`theme changed to ${normalized}.`, "system");
      setPrompt(null);
      return;
    }

    if (ctx.step === "controlItem") {
      const target = getDownloadByListIndex(value);
      if (!target) {
        pushLog("invalid item number.", "error");
        return;
      }
      if (ctx.command === "pausedown") {
        if (!api || typeof api.pauseDownload !== "function") {
          pushLog("pause control unavailable. restart Electron app.", "error");
          setPrompt(null);
          return;
        }
        const result = await api.pauseDownload(target.requestId);
        pushLog(result?.paused ? "pause requested." : "pause failed.", result?.paused ? "system" : "error");
      }
      if (ctx.command === "resumedown") {
        if (!api || typeof api.resumeDownload !== "function") {
          pushLog("resume control unavailable. restart Electron app.", "error");
          setPrompt(null);
          return;
        }
        const result = await api.resumeDownload(target.requestId);
        pushLog(
          result?.resumed ? "resume requested." : "resume failed.",
          result?.resumed ? "system" : "error"
        );
      }
      if (ctx.command === "stopdown") {
        if (!api || typeof api.stopDownload !== "function") {
          pushLog("stop control unavailable. restart Electron app.", "error");
          setPrompt(null);
          return;
        }
        const result = await api.stopDownload(target.requestId);
        pushLog(result?.stopped ? "stop requested." : "stop failed.", result?.stopped ? "system" : "error");
      }
      if (ctx.command === "redodown") {
        let next = withPromptData(createPrompt("redodown", "redoQuality"), "url", target.url);
        next = withPromptData(next, "title", target.title);
        next = withPromptData(next, "mediaType", target.mediaType);
        next = withPromptData(next, "format", target.format);
        setPrompt(next);
        pushLog(
          `re-download selected: ${target.title}. choose quality (best|1080p|720p|audio-best):`,
          "system"
        );
        return;
      }
      setPrompt(null);
    }
  }

  async function onPickFolder() {
    if (!settings) return;
    if (!api) return;
    const folder = await api.pickFolder();
    if (!folder) return;
    await updateSettings({ ...settings, outputDir: folder });
    pushLog(`output folder set: ${folder}`, "system");
  }

  async function onUpdateSettings(patch: Partial<AppSettings>) {
    if (!settings) return;
    await updateSettings({ ...settings, ...patch });
  }

  async function onCancelDownload(requestId: string) {
    if (!api || typeof api.stopDownload !== "function") return;
    await api.stopDownload(requestId);
    setDownloads((current) =>
      current.map((download) =>
        download.requestId === requestId
          ? { ...download, status: "stopped" }
          : download
      )
    );
    pushLog(`stopped: ${requestId}`, "system");
  }

  if (!api) {
    return (
      <main className="app-shell">
        <section className="content simple">
          <section className="terminal">
            <div className="log">
              <p className="line tone-error">
                Electron bridge unavailable. Open via `npm run dev` (not plain browser).
              </p>
            </div>
          </section>
        </section>
      </main>
    );
  }

  if (!settings || !requirements) {
    return <main className="app-shell">Loading...</main>;
  }

  return (
    <main className="app-shell" style={{ "--accent": accentColor } as CSSProperties}>
      <header className="topbar">
        <p>yt-cli desktop</p>
        <button onClick={() => setMode(mode === "simple" ? "advanced" : "simple")}>
          {mode === "simple" ? "switch: advanced" : "switch: simple"}
        </button>
      </header>

      <section className={mode === "simple" ? "content simple" : "content advanced-mode"}>
        <TerminalView
          logs={logs}
          input={input}
          promptHint={promptHint}
          downloads={activeDownloads}
          playlistPicker={playlistPicker}
          onInputChange={setInput}
          onSubmit={handleSubmit}
          onPlaylistKey={handlePlaylistKey}
        />
        {mode === "advanced" && (
          <AdvancedView
            settings={settings}
            downloads={downloads}
            folderEntries={folderEntries}
            nowPlayingPath={nowPlayingPath}
            onUpdateSettings={onUpdateSettings}
            onPickFolder={onPickFolder}
            onCancelDownload={onCancelDownload}
            onOpenOutput={() => {
              if (api) {
                void api.openPath(settings.outputDir);
              }
            }}
          />
        )}
      </section>
    </main>
  );
}

export default App;
