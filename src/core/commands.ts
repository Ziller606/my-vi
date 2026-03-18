export type CommandName =
  | "help"
  | "stream"
  | "download"
  | "settings"
  | "color"
  | "fastdown"
  | "list"
  | "pausedown"
  | "resumedown"
  | "stopdown"
  | "redodown"
  | "clear";

export type CommandSpec = {
  name: CommandName;
  description: string;
};

export const commandSpecs: CommandSpec[] = [
  { name: "help", description: "Show all commands and usage." },
  { name: "stream", description: "Paste YouTube URL, inspect it, then download." },
  { name: "download", description: "Interactive YouTube download flow." },
  { name: "settings", description: "Change output folder and default options." },
  { name: "color", description: "Switch terminal color theme." },
  { name: "fastdown", description: "Download quickly using saved defaults." },
  { name: "list", description: "List downloads with item numbers." },
  { name: "pausedown", description: "Pause a running download by item number." },
  { name: "resumedown", description: "Resume a paused download by item number." },
  { name: "stopdown", description: "Stop a download by item number." },
  { name: "redodown", description: "Re-download an item by number at chosen quality." },
  { name: "clear", description: "Clear terminal output log." },
];

const commandSet = new Set(commandSpecs.map((cmd) => cmd.name));

export function parseCommand(input: string): CommandName | null {
  const normalized = input.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return commandSet.has(normalized as CommandName)
    ? (normalized as CommandName)
    : null;
}
