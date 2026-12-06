const HOME_URL = "seifro://home";
const tabsEl = document.getElementById("tabs");
const viewport = document.getElementById("viewport");
const address = document.getElementById("address");
const toastEl = document.getElementById("toast");
let tabs = [], activeId = null, nextId = 1, toastTimer;
function notify(message) {
  toastEl.textContent = message; toastEl.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2400);
}
function normalizeUrl(value) {
  const text = value.trim(); if (!text) return null;
  if (/^(https?:\/\/|file:\/\/)/i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?([/?#].*)?$/i.test(text)) return "http://" + text;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/i.test(text) && !text.includes(" ")) return "https://" + text;
  return "https://www.google.com/search?q=" + encodeURIComponent(text);
}
function activeTab() { return tabs.find(tab => tab.id === activeId); }
function createTab(url = HOME_URL) {
  const id = nextId++, webview = document.createElement("webview");
  webview.className = "browser-view"; webview.setAttribute("partition", "persist:seifro");
  webview.setAttribute("allowpopups", "false"); webview.setAttribute("webpreferences", "contextIsolation=yes,nodeIntegration=no");
  webview.style.display = "none"; viewport.appendChild(webview);
  const tab = { id, url, title: "New tab", webview, isHome: url === HOME_URL }; tabs.push(tab);
  webview.addEventListener("page-title-updated", event => { tab.title = event.title || "Page"; renderTabs(); if (activeId === id) document.title = tab.title + " — SEIFRO"; });
  webview.addEventListener("did-navigate", (_e, nextUrl) => { tab.url = nextUrl; tab.isHome = false; if (activeId === id) address.value = nextUrl; });
  webview.addEventListener("did-navigate-in-page", (_e, nextUrl) => { tab.url = nextUrl; if (activeId === id) address.value = nextUrl; });
  webview.addEventListener("did-fail-load", (_e, code, description, _failedUrl, isMainFrame) => { if (isMainFrame && code !== -3) notify("Could not load page: " + description); });
  webview.addEventListener("new-window", event => { const safe = normalizeUrl(event.url); if (safe) createTab(safe); });
  switchTab(id); if (url !== HOME_URL) webview.src = url; return tab;
}
function renderTabs() {
  tabsEl.innerHTML = "";
  tabs.forEach(tab => {
    const button = document.createElement("button"); button.className = "tab" + (tab.id === activeId ? " active" : ""); button.type = "button";
    const title = document.createElement("span"); title.className = "tab-title"; title.textContent = tab.title;
    const close = document.createElement("span"); close.className = "tab-close"; close.textContent = "×"; close.title = "Close tab";
    close.addEventListener("click", event => { event.stopPropagation(); closeTab(tab.id); });
    button.append(title, close); button.addEventListener("click", () => switchTab(tab.id)); tabsEl.appendChild(button);
  });
}
function switchTab(id) {
  activeId = id; tabs.forEach(tab => { tab.webview.style.display = tab.id === id && !tab.isHome ? "flex" : "none"; });
  const tab = activeTab(); if (!tab) return;
  document.getElementById("start-page").style.display = tab.isHome ? "grid" : "none";
  address.value = tab.isHome ? "" : tab.url; renderTabs();
}
function closeTab(id) {
  const index = tabs.findIndex(tab => tab.id === id); if (index < 0) return;
  const [tab] = tabs.splice(index, 1); tab.webview.remove();
  if (!tabs.length) createTab(); else if (activeId === id) switchTab(tabs[Math.max(0, index - 1)].id);
  renderTabs();
}
function navigate(value) {
  const url = normalizeUrl(value), tab = activeTab(); if (!url || !tab) return;
  tab.isHome = false; tab.url = url; tab.title = "Loading…";
  document.getElementById("start-page").style.display = "none"; tab.webview.style.display = "flex";
  tab.webview.src = url; address.value = url; renderTabs();
}
document.getElementById("address-form").addEventListener("submit", event => { event.preventDefault(); navigate(address.value); });
document.getElementById("hero-search").addEventListener("submit", event => { event.preventDefault(); navigate(document.getElementById("hero-input").value); });
document.getElementById("new-tab").addEventListener("click", () => createTab());
document.getElementById("back").addEventListener("click", () => { const w = activeTab()?.webview; if (w?.canGoBack()) w.goBack(); });
document.getElementById("forward").addEventListener("click", () => { const w = activeTab()?.webview; if (w?.canGoForward()) w.goForward(); });
document.getElementById("reload").addEventListener("click", () => { const t = activeTab(); if (t && !t.isHome) t.webview.reload(); });
document.getElementById("home").addEventListener("click", () => { const t = activeTab(); if (!t) return; t.isHome = true; t.url = HOME_URL; t.title = "New tab"; t.webview.stop(); t.webview.style.display = "none"; document.getElementById("start-page").style.display = "grid"; address.value = ""; renderTabs(); });
document.getElementById("bookmark").addEventListener("click", () => {
  const t = activeTab(); if (!t || t.isHome) return notify("Open a website before bookmarking.");
  const list = JSON.parse(localStorage.getItem("seifro-bookmarks") || "[]");
  if (!list.some(item => item.url === t.url)) { list.push({ title: t.title, url: t.url }); localStorage.setItem("seifro-bookmarks", JSON.stringify(list)); notify("Bookmark saved."); }
  else notify("This page is already bookmarked.");
});
document.getElementById("quick-links").addEventListener("click", event => { const button = event.target.closest("button[data-url]"); if (button) navigate(button.dataset.url); });
document.querySelector(".app-grid").addEventListener("click", event => { const button = event.target.closest("button[data-url]"); if (button) navigate(button.dataset.url); });
const aiPanel = document.getElementById("ai-panel");
function openAI() { aiPanel.classList.add("open"); aiPanel.setAttribute("aria-hidden", "false"); document.getElementById("ai-input").focus(); }
function closeAI() { aiPanel.classList.remove("open"); aiPanel.setAttribute("aria-hidden", "true"); }
document.getElementById("ai-open").addEventListener("click", openAI);
document.getElementById("app-ai").addEventListener("click", openAI);
document.getElementById("ai-close").addEventListener("click", closeAI);
document.getElementById("menu-button").addEventListener("click", () => notify("More browser tools will be added in upcoming builds."));
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "t") { event.preventDefault(); createTab(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w") { event.preventDefault(); if (activeId !== null) closeTab(activeId); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") { event.preventDefault(); address.focus(); address.select(); }
  if (event.key === "Escape") closeAI();
});
createTab();