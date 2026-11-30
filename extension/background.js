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

// Per-window MRU tab stack (index 0 is the current active tab, index 1 is the previous active tab)
const windowMruMap = new Map();
let nativePort = null;
let nativeReconnectTimer = null;
let nativeReconnectDelayMs = NATIVE_RECONNECT_BASE_MS;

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
 * Toggle the Shadow DOM command palette on the active tab.
 * Injects content.js on demand if the tab was opened prior to extension load.
 */
async function handleTogglePalette() {
  return sendMessageToActiveContent({ type: "OMARCHROME_TOGGLE_PALETTE" });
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
    await chrome.tabs.ungroup([activeTab.id]);
    return { ok: true, message: "Removed tab from group" };
  }

  return tearOffActiveTab();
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
 * Gather open tabs, tab groups, bookmarks, and recent history for the command palette.
 */
async function getPaletteData() {
  const [tabs, groups, bookmarkTree, historyItems, activeTab] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
    chrome.bookmarks.getTree(),
    chrome.history.search({ text: "", maxResults: 100 }),
    getActiveTab(),
  ]);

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

  const openTabs = tabs.map((tab) => {
    const group = tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE
      ? groupMap.get(tab.groupId)
      : null;
    return {
      id: tab.id,
      windowId: tab.windowId,
      title: tab.title || tab.url || "Untitled Tab",
      url: tab.url || "",
      active: Boolean(tab.active && activeTab && tab.id === activeTab.id),
      pinned: Boolean(tab.pinned),
      muted: Boolean(tab.mutedInfo && tab.mutedInfo.muted),
      groupTitle: group ? (group.title || "Group") : "",
    };
  });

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

  return {
    activeTabId: activeTab ? activeTab.id : null,
    tabs: openTabs,
    bookmarks,
    history,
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
      return handleTogglePalette();

    case "toggle-cheatsheet":
      return sendMessageToActiveContent({
        type: "OMARCHROME_TOGGLE_CHEATSHEET",
        orientation: typeof options.orientation === "string" ? options.orientation : "auto",
      });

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

function scheduleNativeReconnect() {
  if (nativeReconnectTimer !== null) return;
  const delay = nativeReconnectDelayMs;
  nativeReconnectDelayMs = Math.min(nativeReconnectDelayMs * 2, NATIVE_RECONNECT_MAX_MS);
  nativeReconnectTimer = setTimeout(() => {
    nativeReconnectTimer = null;
    connectNativeHost();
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
      if (typeof message.action !== "string" || !message.action) return;

      const reqId = message.id ?? null;
      const action = message.action;
      const args = message.args && typeof message.args === "object" ? message.args : {};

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
    recordTabActivation(windowId, tabId);
  });
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
    removeTabFromMru(tabId, removeInfo ? removeInfo.windowId : undefined);
  });
}

if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener((windowId) => {
    windowMruMap.delete(windowId);
  });
}

if (chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    connectNativeHost();
  });
}

if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    connectNativeHost();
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

connectNativeHost();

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
          const result = await executeAction(message.actionId);
          sendResponse(result);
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
