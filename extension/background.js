/**
 * Omarchrome - Manifest V3 Service Worker
 * Handles global Chrome commands, window-title edge signaling for Hyprland
 * boundary crossing, tab group workspaces, window tear-off/merge, and
 * palette data aggregation.
 */

const EDGE_LEFT_MARKER = "[omarchrome:edge-left]";
const EDGE_RIGHT_MARKER = "[omarchrome:edge-right]";
const EDGE_MARKER_DURATION_MS = 150;
const TAB_GROUP_ID_NONE = chrome.tabGroups ? chrome.tabGroups.TAB_GROUP_ID_NONE : -1;
const NATIVE_HOST_NAME = "com.omarchrome.host";
const NATIVE_RECONNECT_BASE_MS = 1000;
const NATIVE_RECONNECT_MAX_MS = 30000;
const MAX_MRU_PER_WINDOW = 20;
const SESSIONS_STORAGE_KEY = "omarchrome_sessions";
const AUTO_GROUP_STORAGE_KEY = "omarchrome_auto_group_enabled";
const FOCUS_MODE_STORAGE_KEY = "omarchrome_focus_mode_enabled";
const AUTO_SNAPSHOTS_STORAGE_KEY = "omarchrome_auto_snapshots";
const READING_STASH_STORAGE_KEY = "omarchrome_reading_stash";
const STALE_SLEEP_STORAGE_KEY = "omarchrome_stale_sleep_enabled";
const EXT_PROFILES_STORAGE_KEY = "omarchrome_extension_profiles";
const ACTION_FRECENCY_STORAGE_KEY = "omarchrome_action_frecency";
const OTHER_GROUP_TITLE = "Other";
const AUTO_GROUP_DEBOUNCE_MS = 250;
const AUTO_SNAPSHOT_DEBOUNCE_MS = 15000;
const MAX_AUTO_SNAPSHOTS = 10;
const MAX_SNAPSHOT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SNAPSHOT_AGE_SEC = 7 * 24 * 60 * 60;
const PINNED_CLOSE_CONFIRM_MS = 2000;
const STALE_TAB_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const ALARM_AUTO_SNAPSHOT = "omarchrome-auto-snapshot";
const ALARM_STALE_SLEEP = "omarchrome-stale-sleep";

const VALID_TAB_GROUP_COLORS = [
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
];

const BUILTIN_CATEGORY_RULES = [
  {
    name: "Dev",
    color: "blue",
    patterns: [
      "github.com",
      "*.github.io",
      "gitlab.com",
      "stackoverflow.com",
      "npmjs.com",
      "vercel.com",
      "cloudflare.com",
      "localhost",
      "127.0.0.1",
      "crates.io",
      "pypi.org",
      "hub.docker.com",
    ],
  },
  {
    name: "AI",
    color: "purple",
    patterns: [
      "chatgpt.com",
      "chat.openai.com",
      "claude.ai",
      "gemini.google.com",
      "aistudio.google.com",
      "deepseek.com",
      "*.deepseek.com",
      "perplexity.ai",
      "poe.com",
      "huggingface.co",
    ],
  },
  {
    name: "Docs",
    color: "green",
    patterns: [
      "developer.mozilla.org",
      "docs.google.com",
      "notion.so",
      "*.notion.site",
      "*.feishu.cn",
      "yuque.com",
      "wikipedia.org",
      "*.wikipedia.org",
      "*.readthedocs.io",
      "wiki.archlinux.org",
      "wiki.hypr.land",
      "omarchy.org",
    ],
  },
  {
    name: "Video",
    color: "red",
    patterns: [
      "youtube.com",
      "youtu.be",
      "bilibili.com",
      "*.bilibili.com",
      "twitch.tv",
      "netflix.com",
      "vimeo.com",
    ],
  },
  {
    name: "Social",
    color: "pink",
    patterns: [
      "x.com",
      "twitter.com",
      "reddit.com",
      "*.reddit.com",
      "v2ex.com",
      "zhihu.com",
      "*.zhihu.com",
      "xiaohongshu.com",
      "news.ycombinator.com",
      "threads.net",
      "bsky.app",
    ],
  },
  {
    name: "Mail",
    color: "cyan",
    patterns: [
      "mail.google.com",
      "outlook.live.com",
      "outlook.office.com",
      "mail.proton.me",
      "mail.qq.com",
      "mail.163.com",
    ],
  },
  {
    name: "Design",
    color: "yellow",
    patterns: ["figma.com", "dribbble.com", "behance.net", "canva.com", "excalidraw.com"],
  },
  {
    name: "Shopping",
    color: "orange",
    patterns: [
      "amazon.com",
      "*.amazon.com",
      "taobao.com",
      "*.taobao.com",
      "tmall.com",
      "*.tmall.com",
      "jd.com",
      "*.jd.com",
    ],
  },
];

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "spm",
  "spm_id_from",
  "vd_source",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "ref_src",
  "ref_url",
  "si",
  "oly_anon_id",
  "oly_enc_id",
  "vero_id",
  "hsctatracking",
]);

// Per-window MRU tab stack (index 0 is the current active tab, index 1 is the previous active tab)
const windowMruMap = new Map();
let nativePort = null;
let nativeReconnectTimer = null;
let nativeReconnectDelayMs = NATIVE_RECONNECT_BASE_MS;
let cachedTheme = null;
let standalonePopupWindowId = null;
let nativeReqSeq = 0;
const pendingNativeRequests = new Map();
let autoGroupEnabled = true;
let autoGroupStateLoaded = false;
let focusModeEnabled = false;
let focusModeStateLoaded = false;
let staleSleepEnabled = true;
let staleSleepStateLoaded = false;
let cachedCustomTabGroupRules = [];
let lastPinnedCloseAttempt = { tabId: null, ts: 0 };
let autoSnapshotTimer = null;
const tabLastAccessedMap = new Map();
const detachedTabIds = new Set();
const openerChildTabIds = new Set();
const dissolvingTabIds = new Set();
const programmaticGroupingTabIds = new Set();
const autoManagedGroups = new Map();
const autoGroupTimers = new Map();
const reconcilingWindows = new Set();

function stripTrackingParams(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const keysToDelete = [];
    for (const [key] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl || "";
  }
}

function escapeMarkdownText(text) {
  return String(text || "Untitled").replace(/[[\]\\]/g, "\\$&");
}

function formatMarkdownLink(title, rawUrl) {
  const cleaned = stripTrackingParams(rawUrl);
  return `[${escapeMarkdownText(title || cleaned)}](${cleaned})`;
}

function normalizeUrlForDedup(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    const normalized = stripTrackingParams(parsed.toString());
    return normalized.replace(/\/$/, "");
  } catch {
    return rawUrl || "";
  }
}

function extractDomain(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (!/^https?:$/i.test(parsed.protocol)) return "";
    return parsed.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function recordTabActivation(windowId, tabId) {
  if (windowId === undefined || tabId === undefined) return;
  const existing = windowMruMap.get(windowId) || [];
  const next = [tabId, ...existing.filter((id) => id !== tabId)].slice(0, MAX_MRU_PER_WINDOW);
  windowMruMap.set(windowId, next);
}

function removeTabFromMru(tabId, windowId) {
  if (windowId !== undefined && windowMruMap.has(windowId)) {
    const filtered = windowMruMap.get(windowId).filter((id) => id !== tabId);
    if (filtered.length) {
      windowMruMap.set(windowId, filtered);
    } else {
      windowMruMap.delete(windowId);
    }
    return;
  }
  for (const [winId, list] of windowMruMap.entries()) {
    const filtered = list.filter((id) => id !== tabId);
    if (filtered.length) {
      windowMruMap.set(winId, filtered);
    } else {
      windowMruMap.delete(winId);
    }
  }
}

/**
 * Check whether a URL allows script injection via chrome.scripting.
 * @param {string | undefined} url
 * @returns {boolean}
 */
function isInjectableUrl(url) {
  if (!url) return false;
  return /^(https?|file):\/\//i.test(url);
}

/**
 * Temporarily append an edge marker to the active tab's document.title so
 * Hyprland's omarchrome-dispatch.sh can detect boundary crossing via hyprctl.
 * Automatically restores the original title after EDGE_MARKER_DURATION_MS.
 *
 * @param {number} tabId
 * @param {string} marker
 */
async function signalWindowEdge(tabId, marker) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [marker, EDGE_LEFT_MARKER, EDGE_RIGHT_MARKER, EDGE_MARKER_DURATION_MS],
      func: (activeMarker, leftMarker, rightMarker, durationMs) => {
        const stripMarkers = (title) =>
          title
            .replace(` ${leftMarker}`, "")
            .replace(` ${rightMarker}`, "")
            .replace(leftMarker, "")
            .replace(rightMarker, "");

        if (window.__omarchromeEdgeTimer) {
          clearTimeout(window.__omarchromeEdgeTimer);
          window.__omarchromeEdgeTimer = null;
        }

        const baseTitle =
          typeof window.__omarchromeBaseTitle === "string"
            ? window.__omarchromeBaseTitle
            : stripMarkers(document.title);

        window.__omarchromeBaseTitle = baseTitle;
        document.title = baseTitle ? `${baseTitle} ${activeMarker}` : activeMarker;

        window.__omarchromeEdgeTimer = setTimeout(() => {
          document.title = stripMarkers(window.__omarchromeBaseTitle ?? document.title);
          window.__omarchromeBaseTitle = null;
          window.__omarchromeEdgeTimer = null;
        }, durationMs);
      },
    });
  } catch {
    // Restricted internal pages (chrome://, edge://, Web Store) cannot be scripted.
  }
}

/**
 * Query tabs in the last focused browser window, with a safe fallback to
 * currentWindow when lastFocusedWindow returns empty.
 * @param {chrome.tabs.QueryInfo} [extraQuery]
 * @returns {Promise<chrome.tabs.Tab[]>}
 */
async function queryFocusedWindowTabs(extraQuery = {}) {
  const tabs = await chrome.tabs.query({ ...extraQuery, lastFocusedWindow: true });
  if (tabs && tabs.length) return tabs;
  return chrome.tabs.query({ ...extraQuery, currentWindow: true });
}

/**
 * Retrieve the currently active tab in the last focused window.
 * @returns {Promise<chrome.tabs.Tab | null>}
 */
async function getActiveTab() {
  const [tab] = await queryFocusedWindowTabs({ active: true });
  return tab || null;
}

/**
 * Smart Close: close the active tab when multiple tabs exist, or close the
 * entire browser window when only a single tab remains.
 */
async function handleSmartClose() {
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No active tab found" };

  const activeTab = tabs.find((t) => t.active) || tabs[0];
  if (activeTab.pinned) {
    const now = Date.now();
    if (
      lastPinnedCloseAttempt.tabId !== activeTab.id ||
      now - lastPinnedCloseAttempt.ts > PINNED_CLOSE_CONFIRM_MS
    ) {
      lastPinnedCloseAttempt = { tabId: activeTab.id, ts: now };
      sendMessageToActiveContent({
        type: "OMARCHROME_SHOW_TOAST",
        message: "Pinned tab protected — press Super+W again within 2s to close",
      }).catch(() => {});
      return {
        ok: true,
        protected: true,
        message: "Pinned tab protected — press Super+W again within 2s to close",
      };
    }
    lastPinnedCloseAttempt = { tabId: null, ts: 0 };
  }

  if (tabs.length > 1) {
    await chrome.tabs.remove(activeTab.id);
    return { ok: true, message: "Closed active tab" };
  }
  await chrome.windows.remove(activeTab.windowId);
  return { ok: true, message: "Closed browser window" };
}

/**
 * Switch to the previous or next tab in the last focused window.
 * When already at the leftmost or rightmost tab, returns edge state and
 * optionally signals Hyprland via title marker (for legacy command path).
 *
 * @param {"prev" | "next"} direction
 * @param {{ signalEdge?: boolean }} [options]
 */
async function handleTabSwitch(direction, options = {}) {
  const { signalEdge = true } = options;
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, edge: null, message: "No active tab found" };

  tabs.sort((a, b) => a.index - b.index);
  const activePos = tabs.findIndex((t) => t.active);
  if (activePos === -1) return { ok: false, edge: null, message: "No active tab found" };

  const activeTab = tabs[activePos];

  if (direction === "prev") {
    if (activePos === 0) {
      if (signalEdge) {
        await signalWindowEdge(activeTab.id, EDGE_LEFT_MARKER);
      }
      return { ok: true, edge: "left", message: "At leftmost tab" };
    }
    const target = tabs[activePos - 1];
    await activateTab(target);
    return { ok: true, edge: null, message: "Switched to previous tab" };
  }

  if (activePos === tabs.length - 1) {
    if (signalEdge) {
      await signalWindowEdge(activeTab.id, EDGE_RIGHT_MARKER);
    }
    return { ok: true, edge: "right", message: "At rightmost tab" };
  }
  const target = tabs[activePos + 1];
  await activateTab(target);
  return { ok: true, edge: null, message: "Switched to next tab" };
}

/**
 * Activate a tab and expand its tab group if collapsed.
 * @param {chrome.tabs.Tab} tab
 */
async function activateTab(tab) {
  if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
    try {
      await chrome.tabGroups.update(tab.groupId, { collapsed: false });
    } catch {
      // Ignore if group was removed concurrently.
    }
  }
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
}

/**
 * Send a message to the active tab's content script, injecting content.js on
 * demand if the tab was opened prior to extension load.
 */
async function sendMessageToActiveContent(payload) {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }
  if (!isInjectableUrl(activeTab.url)) {
    return { ok: false, message: "Page does not allow content script injection" };
  }

  try {
    const res = await chrome.tabs.sendMessage(activeTab.id, payload);
    return res && typeof res.ok === "boolean" ? res : { ok: true };
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"],
      });
      const res = await chrome.tabs.sendMessage(activeTab.id, payload);
      return res && typeof res.ok === "boolean" ? res : { ok: true };
    } catch {
      return { ok: false, message: "Unable to communicate with active tab" };
    }
  }
}

