/**
 * Omarchrome - Content Script
 * Provides the Shadow DOM Walker-style command palette, Alt+1..9 workspace
 * shortcuts, tracking-parameter URL cleaner, and HTML5 Video Picture-in-Picture.
 */

(() => {
  if (window.__omarchromeContentLoaded) return;
  window.__omarchromeContentLoaded = true;

  const HOST_ID = "omarchrome-palette-host";
  const MAX_RENDERED_ITEMS = 60;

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

  /**
   * Build the complete list of built-in English command palette actions.
   */
  function buildBuiltinActions() {
    const actions = [];

    for (let i = 1; i <= 9; i += 1) {
      actions.push({
        id: `action:workspace-switch-${i}`,
        type: "action",
        actionId: `workspace-switch-${i}`,
        title: `Workspace: Switch to Group ${i}`,
        subtitle: `Expand tab group ${i} and collapse all other groups (Alt+${i})`,
        category: "Action",
        keywords: `workspace group switch ${i} alt+${i}`,
      });
    }

    for (let i = 1; i <= 9; i += 1) {
      actions.push({
        id: `action:workspace-move-${i}`,
        type: "action",
        actionId: `workspace-move-${i}`,
        title: `Workspace: Move Tab to Group ${i}`,
        subtitle: `Assign the active tab to tab group ${i}`,
        category: "Action",
        keywords: `workspace group move tab ${i}`,
      });
    }

    actions.push(
      {
        id: "action:workspace-collapse-all",
        type: "action",
        actionId: "workspace-collapse-all",
        title: "Workspace: Collapse All Groups",
        subtitle: "Collapse every tab group in the current browser window",
        category: "Action",
        keywords: "workspace collapse all groups fold",
      },
      {
        id: "action:tab-tear-off",
        type: "action",
        actionId: "tab-tear-off",
        title: "Tab: Tear Off to New Window",
        subtitle: "Detach the active tab into its own standalone Hyprland window",
        category: "Action",
        keywords: "tab tear off detach split new window",
      },
      {
        id: "action:tab-merge-main",
        type: "action",
        actionId: "tab-merge-main",
        title: "Tab: Merge Window into Main Browser",
        subtitle: "Move all tabs from this window back into the main browser window",
        category: "Action",
        keywords: "tab merge window main browser combine join",
      },
      {
        id: "action:tab-toggle-mute",
        type: "action",
        actionId: "tab-toggle-mute",
        title: "Tab: Toggle Mute",
        subtitle: "Mute or unmute audio in the active tab",
        category: "Action",
        keywords: "tab mute unmute audio sound silence",
      },
      {
        id: "action:tab-toggle-pin",
        type: "action",
        actionId: "tab-toggle-pin",
        title: "Tab: Toggle Pin",
        subtitle: "Pin or unpin the active tab",
        category: "Action",
        keywords: "tab pin unpin lock",
      },
      {
        id: "action:tab-duplicate",
        type: "action",
        actionId: "tab-duplicate",
        title: "Tab: Duplicate",
        subtitle: "Open a duplicate of the active tab",
        category: "Action",
        keywords: "tab duplicate clone copy",
      },
      {
        id: "action:tab-new",
        type: "action",
        actionId: "tab-new",
        title: "Tab: New Tab",
        subtitle: "Open a new tab in the current browser window",
        category: "Action",
        keywords: "tab new open create blank",
      },
      {
        id: "action:tab-reopen",
        type: "action",
        actionId: "tab-reopen",
        title: "Tab: Reopen Closed Tab",
        subtitle: "Restore the most recently closed tab or window",
        category: "Action",
        keywords: "tab reopen restore undo closed session",
      },
      {
        id: "action:tab-mru",
        type: "action",
        actionId: "tab-mru",
        title: "Tab: Switch to Previous Active Tab (MRU)",
        subtitle: "Toggle back to the most recently used tab in this window",
        category: "Action",
        keywords: "tab mru previous recent last back switch toggle",
      },
      {
        id: "action:tab-reload",
        type: "action",
        actionId: "tab-reload",
        title: "Tab: Reload Tab",
        subtitle: "Reload the active tab",
        category: "Action",
        keywords: "tab reload refresh",
      },
      {
        id: "action:tab-move-prev",
        type: "action",
        actionId: "tab-move-prev",
        title: "Tab: Move Tab Earlier",
        subtitle: "Reorder active tab one slot left or up within its window",
        category: "Action",
        keywords: "tab move earlier left up reorder swap",
      },
      {
        id: "action:tab-move-next",
        type: "action",
        actionId: "tab-move-next",
        title: "Tab: Move Tab Later",
        subtitle: "Reorder active tab one slot right or down within its window",
        category: "Action",
        keywords: "tab move later right down reorder swap",
      },
      {
        id: "action:group-toggle",
        type: "action",
        actionId: "group-toggle",
        title: "Group: Toggle Group / Collapse",
        subtitle: "Collapse or expand the active tab's group, or create a new group",
        category: "Action",
        keywords: "group toggle collapse expand create tab group",
      },
      {
        id: "action:group-ungroup-or-tearoff",
        type: "action",
        actionId: "group-ungroup-or-tearoff",
        title: "Group: Ungroup or Tear Off",
        subtitle: "Remove active tab from its group, or tear off ungrouped tab to new window",
        category: "Action",
        keywords: "group ungroup detach tear off window",
      },
      {
        id: "action:history-back",
        type: "action",
        actionId: "history-back",
        title: "Navigation: Back",
        subtitle: "Go back to the previous page in tab history",
        category: "Action",
        keywords: "navigation history back previous page",
      },
      {
        id: "action:history-forward",
        type: "action",
        actionId: "history-forward",
        title: "Navigation: Forward",
        subtitle: "Go forward to the next page in tab history",
        category: "Action",
        keywords: "navigation history forward next page",
      },
      {
        id: "action:tab-close-others",
        type: "action",
        actionId: "tab-close-others",
        title: "Tab: Close Other Tabs",
        subtitle: "Close all other unpinned tabs in the current window",
        category: "Action",
        keywords: "tab close others clean prune",
      },
      {
        id: "action:url-copy-clean",
        type: "action",
        actionId: "url-copy-clean",
        title: "URL: Copy Clean URL",
        subtitle: "Copy current URL with tracking parameters (utm_*, fbclid, gclid, spm) stripped",
        category: "Action",
        keywords: "url copy clean strip tracking utm fbclid gclid spm link",
      },
      {
        id: "action:layout-tabs-auto",
        type: "action",
        actionId: "layout-tabs-auto",
        title: "Layout: Tab Direction Auto (Follow Chrome)",
        subtitle: "Auto-detect Chrome vertical vs horizontal tabs for Super+Arrow navigation",
        category: "Action",
        keywords: "layout tab direction auto follow chrome vertical horizontal arrow",
      },
      {
        id: "action:layout-tabs-horizontal",
        type: "action",
        actionId: "layout-tabs-horizontal",
        title: "Layout: Horizontal Tabs (Super + Left/Right)",
        subtitle: "Use Super+Left/Right to switch tabs and cross left/right Hyprland boundaries",
        category: "Action",
        keywords: "layout tab direction horizontal left right arrow",
      },
      {
        id: "action:layout-tabs-vertical",
        type: "action",
        actionId: "layout-tabs-vertical",
        title: "Layout: Vertical Tabs (Super + Up/Down)",
        subtitle: "Use Super+Up/Down to switch tabs and cross up/down Hyprland boundaries",
        category: "Action",
        keywords: "layout tab direction vertical up down sidebar arrow",
      },
      {
        id: "action:toggle-cheatsheet",
        type: "action",
        actionId: "toggle-cheatsheet",
        title: "Help: Show Shortcuts Cheatsheet",
        subtitle: "Super + Shift + K — View all Omarchrome keybindings",
        category: "Action",
        keywords: "help shortcuts cheatsheet keybindings hotkeys keys super shift k",
      },
      {
        id: "action:media-toggle-pip",
        type: "action",
        actionId: "media-toggle-pip",
        title: "Media: Toggle Picture-in-Picture",
        subtitle: "Float the active HTML5 video into Picture-in-Picture mode",
        category: "Action",
        keywords: "media video pip picture in picture float",
      }
    );

    return actions;
  }

  const BUILTIN_ACTIONS = buildBuiltinActions();

  const CHEATSHEET_SECTIONS = [
    {
      title: "Navigation & Smart Close",
      items: [
        { keys: "Super + W / Q", desc: "Smart close (close active tab, or close window on last tab)" },
        { keys: "Super + Up / Down", desc: "Adaptive vertical tab switch & Hyprland boundary crossing" },
        { keys: "Super + Left / Right", desc: "Adaptive horizontal tab switch & Hyprland boundary crossing" },
        { keys: "Super + Shift + Arrows", desc: "Move tab order / Swap Hyprland window" },
        { keys: "Super + Ctrl + Left / Right", desc: "Page Back / Forward" },
        { keys: "Super + Alt + B", desc: "Previous active tab (MRU)" },
      ],
    },
    {
      title: "Tab Groups & Windows",
      items: [
        { keys: "Super + G", desc: "Toggle / create tab group" },
        { keys: "Super + Alt + G", desc: "Ungroup tab / Tear off window" },
        { keys: "Super + Alt + 1..5", desc: "Switch tab group 1..5 or tab 1..5" },
        { keys: "Super + Alt + Tab / Shift+Tab", desc: "Cycle tabs in group" },
        { keys: "Super + O", desc: "Video PiP / Pop window out" },
        { keys: "Super + Alt + O", desc: "Tear off tab / Merge window" },
        { keys: "Alt + 1..9", desc: "Switch tab group 1..9 in page" },
      ],
    },
    {
      title: "Quick Actions",
      items: [
        { keys: "Super + Alt + T", desc: "New tab" },
        { keys: "Super + Alt + R", desc: "Reopen closed tab" },
        { keys: "Super + Alt + C", desc: "Copy clean URL" },
        { keys: "Super + Alt + M", desc: "Toggle mute" },
        { keys: "Super + Alt + D", desc: "Duplicate tab" },
        { keys: "Super + Alt + X", desc: "Toggle pin" },
      ],
    },
    {
      title: "Palette & Help",
      items: [
        { keys: "Super + Alt + P", desc: "Toggle command palette" },
        { keys: "Super + Shift + K", desc: "Toggle this shortcuts cheatsheet" },
        { keys: "↑ / ↓  ·  Ctrl + K / J", desc: "Navigate palette" },
        { keys: "Enter / Esc", desc: "Execute / Close" },
      ],
    },
  ];

  // ---------------------------------------------------------------------------
  // Clean URL & Clipboard Helpers
  // ---------------------------------------------------------------------------

  /**
   * Strip known tracking query parameters from a URL string.
   * @param {string} rawUrl
   * @returns {string}
   */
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
      return rawUrl;
    }
  }

  /**
   * Copy text to clipboard with a synchronous fallback for non-HTTPS contexts.
   * @param {string} text
   * @returns {Promise<boolean>}
   */
  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to legacy textarea copy.
      }
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();

    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      textarea.remove();
    }
    return copied;
  }

  async function handleCopyCleanUrl() {
    const cleaned = stripTrackingParams(window.location.href);
    const ok = await copyToClipboard(cleaned);
    if (ok) {
      showToast(`Copied clean URL: ${cleaned}`);
    } else {
      showToast("Failed to copy URL to clipboard");
    }
    return ok;
  }

  // ---------------------------------------------------------------------------
  // Picture-in-Picture Helper
  // ---------------------------------------------------------------------------

  /**
   * Recursively find all HTMLVideoElement nodes, including inside open shadow roots.
   * @param {Document | ShadowRoot} root
   * @returns {HTMLVideoElement[]}
   */
  function collectVideos(root) {
    const videos = Array.from(root.querySelectorAll("video"));
    const elements = root.querySelectorAll("*");
    for (const el of elements) {
      if (el.shadowRoot) {
        videos.push(...collectVideos(el.shadowRoot));
      }
    }
    return videos;
  }

  async function handleTogglePictureInPicture() {
    if (!document.pictureInPictureEnabled) {
      showToast("Picture-in-Picture is not supported on this page");
      return { ok: false, message: "Picture-in-Picture is not supported on this page" };
    }

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        showToast("Exited Picture-in-Picture");
        return { ok: true, message: "Exited Picture-in-Picture" };
      }

      const videos = collectVideos(document).filter((v) => v.readyState > 0);
      if (!videos.length) {
        showToast("No video element found on this page");
        return { ok: false, message: "No video element found on this page" };
      }

      videos.sort((a, b) => {
        const aPlaying = !a.paused && !a.ended ? 1 : 0;
        const bPlaying = !b.paused && !b.ended ? 1 : 0;
        if (aPlaying !== bPlaying) return bPlaying - aPlaying;

        const aRect = a.getBoundingClientRect();
        const bRect = b.getBoundingClientRect();
        return bRect.width * bRect.height - aRect.width * aRect.height;
      });

      const targetVideo = videos[0];
      if (targetVideo.disablePictureInPicture) {
        targetVideo.disablePictureInPicture = false;
      }
      await targetVideo.requestPictureInPicture();
      showToast("Entered Picture-in-Picture");
      return { ok: true, message: "Entered Picture-in-Picture" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to toggle Picture-in-Picture";
      showToast(`PiP error: ${msg}`);
      return { ok: false, message: `PiP error: ${msg}` };
    }
  }

  // ---------------------------------------------------------------------------
  // Fuzzy Search Engine
  // ---------------------------------------------------------------------------

  /**
   * Compute a subsequence fuzzy match score for a single token against text.
   * Returns -1 when the token does not match.
   * @param {string} token
   * @param {string} text
   * @returns {number}
   */
  function scoreToken(token, text) {
    if (!token) return 0;
    const tLen = token.length;
    const sLen = text.length;
    if (tLen > sLen) return -1;

    const exactIdx = text.indexOf(token);
    if (exactIdx !== -1) {
      let bonus = 100 - exactIdx * 0.5;
      if (exactIdx === 0 || /[\s/:._-]/.test(text[exactIdx - 1])) {
        bonus += 30;
      }
      return bonus;
    }

    let score = 0;
    let ti = 0;
    let prevMatch = -1;

    for (let si = 0; si < sLen && ti < tLen; si += 1) {
      if (text[si] === token[ti]) {
        score += 10;
        if (prevMatch === si - 1) {
          score += 12;
        }
        if (si === 0 || /[\s/:._-]/.test(text[si - 1])) {
          score += 15;
        }
        prevMatch = si;
        ti += 1;
      }
    }

    if (ti !== tLen) return -1;
    return score - (sLen - tLen) * 0.05;
  }

  /**
   * Score an item against a multi-token query.
   * @param {string[]} tokens
   * @param {{ title: string, subtitle: string, category: string, keywords?: string }} item
   * @returns {number}
   */
  function scoreItem(tokens, item) {
    const titleLower = item.title.toLowerCase();
    const subtitleLower = (item.subtitle || "").toLowerCase();
    const metaLower = `${item.category} ${item.keywords || ""}`.toLowerCase();

    let total = 0;
    for (const token of tokens) {
      const titleScore = scoreToken(token, titleLower);
      const subtitleScore = scoreToken(token, subtitleLower);
      const metaScore = scoreToken(token, metaLower);

      const best = Math.max(
        titleScore >= 0 ? titleScore * 1.4 : -1,
        subtitleScore >= 0 ? subtitleScore * 0.9 : -1,
        metaScore >= 0 ? metaScore * 0.7 : -1
      );

      if (best < 0) return -1;
      total += best;
    }

    // Slight priority boost for open tabs and built-in actions.
    if (item.type === "tab") total += 18;
    if (item.type === "action") total += 12;

    return total;
  }

  // ---------------------------------------------------------------------------
  // Editable Element Detection (for Alt+1..9 safety)
  // ---------------------------------------------------------------------------

  function isEditableTarget(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
    for (const node of path) {
      if (!(node instanceof HTMLElement)) continue;
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return true;
      }
      if (node.isContentEditable) {
        return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Shadow DOM Palette UI
  // ---------------------------------------------------------------------------

  let shadowRoot = null;
  let mountPromise = null;
  let backdropEl = null;
  let inputEl = null;
  let listEl = null;
  let countEl = null;
  let cheatsheetBackdropEl = null;
  let cheatsheetInputEl = null;
  let cheatsheetBodyEl = null;
  let cheatsheetModeEl = null;
  let cheatsheetCountEl = null;
  let toastEl = null;
  let toastTimer = null;

  let isOpen = false;
  let isCheatsheetOpen = false;
  let allItems = [];
  let filteredItems = [];
  let selectedIndex = 0;

  function ensureUiMounted() {
    if (mountPromise) return mountPromise;

    mountPromise = (async () => {
      let host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement("div");
        host.id = HOST_ID;
        document.documentElement.appendChild(host);
      }

      shadowRoot = host.shadowRoot || host.attachShadow({ mode: "open" });

      // Load palette.css into the Shadow Root so page styles never leak in.
      const cssUrl = chrome.runtime.getURL("palette.css");
      try {
        const response = await fetch(cssUrl);
        const cssText = await response.text();
        const styleEl = document.createElement("style");
        styleEl.textContent = cssText;
        shadowRoot.appendChild(styleEl);
      } catch {
        const linkEl = document.createElement("link");
        linkEl.rel = "stylesheet";
        linkEl.href = cssUrl;
        shadowRoot.appendChild(linkEl);
      }

      backdropEl = document.createElement("div");
      backdropEl.className = "oc-backdrop";
      backdropEl.hidden = true;

      backdropEl.innerHTML = `
      <div class="oc-panel" role="dialog" aria-modal="true" aria-label="Omarchrome Command Palette">
        <div class="oc-header">
          <span class="oc-prompt">&gt;</span>
          <input
            type="text"
            class="oc-input"
            placeholder="Search tabs, actions, bookmarks, history..."
            autocomplete="off"
            spellcheck="false"
          />
          <span class="oc-count">0</span>
        </div>
        <div class="oc-list" role="listbox"></div>
        <div class="oc-footer">
          <div class="oc-hints">
            <span class="oc-hint"><kbd class="oc-kbd">↑/↓</kbd><kbd class="oc-kbd">Ctrl+J/K</kbd> navigate</span>
            <span class="oc-hint"><kbd class="oc-kbd">Enter</kbd> execute</span>
            <span class="oc-hint"><kbd class="oc-kbd">Esc</kbd> close</span>
          </div>
          <span class="oc-brand">omarchrome</span>
        </div>
      </div>
    `;

      toastEl = document.createElement("div");
      toastEl.className = "oc-toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");

      cheatsheetBackdropEl = document.createElement("div");
      cheatsheetBackdropEl.className = "oc-backdrop oc-cheatsheet-backdrop";
      cheatsheetBackdropEl.hidden = true;

      cheatsheetBackdropEl.innerHTML = `
      <div class="oc-panel oc-cs-panel" role="dialog" aria-modal="true" aria-label="Omarchrome Keybindings">
        <div class="oc-cs-titlebar">
          <span class="oc-cs-title">Omarchrome Keybindings</span>
          <span class="oc-cs-mode">Adaptive Tabs</span>
        </div>
        <div class="oc-header">
          <span class="oc-prompt">&gt;</span>
          <input
            type="text"
            class="oc-input oc-cs-input"
            placeholder="Filter shortcuts..."
            autocomplete="off"
            spellcheck="false"
          />
          <span class="oc-count oc-cs-count">0</span>
        </div>
        <div class="oc-cs-body"></div>
        <div class="oc-footer">
          <div class="oc-hints">
            <span class="oc-hint"><kbd class="oc-kbd">Type</kbd> filter</span>
            <span class="oc-hint"><kbd class="oc-kbd">Esc</kbd> close</span>
          </div>
          <span class="oc-brand">omarchrome</span>
        </div>
      </div>
    `;

      shadowRoot.appendChild(backdropEl);
      shadowRoot.appendChild(cheatsheetBackdropEl);
      shadowRoot.appendChild(toastEl);

      inputEl = backdropEl.querySelector(".oc-input");
      listEl = backdropEl.querySelector(".oc-list");
      countEl = backdropEl.querySelector(".oc-count");

      cheatsheetInputEl = cheatsheetBackdropEl.querySelector(".oc-cs-input");
      cheatsheetBodyEl = cheatsheetBackdropEl.querySelector(".oc-cs-body");
      cheatsheetModeEl = cheatsheetBackdropEl.querySelector(".oc-cs-mode");
      cheatsheetCountEl = cheatsheetBackdropEl.querySelector(".oc-cs-count");

      backdropEl.addEventListener("mousedown", (e) => {
        if (e.target === backdropEl) {
          closePalette();
        }
      });

      cheatsheetBackdropEl.addEventListener("mousedown", (e) => {
        if (e.target === cheatsheetBackdropEl) {
          closeCheatsheet();
        }
      });

      inputEl.addEventListener("input", () => {
        selectedIndex = 0;
        applyFilter(inputEl.value);
      });

      inputEl.addEventListener("keydown", handlePaletteKeydown);

      cheatsheetInputEl.addEventListener("input", () => {
        renderCheatsheet(cheatsheetInputEl.value);
      });

      cheatsheetInputEl.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          closeCheatsheet();
        }
      });
    })();

    return mountPromise;
  }

  function showToast(message) {
    ensureUiMounted().then(() => {
      if (!toastEl) return;
      toastEl.textContent = message;
      toastEl.classList.add("is-visible");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if (toastEl) toastEl.classList.remove("is-visible");
        toastTimer = null;
      }, 2200);
    });
  }

  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname === "/" ? "" : u.pathname;
      return `${u.hostname}${path}`;
    } catch {
      return rawUrl;
    }
  }

  async function loadPaletteItems() {
    const response = await chrome.runtime.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
    if (!response || !response.ok || !response.data) {
      allItems = [...BUILTIN_ACTIONS];
      return;
    }

    const { tabs = [], bookmarks = [], history = [] } = response.data;
    const seenUrls = new Set();

    const tabItems = tabs.map((tab) => {
      if (tab.url) seenUrls.add(tab.url);
      const tags = [];
      if (tab.groupTitle) tags.push(tab.groupTitle);
      if (tab.pinned) tags.push("PIN");
      if (tab.muted) tags.push("MUTE");
      if (tab.active) tags.push("ACTIVE");

      return {
        id: `tab:${tab.id}`,
        type: "tab",
        tabId: tab.id,
        title: tab.title,
        subtitle: formatDisplayUrl(tab.url),
        category: "Tab",
        tags,
        keywords: `${tab.url} ${tab.groupTitle || ""}`,
      };
    });

    const bookmarkItems = bookmarks.map((bm) => ({
      id: `bookmark:${bm.id}`,
      type: "bookmark",
      url: bm.url,
      title: bm.title,
      subtitle: formatDisplayUrl(bm.url),
      category: "Bookmark",
      tags: [],
      keywords: bm.url,
    }));

    const historyItems = history
      .filter((h) => !seenUrls.has(h.url))
      .map((h) => ({
        id: `history:${h.id}`,
        type: "history",
        url: h.url,
        title: h.title,
        subtitle: formatDisplayUrl(h.url),
        category: "History",
        tags: [],
        keywords: h.url,
      }));

    allItems = [...tabItems, ...BUILTIN_ACTIONS, ...bookmarkItems, ...historyItems];
  }

  function applyFilter(query) {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      filteredItems = allItems.slice(0, MAX_RENDERED_ITEMS);
    } else {
      const tokens = trimmed.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const item of allItems) {
        const score = scoreItem(tokens, item);
        if (score >= 0) {
          scored.push({ item, score });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      filteredItems = scored.slice(0, MAX_RENDERED_ITEMS).map((entry) => entry.item);
    }

    if (selectedIndex >= filteredItems.length) {
      selectedIndex = Math.max(0, filteredItems.length - 1);
    }

    renderList();
  }

  function renderList() {
    if (!listEl || !countEl) return;

    countEl.textContent = String(filteredItems.length);
    listEl.textContent = "";

    if (!filteredItems.length) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "oc-empty";
      emptyEl.textContent = "No matching tabs, actions, bookmarks, or history.";
      listEl.appendChild(emptyEl);
      return;
    }

    const fragment = document.createDocumentFragment();

    filteredItems.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = index === selectedIndex ? "oc-item is-selected" : "oc-item";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", index === selectedIndex ? "true" : "false");
      row.dataset.index = String(index);

      const main = document.createElement("div");
      main.className = "oc-item-main";

      const titleRow = document.createElement("div");
      titleRow.className = "oc-item-title-row";

      const titleEl = document.createElement("span");
      titleEl.className = "oc-item-title";
      titleEl.textContent = item.title;
      titleRow.appendChild(titleEl);

      const subtitleEl = document.createElement("span");
      subtitleEl.className = "oc-item-subtitle";
      subtitleEl.textContent = item.subtitle;

      main.appendChild(titleRow);
      main.appendChild(subtitleEl);

      const meta = document.createElement("div");
      meta.className = "oc-item-meta";

      if (item.tags && item.tags.length) {
        for (const tag of item.tags) {
          const tagEl = document.createElement("span");
          tagEl.className = "oc-tag";
          tagEl.textContent = tag;
          meta.appendChild(tagEl);
        }
      }

      const badgeEl = document.createElement("span");
      badgeEl.className = "oc-badge";
      badgeEl.textContent = item.category;
      meta.appendChild(badgeEl);

      row.appendChild(main);
      row.appendChild(meta);

      row.addEventListener("mousemove", () => {
        if (selectedIndex !== index) {
          updateSelection(index, false);
        }
      });

      row.addEventListener("click", () => {
        executeItem(item);
      });

      fragment.appendChild(row);
    });

    listEl.appendChild(fragment);
  }

  function updateSelection(nextIndex, shouldScroll = true) {
    if (!filteredItems.length || !listEl) return;

    const total = filteredItems.length;
    selectedIndex = ((nextIndex % total) + total) % total;

    const rows = listEl.children;
    for (let i = 0; i < rows.length; i += 1) {
      const isSelected = i === selectedIndex;
      rows[i].classList.toggle("is-selected", isSelected);
      rows[i].setAttribute("aria-selected", isSelected ? "true" : "false");
    }

    if (shouldScroll && rows[selectedIndex]) {
      rows[selectedIndex].scrollIntoView({ block: "nearest" });
    }
  }

  async function executeItem(item) {
    closePalette();

    if (item.type === "tab") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_SWITCH_TAB", tabId: item.tabId });
      return;
    }

    if (item.type === "bookmark" || item.type === "history") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_OPEN_URL", url: item.url });
      return;
    }

    if (item.type === "action") {
      if (item.actionId === "url-copy-clean") {
        await handleCopyCleanUrl();
        return;
      }
      if (item.actionId === "media-toggle-pip") {
        await handleTogglePictureInPicture();
        return;
      }
      if (item.actionId === "toggle-cheatsheet") {
        await toggleCheatsheet("auto");
        return;
      }

      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_EXECUTE_ACTION",
        actionId: item.actionId,
      });
      if (res && res.message) {
        showToast(res.message);
      }
    }
  }

  function handlePaletteKeydown(event) {
    event.stopPropagation();

    const key = event.key;

    if (key === "Escape") {
      event.preventDefault();
      closePalette();
      return;
    }

    if (key === "ArrowDown" || (event.ctrlKey && !event.altKey && !event.metaKey && key.toLowerCase() === "j")) {
      event.preventDefault();
      updateSelection(selectedIndex + 1, true);
      return;
    }

    if (key === "ArrowUp" || (event.ctrlKey && !event.altKey && !event.metaKey && key.toLowerCase() === "k")) {
      event.preventDefault();
      updateSelection(selectedIndex - 1, true);
      return;
    }

    if (key === "Enter") {
      event.preventDefault();
      const chosen = filteredItems[selectedIndex];
      if (chosen) {
        executeItem(chosen);
      }
    }
  }

  function formatOrientationBadge(orientation) {
    if (orientation === "vertical") return "Vertical Tabs: Super+Up/Down";
    if (orientation === "horizontal") return "Horizontal Tabs: Super+Left/Right";
    return "Adaptive Tabs";
  }

  function renderCheatsheet(query) {
    if (!cheatsheetBodyEl || !cheatsheetCountEl) return;

    const trimmed = (query || "").trim().toLowerCase();
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    cheatsheetBodyEl.textContent = "";

    let matchCount = 0;
    const fragment = document.createDocumentFragment();

    for (const section of CHEATSHEET_SECTIONS) {
      const matchedItems = section.items.filter((item) => {
        if (!tokens.length) return true;
        const haystack = `${section.title} ${item.keys} ${item.desc}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      });

      if (!matchedItems.length) continue;

      const sectionEl = document.createElement("div");
      sectionEl.className = "oc-cs-section";

      const headerEl = document.createElement("div");
      headerEl.className = "oc-cs-section-title";
      headerEl.textContent = section.title;
      sectionEl.appendChild(headerEl);

      for (const item of matchedItems) {
        matchCount += 1;
        const rowEl = document.createElement("div");
        rowEl.className = "oc-cs-row";

        const keyEl = document.createElement("kbd");
        keyEl.className = "oc-kbd oc-cs-keys";
        keyEl.textContent = item.keys;

        const descEl = document.createElement("span");
        descEl.className = "oc-cs-desc";
        descEl.textContent = item.desc;

        rowEl.appendChild(keyEl);
        rowEl.appendChild(descEl);
        sectionEl.appendChild(rowEl);
      }

      fragment.appendChild(sectionEl);
    }

    cheatsheetCountEl.textContent = String(matchCount);

    if (!matchCount) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "oc-empty";
      emptyEl.textContent = "No matching shortcuts.";
      cheatsheetBodyEl.appendChild(emptyEl);
      return;
    }

    cheatsheetBodyEl.appendChild(fragment);
  }

  async function openCheatsheet(orientation = "auto") {
    await ensureUiMounted();
    closePalette();
    isCheatsheetOpen = true;
    if (cheatsheetModeEl) {
      cheatsheetModeEl.textContent = formatOrientationBadge(orientation);
    }
    cheatsheetInputEl.value = "";
    cheatsheetBackdropEl.hidden = false;
    renderCheatsheet("");
    cheatsheetInputEl.focus();
  }

  function closeCheatsheet() {
    if (!isCheatsheetOpen || !cheatsheetBackdropEl) return;
    isCheatsheetOpen = false;
    cheatsheetBackdropEl.hidden = true;
    cheatsheetInputEl.blur();
  }

  function toggleCheatsheet(orientation = "auto") {
    if (isCheatsheetOpen) {
      closeCheatsheet();
      return;
    }
    return openCheatsheet(orientation);
  }

  async function openPalette() {
    await ensureUiMounted();
    closeCheatsheet();
    isOpen = true;
    selectedIndex = 0;
    inputEl.value = "";
    backdropEl.hidden = false;
    inputEl.focus();

    await loadPaletteItems();
    applyFilter("");
  }

  function closePalette() {
    if (!isOpen || !backdropEl) return;
    isOpen = false;
    backdropEl.hidden = true;
    inputEl.blur();
  }

  function togglePalette() {
    if (isOpen) {
      closePalette();
    } else {
      openPalette();
    }
  }

  // ---------------------------------------------------------------------------
  // Event Listeners (Messages & Alt+1..9 Workspace Shortcuts)
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "OMARCHROME_TOGGLE_PALETTE") {
      togglePalette();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "OMARCHROME_TOGGLE_CHEATSHEET") {
      toggleCheatsheet(message.orientation || "auto");
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "OMARCHROME_RUN_PAGE_ACTION") {
      (async () => {
        try {
          if (message.actionId === "url-copy-clean") {
            const ok = await handleCopyCleanUrl();
            sendResponse({
              ok,
              message: ok ? "Copied clean URL" : "Failed to copy URL to clipboard",
            });
            return;
          }
          if (message.actionId === "media-toggle-pip") {
            const result = await handleTogglePictureInPicture();
            sendResponse(result);
            return;
          }
          sendResponse({ ok: false, message: `Unknown page action: ${message.actionId}` });
        } catch (err) {
          sendResponse({ ok: false, message: err instanceof Error ? err.message : String(err) });
        }
      })();
      return true;
    }

    return false;
  });

  window.addEventListener(
    "keydown",
    (event) => {
      if (isOpen || isCheatsheetOpen) {
        // Prevent page-level shortcuts from firing while a modal is open.
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (isCheatsheetOpen) closeCheatsheet();
          if (isOpen) closePalette();
        }
        return;
      }

      // Alt + 1..9 switches tab group workspaces when not typing in an input.
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const match = /^Digit([1-9])$/.exec(event.code) || /^([1-9])$/.exec(event.key);
        if (match && !isEditableTarget(event)) {
          event.preventDefault();
          event.stopPropagation();
          const slot = Number(match[1]);
          chrome.runtime
            .sendMessage({
              type: "OMARCHROME_EXECUTE_ACTION",
              actionId: `workspace-switch-${slot}`,
            })
            .then((res) => {
              if (res && res.message) {
                showToast(res.message);
              }
            })
            .catch(() => {
              // Ignore if service worker is waking or tab is unloading.
            });
        }
      }
    },
    true
  );
})();
