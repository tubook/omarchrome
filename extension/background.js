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
 * Retrieve the currently active tab in the focused window.
 * @returns {Promise<chrome.tabs.Tab | null>}
 */
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

/**
 * Smart Close: close the active tab when multiple tabs exist, or close the
 * entire browser window when only a single tab remains.
 */
async function handleSmartClose() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  if (!tabs.length) return;

  const activeTab = tabs.find((t) => t.active) || tabs[0];
  if (tabs.length > 1) {
    await chrome.tabs.remove(activeTab.id);
  } else {
    await chrome.windows.remove(activeTab.windowId);
  }
}

/**
 * Switch to the previous or next tab in the current window.
 * When already at the leftmost or rightmost tab, signals Hyprland via title marker.
 *
 * @param {"prev" | "next"} direction
 */
async function handleTabSwitch(direction) {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  if (!tabs.length) return;

  tabs.sort((a, b) => a.index - b.index);
  const activePos = tabs.findIndex((t) => t.active);
  if (activePos === -1) return;

  const activeTab = tabs[activePos];

  if (direction === "prev") {
    if (activePos === 0) {
      await signalWindowEdge(activeTab.id, EDGE_LEFT_MARKER);
      return;
    }
    const target = tabs[activePos - 1];
    await activateTab(target);
  } else {
    if (activePos === tabs.length - 1) {
      await signalWindowEdge(activeTab.id, EDGE_RIGHT_MARKER);
      return;
    }
    const target = tabs[activePos + 1];
    await activateTab(target);
  }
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
 * Toggle the Shadow DOM command palette on the active tab.
 * Injects content.js on demand if the tab was opened prior to extension load.
 */
async function handleTogglePalette() {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) return;
  if (!isInjectableUrl(activeTab.url)) return;

  try {
    await chrome.tabs.sendMessage(activeTab.id, { type: "OMARCHROME_TOGGLE_PALETTE" });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"],
      });
      await chrome.tabs.sendMessage(activeTab.id, { type: "OMARCHROME_TOGGLE_PALETTE" });
    } catch {
      // Tab is restricted or closed before injection finished.
    }
  }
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
 * Execute a built-in Omarchrome palette action.
 * @param {string} actionId
 */
async function executeAction(actionId) {
  const switchMatch = /^workspace-switch-([1-9])$/.exec(actionId);
  if (switchMatch) {
    return switchWorkspaceGroup(Number(switchMatch[1]));
  }

  const moveMatch = /^workspace-move-([1-9])$/.exec(actionId);
  if (moveMatch) {
    return moveTabToWorkspaceGroup(Number(moveMatch[1]));
  }

  switch (actionId) {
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
// Chrome Event Listeners
// -----------------------------------------------------------------------------

chrome.commands.onCommand.addListener((command) => {
  switch (command) {
    case "smart-close":
      handleSmartClose();
      break;
    case "toggle-palette":
      handleTogglePalette();
      break;
    case "tab-prev":
      handleTabSwitch("prev");
      break;
    case "tab-next":
      handleTabSwitch("next");
      break;
    default:
      break;
  }
});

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