/**
 * Open or close the standalone popup palette/cheatsheet window used as fallback
 * when the active tab is a restricted chrome:// or extension page.
 * @param {"palette" | "cheatsheet"} mode
 * @param {string} [orientation]
 */
async function toggleStandalonePopup(mode = "palette", orientation = "auto") {
  if (standalonePopupWindowId !== null) {
    const existingId = standalonePopupWindowId;
    standalonePopupWindowId = null;
    try {
      await chrome.windows.remove(existingId);
      return { ok: true, message: "Closed standalone popup" };
    } catch {
      // Window was already closed; proceed to create a new one.
    }
  }

  const params = new URLSearchParams({ mode });
  if (orientation) {
    params.set("orientation", orientation);
  }
  const popupUrl = chrome.runtime.getURL(`palette.html?${params.toString()}`);
  const win = await chrome.windows.create({
    url: popupUrl,
    type: "popup",
    width: 680,
    height: 540,
    focused: true,
  });
  standalonePopupWindowId = win && win.id !== undefined ? win.id : null;
  return { ok: true, message: `Opened standalone ${mode} popup` };
}

/**
 * Toggle the Shadow DOM command palette on the active tab, or open the
 * standalone popup window when the active tab is non-injectable.
 * @param {{ theme?: Record<string, unknown> }} [options]
 */
async function handleTogglePalette(options = {}) {
  if (options.theme && typeof options.theme === "object") {
    cachedTheme = options.theme;
  } else if (!cachedTheme) {
    await requestThemeFromHost();
  }

  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined || !isInjectableUrl(activeTab.url)) {
    return toggleStandalonePopup("palette");
  }

  const res = await sendMessageToActiveContent({
    type: "OMARCHROME_TOGGLE_PALETTE",
    theme: cachedTheme,
  });
  if (res && res.ok) return res;

  return toggleStandalonePopup("palette");
}

/**
 * Toggle the Shortcuts Cheatsheet on the active tab, or open the standalone
 * popup window when the active tab is non-injectable.
 * @param {{ orientation?: string, theme?: Record<string, unknown> }} [options]
 */
async function handleToggleCheatsheet(options = {}) {
  if (options.theme && typeof options.theme === "object") {
    cachedTheme = options.theme;
  } else if (!cachedTheme) {
    await requestThemeFromHost();
  }

  const orientation = typeof options.orientation === "string" ? options.orientation : "auto";
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined || !isInjectableUrl(activeTab.url)) {
    return toggleStandalonePopup("cheatsheet", orientation);
  }

  const res = await sendMessageToActiveContent({
    type: "OMARCHROME_TOGGLE_CHEATSHEET",
    orientation,
    theme: cachedTheme,
  });
  if (res && res.ok) return res;

  return toggleStandalonePopup("cheatsheet", orientation);
}

/**
 * Switch to the most recently used (previous active) tab in the current window.
 */
async function switchToMruTab() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const tabById = new Map(tabs.map((t) => [t.id, t]));
  const currentMru = (windowMruMap.get(activeTab.windowId) || []).filter((id) => tabById.has(id));
  if (!currentMru.includes(activeTab.id)) {
    currentMru.unshift(activeTab.id);
  }
  windowMruMap.set(activeTab.windowId, currentMru);

  const targetId = currentMru.find((id) => id !== activeTab.id);
  if (targetId === undefined) {
    return { ok: false, message: "No previous active tab in this window" };
  }

  await activateTab(tabById.get(targetId));
  return { ok: true, message: "Switched to previous active tab" };
}

/**
 * Move the active tab one slot earlier or later within its pinned/unpinned zone.
 * @param {"prev" | "next"} direction
 */
async function moveActiveTab(direction) {
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No active tab found" };

  tabs.sort((a, b) => a.index - b.index);
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const isPinned = Boolean(activeTab.pinned);
  const zoneTabs = tabs.filter((t) => Boolean(t.pinned) === isPinned);
  const pos = zoneTabs.findIndex((t) => t.id === activeTab.id);
  if (pos === -1) return { ok: false, message: "No active tab found" };

  if (direction === "prev") {
    if (pos === 0) return { ok: true, message: "Tab already at edge" };
    await chrome.tabs.move(activeTab.id, { index: zoneTabs[pos - 1].index });
    return { ok: true, message: "Moved tab earlier" };
  }

  if (pos === zoneTabs.length - 1) return { ok: true, message: "Tab already at edge" };
  await chrome.tabs.move(activeTab.id, { index: zoneTabs[pos + 1].index });
  return { ok: true, message: "Moved tab later" };
}

/**
 * Toggle collapse state of the active tab's group, or create a new group if ungrouped.
 */
/**
 * Ensure the active tab is moved to a safe non-grouped target before collapsing
 * one or more tab groups, preventing Chrome from jumping into (or expanding)
 * another tab group.
 * Priority: ungrouped unpinned tab -> pinned tab -> new neutral tab.
 *
 * @param {number} windowId
 * @param {Set<number>} collapsingGroupIds
 */
async function focusSafeTabBeforeCollapse(windowId, collapsingGroupIds) {
  if (windowId === undefined || !collapsingGroupIds || !collapsingGroupIds.size) return;
  const tabs = await chrome.tabs.query({ windowId });
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab || !collapsingGroupIds.has(activeTab.groupId)) return;

  const ungroupedUnpinned = tabs.find(
    (t) =>
      t.id !== undefined &&
      !t.pinned &&
      (t.groupId === undefined || t.groupId === TAB_GROUP_ID_NONE)
  );
  if (ungroupedUnpinned) {
    await chrome.tabs.update(ungroupedUnpinned.id, { active: true });
    return;
  }

  const pinnedTab = tabs.find(
    (t) => t.id !== undefined && t.pinned && !collapsingGroupIds.has(t.groupId)
  );
  if (pinnedTab) {
    await chrome.tabs.update(pinnedTab.id, { active: true });
    return;
  }

  await chrome.tabs.create({ windowId, active: true });
}

async function toggleActiveTabGroup() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  if (activeTab.groupId !== undefined && activeTab.groupId !== TAB_GROUP_ID_NONE) {
    let group = null;
    if (typeof chrome.tabGroups.get === "function") {
      group = await chrome.tabGroups.get(activeTab.groupId);
    } else {
      const groups = await chrome.tabGroups.query({ windowId: activeTab.windowId });
      group = groups.find((g) => g.id === activeTab.groupId) || null;
    }
    if (!group) return { ok: false, message: "Tab group not found" };

    const nextCollapsed = !group.collapsed;
    if (nextCollapsed) {
      await focusSafeTabBeforeCollapse(activeTab.windowId, new Set([group.id]));
    }
    await chrome.tabGroups.update(group.id, { collapsed: nextCollapsed });
    return {
      ok: true,
      message: nextCollapsed ? "Collapsed tab group" : "Expanded tab group",
    };
  }

  const newGroupId = await chrome.tabs.group({
    createProperties: { windowId: activeTab.windowId },
    tabIds: [activeTab.id],
  });
  await chrome.tabGroups.update(newGroupId, { collapsed: false });
  return { ok: true, message: "Created tab group for active tab" };
}

/**
 * Ungroup the active tab if it belongs to a group, otherwise tear it off into a new window.
 */
async function ungroupOrTearOffActiveTab() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  if (activeTab.groupId !== undefined && activeTab.groupId !== TAB_GROUP_ID_NONE) {
    detachedTabIds.add(activeTab.id);
    await chrome.tabs.ungroup([activeTab.id]);
    await dissolveSingleTabAutoGroups(activeTab.windowId);
    return { ok: true, message: "Removed tab from group" };
  }

  return tearOffActiveTab();
}

/**
 * Ungroup all grouped tabs in the focused window and mark them detached so
 * auto-grouping does not immediately pull them back into groups.
 */
async function ungroupAllTabs() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.windowId === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const groupedTabIds = [];
  const groupIds = new Set();
  for (const tab of tabs) {
    if (tab.id !== undefined && tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
      groupedTabIds.push(tab.id);
      groupIds.add(tab.groupId);
      detachedTabIds.add(tab.id);
    }
  }

  if (!groupedTabIds.length) {
    return { ok: true, count: 0, message: "No grouped tabs in current window" };
  }

  await chrome.tabs.ungroup(groupedTabIds);
  for (const gid of groupIds) {
    autoManagedGroups.delete(gid);
  }
  return {
    ok: true,
    count: groupedTabIds.length,
    message: `Ungrouped ${groupedTabIds.length} tab(s) from ${groupIds.size} group(s)`,
  };
}

/**
 * Switch to workspace group N if groups exist at slot N; otherwise switch to Nth tab.
 * @param {number} slotNumber 1..9
 */
async function switchGroupOrTab(slotNumber) {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const ordered = await getOrderedGroups(activeTab.windowId);
  if (ordered.length > 0 && ordered[slotNumber - 1] && ordered[slotNumber - 1].tabs.length > 0) {
    return switchWorkspaceGroup(slotNumber);
  }

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  tabs.sort((a, b) => a.index - b.index);
  const target = tabs[slotNumber - 1];
  if (!target) {
    return { ok: false, message: `Tab ${slotNumber} does not exist` };
  }

  await activateTab(target);
  return { ok: true, message: `Switched to Tab ${slotNumber}` };
}

/**
 * Navigate browser history back or forward for the active tab.
 * @param {"back" | "forward"} direction
 */
async function navigateTabHistory(direction) {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  try {
    if (direction === "back") {
      await chrome.tabs.goBack(activeTab.id);
      return { ok: true, message: "Navigated back" };
    }
    await chrome.tabs.goForward(activeTab.id);
    return { ok: true, message: "Navigated forward" };
  } catch {
    return {
      ok: true,
      message: direction === "back" ? "No previous page in history" : "No next page in history",
    };
  }
}

/**
 * Cycle wrap-around within the active tab's group, or across all tabs in the window if ungrouped.
 * @param {"prev" | "next"} direction
 */
async function cycleGroupOrWindowTab(direction) {
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No active tab found" };

  tabs.sort((a, b) => a.index - b.index);
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const inGroup = activeTab.groupId !== undefined && activeTab.groupId !== TAB_GROUP_ID_NONE;
  const pool = inGroup ? tabs.filter((t) => t.groupId === activeTab.groupId) : tabs;
  if (pool.length <= 1) {
    return { ok: true, message: "Only one tab in scope" };
  }

  const pos = pool.findIndex((t) => t.id === activeTab.id);
  const nextPos =
    direction === "next"
      ? (pos + 1) % pool.length
      : (pos - 1 + pool.length) % pool.length;

  await activateTab(pool[nextPos]);
  return {
    ok: true,
    message: direction === "next" ? "Switched to next tab" : "Switched to previous tab",
  };
}

/**
 * Tear off the active tab when multiple tabs exist, or merge back into main window when solo.
 */
async function tearOrMergeActiveTab() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  if (tabs.length > 1) {
    return tearOffActiveTab();
  }
  return mergeWindowIntoMain();
}

// -----------------------------------------------------------------------------
// Tab Hygiene & Productivity Actions
// -----------------------------------------------------------------------------

async function deduplicateTabs() {
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No active tab found" };

  // Keep pinned tabs and active tab first when deduplicating by normalized URL
  const prioritized = [...tabs].sort((a, b) => {
    const aScore = (a.pinned ? 2 : 0) + (a.active ? 1 : 0);
    const bScore = (b.pinned ? 2 : 0) + (b.active ? 1 : 0);
    if (aScore !== bScore) return bScore - aScore;
    return a.index - b.index;
  });

  const seen = new Set();
  const duplicateIds = [];
  for (const tab of prioritized) {
    const key = normalizeUrlForDedup(tab.url);
    if (!key) continue;
    if (seen.has(key)) {
      if (!tab.pinned && !tab.active && tab.id !== undefined) {
        duplicateIds.push(tab.id);
      }
    } else {
      seen.add(key);
    }
  }

  if (!duplicateIds.length) {
    return { ok: true, message: "No duplicate tabs found" };
  }
  await chrome.tabs.remove(duplicateIds);
  return { ok: true, message: `Closed ${duplicateIds.length} duplicate tab(s)` };
}

async function groupTabsByDomain() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const byDomain = new Map();
  for (const tab of tabs) {
    if (tab.pinned || tab.id === undefined) continue;
    const domain = extractDomain(tab.url);
    if (!domain) continue;
    if (!byDomain.has(domain)) byDomain.set(domain, []);
    byDomain.get(domain).push(tab.id);
  }

  let groupedCount = 0;
  for (const [domain, tabIds] of byDomain.entries()) {
    if (tabIds.length < 2) continue;
    const groupId = await chrome.tabs.group({
      createProperties: { windowId: activeTab.windowId },
      tabIds,
    });
    const label = domain.split(".")[0] || domain;
    await chrome.tabGroups.update(groupId, { title: label, collapsed: false });
    groupedCount += 1;
  }

  if (!groupedCount) {
    return { ok: true, message: "No domains with 2+ unpinned tabs to group" };
  }
  return { ok: true, message: `Grouped tabs into ${groupedCount} domain group(s)` };
}

async function loadAutoGroupEnabled() {
  if (autoGroupStateLoaded) return autoGroupEnabled;
  autoGroupStateLoaded = true;
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.get === "function") {
    try {
      const stored = await chrome.storage.local.get(AUTO_GROUP_STORAGE_KEY);
      if (typeof stored?.[AUTO_GROUP_STORAGE_KEY] === "boolean") {
        autoGroupEnabled = stored[AUTO_GROUP_STORAGE_KEY];
      }
    } catch {
      // Keep default true if storage is unavailable.
    }
  }
  return autoGroupEnabled;
}

async function saveAutoGroupEnabled(enabled) {
  autoGroupEnabled = Boolean(enabled);
  autoGroupStateLoaded = true;
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.set === "function") {
    try {
      await chrome.storage.local.set({ [AUTO_GROUP_STORAGE_KEY]: autoGroupEnabled });
    } catch {
      // Ignore storage persistence errors.
    }
  }
}

