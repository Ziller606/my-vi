export type CommandName =
  | "help"
  | "stream"
  | "search"
  | "media"
  | "spotifydownload"
  | "youtubelogin"
  | "podcasts"
  | "spotifylogin"
  | "spotifysearch"
  | "spotifyplaylist"
  | "spotifyliked"
  | "spotifyfetch"
  | "download"
  | "settings"
  | "color"
  | "autotag"
  | "queue"
  | "watchmode"
  | "dedupe"
  | "history"
  | "logs"
  | "lyricscache"
  | "fastdown"
  | "list"
  | "pausedown"
  | "resumedown"
  | "stopdown"
  | "redodown"
  | "backgroundfxnext"
  | "clear"
  | "grab";

export type CommandSpec = {
  name: CommandName;
  description: string;
};

export const commandSpecs: CommandSpec[] = [
  { name: "help", description: "Show all commands and usage." },
  { name: "stream", description: "Paste YouTube URL, inspect it, then download." },
  { name: "search", description: "Search YouTube by song/artist and select results." },
  {
    name: "media",
    description: "Browse/play media (`media open|close|now|stop` also supported).",
  },
  { name: "spotifydownload", description: "Download currently playing Spotify track via search." },
  { name: "youtubelogin", description: "Authorize YouTube account for recommendation boost." },
  { name: "podcasts", description: "Open podcasts section in media and refresh suggestions." },
  { name: "spotifylogin", description: "Authorize Spotify account for profile playlist fetch." },
  { name: "spotifysearch", description: "Search Spotify playlists and pick one to fetch." },
  { name: "spotifyplaylist", description: "Fetch Spotify playlist tracks and queue downloads." },
  { name: "spotifyliked", description: "Load your Spotify Liked Songs, then queue downloads." },
  { name: "spotifyfetch", description: "Fetch playlists from your Spotify profile." },
  { name: "download", description: "Interactive YouTube download flow." },
  { name: "settings", description: "Change output folder and default options." },
  { name: "color", description: "Switch terminal color theme. Options: green cyan amber white blue rose purple orange" },
  { name: "autotag", description: "Toggle automatic audio metadata tagging." },
  { name: "queue", description: "Inspect and manage pending queue items." },
  { name: "watchmode", description: "Open player for a selected downloaded item." },
  { name: "dedupe", description: "Set dedupe mode and duplicate behavior." },
  { name: "history", description: "Show persistent command/download history." },
  { name: "logs", description: "Show persistent runtime log entries." },
  { name: "lyricscache", description: "Show or clear cached lyrics entries." },
  { name: "fastdown", description: "Download quickly using saved defaults." },
  { name: "list", description: "List downloads with item numbers." },
  { name: "pausedown", description: "Pause a running download by item number." },
  { name: "resumedown", description: "Resume a paused download by item number." },
  { name: "stopdown", description: "Stop a download by item number." },
  { name: "redodown", description: "Re-download an item by number at chosen quality." },
  { name: "backgroundfxnext", description: "Rotate to the next random background design." },
  { name: "clear", description: "Clear terminal output log." },
  { name: "grab", description: "Grab any HTTP/HTTPS file at full speed with aria2c." },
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
