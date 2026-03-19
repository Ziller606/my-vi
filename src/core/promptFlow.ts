export type PromptContext = {
  command:
    | "download"
    | "stream"
    | "search"
    | "media"
    | "spotifydownload"
    | "spotifysearch"
    | "spotifyplaylist"
    | "spotifyfetch"
    | "fastdown"
    | "settings"
    | "color"
    | "autotag"
    | "queue"
    | "watchmode"
    | "dedupe"
    | "history"
    | "logs"
    | "pausedown"
    | "resumedown"
    | "stopdown"
    | "redodown";
  step:
    | "url"
    | "searchQuery"
    | "mediaSelect"
    | "playlistMode"
    | "confirm"
    | "media"
    | "format"
    | "quality"
    | "settingsKey"
    | "settingsValue"
    | "colorValue"
    | "controlItem"
    | "redoQuality"
    | "queueAction"
    | "queueFrom"
    | "queueTo"
    | "queueSelect"
    | "historyKind"
    | "logsLevel"
    | "dedupeMode"
    | "toggleValue"
    | "watchSource"
    | "spotifyQuery"
    | "spotifyMode"
    | "spotifyCount"
    | "spotifyStart";
  data: Record<string, string>;
};

export function createPrompt(
  command: PromptContext["command"],
  step: PromptContext["step"]
): PromptContext {
  return { command, step, data: {} };
}

export function withPromptData(
  ctx: PromptContext,
  key: string,
  value: string
): PromptContext {
  return {
    ...ctx,
    data: {
      ...ctx.data,
      [key]: value,
    },
  };
}