async function loadFocusModeEnabled() {
  if (focusModeStateLoaded) return focusModeEnabled;
  focusModeStateLoaded = true;
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.get === "function") {
    try {
      const stored = await chrome.storage.local.get(FOCUS_MODE_STORAGE_KEY);
      if (typeof stored?.[FOCUS_MODE_STORAGE_KEY] === "boolean") {
        focusModeEnabled = stored[FOCUS_MODE_STORAGE_KEY];
      }
    } catch {
      // Keep default false if storage is unavailable.
    }
  }
  return focusModeEnabled;
}

async function saveFocusModeEnabled(enabled) {
  focusModeEnabled = Boolean(enabled);
  focusModeStateLoaded = true;
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.set === "function") {
    try {
      await chrome.storage.local.set({ [FOCUS_MODE_STORAGE_KEY]: focusModeEnabled });
    } catch {
      // Ignore storage persistence errors.
    }
  }
}

async function applyFocusModeForTab(windowId, tabId) {
  const enabled = await loadFocusModeEnabled();
  if (!enabled || windowId === undefined || tabId === undefined) return;
  try {
    const [tab, groups] = await Promise.all([
      chrome.tabs.get(tabId),
      chrome.tabGroups.query({ windowId }),
    ]);
    if (!tab || !groups.length) return;
    const activeGroupId =
      tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE
        ? tab.groupId
        : TAB_GROUP_ID_NONE;
    for (const group of groups) {
      const shouldCollapse = group.id !== activeGroupId;
      if (Boolean(group.collapsed) !== shouldCollapse) {
        try {
          await chrome.tabGroups.update(group.id, { collapsed: shouldCollapse });
        } catch {
          // Ignore transient collapse errors.
        }
      }
    }
  } catch {
    // Ignore if tab/window closed concurrently.
  }
}

function getGroupOrderRank(title, customRules) {
  const lower = String(title || "").trim().toLowerCase();
  if (lower === OTHER_GROUP_TITLE.toLowerCase()) return 9999;
  if (Array.isArray(customRules)) {
    for (let i = 0; i < customRules.length; i += 1) {
      if (String(customRules[i]?.name || "").trim().toLowerCase() === lower) {
        return i;
      }
    }
  }
  for (let i = 0; i < BUILTIN_CATEGORY_RULES.length; i += 1) {
    if (BUILTIN_CATEGORY_RULES[i].name.toLowerCase() === lower) {
      return 100 + i;
    }
  }
  return 500;
}

async function orderWindowTabGroups(windowId, customRules) {
  if (!chrome.tabGroups || typeof chrome.tabGroups.move !== "function") return;
  try {
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId }),
    ]);
    if (groups.length <= 1) return;

    const pinnedCount = tabs.filter((t) => t.pinned).length;
    const countByGroup = new Map();
    for (const tab of tabs) {
      if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
        countByGroup.set(tab.groupId, (countByGroup.get(tab.groupId) || 0) + 1);
      }
    }

    const sorted = [...groups].sort((a, b) => {
      const rankA = getGroupOrderRank(a.title, customRules);
      const rankB = getGroupOrderRank(b.title, customRules);
      if (rankA !== rankB) return rankA - rankB;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });

    let nextIndex = pinnedCount;
    for (const group of sorted) {
      const size = countByGroup.get(group.id) || 0;
      if (size === 0) continue;
      try {
        await chrome.tabGroups.move(group.id, { index: nextIndex });
      } catch {
        // Ignore if Chrome disallows moving a group concurrently.
      }
      nextIndex += size;
    }
  } catch {
    // Ignore ordering errors.
  }
}

async function requestTabGroupRulesFromHost() {
  const port = nativePort || connectNativeHost();
setupPeriodicAlarms();
  if (!port) return cachedCustomTabGroupRules;

  const reqId = `rules-${++nativeReqSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingNativeRequests.delete(reqId);
      resolve(cachedCustomTabGroupRules);
    }, 60);

    pendingNativeRequests.set(reqId, (msg) => {
      clearTimeout(timer);
      if (msg && Array.isArray(msg.rules)) {
        cachedCustomTabGroupRules = msg.rules;
      }
      resolve(cachedCustomTabGroupRules);
    });

    try {
      port.postMessage({ type: "get-tab-group-rules", id: reqId });
    } catch {
      clearTimeout(timer);
      pendingNativeRequests.delete(reqId);
      resolve(cachedCustomTabGroupRules);
    }
  });
}

function matchesDomainPattern(hostname, pattern) {
  const host = String(hostname || "").toLowerCase();
  const pat = String(pattern || "").trim().toLowerCase();
  if (!host || !pat) return false;
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith("." + suffix);
  }
  return host === pat;
}

function deterministicGroupColor(seed) {
  const str = String(seed || "");
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return VALID_TAB_GROUP_COLORS[hash % VALID_TAB_GROUP_COLORS.length];
}

/**
 * Two-tier tab classification:
 *   Tier 1: User custom rules (tab-groups.json) -> Built-in semantic categories
 *   Tier 2: Fallback to normalized site domain for non-matching http(s) URLs
 *
 * @param {string | undefined} rawUrl
 * @param {Array<{ name: string, color?: string, patterns: string[] }>} customRules
 * @returns {{ key: string, title: string, color: string } | null}
 */
function classifyTabUrl(rawUrl, customRules = []) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return null;
  let hostname = "";
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hostname) return null;
  const normalizedHost = hostname.replace(/^www\./, "");

  const orderedRules = [...(Array.isArray(customRules) ? customRules : []), ...BUILTIN_CATEGORY_RULES];
  for (const rule of orderedRules) {
    if (!rule || !rule.name || !Array.isArray(rule.patterns)) continue;
    for (const pattern of rule.patterns) {
      if (matchesDomainPattern(hostname, pattern) || matchesDomainPattern(normalizedHost, pattern)) {
        const color = VALID_TAB_GROUP_COLORS.includes(rule.color) ? rule.color : "grey";
        return {
          key: `cat:${rule.name.toLowerCase()}`,
          title: rule.name,
          color,
        };
      }
    }
  }

  const siteLabel = normalizedHost.split(".")[0] || normalizedHost;
  return {
    key: `site:${normalizedHost}`,
    title: siteLabel,
    color: deterministicGroupColor(normalizedHost),
  };
}

/**
 * Keep 1-tab groups intact so users do not lose groups when closing tabs down
 * to a single remaining tab.
 */
async function dissolveSingleTabAutoGroups() {
  return 0;
}

function markProgrammaticGrouping(tabIds) {
  for (const id of tabIds) {
    programmaticGroupingTabIds.add(id);
  }
  setTimeout(() => {
    for (const id of tabIds) {
      programmaticGroupingTabIds.delete(id);
    }
  }, 500);
}

async function logManualGroupEvent(tab, groupId) {
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) return;
  const domain = extractDomain(tab.url);
  if (!domain) return;

  let group = null;
  try {
    if (chrome.tabGroups && typeof chrome.tabGroups.get === "function") {
      group = await chrome.tabGroups.get(groupId);
    } else if (chrome.tabGroups && typeof chrome.tabGroups.query === "function") {
      const all = await chrome.tabGroups.query({ windowId: tab.windowId });
      group = all.find((g) => g.id === groupId) || null;
    }
  } catch {
    return;
  }

  const groupTitle = String((group && group.title) || "").trim();
  if (!groupTitle || groupTitle.toLowerCase() === OTHER_GROUP_TITLE.toLowerCase()) return;

  sendNativeHostQuery(
    {
      type: "log-group-event",
      ts: Date.now(),
      domain,
      title: tab.title || "",
      groupTitle,
      groupColor: (group && group.color) || "grey",
    },
    1000
  ).catch(() => {});
}

async function getActionFrecency() {
  if (!chrome.storage || !chrome.storage.local) return {};
  try {
    const stored = await chrome.storage.local.get(ACTION_FRECENCY_STORAGE_KEY);
    return stored && typeof stored[ACTION_FRECENCY_STORAGE_KEY] === "object"
      ? stored[ACTION_FRECENCY_STORAGE_KEY]
      : {};
  } catch {
    return {};
  }
}

async function recordActionFrecency(actionId) {
  if (!actionId || !chrome.storage || !chrome.storage.local) return;
  try {
    const map = await getActionFrecency();
    const prev = map[actionId] || { count: 0, lastUsed: 0 };
    map[actionId] = { count: (prev.count || 0) + 1, lastUsed: Date.now() };
    await chrome.storage.local.set({ [ACTION_FRECENCY_STORAGE_KEY]: map });
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reconcile auto tab groups for a single window:
 *   - Dissolves 1-tab auto-managed groups.
 *   - Never steals tabs already inside another group.
 *   - Never re-pulls tabs in detachedTabIds.
 *   - Merges ungrouped matching tabs into existing matching groups, or creates
 *     a new named & color-coded group when >= 2 ungrouped tabs match.
 *
 * @param {number} windowId
 * @param {{ force?: boolean, clearDetached?: boolean }} [options]
 */
async function reconcileAutoGroups(windowId, options = {}) {
  const { force = false, clearDetached = false } = options;
  if (windowId === undefined || windowId === null) {
    return { ok: false, message: "No window found" };
  }

  const enabled = await loadAutoGroupEnabled();
  if (!enabled && !force) {
    return { ok: true, grouped: 0, message: "Auto-grouping is paused" };
  }

  if (reconcilingWindows.has(windowId)) {
    return { ok: true, grouped: 0, message: "Reconciliation already in progress" };
  }
  reconcilingWindows.add(windowId);

  try {
    await dissolveSingleTabAutoGroups(windowId);

    const [tabs, groups, customRules] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId }),
      requestTabGroupRulesFromHost(),
    ]);

    if (clearDetached) {
      for (const tab of tabs) {
        if (tab.id !== undefined) {
          detachedTabIds.delete(tab.id);
          openerChildTabIds.delete(tab.id);
        }
      }
    }

    const existingGroupByTitle = new Map();
    let otherGroup = null;
    for (const group of groups) {
      const normalizedTitle = String(group.title || "").trim().toLowerCase();
      if (normalizedTitle === OTHER_GROUP_TITLE.toLowerCase()) {
        otherGroup = group;
      } else if (normalizedTitle && !existingGroupByTitle.has(normalizedTitle)) {
        existingGroupByTitle.set(normalizedTitle, group);
      }
    }

    const otherGroupId = otherGroup ? otherGroup.id : TAB_GROUP_ID_NONE;
    const candidateBuckets = new Map();
    for (const tab of tabs) {
      if (tab.pinned || tab.id === undefined) continue;
      const inOther = otherGroupId !== TAB_GROUP_ID_NONE && tab.groupId === otherGroupId;
      const isUngrouped = tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE;
      if (!isUngrouped && !inOther) continue;
      if (detachedTabIds.has(tab.id)) continue;
      if (!force && (tab.openerTabId !== undefined || openerChildTabIds.has(tab.id))) continue;

      const info = classifyTabUrl(tab.url, customRules);
      if (!info) continue;

      if (!candidateBuckets.has(info.key)) {
        candidateBuckets.set(info.key, { info, tabIds: [] });
      }
      candidateBuckets.get(info.key).tabIds.push(tab.id);
    }

    let groupedCount = 0;
    const promotedTabIds = new Set();
    for (const { info, tabIds } of candidateBuckets.values()) {
      const existing = existingGroupByTitle.get(info.title.toLowerCase());
      if (existing) {
        try {
          await chrome.tabs.group({ groupId: existing.id, tabIds });
          for (const id of tabIds) promotedTabIds.add(id);
          groupedCount += 1;
        } catch {
          // Ignore if tab/group changed concurrently.
        }
        continue;
      }

      if (tabIds.length < 2) continue;

      try {
        const newGroupId = await chrome.tabs.group({
          createProperties: { windowId },
          tabIds,
        });
        await chrome.tabGroups.update(newGroupId, {
          title: info.title,
          color: info.color,
          collapsed: false,
        });
        autoManagedGroups.set(newGroupId, info.key);
        existingGroupByTitle.set(info.title.toLowerCase(), { id: newGroupId, title: info.title });
        for (const id of tabIds) promotedTabIds.add(id);
        groupedCount += 1;
      } catch {
        // Ignore transient grouping errors.
      }
    }

    // Group remaining ungrouped singleton http(s) tabs into the catch-all "Other" group (when 2+ remain or Other exists)
    const remainingForOther = [];
    for (const tab of tabs) {
      if (tab.pinned || tab.id === undefined) continue;
      if (promotedTabIds.has(tab.id)) continue;
      if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) continue;
      if (detachedTabIds.has(tab.id)) continue;
      if (!force && (tab.openerTabId !== undefined || openerChildTabIds.has(tab.id))) continue;
      if (!classifyTabUrl(tab.url, customRules)) continue;
      remainingForOther.push(tab.id);
    }

    if (otherGroup && remainingForOther.length >= 1) {
      try {
        await chrome.tabs.group({ groupId: otherGroup.id, tabIds: remainingForOther });
        groupedCount += 1;
      } catch {
        // Ignore concurrent errors.
      }
    } else if (!otherGroup && remainingForOther.length >= 2) {
      try {
        const newOtherId = await chrome.tabs.group({
          createProperties: { windowId },
          tabIds: remainingForOther,
        });
        await chrome.tabGroups.update(newOtherId, {
          title: OTHER_GROUP_TITLE,
          color: "grey",
          collapsed: false,
        });
        autoManagedGroups.set(newOtherId, "other");
        groupedCount += 1;
      } catch {
        // Ignore concurrent errors.
      }
    }

    await dissolveSingleTabAutoGroups(windowId);
    await orderWindowTabGroups(windowId, customRules);

    const activeTab = tabs.find((t) => t.active);
    if (activeTab && activeTab.id !== undefined) {
      await applyFocusModeForTab(windowId, activeTab.id);
    }

    if (!groupedCount) {
      return { ok: true, grouped: 0, message: "No matching ungrouped tabs (2+) to organize" };
    }
    return { ok: true, grouped: groupedCount, message: `Organized ${groupedCount} tab group(s) by type` };
  } finally {
    reconcilingWindows.delete(windowId);
  }
}

function scheduleAutoGroup(windowId) {
  if (windowId === undefined || windowId === null) return;
  if (autoGroupTimers.has(windowId)) {
    clearTimeout(autoGroupTimers.get(windowId));
  }
  const timer = setTimeout(() => {
    autoGroupTimers.delete(windowId);
    reconcileAutoGroups(windowId, { force: false }).catch(() => {});
  }, AUTO_GROUP_DEBOUNCE_MS);
  autoGroupTimers.set(windowId, timer);
}

async function runManualAutoGroup() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.windowId === undefined) {
    return { ok: false, message: "No active tab found" };
  }
  return reconcileAutoGroups(activeTab.windowId, { force: true, clearDetached: true });
}

async function toggleAutoGroupMode() {
  const current = await loadAutoGroupEnabled();
  const next = !current;
  await saveAutoGroupEnabled(next);

  if (next) {
    const activeTab = await getActiveTab();
    if (activeTab && activeTab.windowId !== undefined) {
      await reconcileAutoGroups(activeTab.windowId, { force: true });
    }
    return { ok: true, enabled: true, message: "Auto-grouping by type enabled" };
  }

  return { ok: true, enabled: false, message: "Auto-grouping by type paused" };
}

async function syncRulesAndOrganize(options = {}) {
  const port = nativePort || connectNativeHost();
setupPeriodicAlarms();
  if (!port) {
    return { ok: false, message: "Native host not connected" };
  }

  const reqId = `sync-rules-${++nativeReqSeq}`;
  const response = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingNativeRequests.delete(reqId);
      resolve({ ok: false, message: "Timed out syncing bookmark & history rules" });
    }, 15000);

    pendingNativeRequests.set(reqId, (msg) => {
      clearTimeout(timer);
      resolve(msg || { ok: false, message: "Empty response from native host" });
    });

    try {
      const payload = { type: "sync-tab-group-rules", id: reqId };
      if (typeof options.ai === "string" && options.ai) {
        payload.ai = options.ai;
      }
      port.postMessage(payload);
    } catch {
      clearTimeout(timer);
      pendingNativeRequests.delete(reqId);
      resolve({ ok: false, message: "Failed to contact native host" });
    }
  });

  if (!response || !response.ok) {
    return { ok: false, message: (response && response.message) || "Failed to sync rules" };
  }

  if (Array.isArray(response.rules)) {
    cachedCustomTabGroupRules = response.rules;
  }

  const activeTab = await getActiveTab();
  let grouped = 0;
  if (activeTab && activeTab.windowId !== undefined) {
    const orgRes = await reconcileAutoGroups(activeTab.windowId, { force: true, clearDetached: true });
    grouped = orgRes && typeof orgRes.grouped === "number" ? orgRes.grouped : 0;
  }

  const rulesCount = typeof response.rulesCount === "number"
    ? response.rulesCount
    : cachedCustomTabGroupRules.length;
  const domainsCount = typeof response.domainsAnalyzed === "number" ? response.domainsAnalyzed : 0;
  return {
    ok: true,
    rulesCount,
    domainsAnalyzed: domainsCount,
    grouped,
    message: `Synced ${rulesCount} rule(s) from ${domainsCount} domain(s) (${grouped} group(s) updated)`,
  };
}

async function toggleFocusMode() {
  const current = await loadFocusModeEnabled();
  const next = !current;
  await saveFocusModeEnabled(next);

  if (next) {
    const activeTab = await getActiveTab();
    if (activeTab && activeTab.windowId !== undefined && activeTab.id !== undefined) {
      await applyFocusModeForTab(activeTab.windowId, activeTab.id);
    }
    return { ok: true, enabled: true, message: "Focus Mode enabled (auto-collapse inactive groups)" };
  }
  return { ok: true, enabled: false, message: "Focus Mode disabled" };
}

async function assignCurrentSiteToCategory(categoryName, color) {
  const category = String(categoryName || "").trim();
  if (!category) {
    return { ok: false, message: "Category name is required" };
  }

  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }
  const domain = extractDomain(activeTab.url);
  if (!domain) {
    return { ok: false, message: "Active tab does not have an http(s) domain" };
  }

  const chosenColor = VALID_TAB_GROUP_COLORS.includes(color)
    ? color
    : deterministicGroupColor(category.toLowerCase());

  const port = nativePort || connectNativeHost();
setupPeriodicAlarms();
  if (port) {
    const reqId = `assign-rule-${++nativeReqSeq}`;
    const response = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingNativeRequests.delete(reqId);
        resolve(null);
      }, 3000);

      pendingNativeRequests.set(reqId, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });

      try {
        port.postMessage({
          type: "assign-tab-group-rule",
          id: reqId,
          domain,
          category,
          color: chosenColor,
        });
      } catch {
        clearTimeout(timer);
        pendingNativeRequests.delete(reqId);
        resolve(null);
      }
    });

    if (response && response.ok && Array.isArray(response.rules)) {
      cachedCustomTabGroupRules = response.rules;
    }
  } else {
    // Fallback in-memory rule update when native host is disconnected
    cachedCustomTabGroupRules = [
      { name: category, color: chosenColor, patterns: [domain], locked: true },
      ...cachedCustomTabGroupRules.filter((r) => String(r.name || "").toLowerCase() !== category.toLowerCase()),
    ];
  }

  // Immediately move all unpinned tabs of this domain in the focused window into the target group
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId: activeTab.windowId }),
    chrome.tabGroups.query({ windowId: activeTab.windowId }),
  ]);

  const matchingTabIds = [];
  for (const tab of tabs) {
    if (tab.pinned || tab.id === undefined) continue;
    if (extractDomain(tab.url) === domain) {
      detachedTabIds.delete(tab.id);
      matchingTabIds.push(tab.id);
    }
  }

  if (matchingTabIds.length > 0) {
    const existing = groups.find(
      (g) => String(g.title || "").trim().toLowerCase() === category.toLowerCase()
    );
    if (existing) {
      await chrome.tabs.group({ groupId: existing.id, tabIds: matchingTabIds });
      await chrome.tabGroups.update(existing.id, { collapsed: false });
    } else {
      const newGroupId = await chrome.tabs.group({
        createProperties: { windowId: activeTab.windowId },
        tabIds: matchingTabIds,
      });
      await chrome.tabGroups.update(newGroupId, {
        title: category,
        color: chosenColor,
        collapsed: false,
      });
    }
    await dissolveSingleTabAutoGroups(activeTab.windowId);
    await orderWindowTabGroups(activeTab.windowId, cachedCustomTabGroupRules);
  }

  return {
    ok: true,
    domain,
    category,
    message: `Assigned ${domain} to ${category} (saved & locked)`,
  };
}

// -----------------------------------------------------------------------------
// v3: Crash-Proof Auto Ring Snapshots (Dual-Write: chrome.storage.local + Disk)
// -----------------------------------------------------------------------------

function pruneAutoSnapshots(snapshots, now = Date.now()) {
  if (!Array.isArray(snapshots)) return [];
  const cutoff = now - MAX_SNAPSHOT_AGE_MS;
  return snapshots
    .filter((s) => s && typeof s === "object" && (!s.createdAt || Number(s.createdAt) >= cutoff))
    .slice(0, MAX_AUTO_SNAPSHOTS);
}

async function getStoredAutoSnapshots() {
  if (!chrome.storage || !chrome.storage.local) return [];
  try {
    const stored = await chrome.storage.local.get(AUTO_SNAPSHOTS_STORAGE_KEY);
    const raw = Array.isArray(stored?.[AUTO_SNAPSHOTS_STORAGE_KEY])
      ? stored[AUTO_SNAPSHOTS_STORAGE_KEY]
      : [];
    return pruneAutoSnapshots(raw);
  } catch {
    return [];
  }
}

function buildSnapshotSignature(windowsData) {
  return windowsData
    .map((w) => w.tabs.map((t) => `${t.pinned ? "P" : ""}${t.groupKey || ""}:${t.url}`).join("|"))
    .join("||");
}

function sendNativeHostQuery(payload, timeoutMs = 1500) {
  const port = nativePort || connectNativeHost();
setupPeriodicAlarms();
  if (!port) return Promise.resolve(null);
  const reqId = `host-${++nativeReqSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingNativeRequests.delete(reqId);
      resolve(null);
    }, timeoutMs);

    pendingNativeRequests.set(reqId, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });

    try {
      port.postMessage({ ...payload, id: reqId });
    } catch {
      clearTimeout(timer);
      pendingNativeRequests.delete(reqId);
      resolve(null);
    }
  });
}

