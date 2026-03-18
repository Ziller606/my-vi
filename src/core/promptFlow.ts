export type PromptContext = {
  command:
    | "download"
    | "stream"
    | "fastdown"
    | "settings"
    | "color"
    | "pausedown"
    | "resumedown"
    | "stopdown"
    | "redodown";
  step:
    | "url"
    | "playlistMode"
    | "confirm"
    | "media"
    | "format"
    | "quality"
    | "settingsKey"
    | "settingsValue"
    | "colorValue"
    | "controlItem"
    | "redoQuality";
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
