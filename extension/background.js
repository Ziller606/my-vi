const VI_API = "http://localhost:43822";

// File extensions that should be intercepted and sent to VI
const GRAB_EXTENSIONS = new Set([
  ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar", ".zst",
  ".exe", ".msi", ".deb", ".rpm", ".appimage", ".dmg", ".pkg", ".apk",
  ".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv", ".wmv",
  ".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".iso", ".img",
]);

async function sendToVI(command) {
  try {
    const response = await fetch(`${VI_API}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function getExtension(url) {
  try {
    const pathname = new URL(url).pathname;
    const lastSegment = pathname.split("/").pop() ?? "";
    const dot = lastSegment.lastIndexOf(".");
    if (dot < 0) return "";
    return lastSegment.slice(dot).toLowerCase().split("?")[0];
  } catch {
    return "";
  }
}

function getFilename(url, suggestedFilename) {
  if (suggestedFilename) return suggestedFilename;
  try {
    const pathname = new URL(url).pathname;
    return decodeURIComponent(pathname.split("/").pop() ?? "file");
  } catch {
    return "file";
  }
}

// Intercept browser downloads
chrome.downloads.onCreated.addListener(async (downloadItem) => {
  const url = downloadItem.url;
  if (!url.startsWith("http://") && !url.startsWith("https://")) return;

  const ext = getExtension(url);
  if (!GRAB_EXTENSIONS.has(ext)) return;

  // Cancel the browser download
  chrome.downloads.cancel(downloadItem.id, () => {
    chrome.downloads.erase({ id: downloadItem.id });
  });

  const filename = getFilename(url, downloadItem.filename?.split("/").pop() ?? "");

  // Store the pending download
  await chrome.storage.session.set({
    [`pending-${downloadItem.id}`]: { url, filename },
  });

  // Show notification asking user
  chrome.notifications.create(`vi-grab-${downloadItem.id}`, {
    type: "basic",
    iconUrl: "icons/icon48.png",
    title: "VI Downloader",
    message: `Download "${filename}" with VI at full speed?`,
    buttons: [{ title: "Send to VI" }, { title: "Ignore" }],
    requireInteraction: true,
  });
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (!notificationId.startsWith("vi-grab-")) return;
  const downloadId = parseInt(notificationId.replace("vi-grab-", ""), 10);
  const key = `pending-${downloadId}`;
  const stored = await chrome.storage.session.get(key);
  const pending = stored[key];
  if (pending && buttonIndex === 0) {
    const sent = await sendToVI(`grab ${pending.url}`);
    if (!sent) {
      chrome.notifications.create("vi-offline", {
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "VI Downloader",
        message: "VI is not running. Start VI and enable the Companion API in settings.",
      });
    }
  }
  await chrome.storage.session.remove(key);
  chrome.notifications.clear(notificationId);
});

// Receive video stream detections from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "vi:videoDetected" || !message.url) {
    sendResponse({ ok: false });
    return;
  }
  const tabId = sender.tab?.id;
  if (tabId != null) {
    chrome.action.setBadgeText({ text: "▶", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#4cff88", tabId });
    void chrome.storage.session.set({
      [`stream-${tabId}`]: { url: message.url, title: message.title, tabId },
    });
  }
  sendResponse({ ok: true });
});

// Clear badge when tab navigates away
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    chrome.action.setBadgeText({ text: "", tabId });
    void chrome.storage.session.remove(`stream-${tabId}`);
  }
});