async function captureAutoSnapshot(options = {}) {
  const { force = false } = options;
  if (!chrome.windows || typeof chrome.windows.getAll !== "function") {
    return { ok: false, message: "Windows API unavailable" };
  }

  const [windows, allGroups] = await Promise.all([
    chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    chrome.tabGroups.query({}),
  ]);

  const groupById = new Map();
  for (const g of allGroups) {
    groupById.set(g.id, {
      id: g.id,
      title: g.title || "",
      color: g.color || "grey",
      collapsed: Boolean(g.collapsed),
    });
  }

  const existing = await getStoredAutoSnapshots();
  const now = Date.now();
  const newSnapshots = [];
  let guardTriggered = false;
  let totalTabsCaptured = 0;

  let winIdx = 0;
  for (const win of windows) {
    const rawTabs = (win.tabs || [])
      .filter((t) => t.url && !t.url.startsWith("chrome-extension://"))
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (!rawTabs.length) continue;

    winIdx += 1;
    const windowLabel = `W${winIdx}`;
    const localGroups = new Map();
    let winPinned = 0;
    const snapTabs = rawTabs.map((t) => {
      let groupKey = "";
      if (t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE && groupById.has(t.groupId)) {
        groupKey = `g_${t.groupId}`;
        if (!localGroups.has(groupKey)) {
          const g = groupById.get(t.groupId);
          localGroups.set(groupKey, {
            key: groupKey,
            title: g.title,
            color: g.color,
            collapsed: g.collapsed,
          });
        }
      }
      if (t.pinned) winPinned += 1;
      return {
        title: t.title || t.url,
        url: t.url,
        pinned: Boolean(t.pinned),
        active: Boolean(t.active),
        groupKey,
      };
    });

    const singleWindowData = [
      {
        groups: Array.from(localGroups.values()),
        tabs: snapTabs,
      },
    ];
    const signature = buildSnapshotSignature(singleWindowData);
    const latestForWindow =
      existing.find(
        (s) =>
          (s.windowId !== undefined && s.windowId === win.id) ||
          (s.windowId === undefined && s.windowLabel === windowLabel)
      ) || null;

    if (!force && latestForWindow) {
      if (snapTabs.length <= 2 && (latestForWindow.tabCount || 0) >= 6) {
        guardTriggered = true;
        continue;
      }
      if (latestForWindow.signature === signature) {
        continue;
      }
    }

    const activeWinTab = rawTabs.find((t) => t.active) || rawTabs[0];
    const windowTitle = String(activeWinTab.title || activeWinTab.url || `Window ${winIdx}`).slice(0, 60);
    const snapId = `${now}-w${winIdx}-${Math.random().toString(36).slice(2, 6)}`;
    const snapshot = {
      id: snapId,
      createdAt: now,
      windowId: win.id,
      windowLabel,
      windowTitle,
      windowCount: 1,
      tabCount: snapTabs.length,
      pinnedCount: winPinned,
      groupCount: localGroups.size,
      signature,
      windows: singleWindowData,
    };
    newSnapshots.push(snapshot);
    totalTabsCaptured += snapTabs.length;
  }

  if (winIdx === 0) {
    return { ok: false, skipped: true, message: "No open browser tabs to snapshot" };
  }

  if (!newSnapshots.length) {
    if (guardTriggered) {
      return {
        ok: true,
        skipped: true,
        guardTriggered: true,
        message: "Skipped stub snapshot to protect pre-crash session",
      };
    }
    return { ok: true, skipped: true, message: "Snapshots unchanged" };
  }

  const updated = pruneAutoSnapshots([...newSnapshots, ...existing], now);
  if (chrome.storage && chrome.storage.local) {
    try {
      await chrome.storage.local.set({ [AUTO_SNAPSHOTS_STORAGE_KEY]: updated });
    } catch {
      // Ignore storage quota errors; disk mirror still runs below.
    }
  }

  // Dual-write mirror each window snapshot to local disk via Native Messaging host
  for (const snapshot of newSnapshots) {
    sendNativeHostQuery(
      {
        type: "save-snapshot",
        snapshot,
        maxSnapshots: MAX_AUTO_SNAPSHOTS,
        maxAgeSeconds: MAX_SNAPSHOT_AGE_SEC,
      },
      1500
    ).catch(() => {});
  }

  return {
    ok: true,
    snapshot: newSnapshots[0],
    snapshots: newSnapshots,
    message: `Saved ${newSnapshots.length} window snapshot(s) (${totalTabsCaptured} tab(s) total)`,
  };
}

function scheduleAutoSnapshot() {
  if (autoSnapshotTimer !== null) {
    clearTimeout(autoSnapshotTimer);
  }
  autoSnapshotTimer = setTimeout(() => {
    autoSnapshotTimer = null;
    captureAutoSnapshot({ force: false }).catch(() => {});
  }, AUTO_SNAPSHOT_DEBOUNCE_MS);
}

