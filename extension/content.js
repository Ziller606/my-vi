// Detect HLS/DASH/video streams on the page and notify background
const detectedUrls = new Set();

function notifyStream(streamUrl) {
  const pageUrl = location.href;
  if (detectedUrls.has(pageUrl)) return;
  detectedUrls.add(pageUrl);
  chrome.runtime.sendMessage({
    type: "vi:videoDetected",
    url: pageUrl,
    title: document.title,
    streamUrl,
  }).catch(() => {});
}

function isVideoStream(url) {
  if (!url || typeof url !== "string") return false;
  const lower = url.toLowerCase();
  return (
    lower.includes(".m3u8") ||
    lower.includes(".mpd") ||
    (lower.includes("googlevideo.com") && lower.includes("videoplayback")) ||
    lower.includes("manifest.mpd") ||
    lower.includes("/hls/") ||
    lower.includes("/dash/")
  );
}

// Hook XMLHttpRequest
const originalOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method, url, ...args) {
  if (isVideoStream(String(url))) notifyStream(String(url));
  return originalOpen.call(this, method, url, ...args);
};

// Hook fetch
const originalFetch = window.fetch;
window.fetch = function (input, init) {
  const url =
    typeof input === "string"
      ? input
      : input instanceof Request
        ? input.url
        : String(input);
  if (isVideoStream(url)) notifyStream(url);
  return originalFetch.call(this, input, init);
};
