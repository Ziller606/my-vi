import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkYtDlpExists,
  getVideoInfo,
  startDownload,
  type DownloadOptions,
  type ManagedDownload,
} from "./services/downloadService.js";
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./services/settingsService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const isDev = !app.isPackaged;
const settingsFile = join(app.getPath("userData"), "yt-cli-settings.json");
const downloads = new Map<string, ManagedDownload>();

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 760,
    backgroundColor: "#050505",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(resolve(__dirname, "../dist/index.html"));
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("env:requirements", () => ({
  ytDlpInstalled: checkYtDlpExists(),
}));

ipcMain.handle("settings:load", () => {
  return loadSettings(settingsFile, app.getPath("downloads"));
});

ipcMain.handle("settings:save", (_evt, settings: AppSettings) => {
  saveSettings(settingsFile, settings);
  return settings;
});

ipcMain.handle("system:pickFolder", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  return result.filePaths[0];
});

ipcMain.handle("system:listDir", (_evt, targetPath: string) => {
  try {
    const entries = readdirSync(targetPath, { withFileTypes: true })
      .slice(0, 80)
      .map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
      }));
    return { ok: true, entries };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Failed to read folder.",
    };
  }
});

ipcMain.handle("system:openPath", (_evt, targetPath: string) => {
  shell.openPath(targetPath);
});

ipcMain.handle("download:getInfo", async (_evt, url: string) => {
  return getVideoInfo(url);
});

ipcMain.handle("download:start", (_evt, options: DownloadOptions) => {
  const managed = startDownload(options, {
    onProgress: (progress) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:progress", progress);
      });
    },
    onComplete: (payload) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:complete", payload);
      });
      downloads.delete(payload.requestId);
    },
    onPaused: (requestId) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:paused", { requestId });
      });
    },
    onResumed: (requestId) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:resumed", { requestId });
      });
    },
    onStopped: (requestId) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:stopped", { requestId });
      });
      downloads.delete(requestId);
    },
    onError: (requestId, message) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("download:error", { requestId, message });
      });
      downloads.delete(requestId);
    },
  });
  downloads.set(options.requestId, managed);
  return { started: true };
});

ipcMain.handle("download:cancel", (_evt, requestId: string) => {
  const managed = downloads.get(requestId);
  if (managed) {
    managed.stop();
    downloads.delete(requestId);
    return { cancelled: true };
  }
  return { cancelled: false };
});

ipcMain.handle("download:pause", (_evt, requestId: string) => {
  const managed = downloads.get(requestId);
  if (!managed) {
    return { paused: false };
  }
  return { paused: managed.pause() };
});

ipcMain.handle("download:resume", (_evt, requestId: string) => {
  const managed = downloads.get(requestId);
  if (!managed) {
    return { resumed: false };
  }
  return { resumed: managed.resume() };
});

ipcMain.handle("download:stop", (_evt, requestId: string) => {
  const managed = downloads.get(requestId);
  if (!managed) {
    return { stopped: false };
  }
  const stopped = managed.stop();
  if (stopped) {
    downloads.delete(requestId);
  }
  return { stopped };
});