async function restoreAutoSnapshot(snapshotId) {
  const stored = await getStoredAutoSnapshots();
  let snapshot = stored.find((s) => s.id === snapshotId) || null;
  if (!snapshot) {
    const diskRes = await sendNativeHostQuery({ type: "load-snapshot", snapshotId }, 2000);
    if (diskRes && diskRes.ok && diskRes.snapshot) {
      snapshot = diskRes.snapshot;
    }
  }
  if (!snapshot || !Array.isArray(snapshot.windows) || !snapshot.windows.length) {
    return { ok: false, message: "Snapshot not found" };
  }

  let restoredTabs = 0;
  let restoredWindows = 0;

  for (const winSpec of snapshot.windows) {
    const tabsSpec = Array.isArray(winSpec.tabs) ? winSpec.tabs : [];
    if (!tabsSpec.length) continue;

    // Create window with first tab, then append remaining tabs
    const first = tabsSpec[0];
    const createdWin = await chrome.windows.create({ url: first.url, focused: restoredWindows === 0 });
    const winId = createdWin && createdWin.id;
    restoredWindows += 1;

    const createdTabIdsByGroup = new Map();
    const firstTab = createdWin && Array.isArray(createdWin.tabs) ? createdWin.tabs[0] : null;
    if (firstTab && firstTab.id !== undefined) {
      restoredTabs += 1;
      if (first.pinned) {
        await chrome.tabs.update(firstTab.id, { pinned: true });
      }
      if (first.groupKey) {
        if (!createdTabIdsByGroup.has(first.groupKey)) createdTabIdsByGroup.set(first.groupKey, []);
        createdTabIdsByGroup.get(first.groupKey).push(firstTab.id);
      }
    }

    for (let i = 1; i < tabsSpec.length; i += 1) {
      const spec = tabsSpec[i];
      const created = await chrome.tabs.create({
        windowId: winId,
        url: spec.url,
        pinned: Boolean(spec.pinned),
        active: Boolean(spec.active),
      });
      if (created && created.id !== undefined) {
        restoredTabs += 1;
        if (spec.groupKey && !spec.pinned) {
          if (!createdTabIdsByGroup.has(spec.groupKey)) createdTabIdsByGroup.set(spec.groupKey, []);
          createdTabIdsByGroup.get(spec.groupKey).push(created.id);
        }
      }
    }

    const groupSpecs = Array.isArray(winSpec.groups) ? winSpec.groups : [];
    for (const gSpec of groupSpecs) {
      const tabIds = createdTabIdsByGroup.get(gSpec.key) || [];
      if (!tabIds.length) continue;
      try {
        const gid = await chrome.tabs.group({
          createProperties: { windowId: winId },
          tabIds,
        });
        await chrome.tabGroups.update(gid, {
          title: gSpec.title || "",
          color: VALID_TAB_GROUP_COLORS.includes(gSpec.color) ? gSpec.color : "grey",
          collapsed: Boolean(gSpec.collapsed),
        });
      } catch {
        // Ignore group restore errors.
      }
    }
  }

  return {
    ok: true,
    restoredWindows,
    restoredTabs,
    message: `Restored ${restoredWindows} window(s) and ${restoredTabs} tab(s)`,
  };
}

// -----------------------------------------------------------------------------
// v3: Reading Stash & Stale Tab Auto-Sleep
// -----------------------------------------------------------------------------

async function getReadingStash() {
  if (!chrome.storage || !chrome.storage.local) return [];
  try {
    const stored = await chrome.storage.local.get(READING_STASH_STORAGE_KEY);
    return Array.isArray(stored?.[READING_STASH_STORAGE_KEY])
      ? stored[READING_STASH_STORAGE_KEY]
      : [];
  } catch {
    return [];
  }
}

async function saveReadingStash(items) {
  if (!chrome.storage || !chrome.storage.local) return;
  await chrome.storage.local.set({ [READING_STASH_STORAGE_KEY]: items });
}

async function stashTabsList(tabsToStash) {
  const valid = tabsToStash.filter(
    (t) => t.id !== undefined && t.url && /^https?:\/\//i.test(t.url)
  );
  if (!valid.length) {
    return { ok: false, message: "No http(s) tabs to stash" };
  }

  const stash = await getReadingStash();
  const existingUrls = new Set(stash.map((item) => normalizeUrlForDedup(item.url)));
  const now = Date.now();
  const added = [];

  for (const tab of valid) {
    const cleanUrl = stripTrackingParams(tab.url);
    const norm = normalizeUrlForDedup(cleanUrl);
    if (!existingUrls.has(norm)) {
      existingUrls.add(norm);
      added.push({
        id: `stash_${now}_${Math.random().toString(36).slice(2, 7)}`,
        title: tab.title || cleanUrl,
        url: cleanUrl,
        domain: extractDomain(cleanUrl),
        savedAt: now,
      });
    }
  }

  await saveReadingStash([...added, ...stash]);
  const idsToClose = valid.filter((t) => !t.pinned).map((t) => t.id);
  if (idsToClose.length) {
    const winTabs = await chrome.tabs.query({ windowId: valid[0].windowId });
    if (winTabs.length <= idsToClose.length) {
      await chrome.tabs.create({ windowId: valid[0].windowId, active: true });
    }
    await chrome.tabs.remove(idsToClose);
  }

  return {
    ok: true,
    stashed: added.length,
    closed: idsToClose.length,
    message: `Stashed ${added.length} article(s) to Reading Stash`,
  };
}

async function stashActiveTab() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };
  return stashTabsList([activeTab]);
}

async function stashActiveGroup() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.groupId === undefined || activeTab.groupId === TAB_GROUP_ID_NONE) {
    return { ok: false, message: "Active tab is not in a tab group" };
  }
  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const groupTabs = tabs.filter((t) => t.groupId === activeTab.groupId && !t.pinned);
  return stashTabsList(groupTabs);
}

const DEFAULT_STALE_STASH_IDLE_MS = 4 * 60 * 60 * 1000;

async function stashStaleTabs(maxIdleMs = DEFAULT_STALE_STASH_IDLE_MS) {
  const thresholdMs =
    typeof maxIdleMs === "number" && maxIdleMs > 0 ? maxIdleMs : DEFAULT_STALE_STASH_IDLE_MS;
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No tabs found" };

  const cutoff = Date.now() - thresholdMs;
  const stale = tabs.filter((tab) => {
    if (!tab || tab.id === undefined || tab.pinned || tab.active || tab.audible) return false;
    if (!tab.url || !/^https?:\/\//i.test(tab.url)) return false;
    const accessed = tab.lastAccessed || tabLastAccessedMap.get(tab.id) || 0;
    return accessed > 0 && accessed <= cutoff;
  });

  if (!stale.length) {
    const hours = Math.max(1, Math.round(thresholdMs / (60 * 60 * 1000)));
    return { ok: true, stashed: 0, message: `No stale tabs (idle ${hours}h+) to stash` };
  }

  return stashTabsList(stale);
}

async function openStashItem(stashId) {
  const stash = await getReadingStash();
  const idx = stash.findIndex((i) => i.id === stashId);
  if (idx === -1) return { ok: false, message: "Stash item not found" };
  const item = stash[idx];
  const activeTab = await getActiveTab();
  await chrome.tabs.create({
    windowId: activeTab ? activeTab.windowId : undefined,
    url: item.url,
    active: true,
  });
  stash.splice(idx, 1);
  await saveReadingStash(stash);
  return { ok: true, message: `Opened "${item.title}"` };
}

async function deleteStashItem(stashId) {
  const stash = await getReadingStash();
  const next = stash.filter((i) => i.id !== stashId);
  await saveReadingStash(next);
  return { ok: true, message: "Removed item from Reading Stash" };
}

async function exportReadingStashMarkdown() {
  const stash = await getReadingStash();
  if (!stash.length) return { ok: false, message: "Reading Stash is empty" };
  const md = stash.map((item) => `- ${formatMarkdownLink(item.title, item.url)}`).join("\n");
  await sendMessageToActiveContent({
    type: "OMARCHROME_COPY_TEXT",
    text: md,
    toastMessage: `Copied ${stash.length} stashed article(s) as Markdown`,
  });
  return { ok: true, text: md, message: `Exported ${stash.length} stashed article(s) as Markdown` };
}

async function loadStaleSleepEnabled() {
  if (staleSleepStateLoaded) return staleSleepEnabled;
  staleSleepStateLoaded = true;
  if (chrome.storage && chrome.storage.local) {
    try {
      const stored = await chrome.storage.local.get(STALE_SLEEP_STORAGE_KEY);
      if (typeof stored?.[STALE_SLEEP_STORAGE_KEY] === "boolean") {
        staleSleepEnabled = stored[STALE_SLEEP_STORAGE_KEY];
      }
    } catch {
      // Keep default true.
    }
  }
  return staleSleepEnabled;
}

async function toggleStaleSleepMode() {
  const current = await loadStaleSleepEnabled();
  const next = !current;
  staleSleepEnabled = next;
  staleSleepStateLoaded = true;
  if (chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ [STALE_SLEEP_STORAGE_KEY]: next });
  }
  return {
    ok: true,
    enabled: next,
    message: next ? "Auto-sleep for stale tabs enabled (24h)" : "Auto-sleep for stale tabs paused",
  };
}

async function discardStaleTabs(thresholdMs = STALE_TAB_THRESHOLD_MS) {
  const enabled = await loadStaleSleepEnabled();
  if (!enabled) return { ok: true, discarded: 0, message: "Auto-sleep is paused" };
  if (!chrome.tabs || typeof chrome.tabs.discard !== "function") {
    return { ok: false, discarded: 0, message: "Discard API unavailable" };
  }

  const now = Date.now();
  const tabs = await chrome.tabs.query({});
  let discarded = 0;
  for (const tab of tabs) {
    if (tab.id === undefined || tab.active || tab.pinned || tab.audible || tab.discarded) continue;
    const lastSeen = tab.lastAccessed || tabLastAccessedMap.get(tab.id) || now;
    if (now - lastSeen >= thresholdMs) {
      try {
        await chrome.tabs.discard(tab.id);
        discarded += 1;
      } catch {
        // Ignore non-discardable tabs.
      }
    }
  }
  return { ok: true, discarded, message: `Put ${discarded} stale tab(s) to sleep` };
}

// -----------------------------------------------------------------------------
// v3: Dual-Monitor Dual-Chrome (Send Tab to Other Window)
// -----------------------------------------------------------------------------

async function sendTabToOtherWindow() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const windows = await chrome.windows.getAll({
    populate: true,
    windowTypes: ["normal"],
  });
  const others = windows.filter((w) => w.id !== activeTab.windowId);
  if (!others.length) {
    return { ok: false, message: "No other Chrome window found (open Chrome on second monitor first)" };
  }

  const targetWin = others[0];
  await chrome.tabs.move(activeTab.id, { windowId: targetWin.id, index: -1 });
  await chrome.tabs.update(activeTab.id, { active: true });
  await chrome.windows.update(targetWin.id, { focused: true });
  return { ok: true, targetWindowId: targetWin.id, message: "Sent tab to other Chrome window" };
}

// -----------------------------------------------------------------------------
// v3: Extension Manager & Extension Profiles (chrome.management)
// -----------------------------------------------------------------------------

const extensionIconDataCache = new Map();
const extensionIconByIdCache = new Map();

function pickExtensionIconUrl(icons) {
  if (!Array.isArray(icons) || !icons.length) return "";
  const valid = icons
    .filter((i) => i && typeof i.url === "string" && i.url.length > 0)
    .sort((a, b) => (a.size || 0) - (b.size || 0));
  if (!valid.length) return "";
  const preferred = valid.find((i) => (i.size || 0) >= 32);
  return (preferred || valid[valid.length - 1]).url;
}

async function resolveExtensionIconsFromHost(extIds) {
  const missing = extIds.filter((id) => id && !extensionIconByIdCache.has(id));
  if (!missing.length) return;
  try {
    const resp = await sendNativeHostQuery({ type: "get-extension-icons", ids: missing }, 250);
    if (resp && resp.ok && resp.icons && typeof resp.icons === "object") {
      for (const id of missing) {
        const val = resp.icons[id];
        if (typeof val === "string" && val.startsWith("data:image/")) {
          extensionIconByIdCache.set(id, val);
        }
      }
    }
  } catch {
    // Host offline or unavailable; fall back cleanly below
  }
}

async function resolveExtensionIconDataUrl(iconUrl) {
  // Never call fetch() on chrome:// URLs — Chromium logs a permanent console
  // error in chrome://extensions even when caught. Local extension icons are
  // resolved safely via the Native Messaging host instead.
  if (!iconUrl || !/^https?:\/\//i.test(iconUrl)) return "";
  if (extensionIconDataCache.has(iconUrl)) {
    return extensionIconDataCache.get(iconUrl);
  }
  if (typeof fetch !== "function" || typeof btoa !== "function") {
    return "";
  }
  try {
    const response = await fetch(iconUrl);
    if (!response || !response.ok) {
      extensionIconDataCache.set(iconUrl, "");
      return "";
    }
    const contentType =
      (response.headers && typeof response.headers.get === "function"
        ? response.headers.get("content-type")
        : "") || "image/png";
    const mime = contentType.split(";")[0].trim() || "image/png";
    if (!mime.startsWith("image/")) {
      extensionIconDataCache.set(iconUrl, "");
      return "";
    }
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (!bytes.length) {
      extensionIconDataCache.set(iconUrl, "");
      return "";
    }
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const dataUrl = `data:${mime};base64,${btoa(binary)}`;
    extensionIconDataCache.set(iconUrl, dataUrl);
    return dataUrl;
  } catch {
    extensionIconDataCache.set(iconUrl, "");
    return "";
  }
}

async function getInstalledExtensions() {
  if (!chrome.management || typeof chrome.management.getAll !== "function") return [];
  try {
    const all = await chrome.management.getAll();
    const selfId = chrome.runtime && chrome.runtime.id;
    const filtered = all
      .filter((ext) => ext.type === "extension" && ext.id !== selfId)
      .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));

    await resolveExtensionIconsFromHost(filtered.map((ext) => ext.id));

    return Promise.all(
      filtered.map(async (ext) => {
        const iconUrl = pickExtensionIconUrl(ext.icons);
        const iconDataUrl =
          extensionIconByIdCache.get(ext.id) || (await resolveExtensionIconDataUrl(iconUrl));
        return {
          id: ext.id,
          name: ext.name || ext.id,
          version: ext.version || "",
          enabled: Boolean(ext.enabled),
          optionsUrl: ext.optionsUrl || "",
          description: ext.description || "",
          iconUrl,
          iconDataUrl,
        };
      })
    );
  } catch {
    return [];
  }
}

