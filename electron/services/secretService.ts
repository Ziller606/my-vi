import type { AppSettings } from "./settingsService.js";

type KeytarModule = {
  getPassword: (service: string, account: string) => Promise<string | null>;
  setPassword: (service: string, account: string, password: string) => Promise<void>;
  deletePassword: (service: string, account: string) => Promise<boolean>;
};

const SECRET_SERVICE = "my-vi";
const SECRET_KEYS = {
  spotifyClientSecret: "spotifyClientSecret",
  spotifyAccessToken: "spotifyAccessToken",
  spotifyRefreshToken: "spotifyRefreshToken",
  youtubeAccessToken: "youtubeAccessToken",
  youtubeRefreshToken: "youtubeRefreshToken",
} as const;

let cachedKeytar: Promise<KeytarModule | null> | null = null;

async function getKeytar(): Promise<KeytarModule | null> {
  if (!cachedKeytar) {
    cachedKeytar = import("keytar")
      .then((module) => module.default as unknown as KeytarModule)
      .catch(() => null);
  }
  return cachedKeytar;
}

export async function hydrateSpotifySecrets(settings: AppSettings): Promise<AppSettings> {
  const keytar = await getKeytar();
  if (!keytar) {
    return settings;
  }
  const [clientSecret, accessToken, refreshToken, youtubeAccessToken, youtubeRefreshToken] =
    await Promise.all([
    keytar.getPassword(SECRET_SERVICE, SECRET_KEYS.spotifyClientSecret),
    keytar.getPassword(SECRET_SERVICE, SECRET_KEYS.spotifyAccessToken),
    keytar.getPassword(SECRET_SERVICE, SECRET_KEYS.spotifyRefreshToken),
      keytar.getPassword(SECRET_SERVICE, SECRET_KEYS.youtubeAccessToken),
      keytar.getPassword(SECRET_SERVICE, SECRET_KEYS.youtubeRefreshToken),
    ]);
  return {
    ...settings,
    spotifyClientSecret: clientSecret ?? settings.spotifyClientSecret,
    spotifyAccessToken: accessToken ?? settings.spotifyAccessToken,
    spotifyRefreshToken: refreshToken ?? settings.spotifyRefreshToken,
    youtubeAccessToken: youtubeAccessToken ?? settings.youtubeAccessToken,
    youtubeRefreshToken: youtubeRefreshToken ?? settings.youtubeRefreshToken,
  };
}

export async function persistSpotifySecrets(settings: AppSettings): Promise<AppSettings> {
  const keytar = await getKeytar();
  if (!keytar) {
    return settings;
  }
  const upsertOrDelete = async (account: string, value: string): Promise<void> => {
    const trimmed = value.trim();
    if (trimmed) {
      await keytar.setPassword(SECRET_SERVICE, account, trimmed);
      return;
    }
    await keytar.deletePassword(SECRET_SERVICE, account);
  };
  await Promise.all([
    upsertOrDelete(SECRET_KEYS.spotifyClientSecret, settings.spotifyClientSecret),
    upsertOrDelete(SECRET_KEYS.spotifyAccessToken, settings.spotifyAccessToken),
    upsertOrDelete(SECRET_KEYS.spotifyRefreshToken, settings.spotifyRefreshToken),
    upsertOrDelete(SECRET_KEYS.youtubeAccessToken, settings.youtubeAccessToken),
    upsertOrDelete(SECRET_KEYS.youtubeRefreshToken, settings.youtubeRefreshToken),
  ]);
  return {
    ...settings,
    spotifyClientSecret: "",
    spotifyAccessToken: "",
    spotifyRefreshToken: "",
    youtubeAccessToken: "",
    youtubeRefreshToken: "",
  };
}
