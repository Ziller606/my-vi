export async function loadSettings(): Promise<AppSettings> {
  return window.ytCliApi.loadSettings();
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  return window.ytCliApi.saveSettings(settings);
}