async function toggleExtensionEnabled(extensionId) {
  if (!chrome.management || typeof chrome.management.get !== "function") {
    return { ok: false, message: "Management API unavailable" };
  }
  const selfId = chrome.runtime && chrome.runtime.id;
  if (!extensionId || extensionId === selfId) {
    return { ok: false, message: "Cannot disable Omarchrome from inside itself" };
  }
  const info = await chrome.management.get(extensionId);
  const nextEnabled = !info.enabled;
  await chrome.management.setEnabled(extensionId, nextEnabled);
  return {
    ok: true,
    enabled: nextEnabled,
    name: info.name,
    message: `${nextEnabled ? "Enabled" : "Disabled"} extension "${info.name}"`,
  };
}

async function openExtensionOptions(extensionId) {
  if (!chrome.management || typeof chrome.management.get !== "function") {
    return { ok: false, message: "Management API unavailable" };
  }
  const info = await chrome.management.get(extensionId);
  const url = info.optionsUrl || `chrome://extensions/?id=${extensionId}`;
  await chrome.tabs.create({ url, active: true });
  return { ok: true, message: `Opened options for "${info.name}"` };
}

async function getExtensionProfiles() {
  if (!chrome.storage || !chrome.storage.local) return [];
  try {
    const stored = await chrome.storage.local.get(EXT_PROFILES_STORAGE_KEY);
    return Array.isArray(stored?.[EXT_PROFILES_STORAGE_KEY])
      ? stored[EXT_PROFILES_STORAGE_KEY]
      : [];
  } catch {
    return [];
  }
}

async function saveExtensionProfile(name) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return { ok: false, message: "Profile name is required" };
  const exts = await getInstalledExtensions();
  const enabledIds = exts.filter((e) => e.enabled).map((e) => e.id);
  const profiles = await getExtensionProfiles();
  const profile = {
    id: `extprof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    createdAt: Date.now(),
    enabledIds,
  };
  const next = [profile, ...profiles.filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase())];
  if (chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ [EXT_PROFILES_STORAGE_KEY]: next });
  }
  return {
    ok: true,
    profile,
    message: `Saved Extension Profile "${trimmed}" (${enabledIds.length} enabled)`,
  };
}

async function applyExtensionProfile(profileId) {
  const profiles = await getExtensionProfiles();
  const profile = profiles.find((p) => p.id === profileId);
  if (!profile) return { ok: false, message: "Extension profile not found" };

  const targetSet = new Set(profile.enabledIds || []);
  const exts = await getInstalledExtensions();
  let changed = 0;
  for (const ext of exts) {
    const shouldEnable = targetSet.has(ext.id);
    if (ext.enabled !== shouldEnable) {
      try {
        await chrome.management.setEnabled(ext.id, shouldEnable);
        changed += 1;
      } catch {
        // Ignore policy-locked extensions.
      }
    }
  }
  return {
    ok: true,
    changed,
    message: `Applied Extension Profile "${profile.name}" (${changed} extension(s) toggled)`,
  };
}

async function deleteExtensionProfile(profileId) {
  const profiles = await getExtensionProfiles();
  const next = profiles.filter((p) => p.id !== profileId);
  if (chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ [EXT_PROFILES_STORAGE_KEY]: next });
  }
  return { ok: true, message: "Deleted extension profile" };
}

function setupPeriodicAlarms() {
  if (!chrome.alarms || typeof chrome.alarms.create !== "function") return;
  try {
    chrome.alarms.create(ALARM_AUTO_SNAPSHOT, { periodInMinutes: 5 });
    chrome.alarms.create(ALARM_STALE_SLEEP, { periodInMinutes: 15 });
  } catch {
    // Ignore alarm registration errors in restricted test mocks.
  }
}

async function sortTabsByDomain() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const pinnedCount = tabs.filter((t) => t.pinned).length;
  const unpinned = tabs
    .filter((t) => !t.pinned && t.id !== undefined)
    .sort((a, b) => {
      const domA = extractDomain(a.url) || a.url || "";
      const domB = extractDomain(b.url) || b.url || "";
      const domCmp = domA.localeCompare(domB);
      if (domCmp !== 0) return domCmp;
      return (a.title || "").localeCompare(b.title || "");
    });

  for (let i = 0; i < unpinned.length; i += 1) {
    await chrome.tabs.move(unpinned[i].id, { index: pinnedCount + i });
  }
  return { ok: true, message: `Sorted ${unpinned.length} tab(s) by domain` };
}

async function discardInactiveTabs() {
  if (!chrome.tabs || typeof chrome.tabs.discard !== "function") {
    return { ok: false, message: "Tab discard API unavailable" };
  }

  const tabs = await queryFocusedWindowTabs();
  const candidates = tabs.filter(
    (t) =>
      t.id !== undefined &&
      !t.active &&
      !t.pinned &&
      !t.audible &&
      !t.discarded
  );

  let discarded = 0;
  for (const tab of candidates) {
    try {
      await chrome.tabs.discard(tab.id);
      discarded += 1;
    } catch {
      // Ignore tabs that cannot be discarded.
    }
  }
  return {
    ok: true,
    message: discarded ? `Discarded ${discarded} inactive tab(s)` : "No inactive tabs to discard",
  };
}

async function muteAllAudibleTabs() {
  const allTabs = await chrome.tabs.query({});
  const audibleTabs = allTabs.filter((t) => t.audible && t.id !== undefined);
  if (!audibleTabs.length) {
    return { ok: true, message: "No audible tabs found" };
  }

  const allAlreadyMuted = audibleTabs.every((t) => Boolean(t.mutedInfo && t.mutedInfo.muted));
  const nextMuted = !allAlreadyMuted;
  for (const tab of audibleTabs) {
    await chrome.tabs.update(tab.id, { muted: nextMuted });
  }
  return {
    ok: true,
    message: nextMuted
      ? `Muted ${audibleTabs.length} audible tab(s)`
      : `Unmuted ${audibleTabs.length} audible tab(s)`,
  };
}

async function copyActiveUrlAsMarkdown() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const text = formatMarkdownLink(activeTab.title || activeTab.url, activeTab.url || "");
  if (isInjectableUrl(activeTab.url)) {
    const res = await sendMessageToActiveContent({
      type: "OMARCHROME_RUN_PAGE_ACTION",
      actionId: "url-copy-markdown",
    });
    if (res && res.ok) {
      return { ok: true, text, message: res.message || "Copied Markdown link" };
    }
  }
  return { ok: true, text, message: "Prepared Markdown link" };
}

async function exportWindowTabsAsMarkdown() {
  const tabs = await queryFocusedWindowTabs();
  if (!tabs.length) return { ok: false, message: "No tabs to export" };

  tabs.sort((a, b) => a.index - b.index);
  const lines = tabs
    .filter((t) => Boolean(t.url))
    .map((t) => `- ${formatMarkdownLink(t.title || t.url, t.url)}`);
  const text = lines.join("\n");

  await sendMessageToActiveContent({
    type: "OMARCHROME_COPY_TEXT",
    text,
    toastMessage: `Exported ${lines.length} tab(s) as Markdown`,
  });

  return {
    ok: true,
    text,
    message: `Exported ${lines.length} tab(s) as Markdown`,
  };
}

// -----------------------------------------------------------------------------
// Workspace Sessions (chrome.storage.local)
// -----------------------------------------------------------------------------

async function getSavedSessions() {
  if (!chrome.storage || !chrome.storage.local) return [];
  try {
    const data = await chrome.storage.local.get(SESSIONS_STORAGE_KEY);
    const list = data ? data[SESSIONS_STORAGE_KEY] : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function writeSavedSessions(sessions) {
  if (!chrome.storage || !chrome.storage.local) {
    throw new Error("Storage API unavailable");
  }
  await chrome.storage.local.set({ [SESSIONS_STORAGE_KEY]: sessions });
}

function isSavableSessionUrl(url) {
  if (!url) return false;
  if (url.startsWith("chrome-extension://") && url.includes("palette.html")) return false;
  return true;
}

async function saveWorkspaceSession(name, scope = "window") {
  const trimmedName = String(name || "").trim();
  if (!trimmedName) {
    return { ok: false, message: "Session name cannot be empty" };
  }

  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const windowTabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  windowTabs.sort((a, b) => a.index - b.index);

  let targetTabs = windowTabs;
  if (scope === "group") {
    if (activeTab.groupId === undefined || activeTab.groupId === TAB_GROUP_ID_NONE) {
      return { ok: false, message: "Active tab is not in a tab group" };
    }
    targetTabs = windowTabs.filter((t) => t.groupId === activeTab.groupId);
  }

  const savedTabs = targetTabs
    .filter((t) => isSavableSessionUrl(t.url))
    .map((t) => ({
      title: t.title || t.url,
      url: t.url,
      pinned: Boolean(t.pinned),
    }));

  if (!savedTabs.length) {
    return { ok: false, message: "No savable tabs found" };
  }

  const sessions = await getSavedSessions();
  const session = {
    id: `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: trimmedName,
    createdAt: Date.now(),
    tabs: savedTabs,
  };
  sessions.unshift(session);
  await writeSavedSessions(sessions);

  return {
    ok: true,
    session,
    message: `Saved session "${trimmedName}" (${savedTabs.length} tabs)`,
  };
}

async function restoreWorkspaceSession(sessionId) {
  const sessions = await getSavedSessions();
  const session = sessions.find((s) => s.id === sessionId);
  if (!session || !Array.isArray(session.tabs) || !session.tabs.length) {
    return { ok: false, message: "Session not found" };
  }

  const activeTab = await getActiveTab();
  const windowId = activeTab ? activeTab.windowId : undefined;
  const createdIds = [];

  for (let i = 0; i < session.tabs.length; i += 1) {
    const entry = session.tabs[i];
    if (!entry || !entry.url) continue;
    const createProps = {
      url: entry.url,
      active: i === 0,
      pinned: Boolean(entry.pinned),
    };
    if (windowId !== undefined) createProps.windowId = windowId;
    const created = await chrome.tabs.create(createProps);
    if (created && created.id !== undefined) {
      createdIds.push(created.id);
    }
  }

  const unpinnedIds = createdIds.filter((_, idx) => !session.tabs[idx]?.pinned);
  if (unpinnedIds.length && typeof chrome.tabs.group === "function") {
    const groupOpts = { tabIds: unpinnedIds };
    if (windowId !== undefined) {
      groupOpts.createProperties = { windowId };
    }
    const groupId = await chrome.tabs.group(groupOpts);
    await chrome.tabGroups.update(groupId, { title: session.name, collapsed: false });
  }

  return {
    ok: true,
    message: `Restored session "${session.name}" (${createdIds.length} tabs)`,
  };
}

async function deleteWorkspaceSession(sessionId) {
  const sessions = await getSavedSessions();
  const next = sessions.filter((s) => s.id !== sessionId);
  if (next.length === sessions.length) {
    return { ok: false, message: "Session not found" };
  }
  await writeSavedSessions(next);
  return { ok: true, message: "Deleted workspace session" };
}

// -----------------------------------------------------------------------------
// CLI Bridge Actions (list-tabs, focus-tab, open-url)
// -----------------------------------------------------------------------------

async function listAllOpenTabs() {
  const [windows, tabs, groups] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ["normal"] }),
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
  ]);
  const normalWindowIds = new Set(windows.map((w) => w.id));
  const groupTitleById = new Map(groups.map((g) => [g.id, g.title || ""]));

  const list = tabs
    .filter((t) => normalWindowIds.has(t.windowId))
    .map((t) => ({
      id: t.id,
      windowId: t.windowId,
      title: t.title || t.url || "Untitled Tab",
      url: t.url || "",
      active: Boolean(t.active),
      pinned: Boolean(t.pinned),
      muted: Boolean(t.mutedInfo && t.mutedInfo.muted),
      groupTitle:
        t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE
          ? groupTitleById.get(t.groupId) || ""
          : "",
    }));

  return { ok: true, tabs: list, message: `Listed ${list.length} open tab(s)` };
}

async function focusTabById(tabId) {
  const numericId = Number(tabId);
  if (!Number.isFinite(numericId)) {
    return { ok: false, message: "Invalid tabId" };
  }
  const tab = await chrome.tabs.get(numericId);
  await activateTab(tab);
  return { ok: true, message: `Focused tab ${numericId}` };
}

async function openUrlInFocusedWindow(url) {
  const targetUrl = String(url || "").trim();
  if (!targetUrl) {
    return { ok: false, message: "Missing URL" };
  }
  const activeTab = await getActiveTab();
  const createProps = { url: targetUrl, active: true };
  if (activeTab && activeTab.windowId !== undefined) {
    createProps.windowId = activeTab.windowId;
  }
  await chrome.tabs.create(createProps);
  return { ok: true, message: `Opened ${targetUrl}` };
}

/**
 * Return tab groups in the given window sorted left-to-right by their first tab index.
 * @param {number} windowId
 * @returns {Promise<Array<{ group: chrome.tabGroups.TabGroup, tabs: chrome.tabs.Tab[], firstIndex: number }>>}
 */
