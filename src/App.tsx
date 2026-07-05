import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "./App.css";
import { DownloadsView } from "./components/DownloadsView";
import { HomeView } from "./components/HomeView";
import { MiniPlayer } from "./components/MiniPlayer";
import { SettingsView } from "./components/SettingsView";
import { TerminalView } from "./components/TerminalView";
import { commandSpecs, parseCommand } from "./core/commands";
import { createPrompt, withPromptData, type PromptContext } from "./core/promptFlow";
import { loadSettings, saveSettings } from "./core/settingsStore";

type LogLine = {
  id: string;
  text: string;
  tone: "normal" | "error" | "system";
};

type ToastLine = {
  id: string;
  text: string;
  tone: "normal" | "error" | "system";
};

type LyricsEntry = {
  artistName: string;
  trackName: string;
  plainLyrics: string;
  syncedLines: Array<{ timeSec: number; text: string }>;
};

type SyncedLyricLine = {
  timeSec: number;
  text: string;
};

type DownloadItem = {
  requestId: string;
  title: string;
  url: string;
  mediaType: MediaType;
  format: DownloadFormat;
  quality: Quality;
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

type PlaylistPickerState = {
  open: boolean;
  items: PlaylistEntry[];
  activeIndex: number;
  selectedIndexes: Set<number>;
  command:
    | "download"
    | "stream"
    | "media"
    | "spotifydownload"
    | "spotifyplaylist"
    | "spotifysearch";
  url: string;
  title: string;
};

type PromptMenuSpec = {
  id: string;
  title: string;
  help: string;
  items: string[];
};

type PodcastSuggestion = {
  id: string;
  source: "youtube" | "spotify";
  title: string;
  url: string;
  publisher: string | null;
  durationSec: number | null;
  topic: string;
};

type PlayerControlEvent = {
  action:
    | "playPause"
    | "next"
    | "previous"
    | "toggleShuffle"
    | "toggleRepeat"
    | "toggleOnline"
    | "stop"
    | "downloadCurrentStream"
    | "playSuggestion";
  suggestionUrl?: string;
};

const themeColors: Record<AppSettings["theme"], string> = {
  green:  "#4cff88",
  cyan:   "#57f2ff",
  amber:  "#ffd166",
  white:  "#f2f2f2",
  blue:   "#6699ff",
  rose:   "#ff6b9d",
  purple: "#b47fff",
  orange: "#ff9f43",
};

const qualityOptions: Quality[] = ["best", "1080p", "720p", "audio-best"];
const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"]);
const MAX_TERMINAL_LOG_LINES = 300;
const LYRICS_CACHE_STORAGE_KEY = "myvi:lyrics-cache:v1";
const BACKGROUND_ROTATE_MS = 3 * 60 * 1000;
const BACKGROUND_VARIANTS = [
  "faulty",
  "pixel-circuit",
  "pixel-noise",
  "geo-grid",
  "aurora",
  "scanlines",
] as const;
type BackgroundVariant = (typeof BACKGROUND_VARIANTS)[number];

type LyricsCacheEntry = {
  plainLyrics: string;
  syncedLines: SyncedLyricLine[];
  savedAt: number;
};

type LyricsCacheMap = Record<string, LyricsCacheEntry>;

function parseSyncedLyrics(raw: string | undefined): SyncedLyricLine[] {
  if (!raw) {
    return [];
  }
  const rows: SyncedLyricLine[] = [];
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const tags = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (tags.length === 0) {
      continue;
    }
    const text = line.replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, "").trim();
    for (const tag of tags) {
      const min = Number(tag[1] ?? "0");
      const sec = Number(tag[2] ?? "0");
      const fraction = (tag[3] ?? "0").padEnd(3, "0").slice(0, 3);
      const ms = Number(fraction);
      const timeSec = min * 60 + sec + ms / 1000;
      rows.push({
        timeSec,
        text,
      });
    }
  }
  return rows.sort((a, b) => a.timeSec - b.timeSec);
}

function pickRandomBackgroundVariant(current?: BackgroundVariant): BackgroundVariant {
  if (BACKGROUND_VARIANTS.length <= 1) {
    return BACKGROUND_VARIANTS[0];
  }
  const pool = BACKGROUND_VARIANTS.filter((variant) => variant !== current);
  const index = Math.floor(Math.random() * pool.length);
  return pool[index] ?? BACKGROUND_VARIANTS[0];
}

