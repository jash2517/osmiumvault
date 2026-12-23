const field = id => document.getElementById(id);
const status = message => { field("status").textContent = message; };
const { settings } = await chrome.storage.session.get("settings");
if (settings) {
  for (const key of ["url", "key", "collection"]) field(key).value = settings[key] ?? "";
}

field("selection").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
    const host = new URL(tab.url).hostname;
    if (!["chatgpt.com","chat.openai.com","claude.ai","gemini.google.com"].includes(host)) {
      status("Select text on ChatGPT, Claude, or Gemini, or paste text here.");
      return;
    }
    const [selection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: () => window.getSelection()?.toString().trim()
    });
    if (!selection.result) { status("Select the text you want to save."); return; }
    field("content").value = selection.result.slice(0,24000);
    status("Review the selection, then save it.");
  } catch {
    status("Could not read the selection. You can paste it into Memory.");
  }
});

field("capture").addEventListener("submit", async event => {
  event.preventDefault();
  const button = field("save");
  button.disabled = true;
  try {
    const url = new URL(field("url").value);
    const local = url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password) {
      status("Use an HTTPS backend URL or a local test URL.");
      return;
    }
    const granted = await chrome.permissions.request({ origins: [url.protocol + "//" + url.hostname + "/*"] });
    if (!granted) { status("Backend access was declined."); return; }
    const key = field("key").value.trim();
    const collection = field("collection").value.trim();
    await chrome.storage.session.set({ settings: { url: url.origin,key,collection } });
    const response = await fetch(new URL("/v1/quick-capture",url),{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{ "Authorization":"Bearer " + key,"Content-Type":"application/json" },
      body:JSON.stringify({ collectionId:collection,content:field("content").value })
    });
    if (!response.ok) { status("Save failed (HTTP " + response.status + ")."); return; }
    field("content").value = "";
    status("Memory saved.");
  } catch {
    status("Could not reach the backend.");
  } finally {
    button.disabled = false;
  }
});