async function getOrderedGroups(windowId) {
  const [groups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId }),
  ]);

  const tabsByGroup = new Map();
  for (const tab of tabs) {
    if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
      if (!tabsByGroup.has(tab.groupId)) {
        tabsByGroup.set(tab.groupId, []);
      }
      tabsByGroup.get(tab.groupId).push(tab);
    }
  }

  return groups
    .map((group) => {
      const groupTabs = (tabsByGroup.get(group.id) || []).sort((a, b) => a.index - b.index);
      const firstIndex = groupTabs.length ? groupTabs[0].index : Number.MAX_SAFE_INTEGER;
      return { group, tabs: groupTabs, firstIndex };
    })
    .sort((a, b) => a.firstIndex - b.firstIndex);
}

/**
 * Switch workspace to the Nth tab group (1-indexed): expand it, collapse all
 * other groups, and focus a tab inside the target group.
 * @param {number} slotNumber 1..9
 */
async function switchWorkspaceGroup(slotNumber) {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const ordered = await getOrderedGroups(activeTab.windowId);
  const target = ordered[slotNumber - 1];
  if (!target || !target.tabs.length) {
    return { ok: false, message: `Group ${slotNumber} does not exist` };
  }

  const targetTab = target.tabs.find((t) => t.active) || target.tabs[0];
  await chrome.tabGroups.update(target.group.id, { collapsed: false });
  await chrome.tabs.update(targetTab.id, { active: true });

  for (const entry of ordered) {
    if (entry.group.id !== target.group.id) {
      try {
        await chrome.tabGroups.update(entry.group.id, { collapsed: true });
      } catch {
        // Ignore transient group update errors.
      }
    }
  }

  const label = target.group.title ? ` (${target.group.title})` : "";
  return { ok: true, message: `Workspace: Group ${slotNumber}${label}` };
}

/**
 * Move the active tab into the Nth tab group (1-indexed).
 * Creates a new group if slot N does not exist yet.
 * @param {number} slotNumber 1..9
 */
async function moveTabToWorkspaceGroup(slotNumber) {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const ordered = await getOrderedGroups(activeTab.windowId);
  const target = ordered[slotNumber - 1];

  if (target) {
    await chrome.tabs.group({ groupId: target.group.id, tabIds: [activeTab.id] });
    await chrome.tabGroups.update(target.group.id, { collapsed: false });
    const label = target.group.title ? ` (${target.group.title})` : "";
    return { ok: true, message: `Moved tab to Group ${slotNumber}${label}` };
  }

  const newGroupId = await chrome.tabs.group({
    createProperties: { windowId: activeTab.windowId },
    tabIds: [activeTab.id],
  });
  await chrome.tabGroups.update(newGroupId, {
    title: `Group ${slotNumber}`,
    collapsed: false,
  });
  return { ok: true, message: `Created Group ${slotNumber} for active tab` };
}

/**
 * Collapse all tab groups in the current window.
 */
async function collapseAllGroups() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const groups = await chrome.tabGroups.query({ windowId: activeTab.windowId });
  if (!groups.length) {
    return { ok: true, message: "No tab groups to collapse" };
  }

  await focusSafeTabBeforeCollapse(
    activeTab.windowId,
    new Set(groups.map((g) => g.id))
  );

  for (const group of groups) {
    try {
      await chrome.tabGroups.update(group.id, { collapsed: true });
    } catch {
      // Ignore if group cannot be collapsed.
    }
  }
  return { ok: true, message: `Collapsed ${groups.length} tab group(s)` };
}

/**
 * Tear off the active tab into a new standalone browser window.
 */
async function tearOffActiveTab() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return { ok: false, message: "No active tab found" };
  }

  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  if (tabs.length <= 1) {
    return { ok: false, message: "Tab is already in its own window" };
  }

  await chrome.windows.create({ tabId: activeTab.id, focused: true });
  return { ok: true, message: "Tore off tab into new window" };
}

/**
 * Merge all tabs from the current window into the main browser window
 * (the other normal window with the most tabs).
 */
async function mergeWindowIntoMain() {
  const activeTab = await getActiveTab();
  if (!activeTab) return { ok: false, message: "No active tab found" };

  const windows = await chrome.windows.getAll({
    populate: true,
    windowTypes: ["normal"],
  });

  const candidates = windows.filter((w) => w.id !== activeTab.windowId);
  if (!candidates.length) {
    return { ok: false, message: "No other browser window to merge into" };
  }

  candidates.sort((a, b) => (b.tabs?.length || 0) - (a.tabs?.length || 0));
  const mainWindow = candidates[0];
  const sourceTabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  sourceTabs.sort((a, b) => a.index - b.index);

  const tabIds = sourceTabs.map((t) => t.id).filter((id) => id !== undefined);
  if (!tabIds.length) return { ok: false, message: "No tabs to merge" };

  await chrome.tabs.move(tabIds, { windowId: mainWindow.id, index: -1 });
  await chrome.tabs.update(activeTab.id, { active: true });
  await chrome.windows.update(mainWindow.id, { focused: true });

  return { ok: true, message: `Merged ${tabIds.length} tab(s) into main window` };
}

/**
 * Flatten the Chrome bookmarks tree into a simple list of URL entries.
 * @param {chrome.bookmarks.BookmarkTreeNode[]} nodes
 * @param {Array<{ id: string, title: string, url: string }>} out
 * @param {number} limit
 */
function flattenBookmarks(nodes, out, limit) {
  for (const node of nodes) {
    if (out.length >= limit) return;
    if (node.url) {
      out.push({
        id: node.id,
        title: node.title || node.url,
        url: node.url,
      });
    }
    if (node.children) {
      flattenBookmarks(node.children, out, limit);
    }
  }
}

/**
 * Gather open tabs, tab groups, bookmarks, recent history, saved sessions, and
 * active Omarchy theme for the command palette.
 */
async function getPaletteData() {
  const [
    tabs,
    groups,
    bookmarkTree,
    historyItems,
    activeTab,
    sessions,
    stash,
    snapshots,
    extensions,
    extensionProfiles,
    actionFrecency,
  ] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
    chrome.bookmarks.getTree(),
    chrome.history.search({ text: "", maxResults: 100 }),
    getActiveTab(),
    getSavedSessions(),
    getReadingStash(),
    getStoredAutoSnapshots(),
    getInstalledExtensions(),
    getExtensionProfiles(),
    getActionFrecency(),
  ]);

  if (!cachedTheme) {
    await requestThemeFromHost();
  }

  const windowIds = [];
  for (const tab of tabs) {
    if (tab.windowId !== undefined && !windowIds.includes(tab.windowId)) {
      windowIds.push(tab.windowId);
    }
  }
  const multiWindow = windowIds.length > 1;
  const windowLabelMap = new Map();
  windowIds.forEach((wid, idx) => windowLabelMap.set(wid, `W${idx + 1}`));

  const groupMap = new Map();
  for (const group of groups) {
    groupMap.set(group.id, {
      id: group.id,
      title: group.title || "",
      color: group.color || "grey",
      collapsed: group.collapsed,
      windowId: group.windowId,
    });
  }

  const openTabs = tabs
    .map((tab, originalIndex) => {
      const group = tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE
        ? groupMap.get(tab.groupId)
        : null;
      const lastAccessed = Number(tab.lastAccessed || tabLastAccessedMap.get(tab.id) || 0);
      return {
        id: tab.id,
        windowId: tab.windowId,
        windowLabel: multiWindow ? windowLabelMap.get(tab.windowId) || "" : "",
        title: tab.title || tab.url || "Untitled Tab",
        url: tab.url || "",
        favIconUrl: tab.favIconUrl || "",
        active: Boolean(tab.active && activeTab && tab.id === activeTab.id),
        pinned: Boolean(tab.pinned),
        muted: Boolean(tab.mutedInfo && tab.mutedInfo.muted),
        audible: Boolean(tab.audible),
        lastAccessed,
        groupTitle: group ? (group.title || "Group") : "",
        groupId: group ? group.id : -1,
        groupColor: group ? (group.color || "grey") : "",
        groupCollapsed: group ? Boolean(group.collapsed) : false,
        _originalIndex: originalIndex,
      };
    })
    .sort((a, b) => {
      if (a.lastAccessed !== b.lastAccessed) {
        return b.lastAccessed - a.lastAccessed;
      }
      return a._originalIndex - b._originalIndex;
    })
    .map(({ _originalIndex, ...rest }) => rest);

  const bookmarks = [];
  flattenBookmarks(bookmarkTree, bookmarks, 400);

  const history = historyItems
    .filter((item) => Boolean(item.url))
    .map((item) => ({
      id: item.id,
      title: item.title || item.url,
      url: item.url,
      lastVisitTime: item.lastVisitTime || 0,
    }));

  const snapshotSummaries = snapshots.slice(0, MAX_AUTO_SNAPSHOTS).map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    windowId: s.windowId !== undefined ? s.windowId : null,
    windowLabel: s.windowLabel || "",
    windowTitle: s.windowTitle || "",
    windowCount: s.windowCount || (Array.isArray(s.windows) ? s.windows.length : 1),
    tabCount: s.tabCount || 0,
    pinnedCount: s.pinnedCount || 0,
    groupCount: s.groupCount || 0,
  }));

  let hideBridgeHint = false;
  try {
    const stored = await chrome.storage.local.get("omarchrome_hide_bridge_hint");
    hideBridgeHint = Boolean(stored && stored.omarchrome_hide_bridge_hint);
  } catch {
    hideBridgeHint = false;
  }

  return {
    activeTabId: activeTab ? activeTab.id : null,
    theme: cachedTheme,
    tabs: openTabs,
    sessions,
    stash,
    snapshots: snapshotSummaries,
    extensions,
    extensionProfiles,
    actionFrecency,
    bookmarks,
    history,
    nativeConnected: Boolean(nativePort),
    hideBridgeHint,
    extensionId: (chrome.runtime && chrome.runtime.id) || "",
  };
}

/**
 * Execute a built-in Omarchrome palette or Native Messaging action.
 * @param {string} actionId
 * @param {Record<string, unknown>} [options]
 */
async function executeAction(actionId, options = {}) {
  const switchMatch = /^workspace-switch-([1-9])$/.exec(actionId);
  if (switchMatch) {
    return switchWorkspaceGroup(Number(switchMatch[1]));
  }

  const moveMatch = /^workspace-move-([1-9])$/.exec(actionId);
  if (moveMatch) {
    return moveTabToWorkspaceGroup(Number(moveMatch[1]));
  }

  const groupOrTabMatch = /^group-or-tab-([1-9])$/.exec(actionId);
  if (groupOrTabMatch) {
    return switchGroupOrTab(Number(groupOrTabMatch[1]));
  }

  switch (actionId) {
    case "smart-close":
      return handleSmartClose();

    case "tab-prev":
      return handleTabSwitch("prev", { signalEdge: Boolean(options.signalEdge) });

    case "tab-next":
      return handleTabSwitch("next", { signalEdge: Boolean(options.signalEdge) });

    case "tab-move-prev":
      return moveActiveTab("prev");

    case "tab-move-next":
      return moveActiveTab("next");

    case "pop-or-pip":
      return sendMessageToActiveContent({
        type: "OMARCHROME_RUN_PAGE_ACTION",
        actionId: "media-toggle-pip",
      });

    case "group-toggle":
      return toggleActiveTabGroup();

    case "group-ungroup-or-tearoff":
      return ungroupOrTearOffActiveTab();

    case "group-auto-organize":
      return runManualAutoGroup();

    case "group-toggle-auto":
      return toggleAutoGroupMode();

    case "group-sync-rules":
    case "group-learn-rules":
      return syncRulesAndOrganize(options);

    case "group-ungroup-all":
      return ungroupAllTabs();

    case "group-toggle-focus":
      return toggleFocusMode();

    case "group-assign-site":
      return assignCurrentSiteToCategory(options.category, options.color);

    case "snapshot-capture-now":
      return captureAutoSnapshot({ force: true });

    case "stash-active-tab":
      return stashActiveTab();

    case "stash-active-group":
      return stashActiveGroup();

    case "stash-stale-tabs":
      return stashStaleTabs(options.maxIdleMs);

    case "stash-export-markdown":
      return exportReadingStashMarkdown();

    case "tab-send-other-window":
      return sendTabToOtherWindow();

    case "tab-toggle-auto-sleep":
      return toggleStaleSleepMode();

    case "group-tab-next":
      return cycleGroupOrWindowTab("next");

    case "group-tab-prev":
      return cycleGroupOrWindowTab("prev");

    case "history-back":
      return navigateTabHistory("back");

    case "history-forward":
      return navigateTabHistory("forward");

    case "tab-tear-or-merge":
      return tearOrMergeActiveTab();

    case "toggle-palette":
      return handleTogglePalette(options);

    case "toggle-cheatsheet":
      return handleToggleCheatsheet(options);

    case "tab-deduplicate":
      return deduplicateTabs();

    case "tab-group-by-domain":
      return groupTabsByDomain();

    case "tab-sort-by-domain":
      return sortTabsByDomain();

    case "tab-discard-inactive":
      return discardInactiveTabs();

    case "media-mute-all-audible":
      return muteAllAudibleTabs();

    case "url-copy-markdown":
      return copyActiveUrlAsMarkdown();

    case "tab-export-markdown":
      return exportWindowTabsAsMarkdown();

    case "list-tabs":
      return listAllOpenTabs();

    case "focus-tab":
      return focusTabById(options.tabId);

    case "open-url":
      return openUrlInFocusedWindow(options.url);

    case "tab-new": {
      const activeTab = await getActiveTab();
      const createProps = activeTab && activeTab.windowId !== undefined
        ? { windowId: activeTab.windowId, active: true }
        : { active: true };
      await chrome.tabs.create(createProps);
      return { ok: true, message: "Opened new tab" };
    }

    case "tab-reopen": {
      if (!chrome.sessions || typeof chrome.sessions.restore !== "function") {
        return { ok: false, message: "Sessions API unavailable" };
      }
      try {
        const restored = await chrome.sessions.restore();
        if (!restored) {
          return { ok: false, message: "No recently closed tab to reopen" };
        }
        return { ok: true, message: "Reopened closed tab" };
      } catch {
        return { ok: false, message: "No recently closed tab to reopen" };
      }
    }

    case "tab-mru":
      return switchToMruTab();

    case "tab-reload":
    case "tab-hard-reload": {
      const activeTab = await getActiveTab();
      if (!activeTab || activeTab.id === undefined) {
        return { ok: false, message: "No active tab found" };
      }
      const bypassCache = actionId === "tab-hard-reload" || Boolean(options.bypassCache);
      await chrome.tabs.reload(activeTab.id, { bypassCache });
      return { ok: true, message: bypassCache ? "Hard reloaded tab" : "Reloaded tab" };
    }

    case "url-copy-clean":
    case "media-toggle-pip":
      return sendMessageToActiveContent({
        type: "OMARCHROME_RUN_PAGE_ACTION",
        actionId,
      });

    case "layout-tabs-auto":
      return setTabOrientation("auto");

    case "layout-tabs-horizontal":
      return setTabOrientation("horizontal");

    case "layout-tabs-vertical":
      return setTabOrientation("vertical");

    case "workspace-collapse-all":
      return collapseAllGroups();

    case "tab-tear-off":
      return tearOffActiveTab();

    case "tab-merge-main":
      return mergeWindowIntoMain();

    case "tab-toggle-mute": {
      const activeTab = await getActiveTab();
      if (!activeTab || activeTab.id === undefined) {
        return { ok: false, message: "No active tab found" };
      }
      const nextMuted = !(activeTab.mutedInfo && activeTab.mutedInfo.muted);
      await chrome.tabs.update(activeTab.id, { muted: nextMuted });
      return { ok: true, message: nextMuted ? "Tab muted" : "Tab unmuted" };
    }

    case "tab-toggle-pin": {
      const activeTab = await getActiveTab();
      if (!activeTab || activeTab.id === undefined) {
        return { ok: false, message: "No active tab found" };
      }
      const nextPinned = !activeTab.pinned;
      await chrome.tabs.update(activeTab.id, { pinned: nextPinned });
      return { ok: true, message: nextPinned ? "Tab pinned" : "Tab unpinned" };
    }

    case "tab-duplicate": {
      const activeTab = await getActiveTab();
      if (!activeTab || activeTab.id === undefined) {
        return { ok: false, message: "No active tab found" };
      }
      await chrome.tabs.duplicate(activeTab.id);
      return { ok: true, message: "Tab duplicated" };
    }

    case "tab-close-others": {
      const activeTab = await getActiveTab();
      if (!activeTab || activeTab.id === undefined) {
        return { ok: false, message: "No active tab found" };
      }
      const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
      const toClose = tabs
        .filter((t) => t.id !== activeTab.id && !t.pinned)
        .map((t) => t.id)
        .filter((id) => id !== undefined);
      if (!toClose.length) {
        return { ok: true, message: "No other unpinned tabs to close" };
      }
      await chrome.tabs.remove(toClose);
      return { ok: true, message: `Closed ${toClose.length} other tab(s)` };
    }

    default:
      return { ok: false, message: `Unknown action: ${actionId}` };
  }
}