function normalizeLyricsTrackTitle(input: string): string {
  return input
    .replace(/\[(official|lyrics?|audio|video|mv|hd|4k)[^\]]*\]/gi, " ")
    .replace(/\((official|lyrics?|audio|video|mv|hd|4k)[^)]*\)/gi, " ")
    .replace(/\b(ft\.?|feat\.?|featuring)\b.*$/i, " ")
    .replace(/\s+-\s+(official|lyrics?|audio|video).*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loadLyricsCache(): LyricsCacheMap {
  try {
    const raw = window.localStorage.getItem(LYRICS_CACHE_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as LyricsCacheMap;
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    return parsed;
  } catch {
    return {};
  }
}

function saveLyricsCache(cache: LyricsCacheMap): void {
  try {
    window.localStorage.setItem(LYRICS_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota failures and keep runtime behavior unchanged.
  }
}

function extractYouTubeId(input: string): string | null {
  try {
    const parsed = new URL(input);
    if (parsed.hostname.includes("youtu.be")) {
      const fromPath = parsed.pathname.replace("/", "").trim();
      return fromPath || null;
    }
    if (parsed.hostname.includes("youtube.com")) {
      return parsed.searchParams.get("v");
    }
    return null;
  } catch {
    return null;
  }
}

function toYouTubeEmbedUrl(input: string): string | null {
  const id = extractYouTubeId(input);
  if (!id) {
    return null;
  }
  return `https://www.youtube.com/embed/${id}?autoplay=1&playsinline=1`;
}

function App() {
  const api = (window as Window & { ytCliApi?: Window["ytCliApi"] }).ytCliApi;
  const [activeTab, setActiveTab] = useState<"terminal" | "downloads" | "home" | "media" | "settings">("terminal");
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [toasts, setToasts] = useState<ToastLine[]>([]);
  const [input, setInput] = useState("");
  const [prompt, setPrompt] = useState<PromptContext | null>(null);
  const [isBootLoading, setIsBootLoading] = useState(true);
  const [showWelcomePanel, setShowWelcomePanel] = useState(true);
  const [welcomeLineIndex, setWelcomeLineIndex] = useState(0);
  const [welcomeTypedText, setWelcomeTypedText] = useState("");
  const [welcomeDeleting, setWelcomeDeleting] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [requirements, setRequirements] = useState<{ ytDlpInstalled: boolean } | null>(
    null
  );
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [_folderEntries, setFolderEntries] = useState<
    Array<{ name: string; isDirectory: boolean }>
  >([]);
  const [nowPlayingPath, setNowPlayingPath] = useState<string | null>(null);
  const [mediaLibrary, setMediaLibrary] = useState<MediaFileEntry[]>([]);
  const [mediaBrowserViewMode, setMediaBrowserViewMode] = useState<"masonry" | "folders">(
    "masonry"
  );
  const [mediaBrowserSection, setMediaBrowserSection] = useState<"library" | "podcasts">("library");
  const [selectedMediaFolder, setSelectedMediaFolder] = useState<string | null>(null);
  const [mediaQueue, setMediaQueue] = useState<MediaFileEntry[]>([]);
  const [mediaQueueIndex, setMediaQueueIndex] = useState<number | null>(null);
  const [mediaShuffle, setMediaShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<"all" | "one">("all");
  const [mediaIsPlaying, setMediaIsPlaying] = useState(false);
  const [nowPlayingSource, setNowPlayingSource] = useState<"local" | "youtube" | null>(null);
  const [youtubeNowPlaying, setYoutubeNowPlaying] = useState<SearchResult | null>(null);
  const [youtubeEmbedUrl, setYoutubeEmbedUrl] = useState<string | null>(null);
  const [youtubeDirectUrl, setYoutubeDirectUrl] = useState<string | null>(null);
  const [youtubePlaybackMode, setYoutubePlaybackMode] = useState<"embed" | "direct">("embed");
  const [streamSuggestions, setStreamSuggestions] = useState<SearchResult[]>([]);
  const [streamSuggestionsLoading, setStreamSuggestionsLoading] = useState(false);
  const [podcastSuggestions, setPodcastSuggestions] = useState<PodcastSuggestion[]>([]);
  const [podcastSuggestionsLoading, setPodcastSuggestionsLoading] = useState(false);
  const [playerPinned, setPlayerPinned] = useState(false);
  const [pinnedPlayerState, setPinnedPlayerState] = useState<PlayerStateSnapshot | null>(null);
  const [lyricsText, setLyricsText] = useState<string | null>(null);
  const [lyricsSyncedLines, setLyricsSyncedLines] = useState<SyncedLyricLine[]>([]);
  const [lyricsPlaybackSeconds, setLyricsPlaybackSeconds] = useState(0);
  const [lyricsVisible, setLyricsVisible] = useState(false);
  const [lyricsTrackKey, setLyricsTrackKey] = useState<string | null>(null);
  const [backgroundVariant, setBackgroundVariant] = useState<BackgroundVariant>("faulty");
  const [spotifyTracksBuffer, setSpotifyTracksBuffer] = useState<SpotifyPlaylistTrack[]>([]);
  const [spotifyPlaylistLabel, setSpotifyPlaylistLabel] = useState("");
  const [autotagEnabled, setAutotagEnabled] = useState(true);
  const [promptMenuIndex, setPromptMenuIndex] = useState(0);
  const [commandHistoryLocal, setCommandHistoryLocal] = useState<string[]>([]);
  const [commandHistoryOffset, setCommandHistoryOffset] = useState(-1);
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
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const videoPlayerRef = useRef<HTMLVideoElement | null>(null);
  const youtubeDirectPlayerRef = useRef<HTMLVideoElement | null>(null);
  const shuffleStepRef = useRef(0);
  const lyricsTextContainerRef = useRef<HTMLDivElement | null>(null);
  const youtubePlaybackBaseRef = useRef(0);
  const youtubePlaybackAnchorRef = useRef<number | null>(null);
  const lyricsRafRef = useRef<number | null>(null);
  const lyricsLastPlaybackSecRef = useRef(-1);
  const lyricsCacheRef = useRef<LyricsCacheMap>(loadLyricsCache());
  const historyDraftRef = useRef("");
  const isPinnedPlayerMode = useMemo(
    () => new URLSearchParams(window.location.search).get("pinnedPlayer") === "1",
    []
  );

  const theme = settings?.theme ?? "green";
  const accentColor = themeColors[theme];
  const onlineStreamingEnabled = settings?.onlineStreamingEnabled ?? true;
  const lyricsBackgroundEnabled = settings?.lyricsBackgroundEnabled ?? true;
  const backgroundFxMood = settings?.backgroundFxMood ?? "normal";
  const welcomeLines = useMemo(
    () => [
      "welcome to my-vi",
      "type `help` to explore commands",
      "strict terminal flow, modern desktop power",
    ],
    []
  );
  const backgroundFxLevel = settings?.backgroundFxLevel ?? "medium";
  const backgroundFxOpacityMap: Record<typeof backgroundFxLevel, string> = {
    low: "0.18",
    medium: "0.30",
    high: "0.42",
  };
  const backgroundFxTerminalOpacityMap: Record<typeof backgroundFxLevel, string> = {
    low: "0.22",
    medium: "0.38",
    high: "0.52",
  };

  useEffect(() => {
    if (!settings?.faultyBackgroundEnabled) {
      return;
    }
    setBackgroundVariant((current) => pickRandomBackgroundVariant(current));
    const timer = window.setInterval(() => {
      setBackgroundVariant((current) => pickRandomBackgroundVariant(current));
    }, BACKGROUND_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [settings?.faultyBackgroundEnabled]);

  const activeDownloads = useMemo(
    () =>
      downloads.filter(
        (download) =>
          download.status === "queued" ||
          download.status === "running" ||
          download.status === "paused"
      ),
    [downloads]
  );
  const laserFlowActive = activeDownloads.length > 0;

  const pushLog = useCallback(
    (text: string, tone: LogLine["tone"] = "normal") => {
      setLogs((current) => {
        const next = [...current, { id: `${Date.now()}-${Math.random()}`, text, tone }];
        if (next.length <= MAX_TERMINAL_LOG_LINES) {
          return next;
        }
        return next.slice(next.length - MAX_TERMINAL_LOG_LINES);
      });
    },
    []
  );

  const pushToast = useCallback((text: string, tone: ToastLine["tone"] = "system") => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((current) => [...current, { id, text, tone }].slice(-4));
    window.setTimeout(() => {
      setToasts((current) => current.filter((row) => row.id !== id));
    }, 4200);
  }, []);

  const notifyDesktop = useCallback(async (title: string, body: string) => {
    if (typeof Notification === "undefined") {
      return;
    }
    if (Notification.permission === "granted") {
      new Notification(title, { body });
      return;
    }
    if (Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        new Notification(title, { body });
      }
    }
  }, []);

  useEffect(() => {
    if (bootedRef.current) {
      return;
    }
    bootedRef.current = true;
    const boot = async () => {
      try {
        const loadedSettings = await loadSettings();
        setSettings(loadedSettings);
        const env = await api.requirements();
        const autotag = await api.autotagGet();
        const persistedHistory = await api.historyGet("commands", 120).catch(() => ({ commands: [] }));
        setRequirements(env);
        setAutotagEnabled(autotag);
        setCommandHistoryLocal(
          (persistedHistory.commands ?? [])
            .map((entry) => entry.command)
            .filter((entry) => entry && !entry.startsWith("companion:"))
            .slice(-300)
        );
        pushLog("system ready. type `help` to start.", "system");
        if (!env.ytDlpInstalled) {
          pushLog(
            "yt-dlp not found. install with: sudo apt install yt-dlp ffmpeg",
            "error"
          );
        }
      } catch (error) {
        pushLog(`startup error: ${String(error)}`, "error");
      } finally {
        setIsBootLoading(false);
      }
    };
    boot();
  }, [api, pushLog]);

  useEffect(() => {
    const fullText = welcomeLines[welcomeLineIndex] ?? "";
    const timer = window.setTimeout(() => {
      if (!welcomeDeleting) {
        if (welcomeTypedText.length < fullText.length) {
          setWelcomeTypedText(fullText.slice(0, welcomeTypedText.length + 1));
          return;
        }
        setWelcomeDeleting(true);
        return;
      }
      if (welcomeTypedText.length > 0) {
        setWelcomeTypedText(fullText.slice(0, welcomeTypedText.length - 1));
        return;
      }
      setWelcomeDeleting(false);
      setWelcomeLineIndex((current) => (current + 1) % welcomeLines.length);
    }, !welcomeDeleting && welcomeTypedText.length === fullText.length ? 850 : welcomeDeleting ? 38 : 68);

    return () => window.clearTimeout(timer);
  }, [welcomeDeleting, welcomeLineIndex, welcomeLines, welcomeTypedText]);

  useEffect(() => {
    if (isBootLoading) {
      return;
    }
    const timer = window.setTimeout(() => {
      setShowWelcomePanel(false);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [isBootLoading]);

  useEffect(() => {
    if (!api) {
      return;
    }
    const offProgress = api.onDownloadProgress((event) => {
      setDownloads((current) =>
        current.map((download) =>
          download.requestId === event.requestId
            ? { ...download, percent: event.percent, status: "running", speed: event.speed ?? null, eta: event.eta ?? null }
            : download
        )
      );
    });
    const offComplete = api.onDownloadComplete((event) => {
      let completedTitle = "Download";
      setDownloads((current) =>
        current.map((download) => {
          if (download.requestId !== event.requestId) {
            return download;
          }
          completedTitle = download.title;
          return { ...download, percent: 100, status: "done", outputPath: event.outputPath };
        })
      );
      pushLog(`download complete: ${event.outputPath ?? "file saved"}`, "system");
      pushToast(`done: ${completedTitle}`, "system");
      void notifyDesktop(
        "Download Complete",
        event.outputPath ? `${completedTitle}\n${event.outputPath}` : completedTitle
      );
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
  }, [api, notifyDesktop, pushLog, pushToast]);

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
    if (prompt.step === "url") {
      return prompt.command === "spotifyplaylist"
        ? "paste Spotify playlist URL"
        : "paste YouTube URL";
    }
    if (prompt.step === "searchQuery") return "song name, artist, or both";
    if (prompt.step === "spotifyQuery") return "spotify playlist name";
    if (prompt.step === "spotifyMode") return "select | count | random";
    if (prompt.step === "spotifyCount") return "number of tracks";
    if (prompt.step === "spotifyStart") return "start entry number";
    if (prompt.step === "mediaSelect") return "file number";
    if (prompt.step === "playlistMode") return "yes or no";
    if (prompt.step === "confirm") return "yes or no";
    if (prompt.step === "media") return "audio or video";
    if (prompt.step === "format") return "mp3 or mp4";
    if (prompt.step === "quality") return "best | 1080p | 720p | audio-best";
    if (prompt.step === "redoQuality") return "best | 1080p | 720p | audio-best";
    if (prompt.step === "settingsKey")
      return "folder | format | quality | media | autosort | companionapi | companionapiport | podcastsource | podcasttopics | youtubeid | playerpin | playerontop | playerallworkspaces | playerresetpos | backgroundfx | lyricsbg | backgroundfxlevel | backgroundfxmood | spotifyid | spotifysecret | spotifytoken | show";
    if (prompt.step === "settingsValue") return "type value or `pick` for folder dialog";
    if (prompt.step === "controlItem") return "item number from `list`";
    if (prompt.step === "queueAction") return "show | move | remove | clear | run";
    if (prompt.step === "queueFrom") return "from index";
    if (prompt.step === "queueTo") return "to index";
    if (prompt.step === "queueSelect") return "e.g. 1,3,5";
    if (prompt.step === "historyKind") return "commands | downloads | all";
    if (prompt.step === "logsLevel") return "all | info | warn | error";
    if (prompt.step === "lyricsCacheAction") return "show | clear";
    if (prompt.step === "dedupeMode") return "off | id-only | id-and-path | show";
    if (prompt.step === "toggleValue") return "on | off | show";
    if (prompt.step === "watchSource") return "item number from history downloads";
    return "green | cyan | amber | white";
  }, [playlistPicker.open, prompt]);

  const promptMenuSpec = useMemo<PromptMenuSpec | null>(() => {
    if (!prompt || playlistPicker.open) {
      return null;
    }
    if (prompt.step === "settingsKey") {
      return {
        id: "settingsKey",
        title: "settings key",
        help: "up/down scroll, space/enter select",
        items: [
          "folder",
          "format",
          "quality",
          "media",
          "autosort",
          "companionapi",
          "companionapiport",
          "podcastsource",
          "podcasttopics",
          "youtubeid",
          "playerpin",
          "playerontop",
          "playerallworkspaces",
          "playerresetpos",
          "backgroundfx",
          "lyricsbg",
          "backgroundfxlevel",
          "backgroundfxmood",
          "spotifyid",
          "spotifysecret",
          "spotifytoken",
          "show",
        ],
      };
    }
    if (prompt.step === "settingsValue") {
      const key = prompt.data.key ?? "";
      const map: Record<string, string[]> = {
        folder: ["pick"],
        format: ["mp3", "mp4"],
        quality: ["best", "1080p", "720p", "audio-best"],
        media: ["audio", "video"],
        autosort: ["on", "off"],
        companionapi: ["on", "off"],
        podcastsource: ["youtube", "spotify", "both"],
        podcasttopics: ["show", "clear"],
        playerpin: ["on", "off"],
        playerontop: ["on", "off"],
        playerallworkspaces: ["on", "off"],
        playerresetpos: ["yes"],
        backgroundfx: ["on", "off"],
        lyricsbg: ["on", "off"],
        backgroundfxlevel: ["low", "medium", "high"],
        backgroundfxmood: ["calm", "normal", "wild"],
      };
      const items = map[key];
      if (items) {
        return {
          id: `settingsValue:${key}`,
          title: `settings value (${key})`,
          help: "up/down scroll, space/enter select",
          items,
        };
      }
      return null;
    }
    const stepOptions: Partial<Record<PromptContext["step"], string[]>> = {
      playlistMode: ["yes", "no"],
      confirm: ["yes", "no"],
      media: ["audio", "video"],
      format: ["mp3", "mp4"],
      quality: ["best", "1080p", "720p", "audio-best"],
      redoQuality: ["best", "1080p", "720p", "audio-best"],
      spotifyMode: ["select", "count", "random"],
      queueAction: ["show", "move", "remove", "clear", "run", "select"],
      historyKind: ["commands", "downloads", "all"],
      logsLevel: ["all", "info", "warn", "error"],
      lyricsCacheAction: ["show", "clear"],
      dedupeMode: ["off", "id-only", "id-and-path", "show"],
      toggleValue: ["on", "off", "show"],
    };
    const items = stepOptions[prompt.step];
    if (!items) {
      return null;
    }
    return {
      id: `${prompt.command}:${prompt.step}`,
      title: prompt.step,
      help: "up/down scroll, space/enter select",
      items,
    };
  }, [playlistPicker.open, prompt]);

  useEffect(() => {
  }, [promptMenuSpec?.id]);

  async function updateSettings(next: AppSettings) {
    const saved = await saveSettings(next);
    setSettings(saved);
  }

  const handleInputChange = useCallback((value: string) => {
    setInput(value);
    setCommandHistoryOffset(-1);
  }, []);

  const rememberCommand = useCallback((value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    setCommandHistoryLocal((current) => {
      if (current[current.length - 1] === trimmed) {
        return current;
      }
      const next = [...current, trimmed];
      return next.length > 300 ? next.slice(next.length - 300) : next;
    });
    historyDraftRef.current = "";
    setCommandHistoryOffset(-1);
  }, []);

  const navigateCommandHistory = useCallback(
    (direction: "up" | "down") => {
      if (commandHistoryLocal.length === 0) {
        return;
      }
      if (direction === "up") {
        if (commandHistoryOffset < 0) {
          historyDraftRef.current = input;
        }
        const nextOffset = Math.min(commandHistoryLocal.length - 1, commandHistoryOffset + 1);
        const index = commandHistoryLocal.length - 1 - nextOffset;
        setCommandHistoryOffset(nextOffset);
        setInput(commandHistoryLocal[index] ?? "");
        return;
      }
      if (commandHistoryOffset <= 0) {
        setCommandHistoryOffset(-1);
        setInput(historyDraftRef.current);
        return;
      }
      const nextOffset = commandHistoryOffset - 1;
      const index = commandHistoryLocal.length - 1 - nextOffset;
      setCommandHistoryOffset(nextOffset);
      setInput(commandHistoryLocal[index] ?? "");
    },
    [commandHistoryLocal, commandHistoryOffset, input]
  );

  const handlePromptMenuKey = useCallback(
    (key: string) => {
      if (!promptMenuSpec || promptMenuSpec.items.length === 0) {
        return;
      }
      if (key === "ArrowDown") {
        setPromptMenuIndex((current) => (current + 1) % promptMenuSpec.items.length);
        return;
      }
      if (key === "ArrowUp") {
        setPromptMenuIndex(
          (current) => (current - 1 + promptMenuSpec.items.length) % promptMenuSpec.items.length
        );
        return;
      }
      if (key === "ArrowLeft") {
        if (!prompt) {
          return;
        }
        if (prompt.step === "settingsValue") {
          setPrompt(createPrompt("settings", "settingsKey"));
          pushLog("back to settings key.", "system");
          return;
        }
        if (prompt.step === "queueFrom") {
          setPrompt(createPrompt("queue", "queueAction"));
          pushLog("back to queue action.", "system");
          return;
        }
        if (prompt.step === "queueTo") {
          setPrompt(createPrompt("queue", "queueFrom"));
          pushLog("back to queue from index.", "system");
          return;
        }
        if (prompt.step === "queueSelect") {
          setPrompt(createPrompt("queue", "queueAction"));
          pushLog("back to queue action.", "system");
          return;
        }
        if (prompt.step === "spotifyCount" && prompt.command === "spotifyplaylist") {
          setPrompt(createPrompt("spotifyplaylist", "spotifyMode"));
          pushLog("back to spotify mode.", "system");
          return;
        }
        if (prompt.step === "spotifyStart" && prompt.command === "spotifyplaylist") {
          let next = withPromptData(createPrompt("spotifyplaylist", "spotifyCount"), "mode", prompt.data.mode ?? "count");
          next = withPromptData(next, "title", prompt.data.title ?? spotifyPlaylistLabel);
          setPrompt(next);
          pushLog("back to track count.", "system");
          return;
        }
        setPrompt(null);
        pushLog("menu back.", "system");
        return;
      }
      if (key === "ArrowRight" || key === " " || key === "Enter") {
        const chosen = promptMenuSpec.items[promptMenuIndex] ?? "";
        if (!chosen) {
          return;
        }
        setInput(chosen);
        void handleSubmit(chosen);
      }
    },
    [promptMenuIndex, promptMenuSpec, handleSubmit, prompt, pushLog, spotifyPlaylistLabel]
  );

  async function startDownload(
    title: string,
    url: string,
    mediaType: MediaType,
    format: DownloadFormat,
    quality: Quality,
    playlistGroupDir?: string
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
        status: "queued",
        outputPath: null,
        speed: null,
        eta: null,
        taskType: "yt-dlp" as const,
      },
    ]);
    const result = await api.startDownload({
      requestId,
      title,
      url,
      outputDir: settings.outputDir,
      mediaType,
      format,
      quality,
      playlistGroupDir,
    });
    if (result.started) {
      pushLog(`queued download: ${title}`, "system");
      return;
    }
    setDownloads((current) =>
      current.map((download) =>
        download.requestId === requestId
          ? { ...download, status: "error" }
          : download
      )
    );
    pushLog("download skipped by queue/dedupe policy.", "error");
  }

  async function startGrab(url: string, filename?: string) {
    if (!settings || !api) {
      pushLog("bridge unavailable.", "error");
      return;
    }
    if (typeof api.startGrab !== "function") {
      pushLog("grab not available — update app.", "error");
      return;
    }
    const derivedTitle = filename ?? url.split("/").pop()?.split("?")[0] ?? "grab";
    const tempId = crypto.randomUUID();
    setDownloads((current) => [
      ...current,
      {
        requestId: tempId,
        title: derivedTitle,
        url,
        mediaType: "video" as const,
        format: "mp4" as const,
        quality: "best" as const,
        percent: 0,
        status: "queued" as const,
        outputPath: null,
        speed: null,
        eta: null,
        taskType: "grab" as const,
      },
    ]);
    const result = await api.startGrab({ url, filename });
    // Replace temp UI item with the real requestId from main process
    setDownloads((current) =>
      current.map((dl) =>
        dl.requestId === tempId ? { ...dl, requestId: result.requestId } : dl
      )
    );
    pushLog(`grab queued: ${derivedTitle}`, "system");
  }

  async function queuePlaylistDownloads(
    items: PlaylistEntry[],
    mediaType: MediaType,
    format: DownloadFormat,
    quality: Quality,
    playlistTitle?: string
  ) {
    const safeGroupDir = playlistTitle
      ? playlistTitle.replace(/[<>:"/\\|?*]/g, "_").slice(0, 60)
      : undefined;
    for (const item of items) {
      await startDownload(item.title, item.url, mediaType, format, quality, safeGroupDir);
    }
    pushLog(`queued ${items.length} playlist item(s)${safeGroupDir ? ` → "${safeGroupDir}/"` : ""}.`, "system");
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

  const rankSearchResults = useCallback((query: string, results: SearchResult[]): SearchResult[] => {
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const phrase = query.toLowerCase().trim();

    const scored = results.map((result) => {
      const haystack = `${result.title} ${result.uploader ?? ""}`.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (haystack.includes(token)) {
          score += 2;
        }
      }
      if (phrase && haystack.includes(phrase)) {
        score += 5;
      }
      if (result.title.toLowerCase().includes("official")) {
        score += 1;
      }
      return { result, score };
    });

    return scored.sort((a, b) => b.score - a.score).map((entry) => entry.result);
  }, []);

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

  async function printQueue(): Promise<void> {
    if (!api) {
      return;
    }
    const queueState = await api.queueGet();
    if (!queueState.activeTaskId && queueState.items.length === 0) {
      pushLog("queue is empty.", "system");
      return;
    }
    if (queueState.activeTaskId) {
      pushLog(`active: ${queueState.activeTaskId}`, "system");
    }
    queueState.items.forEach((task, index) => {
      pushLog(
        `${index + 1}. ${task.title} | ${task.mediaType}/${task.quality} | queued`,
        "system"
      );
    });
  }

  async function printHistory(kind: "commands" | "downloads" | "all"): Promise<void> {
    if (!api) {
      return;
    }
    const history = await api.historyGet(kind, 80);
    if (kind === "commands" || kind === "all") {
      const commands = history.commands ?? [];
      if (commands.length > 0) {
        pushLog("--- command history ---", "system");
        commands.forEach((entry) => {
          pushLog(`${new Date(entry.ts).toLocaleString()} | ${entry.command}`, "system");
        });
      }
    }
    if (kind === "downloads" || kind === "all") {
      const rows = history.downloads ?? [];
      if (rows.length > 0) {
        pushLog("--- download history ---", "system");
        rows.forEach((row, index) => {
          pushLog(
            `${index + 1}. ${row.title} | ${row.status} | ${row.mediaType}/${row.quality}${
              row.message ? ` | ${row.message}` : ""
            }`,
            "system"
          );
        });
      }
    }
  }

  async function printLogs(level: "all" | "info" | "warn" | "error"): Promise<void> {
    if (!api) {
      return;
    }
    const rows = await api.logsGet(level, 80);
    if (rows.length === 0) {
      pushLog("no logs found.", "system");
      return;
    }
    rows.forEach((row) => {
      pushLog(
        `${new Date(row.ts).toLocaleString()} | ${row.level.toUpperCase()} | ${row.message}`,
        row.level === "error" ? "error" : "system"
      );
    });
  }

  function parseSelectionIndices(input: string): number[] {
    return input
      .split(",")
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((value) => Number.isFinite(value) && value > 0);
  }

  function spotifyTracksToEntries(tracks: SpotifyPlaylistTrack[]): PlaylistEntry[] {
    return tracks.map((track, index) => ({
      id: String(index),
      title: `${track.artist} - ${track.title}`,
      url: String(index),
    }));
  }

  function normalizeMatchText(input: string): string {
    return input
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function spotifyYoutubeMatchScore(track: SpotifyPlaylistTrack, result: SearchResult): number {
    const needleTitle = normalizeMatchText(track.title);
    const needleArtist = normalizeMatchText(track.artist);
    const haystack = normalizeMatchText(`${result.title} ${result.uploader ?? ""}`);
    if (!needleTitle || !haystack) {
      return 0;
    }

    let score = 0;
    if (haystack.includes(needleTitle)) {
      score += 50;
    }
    if (needleArtist && haystack.includes(needleArtist)) {
      score += 30;
    }

    const needleTokens = new Set(`${needleTitle} ${needleArtist}`.split(" ").filter(Boolean));
    const hayTokens = new Set(haystack.split(" ").filter(Boolean));
    let overlap = 0;
    for (const token of needleTokens) {
      if (hayTokens.has(token)) {
        overlap += 1;
      }
    }
    const overlapRatio = needleTokens.size > 0 ? overlap / needleTokens.size : 0;
    score += Math.round(overlapRatio * 20);
    return Math.max(0, Math.min(score, 100));
  }

  async function queueSpotifyTracks(tracks: SpotifyPlaylistTrack[], sourceTitle: string): Promise<void> {
    if (!settings || !api) {
      return;
    }
    const mediaType = settings.defaultMediaType;
    const format = resolveFormatForMedia(mediaType, settings.defaultFormat);
    const quality = settings.defaultQuality;
    const cappedTracks = tracks.slice(0, 200);
    let queued = 0;
    let skipped = 0;
    for (const track of cappedTracks) {
      try {
        const results = await api.search(track.query, 8);
        const ranked = rankSearchResults(track.query, results);
        let best: SearchResult | null = null;
        let bestScore = 0;
        for (const row of ranked.slice(0, 5)) {
          const score = spotifyYoutubeMatchScore(track, row);
          if (score > bestScore) {
            bestScore = score;
            best = row;
          }
        }
        if (!best) {
          skipped += 1;
          pushLog(`spotify skip (no match): ${track.artist} - ${track.title}`, "error");
          continue;
        }
        if (bestScore < 55) {
          pushLog(
            `spotify low-confidence match (${bestScore}%): ${track.artist} - ${track.title}`,
            "system"
          );
        }
        await startDownload(`${track.artist} - ${track.title}`, best.url, mediaType, format, quality);
        queued += 1;
      } catch {
        skipped += 1;
        pushLog(`spotify resolve failed: ${track.artist} - ${track.title}`, "error");
      }
    }
    pushLog(
      `spotify queue done for "${sourceTitle}": queued ${queued}, skipped ${skipped} (best close match mode).`,
      "system"
    );
  }

  function hashTrackKey(input: string): number {
    let hash = 0;
    for (let index = 0; index < input.length; index += 1) {
      hash = (hash * 31 + input.charCodeAt(index)) >>> 0;
    }
    return hash;
  }

  function pickDeterministicRandomTracks(
    tracks: SpotifyPlaylistTrack[],
    count: number,
    startEntryOneBased: number
  ): SpotifyPlaylistTrack[] {
    const start = Math.max(1, startEntryOneBased) - 1;
    const source = tracks.slice(start);
    const ordered = source
      .map((track) => ({
        track,
        score: hashTrackKey(`${track.id}|${track.title}|${track.artist}|${startEntryOneBased}`),
      }))
      .sort((a, b) => a.score - b.score)
      .map((row) => row.track);
    return ordered.slice(0, Math.min(count, ordered.length));
  }

  function nextShuffleIndex(length: number, currentIndex: number): number {
    if (length <= 1) {
      return 0;
    }
    shuffleStepRef.current += 1;
    const jump = 1 + (shuffleStepRef.current % (length - 1));
    return (currentIndex + jump) % length;
  }

  function previousShuffleIndex(length: number, currentIndex: number): number {
    if (length <= 1) {
      return 0;
    }
    shuffleStepRef.current += 1;
    const jump = 1 + (shuffleStepRef.current % (length - 1));
    return (currentIndex - jump + length * 2) % length;
  }

  function queryFromLabel(label: string): string {
    return label
      .replace(/\[[A-Za-z0-9_-]{11}\]/g, " ")
      .replace(/\.[A-Za-z0-9]+$/g, "")
      .replace(/[|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function diversifySuggestionsByUploader(rows: SearchResult[], limit: number): SearchResult[] {
    const selected: SearchResult[] = [];
    const uploaderCounts = new Map<string, number>();

    for (const row of rows) {
      const key = row.uploader?.toLowerCase().trim();
      if (!key) {
        selected.push(row);
      } else {
        const count = uploaderCounts.get(key) ?? 0;
        if (count > 0) {
          continue;
        }
        uploaderCounts.set(key, count + 1);
        selected.push(row);
      }
      if (selected.length >= limit) {
        return selected.slice(0, limit);
      }
    }

    return selected.slice(0, limit);
  }

  function playYoutubeResult(result: SearchResult): void {
    if (!onlineStreamingEnabled) {
      pushLog("online streaming is off.", "system");
      return;
    }
    const localElement = getActiveMediaElement();
    if (localElement) {
      localElement.pause();
      localElement.currentTime = 0;
    }
    void (async () => {
      const embedUrl = toYouTubeEmbedUrl(result.url);
      let directUrl: string | null = null;
      if (api && typeof api.resolveYoutubePlayable === "function") {
        directUrl = await api.resolveYoutubePlayable(result.url).catch(() => null);
      }
      if (!directUrl && !embedUrl) {
        pushLog("unable to stream selected YouTube item.", "error");
        return;
      }
      setNowPlayingSource("youtube");
      setYoutubeNowPlaying(result);
      setYoutubePlaybackMode(directUrl ? "direct" : "embed");
      setYoutubeDirectUrl(directUrl);
      setYoutubeEmbedUrl(directUrl ? null : embedUrl);
      youtubePlaybackBaseRef.current = 0;
      youtubePlaybackAnchorRef.current = Date.now();
      setNowPlayingPath(null);
      setMediaQueueIndex(null);
      setMediaIsPlaying(true);
      lyricsLastPlaybackSecRef.current = 0;
      setLyricsPlaybackSeconds(0);
      setStreamSuggestionsLoading(false);
      setStreamSuggestions((current) =>
        current.some((row) => row.id === result.id) ? current : [result, ...current].slice(0, 6)
      );
      if (directUrl) {
        pushLog(`streaming (direct fallback): ${result.title}`, "system");
      } else {
        pushLog(`streaming: ${result.title}`, "system");
      }
    })();
  }

  function playMediaAtIndex(index: number): void {
    const item = mediaQueue[index];
    if (!item) {
      pushLog("media item not found.", "error");
      return;
    }
    setMediaQueueIndex(index);
    setNowPlayingSource("local");
    setYoutubeNowPlaying(null);
    setYoutubeEmbedUrl(null);
    setYoutubeDirectUrl(null);
    setYoutubePlaybackMode("embed");
    youtubePlaybackBaseRef.current = 0;
    youtubePlaybackAnchorRef.current = null;
    setStreamSuggestionsLoading(false);
    setStreamSuggestions([]);
    setNowPlayingPath(item.absolutePath);
    setMediaIsPlaying(true);
    lyricsLastPlaybackSecRef.current = 0;
    setLyricsPlaybackSeconds(0);
    pushLog(`playing: ${item.relativePath}`, "system");
  }

  function playNextMedia(): void {
    if (nowPlayingSource === "youtube") {
      if (!onlineStreamingEnabled) {
        pushLog("online streaming is off.", "system");
        return;
      }
      if (!youtubeNowPlaying || streamSuggestions.length === 0) {
        pushLog("no stream suggestions available.", "error");
        return;
      }
      const currentIndex = streamSuggestions.findIndex((row) => row.id === youtubeNowPlaying.id);
      const nextIndex =
        mediaShuffle
          ? nextShuffleIndex(streamSuggestions.length, currentIndex < 0 ? 0 : currentIndex)
          : ((currentIndex < 0 ? -1 : currentIndex) + 1) % streamSuggestions.length;
      const next = streamSuggestions[nextIndex];
      if (!next) {
        pushLog("next stream item not found.", "error");
        return;
      }
      playYoutubeResult(next);
      return;
    }
    if (mediaQueue.length === 0) {
      pushLog("media queue empty.", "error");
      return;
    }
    const nextIndex =
      mediaShuffle
        ? nextShuffleIndex(mediaQueue.length, mediaQueueIndex ?? 0)
        : ((mediaQueueIndex ?? -1) + 1) % mediaQueue.length;
    playMediaAtIndex(nextIndex);
  }

  function playPreviousMedia(): void {
    if (nowPlayingSource === "youtube") {
      if (!onlineStreamingEnabled) {
        pushLog("online streaming is off.", "system");
        return;
      }
      if (!youtubeNowPlaying || streamSuggestions.length === 0) {
        pushLog("no stream suggestions available.", "error");
        return;
      }
      const currentIndex = streamSuggestions.findIndex((row) => row.id === youtubeNowPlaying.id);
      const prevIndex =
        mediaShuffle
          ? previousShuffleIndex(
              streamSuggestions.length,
              currentIndex < 0 ? 0 : currentIndex
            )
          : ((currentIndex < 0 ? 0 : currentIndex) - 1 + streamSuggestions.length) %
            streamSuggestions.length;
      const previous = streamSuggestions[prevIndex];
      if (!previous) {
        pushLog("previous stream item not found.", "error");
        return;
      }
      playYoutubeResult(previous);
      return;
    }
    if (mediaQueue.length === 0) {
      pushLog("media queue empty.", "error");
      return;
    }
    const prevIndex =
      mediaShuffle
        ? previousShuffleIndex(mediaQueue.length, mediaQueueIndex ?? 0)
        : ((mediaQueueIndex ?? 0) - 1 + mediaQueue.length) % mediaQueue.length;
    playMediaAtIndex(prevIndex);
  }

  function toggleMediaShuffle(): void {
    setMediaShuffle((current) => {
      const next = !current;
      pushLog(`shuffle ${next ? "on" : "off"}.`, "system");
      return next;
    });
  }

  function toggleRepeatMode(): void {
    setRepeatMode((current) => {
      const next = current === "all" ? "one" : "all";
      pushLog(`repeat ${next}.`, "system");
      return next;
    });
  }

  function toggleOnlineStreaming(): void {
    const next = !onlineStreamingEnabled;
    if (!next && nowPlayingSource === "youtube") {
      if (mediaQueue.length > 0) {
        playMediaAtIndex(mediaQueueIndex ?? 0);
      } else {
        stopMediaPlayback();
      }
    }
    if (!next) {
      setStreamSuggestions([]);
      setStreamSuggestionsLoading(false);
    }
    if (settings) {
      void updateSettings({
        ...settings,
        onlineStreamingEnabled: next,
      });
    }
    pushLog(`online streaming ${next ? "on" : "off"}.`, "system");
  }

  function getActiveMediaElement(): HTMLMediaElement | null {
    if (nowPlayingSource !== "local" || !nowPlayingPath) {
      return null;
    }
    const isAudio = Array.from(AUDIO_EXTENSIONS).some((ext) =>
      nowPlayingPath.toLowerCase().endsWith(ext)
    );
    return isAudio ? audioPlayerRef.current : videoPlayerRef.current;
  }

  function toFileUrl(absolutePath: string): string {
    const normalized = absolutePath.replace(/\\/g, "/");
    const encodedPath = normalized
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    return `file://${encodedPath}`;
  }

  const ensureAudibleMedia = useCallback(
    (element: HTMLMediaElement | null) => {
      if (!element) {
        return;
      }
      element.muted = false;
      element.volume = 1;
      element
        .play()
        .then(() => {
          setMediaIsPlaying(true);
        })
        .catch((error) => {
          setMediaIsPlaying(false);
          pushLog(`playback failed: ${String(error)}`, "error");
        });
    },
    [pushLog]
  );

  function toggleMediaPlayPause(): void {
    if (nowPlayingSource === "youtube") {
      if (youtubePlaybackMode === "direct") {
        const element = youtubeDirectPlayerRef.current;
        if (!element) {
          pushLog("youtube stream player unavailable.", "error");
          return;
        }
        if (element.paused) {
          ensureAudibleMedia(element);
          youtubePlaybackAnchorRef.current = Date.now() - youtubePlaybackBaseRef.current * 1000;
          setMediaIsPlaying(true);
          return;
        }
        element.pause();
        if (youtubePlaybackAnchorRef.current !== null) {
          youtubePlaybackBaseRef.current = (Date.now() - youtubePlaybackAnchorRef.current) / 1000;
        }
        youtubePlaybackAnchorRef.current = null;
        setMediaIsPlaying(false);
        pushLog("youtube stream paused.", "system");
        return;
      }
      if (youtubeEmbedUrl) {
        if (youtubePlaybackAnchorRef.current !== null) {
          youtubePlaybackBaseRef.current = (Date.now() - youtubePlaybackAnchorRef.current) / 1000;
        }
        youtubePlaybackAnchorRef.current = null;
        setYoutubeEmbedUrl(null);
        setMediaIsPlaying(false);
        pushLog("youtube stream paused.", "system");
        return;
      }
      if (youtubeNowPlaying) {
        const embedUrl = toYouTubeEmbedUrl(youtubeNowPlaying.url);
        if (!embedUrl) {
          pushLog("unable to resume YouTube stream.", "error");
          return;
        }
        youtubePlaybackAnchorRef.current = Date.now() - youtubePlaybackBaseRef.current * 1000;
        setYoutubeEmbedUrl(embedUrl);
        setMediaIsPlaying(true);
      }
      return;
    }
    const element = getActiveMediaElement();
    if (!element) {
      pushLog("no media selected.", "error");
      return;
    }
    if (element.paused) {
      ensureAudibleMedia(element);
      return;
    }
    element.pause();
    setMediaIsPlaying(false);
  }

  function stopMediaPlayback(): void {
    const element = getActiveMediaElement();
    if (element) {
      element.pause();
      element.currentTime = 0;
    }
    if (youtubeDirectPlayerRef.current) {
      youtubeDirectPlayerRef.current.pause();
      youtubeDirectPlayerRef.current.currentTime = 0;
    }
    setMediaIsPlaying(false);
    setNowPlayingPath(null);
    setMediaQueueIndex(null);
    setNowPlayingSource(null);
    setYoutubeNowPlaying(null);
    setYoutubeEmbedUrl(null);
    setYoutubeDirectUrl(null);
    setYoutubePlaybackMode("embed");
    youtubePlaybackBaseRef.current = 0;
    youtubePlaybackAnchorRef.current = null;
    lyricsLastPlaybackSecRef.current = 0;
    setLyricsPlaybackSeconds(0);
    setStreamSuggestionsLoading(false);
    setStreamSuggestions([]);
    setLyricsVisible(false);
    setLyricsText(null);
    setLyricsSyncedLines([]);
    setLyricsTrackKey(null);
    pushLog("media playback stopped.", "system");
  }

  function handleMediaEnded(): void {
    if (nowPlayingSource === "local" && repeatMode === "one") {
      const current = getActiveMediaElement();
      if (current) {
        current.currentTime = 0;
        ensureAudibleMedia(current);
        return;
      }
      if (mediaQueueIndex !== null) {
        playMediaAtIndex(mediaQueueIndex);
        return;
      }
    }
    playNextMedia();
  }

  function currentMediaArtwork(): string | null {
    const label =
      mediaQueueIndex !== null && mediaQueue[mediaQueueIndex]
        ? mediaQueue[mediaQueueIndex]?.relativePath ?? ""
        : "";
    const match = label.match(/\[([A-Za-z0-9_-]{11})\]/);
    if (!match?.[1]) {
      return null;
    }
    return `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`;
  }

  function mediaArtworkFromPath(relativePath: string): string | null {
    const match = relativePath.match(/\[([A-Za-z0-9_-]{11})\]/);
    if (!match?.[1]) {
      return null;
    }
    return `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`;
  }

  function mediaDisplayTitle(relativePath: string): string {
    const baseName = relativePath.split("/").pop() ?? relativePath;
    return baseName
      .replace(/\[[A-Za-z0-9_-]{11}\]/g, " ")
      .replace(/\.[A-Za-z0-9]+$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseTitleArtist(text: string): { title: string; artist: string | null } {
    const cleaned = text
      .replace(/\[[A-Za-z0-9_-]{11}\]/g, " ")
      .replace(/\.[A-Za-z0-9]+$/, "")
      .replace(/\s+/g, " ")
      .trim();
    const separators = [" - ", " — ", " | "];
    for (const separator of separators) {
      const parts = cleaned.split(separator);
      if (parts.length >= 2 && parts[0]?.trim() && parts[1]?.trim()) {
        return {
          artist: parts[0].trim(),
          title: parts.slice(1).join(separator).trim(),
        };
      }
    }
    return { title: cleaned, artist: null };
  }

  function mediaFolderPath(relativePath: string): string {
    const normalized = relativePath.replace(/\\/g, "/");
    const parts = normalized.split("/");
    if (parts.length <= 1) {
      return ".";
    }
    return parts.slice(0, -1).join("/") || ".";
  }

  function mediaFolderName(folderPath: string): string {
    if (folderPath === ".") {
      return "root";
    }
    const parts = folderPath.split("/");
    return parts[parts.length - 1] || folderPath;
  }

  const mediaArtistName = useCallback(
    (relativePath: string): string => {
      const title = mediaDisplayTitle(relativePath);
      const split = title.split(" - ");
      if (split.length > 1 && split[0]?.trim()) {
        return split[0].trim();
      }
      return "Unknown artist";
    },
    []
  );

  const mediaDownloadedDateLabel = useCallback((downloadedAt: number): string => {
    if (!Number.isFinite(downloadedAt) || downloadedAt <= 0) {
      return "Unknown date";
    }
    const date = new Date(downloadedAt);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }, []);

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
      if (current.command === "spotifysearch") {
        const selectedPlaylist = selectedItems[0];
        if (!selectedPlaylist) {
          pushLog("spotify playlist selection failed.", "error");
          return;
        }
        setPlaylistPicker({
          ...current,
          open: false,
          items: [],
          selectedIndexes: new Set<number>(),
        });
        setPrompt(null);
        if (!api) {
          pushLog("spotify integration unavailable.", "error");
          return;
        }
        void (async () => {
          try {
            const playlist = await api.spotifyPlaylistTracks(selectedPlaylist.url);
            setSpotifyTracksBuffer(playlist.tracks);
            setSpotifyPlaylistLabel(playlist.playlistName);
            setPrompt(createPrompt("spotifyplaylist", "spotifyMode"));
            pushLog(
              `playlist loaded: ${playlist.playlistName} (${playlist.tracks.length} track(s)). mode? (select|count|random)`,
              "system"
            );
          } catch (error) {
            pushLog(`spotify playlist load failed: ${String(error)}`, "error");
          }
        })();
        return;
      }
      if (current.command === "spotifyplaylist") {
        setPlaylistPicker({
          ...current,
          open: false,
          items: [],
          selectedIndexes: new Set<number>(),
        });
        setPrompt(null);
        const selectedTracks = selectedItems
          .map((item) => Number.parseInt(item.id, 10))
          .filter((index) => Number.isFinite(index) && index >= 0)
          .map((index) => spotifyTracksBuffer[index])
          .filter((track): track is SpotifyPlaylistTrack => Boolean(track));
        void queueSpotifyTracks(selectedTracks, current.title || "Spotify playlist");
        return;
      }
      if (current.command === "media") {
        const first = selectedItems[0];
        if (!first) {
          pushLog("media selection failed.", "error");
          return;
        }
        const selectedQueue = selectedItems.map((item) => ({
          absolutePath: item.url,
          relativePath: item.title,
          type: item.url.toLowerCase().endsWith(".mp3") ? ("audio" as const) : ("video" as const),
          downloadedAt: Date.now(),
        }));
        setMediaQueue(selectedQueue);
        setPlaylistPicker({
          ...current,
          open: false,
          items: [],
          selectedIndexes: new Set<number>(),
        });
        setPrompt(null);
        playMediaAtIndex(0);
        return;
      }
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

  function cancelCurrentSequence(source: "command" | "escape"): void {
    if (activeTab === "media") {
      setActiveTab("terminal");
    }
    if (playlistPicker.open) {
      setPlaylistPicker((current) => ({
        ...current,
        open: false,
        items: [],
        selectedIndexes: new Set<number>(),
      }));
    }
    if (prompt) {
      setPrompt(null);
    }
    if (source === "command") {
      pushLog("sequence cancelled.", "system");
      return;
    }
    pushLog("sequence cancelled (esc).", "system");
  }

  async function refreshPodcastSuggestions(): Promise<void> {
    if (!api || !settings) {
      pushLog("podcasts unavailable.", "error");
      return;
    }
    setPodcastSuggestionsLoading(true);
    try {
      const rows = await api.podcastsRecommend({
        topics: settings.podcastInterests,
        source: settings.podcastSource,
        limit: 8,
      });
      setPodcastSuggestions(rows.slice(0, 8));
      pushLog(`podcasts refreshed (${rows.length}).`, "system");
    } catch (error) {
      pushLog(`podcasts refresh failed: ${String(error)}`, "error");
    } finally {
      setPodcastSuggestionsLoading(false);
    }
  }

  async function playPodcastSuggestion(item: PodcastSuggestion): Promise<void> {
    if (!api) {
      return;
    }
    if (item.source === "youtube") {
      playYoutubeResult({
        id: item.id.replace(/^yt:/, ""),
        title: item.title,
        url: item.url,
        uploader: item.publisher,
        duration: item.durationSec,
      });
      return;
    }
    const query = `${item.publisher ?? ""} ${item.title}`.trim();
    const rows = await api.search(query, 6).catch(() => [] as SearchResult[]);
    const best = rows[0];
    if (!best) {
      pushLog(`no youtube match found for podcast: ${item.title}`, "error");
      return;
    }
    playYoutubeResult(best);
  }

  async function downloadPodcastSuggestion(item: PodcastSuggestion): Promise<void> {
    if (!api) {
      return;
    }
    if (item.source === "youtube") {
      await startDownload(item.title, item.url, "audio", "mp3", "audio-best");
      return;
    }
    const query = `${item.publisher ?? ""} ${item.title}`.trim();
    const rows = await api.search(query, 6).catch(() => [] as SearchResult[]);
    const best = rows[0];
    if (!best) {
      pushLog(`no youtube match found for download: ${item.title}`, "error");
      return;
    }
    await startDownload(best.title, best.url, "audio", "mp3", "audio-best");
  }

  async function openMediaBrowser(section: "library" | "podcasts" = "library"): Promise<boolean> {
    if (!settings || !api) {
      pushLog("media scan unavailable.", "error");
      return false;
    }
    if (section === "library") {
      const listing = await api.listMediaFiles(settings.outputDir);
      if (!listing.ok) {
        pushLog(`media scan failed: ${listing.message}`, "error");
        return false;
      }
      if (listing.files.length === 0) {
        pushLog("no media files found in output folder.", "system");
        return false;
      }
      const files = listing.files.slice(0, 600);
      setMediaLibrary(files);
      setMediaQueue(files);
      setSelectedMediaFolder(null);
      setMediaBrowserSection("library");
      setActiveTab("media");
      pushLog(`media browser opened (${files.length} file(s)). click a tile to play.`, "system");
      return true;
    }
    setMediaBrowserSection("podcasts");
    setActiveTab("media");
    if (podcastSuggestions.length === 0) {
      await refreshPodcastSuggestions();
    }
    pushLog("media podcasts opened.", "system");
    return true;
  }

  async function handleSubmit(rawValue?: string) {
    const value = (rawValue ?? input).trim();
    if (!value) {
      return;
    }
    const normalized = value.toLowerCase();

    if (normalized === "cancel") {
      if (typeof rawValue !== "string") {
        setInput("");
      }
      pushLog(`>_ ${value}`, "normal");
      cancelCurrentSequence("command");
      return;
    }

    if (playlistPicker.open) {
      pushLog("use arrow keys + space + enter for playlist selection, or type cancel.", "system");
      return;
    }
    if (typeof rawValue !== "string") {
      setInput("");
    }
    pushLog(`>_ ${value}`, "normal");

    if (prompt) {
      await handlePromptInput(prompt, value);
      return;
    }

    if (normalized.startsWith("media ")) {
      const mediaArg = normalized.slice("media ".length).trim();
      if (mediaArg === "open") {
        await openMediaBrowser("library");
        return;
      }
      if (mediaArg === "podcasts") {
        await openMediaBrowser("podcasts");
        return;
      }
      if (mediaArg === "close") {
        setActiveTab("terminal");
        pushLog("media browser closed.", "system");
        return;
      }
      if (mediaArg === "now") {
        if (!nowPlayingPath || mediaQueueIndex === null || !mediaQueue[mediaQueueIndex]) {
          pushLog("no media is currently playing.", "system");
          return;
        }
        const current = mediaQueue[mediaQueueIndex];
        pushLog(
          `now playing: ${current.relativePath} (${mediaIsPlaying ? "playing" : "paused"})`,
          "system"
        );
        return;
      }
      if (mediaArg === "stop") {
        if (!nowPlayingPath) {
          pushLog("no media is currently playing.", "system");
          return;
        }
        stopMediaPlayback();
        return;
      }
      pushLog(
        "unknown media subcommand. use: media open | media podcasts | media close | media now | media stop",
        "error"
      );
      return;
    }

    if (normalized === "stop") {
      if (!nowPlayingPath) {
        pushLog("no media is currently playing.", "system");
        return;
      }
      stopMediaPlayback();
      return;
    }

    const command = parseCommand(value);
    if (!command) {
      pushLog("unknown command. type `help`.", "error");
      return;
    }
    rememberCommand(value);
    void api?.appendCommand(value);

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

    if (command === "autotag") {
      setPrompt(createPrompt("autotag", "toggleValue"));
      pushLog("autotag? (on|off|show)", "system");
      return;
    }

    if (command === "dedupe") {
      setPrompt(createPrompt("dedupe", "dedupeMode"));
      pushLog("dedupe mode? (off|id-only|id-and-path|show)", "system");
      return;
    }

    if (command === "queue") {
      setPrompt(createPrompt("queue", "queueAction"));
      pushLog("queue action? (show|move|remove|clear|run|run N|select)", "system");
      return;
    }

    if (command === "history") {
      setPrompt(createPrompt("history", "historyKind"));
      pushLog("history type? (commands|downloads|all)", "system");
      return;
    }

    if (command === "logs") {
      setPrompt(createPrompt("logs", "logsLevel"));
      pushLog("logs level? (all|info|warn|error)", "system");
      return;
    }

    if (command === "lyricscache") {
      setPrompt(createPrompt("lyricscache", "lyricsCacheAction"));
      pushLog("lyrics cache action? (show|clear)", "system");
      return;
    }

    if (command === "watchmode") {
      await printHistory("downloads");
      setPrompt(createPrompt("watchmode", "watchSource"));
      pushLog("choose history download item number to play:", "system");
      return;
    }

    if (command === "search") {
      setPrompt(createPrompt("search", "searchQuery"));
      pushLog("search query (song, artist, or both):", "system");
      return;
    }

    if (command === "podcasts") {
      await openMediaBrowser("podcasts");
      return;
    }

    if (command === "spotifysearch") {
      setPrompt(createPrompt("spotifysearch", "spotifyQuery"));
      pushLog("spotify playlist search query:", "system");
      return;
    }

    if (command === "spotifylogin") {
      if (!api) {
        pushLog("spotify integration unavailable.", "error");
        return;
      }
      try {
        pushLog("opening spotify login in browser...", "system");
        const result = await api.spotifyLogin();
        if (result.ok) {
          const loadedSettings = await loadSettings();
          setSettings(loadedSettings);
          pushLog("spotify login successful.", "system");
        } else {
          pushLog("spotify login failed.", "error");
        }
      } catch (error) {
        pushLog(`spotify login failed: ${String(error)}`, "error");
      }
      return;
    }

    if (command === "youtubelogin") {
      if (!api) {
        pushLog("youtube integration unavailable.", "error");
        return;
      }
      try {
        pushLog("opening youtube login in browser...", "system");
        const result = await api.youtubeLogin();
        if (result.ok) {
          const loadedSettings = await loadSettings();
          setSettings(loadedSettings);
          pushLog("youtube login successful.", "system");
        } else {
          pushLog("youtube login failed.", "error");
        }
      } catch (error) {
        pushLog(`youtube login failed: ${String(error)}`, "error");
      }
      return;
    }

    if (command === "spotifyfetch") {
      if (!api) {
        pushLog("spotify integration unavailable.", "error");
        return;
      }
      try {
        const playlists = await api.spotifyUserPlaylists(100);
        if (playlists.length === 0) {
          pushLog("no playlists found on your spotify profile.", "error");
          return;
        }
        const items: PlaylistEntry[] = playlists.map((playlist) => ({
          id: playlist.id,
          url: playlist.url,
          title: `${playlist.name} — ${playlist.owner} (${playlist.tracksTotal})`,
        }));
        setPlaylistPicker({
          open: true,
          items,
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "spotifysearch",
          url: "",
          title: "spotify profile playlists",
        });
        pushLog(
          `spotify profile playlists loaded (${items.length}). select one and press enter.`,
          "system"
        );
      } catch (error) {
        pushLog(`spotify fetch failed: ${String(error)}`, "error");
      }
      return;
    }

    if (command === "spotifyliked") {
      if (!api) {
        pushLog("spotify integration unavailable.", "error");
        return;
      }
      try {
        const playlist = await api.spotifyPlaylistTracks("spotify:liked");
        if (playlist.tracks.length === 0) {
          pushLog("spotify liked songs contains no tracks.", "error");
          return;
        }
        setSpotifyTracksBuffer(playlist.tracks.slice(0, 600));
        setSpotifyPlaylistLabel(playlist.playlistName);
        setPrompt(createPrompt("spotifyplaylist", "spotifyMode"));
        pushLog(
          `spotify playlist loaded: ${playlist.playlistName} (${playlist.tracks.length} track(s)). mode? (select|count|random)`,
          "system"
        );
      } catch (error) {
        pushLog(`spotify playlist load failed: ${String(error)}`, "error");
      }
      return;
    }

    if (command === "spotifyplaylist") {
      setPrompt(createPrompt("spotifyplaylist", "url"));
      pushLog(
        "paste Spotify playlist URL, or Liked Songs: type liked, spotify:liked, or open.spotify.com/collection/tracks URL:",
        "system"
      );
      return;
    }

    if (command === "backgroundfxnext") {
      if (!settings?.faultyBackgroundEnabled) {
        pushLog("background effects are off. enable with settings -> backgroundfx on.", "error");
        return;
      }
      setBackgroundVariant((current) => pickRandomBackgroundVariant(current));
      pushLog("background effect rotated.", "system");
      return;
    }

    if (command === "media") {
      await openMediaBrowser();
      return;
    }

    if (command === "spotifydownload") {
      if (!api) {
        pushLog("spotify integration unavailable.", "error");
        return;
      }
      try {
        const track = await api.spotifyCurrentTrack();
        pushLog(`spotify now playing: ${track.artist} - ${track.title}`, "system");
        const rawResults = await api.search(track.query, 20);
        const ranked = rankSearchResults(track.query, rawResults);
        if (ranked.length === 0) {
          pushLog("no youtube match found for current spotify track.", "error");
          return;
        }
        const pickerItems: PlaylistEntry[] = ranked.slice(0, 20).map((result) => ({
          id: result.id,
          url: result.url,
          title: `${result.title}${result.uploader ? ` — ${result.uploader}` : ""}`,
        }));
        setPlaylistPicker({
          open: true,
          items: pickerItems,
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "spotifydownload",
          url: "",
          title: track.query,
        });
        pushLog("spotify match results ready. select and press enter to download.", "system");
      } catch (error) {
        pushLog(`spotify track read failed: ${String(error)}`, "error");
      }
      return;
    }

    if (command === "download" || command === "stream" || command === "fastdown") {
      setPrompt(createPrompt(command, "url"));
      pushLog("paste youtube url:", "system");
      return;
    }

    if (command === "grab") {
      setPrompt(createPrompt("grab", "url"));
      pushLog("paste HTTP(S) URL to grab:", "system");
      return;
    }

    if (command === "settings") {
      setPrompt(createPrompt("settings", "settingsKey"));
      pushLog(
        "settings key? (folder|format|quality|media|autosort|companionapi|companionapiport|podcastsource|podcasttopics|youtubeid|playerpin|playerontop|playerallworkspaces|playerresetpos|backgroundfx|lyricsbg|backgroundfxlevel|backgroundfxmood|spotifyid|spotifysecret|spotifytoken|show)",
        "system"
      );
      return;
    }

    if (command === "color") {
      setPrompt(createPrompt("color", "colorValue"));
      pushLog("theme? (green|cyan|amber|white|blue|rose|purple|orange)", "system");
    }
  }

  useEffect(() => {
    if (!api) {
      return;
    }
    return api.onCompanionCommand((event) => {
      const command = event.command?.trim();
      if (!command) {
        return;
      }
      pushLog(`companion (${event.source}) > ${command}`, "system");
      // Direct grab from browser extension or API
      const grabMatch = command.match(/^grab\s+(https?:\/\/\S+)(?:\s+(.+))?$/i);
      if (grabMatch?.[1]) {
        void startGrab(grabMatch[1], grabMatch[2]?.trim());
        return;
      }
      void handleSubmit(command);
    });
  }, [api, handleSubmit, pushLog]);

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
        if (ctx.command === "grab") {
          const rawUrl = value.trim();
          if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            pushLog("must be an HTTP(S) URL.", "error");
            return;
          }
          await startGrab(rawUrl);
          setPrompt(null);
          return;
        }
        if (ctx.command === "spotifyplaylist") {
          const playlist = await api.spotifyPlaylistTracks(value.trim());
          if (playlist.tracks.length === 0) {
            pushLog("spotify playlist contains no tracks.", "error");
            setPrompt(null);
            return;
          }
          setSpotifyTracksBuffer(playlist.tracks.slice(0, 600));
          setSpotifyPlaylistLabel(playlist.playlistName);
          setPrompt(createPrompt("spotifyplaylist", "spotifyMode"));
          pushLog(
            `spotify playlist loaded: ${playlist.playlistName} (${playlist.tracks.length} track(s)). mode? (select|count|random)`,
            "system"
          );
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

    if (ctx.step === "searchQuery") {
      if (!api) {
        pushLog("bridge unavailable.", "error");
        return;
      }
      const query = value.trim();
      if (!query) {
        pushLog("search query cannot be empty.", "error");
        return;
      }
      try {
        const rawResults = await api.search(query, 20);
        const ranked = rankSearchResults(query, rawResults);
        if (ranked.length === 0) {
          pushLog("no matching results found.", "error");
          setPrompt(null);
          return;
        }
        const pickerItems: PlaylistEntry[] = ranked.slice(0, 20).map((result) => ({
          id: result.id,
          url: result.url,
          title: `${result.title}${result.uploader ? ` — ${result.uploader}` : ""}`,
        }));
        setPlaylistPicker({
          open: true,
          items: pickerItems,
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "download",
          url: "",
          title: `search: ${query}`,
        });
        setPrompt(null);
        pushLog(
          `search results ready (${pickerItems.length}). select and press enter to download.`,
          "system"
        );
      } catch (error) {
        pushLog(`search failed: ${String(error)}`, "error");
        setPrompt(null);
      }
      return;
    }

    if (ctx.step === "spotifyQuery" && ctx.command === "spotifysearch") {
      if (!api) {
        pushLog("spotify integration unavailable.", "error");
        return;
      }
      const query = value.trim();
      if (!query) {
        pushLog("spotify query cannot be empty.", "error");
        return;
      }
      try {
        const playlists = await api.spotifySearchPlaylists(query, 20);
        if (playlists.length === 0) {
          pushLog("no spotify playlists found.", "error");
          setPrompt(null);
          return;
        }
        const items: PlaylistEntry[] = playlists.map((playlist) => ({
          id: playlist.id,
          url: playlist.url,
          title: `${playlist.name} — ${playlist.owner} (${playlist.tracksTotal})`,
        }));
        setPlaylistPicker({
          open: true,
          items,
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "spotifysearch",
          url: "",
          title: `spotify: ${query}`,
        });
        setPrompt(null);
        pushLog(
          `spotify playlists found (${items.length}). select one and press enter.`,
          "system"
        );
      } catch (error) {
        pushLog(`spotify search failed: ${String(error)}`, "error");
        setPrompt(null);
      }
      return;
    }

    if (ctx.step === "spotifyMode" && ctx.command === "spotifyplaylist") {
      if (spotifyTracksBuffer.length === 0) {
        pushLog("spotify track buffer is empty.", "error");
        setPrompt(null);
        return;
      }
      if (!["select", "count", "random"].includes(normalized)) {
        pushLog("mode must be select|count|random.", "error");
        return;
      }
      if (normalized === "select") {
        setPlaylistPicker({
          open: true,
          items: spotifyTracksToEntries(spotifyTracksBuffer.slice(0, 300)),
          activeIndex: 0,
          selectedIndexes: new Set<number>(),
          command: "spotifyplaylist",
          url: "",
          title: spotifyPlaylistLabel || "Spotify playlist",
        });
        setPrompt(null);
        pushLog("select track(s) and press enter to queue.", "system");
        return;
      }
      let next = withPromptData(createPrompt("spotifyplaylist", "spotifyCount"), "mode", normalized);
      next = withPromptData(next, "title", spotifyPlaylistLabel || "Spotify playlist");
      setPrompt(next);
      pushLog("how many tracks to fetch?", "system");
      return;
    }

    if (ctx.step === "spotifyCount" && ctx.command === "spotifyplaylist") {
      const count = Number.parseInt(value.trim(), 10);
      if (!Number.isFinite(count) || count < 1) {
        pushLog("invalid track count.", "error");
        return;
      }
      let next = withPromptData(createPrompt("spotifyplaylist", "spotifyStart"), "count", String(count));
      next = withPromptData(next, "mode", ctx.data.mode ?? "count");
      next = withPromptData(next, "title", ctx.data.title ?? "Spotify playlist");
      setPrompt(next);
      pushLog("start from entry number (1-based):", "system");
      return;
    }

    if (ctx.step === "spotifyStart" && ctx.command === "spotifyplaylist") {
      if (spotifyTracksBuffer.length === 0) {
        pushLog("spotify track buffer is empty.", "error");
        setPrompt(null);
        return;
      }
      const count = Number.parseInt(ctx.data.count ?? "", 10);
      const startEntry = Number.parseInt(value.trim(), 10);
      if (!Number.isFinite(count) || count < 1 || !Number.isFinite(startEntry) || startEntry < 1) {
        pushLog("invalid count/start entry.", "error");
        return;
      }
      const mode = ctx.data.mode ?? "count";
      const source = spotifyTracksBuffer.slice(startEntry - 1);
      if (source.length === 0) {
        pushLog("start entry is beyond playlist length.", "error");
        return;
      }
      const chosen =
        mode === "random"
          ? pickDeterministicRandomTracks(spotifyTracksBuffer, count, startEntry)
          : source.slice(0, Math.min(count, source.length));
      if (chosen.length === 0) {
        pushLog("no tracks selected for queue.", "error");
        return;
      }
      await queueSpotifyTracks(chosen, ctx.data.title ?? "Spotify playlist");
      setPrompt(null);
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
            await queuePlaylistDownloads(parsed, mediaType, format, quality, ctx.data.title);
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

    if (ctx.step === "toggleValue" && ctx.command === "autotag") {
      if (!api) {
        return;
      }
      if (normalized === "show") {
        pushLog(`autotag: ${autotagEnabled ? "on" : "off"}`, "system");
        setPrompt(null);
        return;
      }
      if (normalized !== "on" && normalized !== "off") {
        pushLog("value must be on|off|show.", "error");
        return;
      }
      const enabled = normalized === "on";
      const saved = await api.autotagSet(enabled);
      setAutotagEnabled(saved);
      pushLog(`autotag set to ${saved ? "on" : "off"}.`, "system");
      setPrompt(null);
      return;
    }

    if (ctx.step === "dedupeMode" && ctx.command === "dedupe") {
      if (!api) {
        return;
      }
      if (normalized === "show") {
        const mode = await api.dedupeGet();
        pushLog(`dedupe mode: ${mode}`, "system");
        setPrompt(null);
        return;
      }
      if (!["off", "id-only", "id-and-path"].includes(normalized)) {
        pushLog("mode must be off|id-only|id-and-path|show.", "error");
        return;
      }
      const mode = await api.dedupeSet(
        normalized as "off" | "id-only" | "id-and-path"
      );
      pushLog(`dedupe mode set: ${mode}`, "system");
      setPrompt(null);
      return;
    }

    if (ctx.step === "queueAction" && ctx.command === "queue") {
      if (!api) {
        return;
      }
      if (normalized === "show") {
        await printQueue();
        setPrompt(null);
        return;
      }
      if (normalized === "clear") {
        await api.queueClear();
        pushLog("queue cleared.", "system");
        setPrompt(null);
        return;
      }
      if (normalized === "run") {
        await api.queueRun();
        pushLog("queue run requested.", "system");
        setPrompt(null);
        return;
      }
      if (normalized.startsWith("run ")) {
        const countValue = Number.parseInt(normalized.replace("run ", "").trim(), 10);
        if (!Number.isFinite(countValue) || countValue < 1) {
          pushLog("invalid run count.", "error");
          return;
        }
        const result = await api.queueRunCount(countValue);
        pushLog(
          result.ok
            ? `queue run requested for ${result.count} item(s).`
            : "queue run count failed.",
          result.ok ? "system" : "error"
        );
        setPrompt(null);
        return;
      }
      if (normalized === "select") {
        await printQueue();
        setPrompt(createPrompt("queue", "queueSelect"));
        pushLog("enter queue indexes to run (comma-separated):", "system");
        return;
      }
      if (normalized === "remove") {
        setPrompt(withPromptData(createPrompt("queue", "controlItem"), "queueAction", "remove"));
        pushLog("queue index to remove:", "system");
        return;
      }
      if (normalized === "move") {
        setPrompt(createPrompt("queue", "queueFrom"));
        pushLog("queue from index:", "system");
        return;
      }
      pushLog("queue action must be show|move|remove|clear|run|run N|select.", "error");
      return;
    }

    if (ctx.step === "queueSelect" && ctx.command === "queue") {
      if (!api) {
        return;
      }
      const indices = parseSelectionIndices(value);
      if (indices.length === 0) {
        pushLog("no valid indexes provided.", "error");
        return;
      }
      const result = await api.queueRunSelected(indices);
      pushLog(
        result.ok
          ? `queue run requested for ${result.count} selected item(s).`
          : "queue selected run failed.",
        result.ok ? "system" : "error"
      );
      setPrompt(null);
      return;
    }

    if (ctx.step === "queueFrom" && ctx.command === "queue") {
      const from = Number.parseInt(value, 10);
      if (!Number.isFinite(from) || from < 1) {
        pushLog("invalid from index.", "error");
        return;
      }
      setPrompt(withPromptData(createPrompt("queue", "queueTo"), "from", String(from)));
      pushLog("queue to index:", "system");
      return;
    }

    if (ctx.step === "queueTo" && ctx.command === "queue") {
      if (!api) {
        return;
      }
      const from = Number.parseInt(ctx.data.from ?? "", 10);
      const to = Number.parseInt(value, 10);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < 1) {
        pushLog("invalid queue index.", "error");
        return;
      }
      const result = await api.queueMove(from, to);
      pushLog(result.ok ? "queue move applied." : "queue move failed.", result.ok ? "system" : "error");
      setPrompt(null);
      return;
    }

    if (ctx.step === "historyKind" && ctx.command === "history") {
      if (!["commands", "downloads", "all"].includes(normalized)) {
        pushLog("history type must be commands|downloads|all.", "error");
        return;
      }
      await printHistory(normalized as "commands" | "downloads" | "all");
      setPrompt(null);
      return;
    }

    if (ctx.step === "logsLevel" && ctx.command === "logs") {
      if (!["all", "info", "warn", "error"].includes(normalized)) {
        pushLog("logs level must be all|info|warn|error.", "error");
        return;
      }
      await printLogs(normalized as "all" | "info" | "warn" | "error");
      setPrompt(null);
      return;
    }

    if (ctx.step === "lyricsCacheAction" && ctx.command === "lyricscache") {
      if (normalized === "show") {
        const entries = Object.keys(lyricsCacheRef.current).length;
        const approxSize = JSON.stringify(lyricsCacheRef.current).length;
        pushLog(`lyrics cache: ${entries} entries (~${approxSize} bytes).`, "system");
        setPrompt(null);
        return;
      }
      if (normalized === "clear") {
        lyricsCacheRef.current = {};
        saveLyricsCache({});
        pushLog("lyrics cache cleared.", "system");
        setPrompt(null);
        return;
      }
      pushLog("lyrics cache action must be show|clear.", "error");
      return;
    }

    if (ctx.step === "watchSource" && ctx.command === "watchmode") {
      if (!api) {
        return;
      }
      const index = Number.parseInt(value, 10);
      if (!Number.isFinite(index) || index < 1) {
        pushLog("invalid history index.", "error");
        return;
      }
      const history = await api.historyGet("downloads", 80);
      const rows = (history.downloads ?? []).filter(
        (row) => row.status === "done" && Boolean(row.outputPath)
      );
      const target = rows[index - 1];
      if (!target?.outputPath) {
        pushLog("play target not found or missing output path.", "error");
        return;
      }
      setNowPlayingPath(target.outputPath);
      pushLog(`watching: ${target.title}`, "system");
      setPrompt(null);
      return;
    }

    if (ctx.step === "settingsKey") {
      if (normalized === "show") {
        pushLog(
          JSON.stringify({
            ...settings,
            spotifyClientSecret: settings.spotifyClientSecret ? "***" : "",
            spotifyAccessToken: settings.spotifyAccessToken ? "***" : "",
            spotifyRefreshToken: settings.spotifyRefreshToken ? "***" : "",
            youtubeAccessToken: settings.youtubeAccessToken ? "***" : "",
            youtubeRefreshToken: settings.youtubeRefreshToken ? "***" : "",
          }),
          "system"
        );
        setPrompt(null);
        return;
      }
      if (
        ![
          "folder",
          "format",
          "quality",
          "media",
          "autosort",
          "companionapi",
          "companionapiport",
          "podcastsource",
          "podcasttopics",
          "youtubeid",
          "playerpin",
          "playerontop",
          "playerallworkspaces",
          "playerresetpos",
          "backgroundfx",
          "lyricsbg",
          "backgroundfxlevel",
          "backgroundfxmood",
          "spotifyid",
          "spotifysecret",
          "spotifytoken",
        ].includes(
          normalized
        )
      ) {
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
      if (key === "autosort") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("autosort must be on or off.", "error");
          return;
        }
        const enabled = normalized === "on";
        await updateSettings({
          ...settings,
          autoSortByType: enabled,
        });
        pushLog(`auto sort ${enabled ? "enabled" : "disabled"}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "companionapi") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("companionapi must be on or off.", "error");
          return;
        }
        const enabled = normalized === "on";
        await updateSettings({
          ...settings,
          companionApiEnabled: enabled,
        });
        pushLog(
          `companion API ${enabled ? "enabled" : "disabled"} on port ${settings.companionApiPort}.`,
          "system"
        );
        setPrompt(null);
        return;
      }
      if (key === "companionapiport") {
        const port = Number.parseInt(value.trim(), 10);
        if (!Number.isFinite(port) || port < 1024 || port > 65535) {
          pushLog("companionapiport must be between 1024 and 65535.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          companionApiPort: port,
        });
        pushLog(`companion API port set to ${port}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "podcastsource") {
        if (!["youtube", "spotify", "both"].includes(normalized)) {
          pushLog("podcastsource must be youtube|spotify|both.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          podcastSource: normalized as AppSettings["podcastSource"],
        });
        pushLog(`podcast source set to ${normalized}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "podcasttopics") {
        const raw = value.trim();
        if (normalized === "show") {
          pushLog(`podcast topics: ${settings.podcastInterests.join(", ") || "(none)"}`, "system");
          setPrompt(null);
          return;
        }
        if (normalized === "clear") {
          await updateSettings({
            ...settings,
            podcastInterests: [],
          });
          pushLog("podcast topics cleared.", "system");
          setPrompt(null);
          return;
        }
        if (raw.toLowerCase().startsWith("add ")) {
          const topic = raw.slice(4).trim();
          if (!topic) {
            pushLog("usage: add <topic>", "error");
            return;
          }
          const next = Array.from(
            new Set([...settings.podcastInterests, topic].map((entry) => entry.trim()).filter(Boolean))
          );
          await updateSettings({
            ...settings,
            podcastInterests: next,
          });
          pushLog(`topic added: ${topic}`, "system");
          setPrompt(null);
          return;
        }
        if (raw.toLowerCase().startsWith("remove ")) {
          const topic = raw.slice(7).trim().toLowerCase();
          if (!topic) {
            pushLog("usage: remove <topic>", "error");
            return;
          }
          const next = settings.podcastInterests.filter(
            (entry) => entry.trim().toLowerCase() !== topic
          );
          await updateSettings({
            ...settings,
            podcastInterests: next,
          });
          pushLog(`topic removed: ${topic}`, "system");
          setPrompt(null);
          return;
        }
        pushLog("podcasttopics: use show|clear|add <topic>|remove <topic>", "error");
        return;
      }
      if (key === "youtubeid") {
        await updateSettings({
          ...settings,
          youtubeClientId: value.trim(),
        });
        pushLog("youtube client id saved.", "system");
        setPrompt(null);
        return;
      }
      if (key === "playerpin") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("playerpin must be on or off.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          playerPinnedByDefault: normalized === "on",
        });
        pushLog(`player pin-by-default ${normalized === "on" ? "enabled" : "disabled"}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "playerontop") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("playerontop must be on or off.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          playerAlwaysOnTop: normalized === "on",
        });
        pushLog(`player always-on-top ${normalized === "on" ? "enabled" : "disabled"}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "playerallworkspaces") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("playerallworkspaces must be on or off.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          playerAllWorkspaces: normalized === "on",
        });
        pushLog(
          `player all-workspaces ${normalized === "on" ? "enabled" : "disabled"}.`,
          "system"
        );
        setPrompt(null);
        return;
      }
      if (key === "playerresetpos") {
        if (normalized !== "yes") {
          pushLog("playerresetpos requires `yes`.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          playerWindowBounds: null,
        });
        await api?.setPlayerWindowBounds({ x: 24, y: 84, width: 420, height: 360 });
        pushLog("player window position reset.", "system");
        setPrompt(null);
        return;
      }
      if (key === "backgroundfx") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("backgroundfx must be on or off.", "error");
          return;
        }
        const enabled = normalized === "on";
        await updateSettings({
          ...settings,
          faultyBackgroundEnabled: enabled,
        });
        pushLog(`background effect ${enabled ? "enabled" : "disabled"}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "lyricsbg") {
        if (normalized !== "on" && normalized !== "off") {
          pushLog("lyricsbg must be on or off.", "error");
          return;
        }
        const enabled = normalized === "on";
        await updateSettings({
          ...settings,
          lyricsBackgroundEnabled: enabled,
        });
        if (!enabled) {
          setLyricsVisible(false);
        }
        pushLog(`lyrics background ${enabled ? "enabled" : "disabled"}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "backgroundfxlevel") {
        if (!["low", "medium", "high"].includes(normalized)) {
          pushLog("backgroundfxlevel must be low|medium|high.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          backgroundFxLevel: normalized as AppSettings["backgroundFxLevel"],
        });
        pushLog(`background effect level set to ${normalized}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "backgroundfxmood") {
        if (!["calm", "normal", "wild"].includes(normalized)) {
          pushLog("backgroundfxmood must be calm|normal|wild.", "error");
          return;
        }
        await updateSettings({
          ...settings,
          backgroundFxMood: normalized as AppSettings["backgroundFxMood"],
        });
        pushLog(`background effect mood set to ${normalized}.`, "system");
        setPrompt(null);
        return;
      }
      if (key === "spotifyid") {
        await updateSettings({
          ...settings,
          spotifyClientId: value.trim(),
        });
        pushLog("spotify client id saved.", "system");
        setPrompt(null);
        return;
      }
      if (key === "spotifysecret") {
        await updateSettings({
          ...settings,
          spotifyClientSecret: value.trim(),
        });
        pushLog("spotify client secret saved.", "system");
        setPrompt(null);
        return;
      }
      if (key === "spotifytoken") {
        await updateSettings({
          ...settings,
          spotifyAccessToken: value.trim(),
          spotifyRefreshToken: "",
          spotifyAccessTokenExpiresAt: 0,
        });
        pushLog("spotify access token saved.", "system");
        setPrompt(null);
        return;
      }
      pushLog("invalid value for selected setting.", "error");
      return;
    }

    if (ctx.step === "colorValue") {
      if (!["green", "cyan", "amber", "white", "blue", "rose", "purple", "orange"].includes(normalized)) {
        pushLog("unknown color. use green|cyan|amber|white|blue|rose|purple|orange.", "error");
        return;
      }
      await updateSettings({ ...settings, theme: normalized as AppSettings["theme"] });
      pushLog(`theme changed to ${normalized}.`, "system");
      setPrompt(null);
      return;
    }

    if (ctx.step === "controlItem") {
      if (ctx.command === "queue" && ctx.data.queueAction === "remove") {
        if (!api) {
          return;
        }
        const idx = Number.parseInt(value, 10);
        if (!Number.isFinite(idx) || idx < 1) {
          pushLog("invalid queue index.", "error");
          return;
        }
        const result = await api.queueRemove(idx);
        pushLog(
          result.ok ? "queue item removed." : "queue remove failed.",
          result.ok ? "system" : "error"
        );
        setPrompt(null);
        return;
      }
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

  async function onPauseDownload(requestId: string) {
    if (!api || typeof api.pauseDownload !== "function") return;
    await api.pauseDownload(requestId);
  }

  async function onResumeDownload(requestId: string) {
    if (!api || typeof api.resumeDownload !== "function") return;
    await api.resumeDownload(requestId);
  }

  async function onRefreshUrl(requestId: string, newUrl: string, force?: boolean): Promise<{ ok: boolean; message?: string; canForce?: boolean }> {
    if (!api || typeof api.refreshUrl !== "function") return { ok: false, message: "Not available" };
    const result = await api.refreshUrl(requestId, newUrl, force);
    if (result.ok) {
      setDownloads((current) =>
        current.map((dl) =>
          dl.requestId === requestId ? { ...dl, status: "queued", percent: dl.percent } : dl
        )
      );
    }
    return result;
  }

  const currentMediaLabel =
    nowPlayingSource === "youtube"
      ? youtubeNowPlaying?.title ?? null
      : mediaQueueIndex !== null && mediaQueue[mediaQueueIndex]
        ? mediaQueue[mediaQueueIndex]?.relativePath ?? null
        : null;
  const artworkUrl =
    nowPlayingSource === "youtube" && youtubeNowPlaying?.id
      ? `https://img.youtube.com/vi/${youtubeNowPlaying.id}/hqdefault.jpg`
      : currentMediaArtwork();

  const groupedMediaLibrary = useMemo(() => {
    const groups = new Map<string, { label: string; items: MediaFileEntry[] }>();
    for (const file of mediaLibrary) {
      const artist = mediaArtistName(file.relativePath);
      const day = mediaDownloadedDateLabel(file.downloadedAt);
      const key = `${artist}__${day}`;
      if (!groups.has(key)) {
        groups.set(key, {
          label: `${artist} — ${day}`,
          items: [],
        });
      }
      groups.get(key)?.items.push(file);
    }
    return [...groups.values()];
  }, [mediaArtistName, mediaDownloadedDateLabel, mediaLibrary]);

  const mediaFolderGroups = useMemo(() => {
    const folderMap = new Map<
      string,
      {
        path: string;
        name: string;
        items: MediaFileEntry[];
      }
    >();
    for (const file of mediaLibrary) {
      const path = mediaFolderPath(file.relativePath);
      if (!folderMap.has(path)) {
        folderMap.set(path, {
          path,
          name: mediaFolderName(path),
          items: [],
        });
      }
      folderMap.get(path)?.items.push(file);
    }
    return [...folderMap.values()].sort((a, b) => a.path.localeCompare(b.path));
  }, [mediaLibrary]);

  const selectedFolderFiles = useMemo(() => {
    if (!selectedMediaFolder) {
      return [];
    }
    const folder = mediaFolderGroups.find((group) => group.path === selectedMediaFolder);
    return folder?.items ?? [];
  }, [mediaFolderGroups, selectedMediaFolder]);
  const nowPlayingIsAudio =
    nowPlayingSource === "local" && nowPlayingPath !== null
      ? Array.from(AUDIO_EXTENSIONS).some((ext) => nowPlayingPath.toLowerCase().endsWith(ext))
      : false;

  useEffect(() => {
    if (!nowPlayingPath) {
      return;
    }
    const timer = window.setTimeout(() => {
      const element = nowPlayingIsAudio ? audioPlayerRef.current : videoPlayerRef.current;
      ensureAudibleMedia(element);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [nowPlayingPath, nowPlayingIsAudio, ensureAudibleMedia]);

  const suggestionsSeed = useMemo(() => {
    if (nowPlayingSource === "youtube" && youtubeNowPlaying) {
      return `${youtubeNowPlaying.title} ${youtubeNowPlaying.uploader ?? ""}`.trim();
    }
    if (nowPlayingSource === "local" && mediaQueueIndex !== null && mediaQueue[mediaQueueIndex]) {
      return queryFromLabel(mediaQueue[mediaQueueIndex]?.relativePath ?? "");
    }
    return "";
  }, [nowPlayingSource, youtubeNowPlaying, mediaQueue, mediaQueueIndex]);

  const currentSuggestionVideoId = useMemo(() => {
    if (nowPlayingSource === "youtube" && youtubeNowPlaying?.id) {
      return youtubeNowPlaying.id;
    }
    if (nowPlayingSource === "local" && mediaQueueIndex !== null && mediaQueue[mediaQueueIndex]) {
      const label = mediaQueue[mediaQueueIndex]?.relativePath ?? "";
      const bracket = label.match(/\[([A-Za-z0-9_-]{11})\]/);
      if (bracket?.[1]) {
        return bracket[1];
      }
    }
    return null;
  }, [nowPlayingSource, youtubeNowPlaying, mediaQueue, mediaQueueIndex]);

  const currentLyricsQuery = useMemo(() => {
    if (nowPlayingSource === "youtube" && youtubeNowPlaying) {
      const parsed = parseTitleArtist(youtubeNowPlaying.title);
      return {
        key: `yt:${youtubeNowPlaying.id}`,
        title: normalizeLyricsTrackTitle(parsed.title || youtubeNowPlaying.title),
        artist: parsed.artist ?? youtubeNowPlaying.uploader ?? null,
      };
    }
    if (nowPlayingSource === "local" && mediaQueueIndex !== null && mediaQueue[mediaQueueIndex]) {
      const current = mediaQueue[mediaQueueIndex];
      const parsed = parseTitleArtist(mediaDisplayTitle(current.relativePath));
      return {
        key: `local:${current.absolutePath}`,
        title: normalizeLyricsTrackTitle(parsed.title),
        artist: parsed.artist,
      };
    }
    return null;
  }, [mediaQueue, mediaQueueIndex, nowPlayingSource, youtubeNowPlaying]);

  const fetchLyricsFromLrclib = useCallback(
    async (query: { title: string; artist: string | null }): Promise<LyricsEntry | null> => {
      const searchRows = async (params: URLSearchParams) => {
        const response = await fetch(`https://lrclib.net/api/search?${params.toString()}`);
        if (!response.ok) {
          return [] as Array<{
            artistName?: string;
            trackName?: string;
            plainLyrics?: string;
            syncedLyrics?: string;
          }>;
        }
        const payload = (await response.json()) as Array<{
          artistName?: string;
          trackName?: string;
          plainLyrics?: string;
          syncedLyrics?: string;
        }>;
        return Array.isArray(payload) ? payload : [];
      };

      const titleVariants = Array.from(
        new Set([
          query.title.trim(),
          normalizeLyricsTrackTitle(query.title),
          normalizeLyricsTrackTitle(query.title).split(" - ")[0]?.trim() ?? query.title.trim(),
        ].filter(Boolean))
      );

      let rows: Array<{
        artistName?: string;
        trackName?: string;
        plainLyrics?: string;
        syncedLyrics?: string;
      }> = [];

      for (const title of titleVariants) {
        if (!title) {
          continue;
        }
        rows = await searchRows(
          new URLSearchParams({
            track_name: title,
            artist_name: query.artist ?? "",
          })
        );
        if (rows.length > 0) {
          break;
        }
      }

      if (rows.length === 0) {
        for (const title of titleVariants) {
          if (!title) {
            continue;
          }
          rows = await searchRows(
            new URLSearchParams({
              track_name: title,
            })
          );
          if (rows.length > 0) {
            break;
          }
        }
      }

      if (rows.length === 0) {
        return null;
      }

      const typedRows = rows as Array<{
        artistName?: string;
        trackName?: string;
        plainLyrics?: string;
        syncedLyrics?: string;
      }>;
      const normalizedNeedle = `${query.artist ?? ""} ${query.title}`.toLowerCase();
      const best = typedRows
        .filter((row) => (row.plainLyrics ?? row.syncedLyrics ?? "").trim().length > 0)
        .map((row) => {
          const hay = `${row.artistName ?? ""} ${row.trackName ?? ""}`.toLowerCase();
          let score = 0;
          if (hay.includes(query.title.toLowerCase())) {
            score += 3;
          }
          if (query.artist && hay.includes(query.artist.toLowerCase())) {
            score += 3;
          }
          if (hay.includes(normalizedNeedle.trim())) {
            score += 2;
          }
          return { row, score };
        })
        .sort((a, b) => b.score - a.score)[0];

      if (!best?.row) {
        return null;
      }
      const plain = (best.row.plainLyrics ?? best.row.syncedLyrics ?? "").trim();
      if (!plain) {
        return null;
      }
      return {
        artistName: best.row.artistName ?? query.artist ?? "unknown",
        trackName: best.row.trackName ?? query.title,
        plainLyrics: plain,
        syncedLines: parseSyncedLyrics(best.row.syncedLyrics),
      };
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    if (!currentLyricsQuery || !mediaIsPlaying) {
      setLyricsText(null);
      setLyricsSyncedLines([]);
      setLyricsTrackKey(null);
      return;
    }
    const cached = lyricsCacheRef.current[currentLyricsQuery.key];
    if (cached && cached.plainLyrics) {
      setLyricsTrackKey(currentLyricsQuery.key);
      setLyricsText(cached.plainLyrics);
      setLyricsSyncedLines(cached.syncedLines ?? []);
      return;
    }
    void fetchLyricsFromLrclib(currentLyricsQuery)
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (!result) {
          setLyricsText(null);
          setLyricsSyncedLines([]);
          setLyricsTrackKey(currentLyricsQuery.key);
          return;
        }
        setLyricsTrackKey(currentLyricsQuery.key);
        setLyricsText(result.plainLyrics);
        setLyricsSyncedLines(result.syncedLines);
        lyricsCacheRef.current[currentLyricsQuery.key] = {
          plainLyrics: result.plainLyrics,
          syncedLines: result.syncedLines ?? [],
          savedAt: Date.now(),
        };
        saveLyricsCache(lyricsCacheRef.current);
      })
      .catch(() => {
        if (!cancelled) {
          setLyricsText(null);
          setLyricsSyncedLines([]);
          setLyricsTrackKey(currentLyricsQuery.key);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentLyricsQuery, fetchLyricsFromLrclib, mediaIsPlaying]);

  useEffect(() => {
    if (nowPlayingSource !== "local") {
      return;
    }
    const element = nowPlayingIsAudio ? audioPlayerRef.current : videoPlayerRef.current;
    if (!element) {
      return;
    }
    const syncNow = () => {
      const next = element.currentTime || 0;
      lyricsLastPlaybackSecRef.current = next;
      setLyricsPlaybackSeconds(next);
    };
    const events: Array<keyof HTMLMediaElementEventMap> = [
      "timeupdate",
      "seeking",
      "seeked",
      "loadedmetadata",
      "play",
      "pause",
      "ratechange",
    ];
    for (const eventName of events) {
      element.addEventListener(eventName, syncNow);
    }
    syncNow();
    return () => {
      for (const eventName of events) {
        element.removeEventListener(eventName, syncNow);
      }
    };
  }, [nowPlayingIsAudio, nowPlayingSource, nowPlayingPath]);

  useEffect(() => {
    if (lyricsRafRef.current !== null) {
      window.cancelAnimationFrame(lyricsRafRef.current);
      lyricsRafRef.current = null;
    }
    if (!mediaIsPlaying || !lyricsBackgroundEnabled || !lyricsText) {
      return;
    }

    const loop = () => {
      let next = lyricsLastPlaybackSecRef.current;
      if (nowPlayingSource === "local") {
        const element = nowPlayingIsAudio ? audioPlayerRef.current : videoPlayerRef.current;
        next = element?.currentTime ?? 0;
      } else if (nowPlayingSource === "youtube") {
        if (youtubePlaybackAnchorRef.current !== null) {
          next = (Date.now() - youtubePlaybackAnchorRef.current) / 1000;
        } else {
          next = youtubePlaybackBaseRef.current;
        }
      }

      if (Math.abs(next - lyricsLastPlaybackSecRef.current) >= 0.04) {
        lyricsLastPlaybackSecRef.current = next;
        setLyricsPlaybackSeconds(next);
      }
      lyricsRafRef.current = window.requestAnimationFrame(loop);
    };

    lyricsRafRef.current = window.requestAnimationFrame(loop);
    return () => {
      if (lyricsRafRef.current !== null) {
        window.cancelAnimationFrame(lyricsRafRef.current);
        lyricsRafRef.current = null;
      }
    };
  }, [lyricsBackgroundEnabled, lyricsText, mediaIsPlaying, nowPlayingIsAudio, nowPlayingSource]);

  const lyricsActiveLineIndex = useMemo(() => {
    if (lyricsSyncedLines.length === 0) {
      return -1;
    }
    let index = -1;
    for (let i = 0; i < lyricsSyncedLines.length; i += 1) {
      if (lyricsSyncedLines[i]!.timeSec <= lyricsPlaybackSeconds) {
        index = i;
      } else {
        break;
      }
    }
    return index;
  }, [lyricsPlaybackSeconds, lyricsSyncedLines]);

  const lyricsBackgroundActive = useMemo(
    () =>
      lyricsBackgroundEnabled &&
      mediaIsPlaying &&
      Boolean(lyricsText) &&
      Boolean(currentLyricsQuery) &&
      lyricsTrackKey === currentLyricsQuery?.key,
    [currentLyricsQuery, lyricsBackgroundEnabled, lyricsText, lyricsTrackKey, mediaIsPlaying]
  );

  const songMotionSeed = useMemo(() => {
    const key = currentLyricsQuery?.key ?? "ambient";
    let hash = 0;
    for (let i = 0; i < key.length; i += 1) {
      hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    }
    return hash;
  }, [currentLyricsQuery?.key]);

  const songPulse = useMemo(() => {
    if (!mediaIsPlaying) {
      return 0;
    }
    const speed = 1.4 + (songMotionSeed % 6) * 0.22;
    return (Math.sin(lyricsPlaybackSeconds * speed) + 1) / 2;
  }, [lyricsPlaybackSeconds, mediaIsPlaying, songMotionSeed]);

  const songMotionSpeed = useMemo(() => {
    const base = 0.8 + (songMotionSeed % 9) * 0.12;
    const moodMultiplierMap: Record<AppSettings["backgroundFxMood"], number> = {
      calm: 0.72,
      normal: 1,
      wild: 1.38,
    };
    const multiplier = moodMultiplierMap[backgroundFxMood] ?? 1;
    return base * multiplier;
  }, [backgroundFxMood, songMotionSeed]);
  const songMotionHueShift = useMemo(() => (songMotionSeed % 14) - 7, [songMotionSeed]);
  const backgroundParticles = useMemo(() => {
    const count = 22;
    return Array.from({ length: count }, (_, idx) => {
      const seed = (songMotionSeed + (idx + 1) * 2654435761) >>> 0;
      const x = ((seed % 1000) / 1000) * 100;
      const y = (((seed >> 10) % 1000) / 1000) * 100;
      const size = 1 + (((seed >> 6) % 1000) / 1000) * 3.4;
      const duration = 9 + (((seed >> 16) % 1000) / 1000) * 13;
      const delay = (((seed >> 3) % 1000) / 1000) * -11;
      return {
        id: `p-${idx}-${seed}`,
        style: {
          "--px": `${x}%`,
          "--py": `${y}%`,
          "--psize": `${size}px`,
          "--pduration": `${duration}s`,
          "--pdelay": `${delay}s`,
        } as CSSProperties,
      };
    });
  }, [songMotionSeed]);

  useEffect(() => {
    if (!lyricsBackgroundActive) {
      return;
    }
    const container = lyricsTextContainerRef.current;
    const current = container?.querySelector<HTMLElement>(
      `[data-lyrics-line="${lyricsActiveLineIndex}"]`
    );
    if (!container || !current) {
      return;
    }
    const targetTop = Math.max(0, current.offsetTop - container.clientHeight * 0.45);
    container.scrollTo({
      top: targetTop,
      behavior: "smooth",
    });
  }, [lyricsActiveLineIndex, lyricsBackgroundActive]);

  useEffect(() => {
    if (!lyricsBackgroundActive) {
      return;
    }
    const container = lyricsTextContainerRef.current;
    if (!container) {
      return;
    }
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll <= 0) {
      return;
    }

    let durationSec = 180;
    if (nowPlayingSource === "local") {
      const element = nowPlayingIsAudio ? audioPlayerRef.current : videoPlayerRef.current;
      if (element && Number.isFinite(element.duration) && element.duration > 0) {
        durationSec = element.duration;
      }
    } else if (
      nowPlayingSource === "youtube" &&
      youtubeNowPlaying?.duration &&
      youtubeNowPlaying.duration > 0
    ) {
      durationSec = youtubeNowPlaying.duration;
    }

    const progress = Math.min(1, Math.max(0, lyricsPlaybackSeconds / durationSec));
    container.scrollTo({
      top: maxScroll * progress,
      behavior: "auto",
    });
  }, [
    lyricsBackgroundActive,
    lyricsPlaybackSeconds,
    lyricsSyncedLines.length,
    lyricsText,
    nowPlayingIsAudio,
    nowPlayingSource,
    youtubeNowPlaying?.duration,
  ]);

  useEffect(() => {
  }, [lyricsBackgroundActive]);

  useEffect(() => {
    if (!api || !onlineStreamingEnabled) {
      return;
    }
    let cancelled = false;
    const currentId = currentSuggestionVideoId;
    if (!currentId) {
      const timer = window.setTimeout(() => {
        if (!cancelled) {
          setStreamSuggestions([]);
          setStreamSuggestionsLoading(false);
        }
      }, 0);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const loadingTimer = window.setTimeout(() => {
      if (!cancelled) {
        setStreamSuggestionsLoading(true);
      }
    }, 0);
    const mixUrl = `https://www.youtube.com/watch?v=${currentId}&list=RD${currentId}`;
    api
      .getInfo(mixUrl)
      .then(async (info) => {
        if (cancelled) {
          return;
        }
        const fromMix: SearchResult[] = (info.entries ?? []).map((entry) => ({
          id: entry.id,
          title: entry.title,
          url: entry.url,
          uploader: null,
          duration: null,
        }));
        let merged = fromMix.filter((row) => row.id !== currentId);

        if (merged.length < 8) {
          const fallback = await api.search(`${suggestionsSeed} mix`, 16).catch(
            () => [] as SearchResult[]
          );
          const seen = new Set<string>(merged.map((row) => row.id));
          for (const row of fallback) {
            if (row.id === currentId || seen.has(row.id)) {
              continue;
            }
            seen.add(row.id);
            merged.push(row);
          }
        }

        merged = diversifySuggestionsByUploader(merged, 12);
        setStreamSuggestions(merged.slice(0, 6));
      })
      .catch(() => {
        if (!cancelled) {
          setStreamSuggestions([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setStreamSuggestionsLoading(false);
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(loadingTimer);
    };
  }, [
    api,
    currentSuggestionVideoId,
    onlineStreamingEnabled,
    suggestionsSeed,
    nowPlayingSource,
    youtubeNowPlaying,
    mediaQueue,
    mediaQueueIndex,
  ]);

  async function downloadCurrentStream(): Promise<void> {
    if (!youtubeNowPlaying) {
      pushLog("no YouTube stream selected.", "error");
      return;
    }
    await startDownload(youtubeNowPlaying.title, youtubeNowPlaying.url, "audio", "mp3", "audio-best");
  }

  const playerStatePayload = useMemo<PlayerStateSnapshot>(
    () => ({
      visible: Boolean(nowPlayingPath || youtubeNowPlaying),
      label: currentMediaLabel ?? null,
      source: nowPlayingSource,
      isPlaying: mediaIsPlaying,
      isAudio: nowPlayingIsAudio,
      artworkUrl,
      onlineStreamingEnabled,
      mediaShuffle,
      repeatMode,
      canDownloadStream: nowPlayingSource === "youtube",
      streamSuggestions: streamSuggestions.map((item) => ({
        id: item.id,
        title: item.title,
        uploader: item.uploader,
        url: item.url,
      })),
      streamSuggestionsLoading,
    }),
    [
      nowPlayingPath,
      youtubeNowPlaying,
      currentMediaLabel,
      nowPlayingSource,
      mediaIsPlaying,
      nowPlayingIsAudio,
      artworkUrl,
      onlineStreamingEnabled,
      mediaShuffle,
      repeatMode,
      streamSuggestions,
      streamSuggestionsLoading,
    ]
  );

  const togglePlayerPin = useCallback(async () => {
    if (!api) {
      return;
    }
    try {
      if (playerPinned) {
        await api.unpinPlayerWindow();
        setPlayerPinned(false);
        pushLog("player unpinned.", "system");
      } else {
        await api.pinPlayerWindow();
        setPlayerPinned(true);
        pushLog("player pinned (always on top).", "system");
      }
    } catch (error) {
      pushLog(`player pin toggle failed: ${String(error)}`, "error");
    }
  }, [api, playerPinned, pushLog]);

  useEffect(() => {
    if (!api) {
      return;
    }
    void api.isPlayerPinned().then((state) => setPlayerPinned(state.pinned));
    if (typeof api.onPlayerPinned !== "function") {
      return;
    }
    return api.onPlayerPinned((event) => setPlayerPinned(event.pinned));
  }, [api]);

  useEffect(() => {
    if (!api || !isPinnedPlayerMode) {
      return;
    }
    api.sendPlayerState(playerStatePayload);
  }, [api, isPinnedPlayerMode, playerStatePayload]);

  useEffect(() => {
    if (!api || !isPinnedPlayerMode) {
      return;
    }
    return api.onPlayerState((event) => setPinnedPlayerState(event));
  }, [api, isPinnedPlayerMode]);

  useEffect(() => {
    if (!api || !isPinnedPlayerMode) {
      return;
    }
    return api.onPlayerControl((event: PlayerControlEvent) => {
      if (event.action === "playPause") {
        toggleMediaPlayPause();
        return;
      }
      if (event.action === "next") {
        playNextMedia();
        return;
      }
      if (event.action === "previous") {
        playPreviousMedia();
        return;
      }
      if (event.action === "toggleShuffle") {
        toggleMediaShuffle();
        return;
      }
      if (event.action === "toggleRepeat") {
        toggleRepeatMode();
        return;
      }
      if (event.action === "toggleOnline") {
        toggleOnlineStreaming();
        return;
      }
      if (event.action === "stop") {
        stopMediaPlayback();
        return;
      }
      if (event.action === "downloadCurrentStream") {
        void downloadCurrentStream();
        return;
      }
      if (event.action === "playSuggestion" && event.suggestionUrl) {
        const suggestion = streamSuggestions.find((item) => item.url === event.suggestionUrl);
        if (suggestion) {
          playYoutubeResult(suggestion);
        }
      }
    });
  }, [
    api,
    isPinnedPlayerMode,
    streamSuggestions,
    toggleMediaPlayPause,
    playNextMedia,
    playPreviousMedia,
    toggleMediaShuffle,
    toggleRepeatMode,
    toggleOnlineStreaming,
    stopMediaPlayback,
    downloadCurrentStream,
    playYoutubeResult,
  ]);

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
    return (
      <main className="app-shell" style={{ "--accent": accentColor } as CSSProperties}>
        <section className="welcome-loading-overlay">
          <div className="welcome-loading-panel">
            <p className="welcome-loading-kicker">my-vi</p>
            <p className="welcome-loading-title">initializing runtime...</p>
            <p className="welcome-typed-line">
              {welcomeTypedText}
              <span className="welcome-cursor">_</span>
            </p>
          </div>
        </section>
      </main>
    );
  }

  if (isPinnedPlayerMode) {
    const snapshot = pinnedPlayerState;
    const visible = snapshot?.visible ?? false;
    return (
      <main className="app-shell" style={{ "--accent": accentColor } as CSSProperties}>
        <MiniPlayer
          visible={visible}
          layoutMode="pinned"
          artworkUrl={snapshot?.artworkUrl ?? null}
          currentMediaLabel={snapshot?.label ?? null}
          mediaIsPlaying={snapshot?.isPlaying ?? false}
          mediaShuffle={snapshot?.mediaShuffle ?? false}
          repeatMode={snapshot?.repeatMode ?? "all"}
          onlineStreamingEnabled={snapshot?.onlineStreamingEnabled ?? true}
          nowPlayingSource={snapshot?.source ?? null}
          youtubeNowPlaying={null}
          youtubeEmbedUrl={null}
          youtubeDirectUrl={null}
          youtubePlaybackMode="embed"
          nowPlayingIsAudio={snapshot?.isAudio ?? true}
          nowPlayingPath={null}
          audioRef={audioPlayerRef}
          videoRef={videoPlayerRef}
          youtubeDirectRef={youtubeDirectPlayerRef}
          toFileUrl={toFileUrl}
          handleMediaEnded={handleMediaEnded}
          ensureAudibleMedia={ensureAudibleMedia}
          onStop={() => api.sendPlayerControl({ action: "stop" })}
          onToggleShuffle={() => api.sendPlayerControl({ action: "toggleShuffle" })}
          onPrevious={() => api.sendPlayerControl({ action: "previous" })}
          onTogglePlayPause={() => api.sendPlayerControl({ action: "playPause" })}
          onNext={() => api.sendPlayerControl({ action: "next" })}
          onToggleRepeat={() => api.sendPlayerControl({ action: "toggleRepeat" })}
          onToggleOnline={() => api.sendPlayerControl({ action: "toggleOnline" })}
          onDownloadCurrentStream={() => api.sendPlayerControl({ action: "downloadCurrentStream" })}
          onPlaySuggestion={(item) =>
            api.sendPlayerControl({ action: "playSuggestion", suggestionUrl: item.url })
          }
          onYoutubeDirectError={() => void 0}
          onAudioError={() => void 0}
          onVideoError={() => void 0}
          streamSuggestions={snapshot?.streamSuggestions ?? []}
          streamSuggestionsLoading={snapshot?.streamSuggestionsLoading ?? false}
          showSuggestions={true}
          showMediaElements={false}
          isPinned={true}
          onPinToggle={() => void togglePlayerPin()}
        />
      </main>
    );
  }

  return (
    <main
      className={`app-shell ${settings.faultyBackgroundEnabled && mediaIsPlaying ? "is-playing-pulse is-media-playing" : ""} ${lyricsVisible ? "has-lyrics-focus" : ""}`}
      style={
        {
          "--accent": accentColor,
          "--bgfx-opacity": backgroundFxOpacityMap[backgroundFxLevel],
          "--bgfx-terminal-opacity": backgroundFxTerminalOpacityMap[backgroundFxLevel],
          "--song-pulse": String(songPulse),
          "--song-motion-speed": String(songMotionSpeed),
          "--song-hue-shift": `${songMotionHueShift}deg`,
        } as CSSProperties
      }
    >
      {settings.faultyBackgroundEnabled && (
        <div className={`faulty-terminal-bg bg-variant-${backgroundVariant}`} aria-hidden="true" />
      )}
      {settings.faultyBackgroundEnabled && (
        <div className={`bg-pixel-parallax bg-variant-${backgroundVariant}`} aria-hidden="true" />
      )}
      {settings.faultyBackgroundEnabled && (
        <div className={`bg-particle-field bg-variant-${backgroundVariant}`} aria-hidden="true">
          {backgroundParticles.map((particle) => (
            <span key={particle.id} style={particle.style} />
          ))}
        </div>
      )}
      {settings.faultyBackgroundEnabled && mediaIsPlaying && (
        <div className={`song-aurora-bg bg-variant-${backgroundVariant}`} aria-hidden="true" />
      )}
      {settings.faultyBackgroundEnabled && laserFlowActive && (
        <div className={`laser-flow-bg bg-variant-${backgroundVariant}`} aria-hidden="true">
          <span className="laser-beam beam-1" />
          <span className="laser-beam beam-2" />
          <span className="laser-beam beam-3" />
          <span className="laser-beam beam-4" />
          <span className="laser-beam beam-5" />
        </div>
      )}
      {settings.faultyBackgroundEnabled && laserFlowActive && (
        <div className={`download-sparks-bg bg-variant-${backgroundVariant}`} aria-hidden="true" />
      )}
      {settings.faultyBackgroundEnabled && mediaIsPlaying && (
        <div className={`magic-rings-bg bg-variant-${backgroundVariant}`} aria-hidden="true">
          <span className="ring ring-1" />
          <span className="ring ring-2" />
          <span className="ring ring-3" />
          <span className="ring ring-4" />
        </div>
      )}
      <header className="topbar">
        <p>VI</p>
        <nav style={{ display: "flex", gap: 0 }}>
          {(["terminal", "downloads", "home", "media", "settings"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              style={{
                background: activeTab === tab ? `${accentColor}18` : "transparent",
                color: activeTab === tab ? accentColor : `${accentColor}50`,
                border: "none",
                borderLeft: `1px solid ${accentColor}18`,
                padding: "0 14px",
                fontFamily: "monospace",
                fontSize: 10,
                cursor: "pointer",
                textTransform: "uppercase",
                letterSpacing: 1,
                height: "100%",
              }}
            >
              {tab}
            </button>
          ))}
        </nav>
      </header>

      {showWelcomePanel && (
        <section className="welcome-dusokay-panel">
          <p className="welcome-loading-kicker">dusokay</p>
          <p className="welcome-typed-line">
            {welcomeTypedText}
            <span className="welcome-cursor">_</span>
          </p>
        </section>
      )}

      {lyricsBackgroundEnabled && (
        <>
          <section className={`lyrics-overlay-panel ${lyricsVisible ? "is-visible" : ""}`}>
            <p className="lyrics-title">
              {currentLyricsQuery?.artist
                ? `${currentLyricsQuery.artist} - ${currentLyricsQuery.title}`
                : currentLyricsQuery?.title ?? "lyrics"}
            </p>
            <div className="lyrics-text" ref={lyricsTextContainerRef}>
              {lyricsSyncedLines.length > 0 ? (
                lyricsSyncedLines.map((line, index) => (
                  <p
                    key={`${line.timeSec}-${index}`}
                    data-lyrics-line={index}
                    className={`lyrics-line ${index === lyricsActiveLineIndex ? "is-active" : ""}`}
                  >
                    {line.text || "…"}
                  </p>
                ))
              ) : (
                <pre className="lyrics-plain">{lyricsText ?? ""}</pre>
              )}
            </div>
          </section>
        </>
      )}

      <section className="content simple" style={{ display: activeTab === "terminal" ? undefined : "none" }}>
        <TerminalView
          logs={logs}
          input={input}
          promptHint={promptHint}
          downloads={activeDownloads}
          playlistPicker={playlistPicker}
          promptMenu={{
            open: Boolean(promptMenuSpec && !playlistPicker.open),
            title: promptMenuSpec?.title ?? "",
            help: promptMenuSpec?.help ?? "",
            items: promptMenuSpec?.items ?? [],
            activeIndex: promptMenuIndex,
          }}
          onInputChange={handleInputChange}
          onSubmit={handleSubmit}
          onPlaylistKey={handlePlaylistKey}
          onPromptMenuKey={handlePromptMenuKey}
          onHistoryNav={navigateCommandHistory}
          historyNavEnabled={
            !playlistPicker.open && !promptMenuSpec && !prompt
          }
          onCancelSequence={() => cancelCurrentSequence("escape")}
          hasActiveSequence={Boolean(prompt) || playlistPicker.open}
        />
      </section>

      {activeTab === "downloads" && (
        <section className="content simple">
          <DownloadsView
            downloads={downloads}
            accentColor={accentColor}
            onPause={onPauseDownload}
            onResume={onResumeDownload}
            onStop={onCancelDownload}
            onOpenFile={(path) => { if (api) void api.openPath(path); }}
            onRefreshUrl={onRefreshUrl}
          />
        </section>
      )}

      {activeTab === "home" && (
        <section className="content simple">
          <HomeView
            downloads={downloads}
            accentColor={accentColor}
            viDownloadsPath="~/VI-Downloads"
            onOpenFolder={() => { if (api) void api.openPath(settings?.outputDir ?? ""); }}
            onStartDownload={() => { setActiveTab("terminal"); void handleSubmit("download"); }}
            onStartGrab={() => { setActiveTab("terminal"); void handleSubmit("grab"); }}
            onOpenFile={(path) => { if (api) void api.openPath(path); }}
          />
        </section>
      )}

      {activeTab === "settings" && settings && (
        <section className="content simple">
          <SettingsView
            settings={settings as Parameters<typeof SettingsView>[0]["settings"]}
            accentColor={accentColor}
            onUpdateSettings={onUpdateSettings}
            onPickFolder={onPickFolder}
            onYoutubeLogin={() => { void handleSubmit("youtubelogin"); setActiveTab("terminal"); }}
            onSpotifyLogin={() => { void handleSubmit("spotifylogin"); setActiveTab("terminal"); }}
          />
        </section>
      )}

      {activeTab === "media" && (
        <section className="content simple" style={{ display: "flex", flexDirection: "column" }}>
          <div className="media-browser-header" style={{ flexShrink: 0 }}>
            <p>
              {mediaBrowserSection === "podcasts"
                ? `media podcasts (${podcastSuggestions.length})`
                : `media browser (${mediaLibrary.length})`}
            </p>
            <div className="media-browser-actions">
              <button
                onClick={() => setMediaBrowserViewMode("masonry")}
                className={mediaBrowserSection === "library" && mediaBrowserViewMode === "masonry" ? "is-active" : ""}
              >
                tiles
              </button>
              <button
                onClick={() => setMediaBrowserViewMode("folders")}
                className={mediaBrowserSection === "library" && mediaBrowserViewMode === "folders" ? "is-active" : ""}
              >
                folders
              </button>
              <button
                onClick={() => setMediaBrowserSection("library")}
                className={mediaBrowserSection === "library" ? "is-active" : ""}
              >
                library
              </button>
              <button
                onClick={() => {
                  setMediaBrowserSection("podcasts");
                  void refreshPodcastSuggestions();
                }}
                className={mediaBrowserSection === "podcasts" ? "is-active" : ""}
              >
                podcasts
              </button>
            </div>
          </div>
          {mediaBrowserSection === "podcasts" ? (
            <section className="podcast-panel">
              <div className="podcast-panel-header">
                <p className="media-group-title">
                  topics: {settings.podcastInterests.join(", ") || "(none)"} | source:{" "}
                  {settings.podcastSource}
                </p>
                <button onClick={() => void refreshPodcastSuggestions()}>refresh</button>
              </div>
              {podcastSuggestionsLoading ? (
                <p className="podcast-empty">loading podcasts...</p>
              ) : podcastSuggestions.length === 0 ? (
                <p className="podcast-empty">
                  no podcasts yet. set topics in settings -&gt; podcasttopics
                </p>
              ) : (
                <div className="podcast-list">
                  {podcastSuggestions.slice(0, 8).map((item) => (
                    <div key={item.id} className="podcast-item">
                      <div className="podcast-meta">
                        <p className="podcast-title">{item.title}</p>
                        <p className="podcast-sub">
                          {item.source} · {item.publisher ?? "unknown"} · {item.topic}
                        </p>
                      </div>
                      <div className="podcast-actions">
                        <button onClick={() => void playPodcastSuggestion(item)}>play</button>
                        <button onClick={() => void downloadPodcastSuggestion(item)}>download</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : mediaBrowserViewMode === "masonry" ? (
            <div className="media-group-list">
              {groupedMediaLibrary.map((group) => (
                <section key={group.label} className="media-group">
                  <p className="media-group-title">{group.label}</p>
                  <div className="media-tile-grid">
                    {group.items.map((file, tileIndex) => {
                      const libraryIndex = mediaLibrary.findIndex(
                        (item) => item.absolutePath === file.absolutePath
                      );
                      const artwork = mediaArtworkFromPath(file.relativePath);
                      return (
                        <button
                          key={file.absolutePath}
                          className={`media-tile media-masonry-v${(tileIndex % 3) + 1} ${
                            mediaQueueIndex === libraryIndex ? "media-tile-active" : ""
                          }`}
                          onClick={() => {
                            if (libraryIndex < 0) {
                              return;
                            }
                            playMediaAtIndex(libraryIndex);
                          }}
                        >
                          <div
                            className="media-cover"
                            style={
                              artwork
                                ? ({ backgroundImage: `url("${artwork}")` } as CSSProperties)
                                : undefined
                            }
                          >
                            {!artwork && (
                              <span className="media-cover-fallback">
                                {file.type === "audio" ? "♪" : "▶"}
                              </span>
                            )}
                          </div>
                          <span className="media-title">{mediaDisplayTitle(file.relativePath)}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="media-folder-view">
              <div className="media-folder-grid">
                {mediaFolderGroups.map((folder) => (
                  <button
                    key={folder.path}
                    className={`media-folder-tile ${
                      selectedMediaFolder === folder.path ? "media-folder-active" : ""
                    }`}
                    onClick={() => setSelectedMediaFolder(folder.path)}
                  >
                    <span className="media-folder-icon">📁</span>
                    <span className="media-folder-name">{folder.name}</span>
                    <span className="media-folder-count">{folder.items.length} item(s)</span>
                  </button>
                ))}
              </div>
              {selectedMediaFolder && (
                <section className="media-folder-files">
                  <p className="media-group-title">
                    folder: {selectedMediaFolder} ({selectedFolderFiles.length})
                  </p>
                  <div className="media-tile-grid">
                    {selectedFolderFiles.map((file, tileIndex) => {
                      const libraryIndex = mediaLibrary.findIndex(
                        (item) => item.absolutePath === file.absolutePath
                      );
                      const artwork = mediaArtworkFromPath(file.relativePath);
                      return (
                        <button
                          key={file.absolutePath}
                          className={`media-tile media-masonry-v${(tileIndex % 3) + 1} ${
                            mediaQueueIndex === libraryIndex ? "media-tile-active" : ""
                          }`}
                          onClick={() => {
                            if (libraryIndex < 0) {
                              return;
                            }
                            playMediaAtIndex(libraryIndex);
                          }}
                        >
                          <div
                            className="media-cover"
                            style={
                              artwork
                                ? ({ backgroundImage: `url("${artwork}")` } as CSSProperties)
                                : undefined
                            }
                          >
                            {!artwork && (
                              <span className="media-cover-fallback">
                                {file.type === "audio" ? "♪" : "▶"}
                              </span>
                            )}
                          </div>
                          <span className="media-title">{mediaDisplayTitle(file.relativePath)}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </section>
      )}
      <MiniPlayer
        visible={Boolean(nowPlayingPath || youtubeNowPlaying)}
        layoutMode="inline"
        hiddenKeepAlive={playerPinned}
        artworkUrl={artworkUrl}
        currentMediaLabel={currentMediaLabel ?? null}
        mediaIsPlaying={mediaIsPlaying}
        mediaShuffle={mediaShuffle}
        repeatMode={repeatMode}
        onlineStreamingEnabled={onlineStreamingEnabled}
        nowPlayingSource={nowPlayingSource}
        youtubeNowPlaying={youtubeNowPlaying}
        youtubeEmbedUrl={youtubeEmbedUrl}
        youtubeDirectUrl={youtubeDirectUrl}
        youtubePlaybackMode={youtubePlaybackMode}
        nowPlayingIsAudio={nowPlayingIsAudio}
        nowPlayingPath={nowPlayingPath}
        audioRef={audioPlayerRef}
        videoRef={videoPlayerRef}
        youtubeDirectRef={youtubeDirectPlayerRef}
        toFileUrl={toFileUrl}
        handleMediaEnded={handleMediaEnded}
        ensureAudibleMedia={ensureAudibleMedia}
        onStop={stopMediaPlayback}
        onToggleShuffle={toggleMediaShuffle}
        onPrevious={playPreviousMedia}
        onTogglePlayPause={toggleMediaPlayPause}
        onNext={playNextMedia}
        onToggleRepeat={toggleRepeatMode}
        onToggleOnline={toggleOnlineStreaming}
        onDownloadCurrentStream={() => void downloadCurrentStream()}
        onPlaySuggestion={(item) =>
          playYoutubeResult({
            id: item.id,
            title: item.title,
            url: item.url,
            uploader: item.uploader,
            duration: null,
          })
        }
        onYoutubeDirectError={async () => {
          const embedUrl = youtubeNowPlaying ? toYouTubeEmbedUrl(youtubeNowPlaying.url) : null;
          if (embedUrl) {
            setYoutubePlaybackMode("embed");
            setYoutubeEmbedUrl(embedUrl);
            setYoutubeDirectUrl(null);
            setMediaIsPlaying(true);
            pushLog("direct stream failed. switched to embed mode.", "system");
            return;
          }
          setMediaIsPlaying(false);
          pushLog("youtube playback failed for this video (blocked/unavailable).", "error");
        }}
        onAudioError={() => {
          setMediaIsPlaying(false);
          pushLog("audio playback failed: unsupported file/source.", "error");
        }}
        onVideoError={() => {
          setMediaIsPlaying(false);
          pushLog("video playback failed: unsupported file/source.", "error");
        }}
        streamSuggestions={streamSuggestions}
        streamSuggestionsLoading={streamSuggestionsLoading}
        showSuggestions={onlineStreamingEnabled && navigator.onLine && !playerPinned}
        showMediaElements={true}
        isPinned={playerPinned}
        onPinToggle={() => void togglePlayerPin()}
      />
      <section className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <p key={toast.id} className={`toast-item tone-${toast.tone}`}>
            {toast.text}
          </p>
        ))}
      </section>
      {isBootLoading && (
        <section className="welcome-loading-overlay">
          <div className="welcome-loading-panel">
            <p className="welcome-loading-kicker">my-vi</p>
            <p className="welcome-loading-title">initializing runtime...</p>
            <p className="welcome-typed-line">
              {welcomeTypedText}
              <span className="welcome-cursor">_</span>
            </p>
          </div>
        </section>
      )}
    </main>
  );
}

export default App;
