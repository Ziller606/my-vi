const VI_API = "http://localhost:43822";

async function sendToVI(command) {
  const response = await fetch(`${VI_API}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command }),
  });
  return response.ok;
}

async function checkVI() {
  try {
    const r = await fetch(`${VI_API}/health`, { signal: AbortSignal.timeout(2000) });
    const data = await r.json();
    const el = document.getElementById("vi-status");
    el.textContent = `VI connected — port ${data.port}${data.aria2cInstalled ? " · aria2c ✓" : " · aria2c not found"}`;
    el.className = "status ok";
    return true;
  } catch {
    const el = document.getElementById("vi-status");
    el.textContent = "VI not running (enable Companion API in settings)";
    el.className = "status err";
    document.getElementById("dl-stream").disabled = true;
    document.getElementById("dl-page").disabled = true;
    return false;
  }
}

(async () => {
  await checkVI();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id != null) {
    const stored = await chrome.storage.session.get(`stream-${tab.id}`);
    const stream = stored[`stream-${tab.id}`];
    if (stream?.url) {
      document.getElementById("stream-section").style.display = "block";
      document.getElementById("stream-title").textContent = stream.title || stream.url;
    }
  }

  document.getElementById("dl-stream").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const stored = await chrome.storage.session.get(`stream-${tab.id}`);
    const stream = stored[`stream-${tab.id}`];
    if (stream?.url) await sendToVI(`grab ${stream.url}`);
    window.close();
  });

  document.getElementById("dl-page").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) await sendToVI(`grab ${tab.url}`);
    window.close();
  });
})();