// -----------------------------------------------------------------------------
// Native Messaging Host Connection Manager
// -----------------------------------------------------------------------------

const TAB_ORIENTATION_MESSAGES = {
  auto: "Tab direction: Auto (follows Chrome vertical/horizontal tabs)",
  horizontal: "Tab direction: Horizontal (Super+Left/Right)",
  vertical: "Tab direction: Vertical (Super+Up/Down)",
};

function setTabOrientation(mode) {
  if (!nativePort) {
    return { ok: false, message: "Native host not connected" };
  }
  try {
    nativePort.postMessage({ type: "set-tab-orientation", mode });
    return {
      ok: true,
      message: TAB_ORIENTATION_MESSAGES[mode] || `Tab direction: ${mode}`,
    };
  } catch {
    return { ok: false, message: "Native host not connected" };
  }
}

function requestThemeFromHost(timeoutMs = 80) {
  if (!nativePort) return Promise.resolve(cachedTheme);

  const reqId = `theme_${++nativeReqSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingNativeRequests.delete(reqId);
      resolve(cachedTheme);
    }, timeoutMs);

    pendingNativeRequests.set(reqId, (msg) => {
      clearTimeout(timer);
      if (msg && msg.theme && typeof msg.theme === "object") {
        cachedTheme = msg.theme;
      }
      resolve(cachedTheme);
    });

    try {
      nativePort.postMessage({ type: "get-theme", id: reqId });
    } catch {
      clearTimeout(timer);
      pendingNativeRequests.delete(reqId);
      resolve(cachedTheme);
    }
  });
}

function scheduleNativeReconnect() {
  if (nativeReconnectTimer !== null) return;
  const delay = nativeReconnectDelayMs;
  nativeReconnectDelayMs = Math.min(nativeReconnectDelayMs * 2, NATIVE_RECONNECT_MAX_MS);
  nativeReconnectTimer = setTimeout(() => {
    nativeReconnectTimer = null;
    connectNativeHost();
setupPeriodicAlarms();
  }, delay);
}

function connectNativeHost() {
  if (nativePort) return nativePort;
  if (!chrome.runtime || typeof chrome.runtime.connectNative !== "function") {
    return null;
  }

  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort = port;

    port.onMessage.addListener((message) => {
      nativeReconnectDelayMs = NATIVE_RECONNECT_BASE_MS;
      if (!message || typeof message !== "object") return;

      if (message.id && pendingNativeRequests.has(message.id)) {
        const resolver = pendingNativeRequests.get(message.id);
        pendingNativeRequests.delete(message.id);
        resolver(message);
        return;
      }

      if (typeof message.action !== "string" || !message.action) return;

      const reqId = message.id ?? null;
      const action = message.action;
      const args = message.args && typeof message.args === "object" ? message.args : {};

      if (args.theme && typeof args.theme === "object") {
        cachedTheme = args.theme;
      }

      (async () => {
        let reply;
        try {
          const result = await executeAction(action, { ...args, signalEdge: false });
          reply = {
            id: reqId,
            ok: Boolean(result && result.ok),
            edge: result && result.edge ? result.edge : null,
            message: (result && result.message) || "",
          };
          if (result && Array.isArray(result.tabs)) {
            reply.tabs = result.tabs;
          }
          if (result && typeof result.text === "string") {
            reply.text = result.text;
          }
        } catch (err) {
          reply = {
            id: reqId,
            ok: false,
            edge: null,
            message: err instanceof Error ? err.message : String(err),
          };
        }

        try {
          port.postMessage(reply);
        } catch {
          // Port disconnected before response could be delivered.
        }
      })();
    });

    port.onDisconnect.addListener(() => {
      // Read lastError to suppress unchecked runtime.lastError warnings when host is absent.
      void chrome.runtime.lastError;
      if (nativePort === port) {
        nativePort = null;
      }
      scheduleNativeReconnect();
    });

    return port;
  } catch {
    nativePort = null;
    scheduleNativeReconnect();
    return null;
  }
}

// -----------------------------------------------------------------------------
// Chrome Event Listeners
// -----------------------------------------------------------------------------

if (chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    tabLastAccessedMap.set(tabId, Date.now());
    recordTabActivation(windowId, tabId);
    applyFocusModeForTab(windowId, tabId).catch(() => {});
  });
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm) return;
    if (alarm.name === ALARM_AUTO_SNAPSHOT) {
      captureAutoSnapshot({ force: false }).catch(() => {});
    } else if (alarm.name === ALARM_STALE_SLEEP) {
      discardStaleTabs().catch(() => {});
    }
  });
}

if (chrome.tabs && chrome.tabs.onCreated) {
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab && tab.id !== undefined && tab.openerTabId !== undefined) {
      openerChildTabIds.add(tab.id);
    }
  });
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
    removeTabFromMru(tabId, removeInfo ? removeInfo.windowId : undefined);
    detachedTabIds.delete(tabId);
    openerChildTabIds.delete(tabId);
    dissolvingTabIds.delete(tabId);
    tabLastAccessedMap.delete(tabId);
    if (removeInfo && !removeInfo.isWindowClosing && removeInfo.windowId !== undefined) {
      scheduleAutoGroup(removeInfo.windowId);
      scheduleAutoSnapshot();
    }
  });
}

if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!tab || tab.windowId === undefined) return;
    if (changeInfo.groupId === TAB_GROUP_ID_NONE && !dissolvingTabIds.has(tabId)) {
      detachedTabIds.add(tabId);
      scheduleAutoGroup(tab.windowId);
      return;
    }
    if (changeInfo.groupId !== undefined && changeInfo.groupId !== TAB_GROUP_ID_NONE) {
      detachedTabIds.delete(tabId);
      if (!programmaticGroupingTabIds.has(tabId)) {
        logManualGroupEvent(tab, changeInfo.groupId).catch(() => {});
      }
      return;
    }
    if (changeInfo.url || changeInfo.status === "complete") {
      scheduleAutoGroup(tab.windowId);
    }
  });
}

if (chrome.tabGroups && chrome.tabGroups.onRemoved) {
  chrome.tabGroups.onRemoved.addListener((group) => {
    if (group && group.id !== undefined) {
      autoManagedGroups.delete(group.id);
    }
  });
}

if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener((windowId) => {
    windowMruMap.delete(windowId);
    if (standalonePopupWindowId === windowId) {
      standalonePopupWindowId = null;
    }
  });
}

if (chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    connectNativeHost();
setupPeriodicAlarms();
  });
}

if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    connectNativeHost();
setupPeriodicAlarms();
  });
}

chrome.commands.onCommand.addListener((command) => {
  switch (command) {
    case "smart-close":
      handleSmartClose();
      break;
    case "toggle-palette":
      handleTogglePalette();
      break;
    case "tab-prev":
      handleTabSwitch("prev", { signalEdge: true });
      break;
    case "tab-next":
      handleTabSwitch("next", { signalEdge: true });
      break;
    default:
      break;
  }
});

let cachedPaletteCss = null;

async function getPaletteCss() {
  if (cachedPaletteCss !== null) return cachedPaletteCss;
  const cssUrl = chrome.runtime.getURL("palette.css");
  const response = await fetch(cssUrl);
  cachedPaletteCss = await response.text();
  return cachedPaletteCss;
}

connectNativeHost();
setupPeriodicAlarms();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  (async () => {
    try {
      switch (message.type) {
        case "OMARCHROME_GET_PALETTE_DATA": {
          const data = await getPaletteData();
          sendResponse({ ok: true, data });
          break;
        }

        case "OMARCHROME_GET_PALETTE_CSS": {
          const css = await getPaletteCss();
          sendResponse({ ok: true, css });
          break;
        }

        case "OMARCHROME_SWITCH_TAB": {
          const tab = await chrome.tabs.get(message.tabId);
          await activateTab(tab);
          sendResponse({ ok: true });
          break;
        }

        case "OMARCHROME_OPEN_URL": {
          await chrome.tabs.create({ url: message.url, active: true });
          sendResponse({ ok: true });
          break;
        }

        case "OMARCHROME_EXECUTE_ACTION": {
          recordActionFrecency(message.actionId).catch(() => {});
          const result = await executeAction(message.actionId, message.args || {});
          sendResponse(result);
          break;
        }

        case "OMARCHROME_CLOSE_TAB": {
          await chrome.tabs.remove(message.tabId);
          sendResponse({ ok: true });
          break;
        }

        case "OMARCHROME_TOGGLE_TAB_MUTE": {
          const tab = await chrome.tabs.get(message.tabId);
          const nextMuted = !(tab.mutedInfo && tab.mutedInfo.muted);
          await chrome.tabs.update(tab.id, { muted: nextMuted });
          sendResponse({ ok: true, muted: nextMuted });
          break;
        }

        case "OMARCHROME_TOGGLE_TAB_PIN": {
          const tab = await chrome.tabs.get(message.tabId);
          const nextPinned = !tab.pinned;
          await chrome.tabs.update(tab.id, { pinned: nextPinned });
          sendResponse({ ok: true, pinned: nextPinned });
          break;
        }

        case "OMARCHROME_SAVE_SESSION": {
          const result = await saveWorkspaceSession(message.name, message.scope || "window");
          sendResponse(result);
          break;
        }

        case "OMARCHROME_RESTORE_SESSION": {
          const result = await restoreWorkspaceSession(message.sessionId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_DELETE_SESSION": {
          const result = await deleteWorkspaceSession(message.sessionId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_ASSIGN_SITE_CATEGORY": {
          const result = await assignCurrentSiteToCategory(message.category, message.color);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_RESTORE_SNAPSHOT": {
          const result = await restoreAutoSnapshot(message.snapshotId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_OPEN_STASH_ITEM": {
          const result = await openStashItem(message.stashId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_DELETE_STASH_ITEM": {
          const result = await deleteStashItem(message.stashId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_TOGGLE_EXTENSION": {
          const result = await toggleExtensionEnabled(message.extensionId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_OPEN_EXTENSION_OPTIONS": {
          const result = await openExtensionOptions(message.extensionId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_SAVE_EXT_PROFILE": {
          const result = await saveExtensionProfile(message.name);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_APPLY_EXT_PROFILE": {
          const result = await applyExtensionProfile(message.profileId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_DELETE_EXT_PROFILE": {
          const result = await deleteExtensionProfile(message.profileId);
          sendResponse(result);
          break;
        }

        case "OMARCHROME_GET_THEME": {
          const theme = cachedTheme || (await requestThemeFromHost());
          sendResponse({ ok: true, theme });
          break;
        }

        case "OMARCHROME_DISMISS_BRIDGE_HINT": {
          try {
            await chrome.storage.local.set({ omarchrome_hide_bridge_hint: true });
          } catch {
            // Ignore storage failures in restricted contexts.
          }
          sendResponse({ ok: true });
          break;
        }

        default:
          sendResponse({ ok: false, message: `Unhandled message type: ${message.type}` });
          break;
      }
    } catch (err) {
      sendResponse({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  })();

  return true;
});
