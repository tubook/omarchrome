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
        id: "action:group-auto-organize",
        type: "action",
        actionId: "group-auto-organize",
        title: "Group: Auto-Group Tabs by Type",
        subtitle: "Organize unpinned tabs into semantic type & same-site groups (2+ tabs)",
        category: "Action",
        keywords: "group auto type category domain organize smart tabs",
      },
      {
        id: "action:group-toggle-auto",
        type: "action",
        actionId: "group-toggle-auto",
        title: "Group: Toggle Auto-Grouping by Type",
        subtitle: "Pause or resume automatic type-based tab grouping",
        category: "Action",
        keywords: "group auto toggle pause resume enable disable type category",
      },
      {
        id: "action:group-sync-rules",
        type: "action",
        actionId: "group-sync-rules",
        title: "Group: Sync Rules from Bookmarks & History",
        subtitle: "Analyze Chrome bookmarks & history to update tab-groups.json and organize tabs",
        category: "Action",
        keywords: "group sync rules bookmarks history analyze classify auto update",
      },
      {
        id: "action:group-learn-rules",
        type: "action",
        actionId: "group-learn-rules",
        title: "Group: Learn Rules from Manual Grouping",
        subtitle: "Summarize manual tab-grouping history into updated tab-groups.json rules",
        category: "Action",
        keywords: "group learn rules manual ai summary train adapt history",
      },
      {
        id: "action:group-ungroup-all",
        type: "action",
        actionId: "group-ungroup-all",
        title: "Group: Ungroup All Tabs",
        subtitle: "Remove all tabs in the current window from their tab groups",
        category: "Action",
        keywords: "group ungroup all dissolve clear remove tabs",
      },
      {
        id: "action:group-toggle-focus",
        type: "action",
        actionId: "group-toggle-focus",
        title: "Group: Toggle Focus Mode (Auto-Collapse Inactive Groups)",
        subtitle: "Automatically collapse inactive tab groups when switching tabs",
        category: "Action",
        keywords: "group focus mode auto collapse inactive sidebar vertical",
      },
      {
        id: "action:group-assign-site",
        type: "action",
        actionId: "group-assign-site",
        title: "Group: Assign Current Site to Category",
        subtitle: "Bind current domain to a named category in tab-groups.json (locked)",
        category: "Action",
        keywords: "group assign site domain category rule custom lock fix",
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
        id: "action:tab-deduplicate",
        type: "action",
        actionId: "tab-deduplicate",
        title: "Tab: Deduplicate Open Tabs",
        subtitle: "Close duplicate URLs in the current window (keeps pinned and active tabs)",
        category: "Action",
        keywords: "tab deduplicate duplicate clean hygiene remove",
      },
      {
        id: "action:tab-group-by-domain",
        type: "action",
        actionId: "tab-group-by-domain",
        title: "Tab: Group Tabs by Domain",
        subtitle: "Group unpinned tabs sharing the same domain (2+ tabs per domain)",
        category: "Action",
        keywords: "tab group domain host organize hygiene",
      },
      {
        id: "action:tab-sort-by-domain",
        type: "action",
        actionId: "tab-sort-by-domain",
        title: "Tab: Sort Tabs by Domain",
        subtitle: "Sort unpinned tabs alphabetically by domain and title",
        category: "Action",
        keywords: "tab sort domain host alphabetical order hygiene",
      },
      {
        id: "action:tab-discard-inactive",
        type: "action",
        actionId: "tab-discard-inactive",
        title: "Tab: Discard Inactive Tabs (Save RAM)",
        subtitle: "Discard inactive, unpinned, silent tabs to free memory",
        category: "Action",
        keywords: "tab discard sleep suspend memory ram hygiene",
      },
      {
        id: "action:media-mute-all-audible",
        type: "action",
        actionId: "media-mute-all-audible",
        title: "Media: Mute All Audible Tabs",
        subtitle: "Mute all currently playing tabs across windows (or unmute if all muted)",
        category: "Action",
        keywords: "media mute all audible sound silence audio",
      },
      {
        id: "action:url-copy-markdown",
        type: "action",
        actionId: "url-copy-markdown",
        title: "URL: Copy as Markdown Link",
        subtitle: "Copy active page as [Title](Clean URL) Markdown link",
        category: "Action",
        keywords: "url copy markdown link md clean",
      },
      {
        id: "action:tab-export-markdown",
        type: "action",
        actionId: "tab-export-markdown",
        title: "Tab: Export Window Tabs as Markdown",
        subtitle: "Copy all tabs in the current window as a Markdown bullet list",
        category: "Action",
        keywords: "tab export markdown list copy window",
      },
      {
        id: "action:session-save-window",
        type: "action",
        actionId: "session-save-window",
        title: "Session: Save Current Window as Workspace",
        subtitle: "Save all tabs in the current window as a named reusable workspace",
        category: "Action",
        keywords: "session save window workspace snapshot bookmark",
      },
      {
        id: "action:session-save-group",
        type: "action",
        actionId: "session-save-group",
        title: "Session: Save Active Tab Group as Workspace",
        subtitle: "Save tabs in the active tab group as a named reusable workspace",
        category: "Action",
        keywords: "session save group workspace snapshot",
      },
      {
        id: "action:snapshot-capture-now",
        type: "action",
        actionId: "snapshot-capture-now",
        title: "Snapshot: Capture All Windows Now",
        subtitle: "Save a crash-proof multi-window snapshot to browser storage and local disk",
        category: "Action",
        keywords: "snapshot backup crash recovery save windows pinned groups",
      },
      {
        id: "action:stash-active-tab",
        type: "action",
        actionId: "stash-active-tab",
        title: "Stash: Save Active Tab to Reading Stash",
        subtitle: "Save current article to Reading Stash and close tab to keep bar clean",
        category: "Action",
        keywords: "stash read later article knowledge collect save tab",
      },
      {
        id: "action:stash-active-group",
        type: "action",
        actionId: "stash-active-group",
        title: "Stash: Save Active Tab Group to Reading Stash",
        subtitle: "Move all unpinned tabs in the active group into Reading Stash",
        category: "Action",
        keywords: "stash read later group articles knowledge collect",
      },
      {
        id: "action:stash-export-markdown",
        type: "action",
        actionId: "stash-export-markdown",
        title: "Stash: Export Reading Stash as Markdown",
        subtitle: "Copy all stashed articles as a Markdown bullet list",
        category: "Action",
        keywords: "stash export markdown copy reading list notes obsidian",
      },
      {
        id: "action:tab-send-other-window",
        type: "action",
        actionId: "tab-send-other-window",
        title: "Tab: Send Tab to Other Chrome Window",
        subtitle: "Move the active tab to the Chrome window on your other monitor",
        category: "Action",
        keywords: "tab send move other window dual monitor screen chrome",
      },
      {
        id: "action:tab-toggle-auto-sleep",
        type: "action",
        actionId: "tab-toggle-auto-sleep",
        title: "Tab: Toggle Auto-Sleep Stale Tabs (Save RAM)",
        subtitle: "Automatically discard long-idle unpinned tabs (24h) without closing them",
        category: "Action",
        keywords: "tab sleep discard stale auto memory ram toggle",
      },
      {
        id: "action:ext-save-profile",
        type: "action",
        actionId: "ext-save-profile",
        title: "Extensions: Save Current Enabled Set as Profile",
        subtitle: "Save currently enabled Chrome extensions as a named reusable profile",
        category: "Action",
        keywords: "extension profile save enabled preset manager tools",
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
        id: "action:copy-bridge-install",
        type: "action",
        actionId: "copy-bridge-install",
        title: "Help: Copy Hyprland Bridge Install Command",
        subtitle: "Copy 1-line installer to enable all 35 Super+* shortcuts & Omarchy theme sync",
        category: "Action",
        keywords: "help install bridge hyprland native messaging setup curl store id",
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
        { keys: "Super + W / Q", desc: "Smart close (close active tab, or close window on last tab)", actionId: "smart-close" },
        { keys: "Super + Up / Down", desc: "Adaptive vertical tab switch & Hyprland boundary crossing", actionId: "tab-next" },
        { keys: "Super + Left / Right", desc: "Adaptive horizontal tab switch & Hyprland boundary crossing", actionId: "tab-next" },
        { keys: "Super + Shift + Arrows", desc: "Move tab order / Swap Hyprland window", actionId: "tab-move-next" },
        { keys: "Super + Ctrl + Left / Right", desc: "Page Back / Forward", actionId: "history-back" },
        { keys: "Super + Alt + B", desc: "Previous active tab (MRU)", actionId: "tab-mru" },
      ],
    },
    {
      title: "Tab Groups & Windows",
      items: [
        { keys: "Super + G", desc: "Toggle / create tab group", actionId: "group-toggle" },
        { keys: "Super + Alt + G", desc: "Ungroup tab / Tear off window", actionId: "group-ungroup-or-tearoff" },
        { keys: "Super + Alt + 1..5", desc: "Switch tab group 1..5 or tab 1..5", actionId: "group-or-tab-1" },
        { keys: "Super + Alt + Tab / Shift+Tab", desc: "Cycle tabs in group", actionId: "group-tab-next" },
        { keys: "Super + O", desc: "Video PiP / Pop window out", actionId: "pop-or-pip" },
        { keys: "Super + Alt + O", desc: "Tear off tab / Merge window", actionId: "tab-tear-or-merge" },
        { keys: "Alt + 1..9", desc: "Switch tab group 1..9 in page", actionId: "workspace-switch-1" },
      ],
    },
    {
      title: "Quick Actions",
      items: [
        { keys: "Super + Alt + T", desc: "New tab", actionId: "tab-new" },
        { keys: "Super + Alt + R", desc: "Reopen closed tab", actionId: "tab-reopen" },
        { keys: "Super + Alt + C", desc: "Copy clean URL", actionId: "url-copy-clean" },
        { keys: "Super + Alt + M", desc: "Toggle mute", actionId: "tab-toggle-mute" },
        { keys: "Super + Alt + D", desc: "Duplicate tab", actionId: "tab-duplicate" },
        { keys: "Super + Alt + X", desc: "Toggle pin", actionId: "tab-toggle-pin" },
        { keys: "Super + Alt + W", desc: "Send active tab to other monitor Chrome window", actionId: "tab-send-other-window" },
        { keys: "Super + Alt + A", desc: "Stash active tab to Reading Stash", actionId: "stash-active-tab" },
        { keys: "Super + Alt + U", desc: "Auto-group unpinned tabs by type", actionId: "group-auto-organize" },
      ],
    },
    {
      title: "Palette & Help",
      items: [
        { keys: "Super + Alt + P", desc: "Toggle command palette", actionId: "open-palette" },
        { keys: "Super + Shift + K", desc: "Toggle this shortcuts cheatsheet", actionId: "close-cheatsheet" },
        { keys: "↑ / ↓  ·  Ctrl + K / J", desc: "Navigate palette & cheatsheet" },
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

  async function handleCopyMarkdownUrl() {
    const cleaned = stripTrackingParams(window.location.href);
    const title = (document.title || cleaned).replace(/[[\]\\]/g, "\\$&");
    const md = `[${title}](${cleaned})`;
    const ok = await copyToClipboard(md);
    if (ok) {
      showToast("Copied Markdown link");
    } else {
      showToast("Failed to copy Markdown link");
    }
    return { ok, text: md, message: ok ? "Copied Markdown link" : "Failed to copy Markdown link" };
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

  let hostEl = null;
  let shadowRoot = null;
  let mountPromise = null;
  let backdropEl = null;
  let inputEl = null;
  let modeBannerEl = null;
  let listEl = null;
  let countEl = null;
  let inlineHintsEl = null;
  let cheatsheetBackdropEl = null;
  let cheatsheetInputEl = null;
  let cheatsheetBodyEl = null;
  let cheatsheetModeEl = null;
  let cheatsheetCountEl = null;
  let toastEl = null;
  let toastTimer = null;

  let isOpen = false;
  let isCheatsheetOpen = false;
  let pendingSessionScope = null;
  let activeCategory = "all";
  let catBarEl = null;
  let bridgeBannerEl = null;
  let currentExtensionId = "";
  let actionFrecency = {};
  const DEV_EXTENSION_ID = "gmgmefbhnpdeilebfbgpjdbaogeoakag";
  const INSTALL_SCRIPT_URL = "https://raw.githubusercontent.com/tubook/omarchrome/main/install.sh";

  function buildBridgeInstallCommand(extId) {
    const id = extId || currentExtensionId || (chrome.runtime && chrome.runtime.id) || "";
    if (id && id !== DEV_EXTENSION_ID && /^[a-p]{32}$/.test(id)) {
      return `curl -fsSL ${INSTALL_SCRIPT_URL} | bash -s -- --store-id ${id}`;
    }
    return `curl -fsSL ${INSTALL_SCRIPT_URL} | bash`;
  }
  const PALETTE_CATEGORIES = [
    { id: "all", label: "All" },
    { id: "tabs", label: "Tabs" },
    { id: "actions", label: "Actions" },
    { id: "stash", label: "Stash" },
    { id: "snapshots", label: "Snapshots" },
    { id: "extensions", label: "Extensions" },
  ];
  let allItems = [];
  let categoryBuckets = null;
  let filteredItems = [];
  let selectedIndex = 0;
  let cheatsheetItems = [];
  let cheatsheetSelectedIndex = 0;

  function applyTheme(targetEl, theme) {
    if (!targetEl || !theme || typeof theme !== "object" || !targetEl.style) return;
    const setVar = (name, val) => {
      if (typeof val === "string" && val) {
        if (typeof targetEl.style.setProperty === "function") {
          targetEl.style.setProperty(name, val);
        } else {
          targetEl.style[name] = val;
        }
      }
    };
    setVar("--oc-bg", theme.bg);
    setVar("--oc-bg-elevated", theme.bgLight || theme.bgDark);
    setVar("--oc-bg-input", theme.bgDark || theme.bg);
    setVar("--oc-selection", theme.selection || theme.bgLight);
    setVar("--oc-bg-selected", theme.selection || theme.bgLight);
    setVar("--oc-fg", theme.fg);
    setVar("--oc-fg-muted", theme.fgMuted);
    setVar("--oc-fg-subtle", theme.fgMuted);
    setVar("--oc-fg-bright", theme.fgBright || theme.fg);
    setVar("--oc-accent", theme.accent);
    setVar("--oc-border", theme.border);
    setVar("--oc-border-strong", theme.accent || theme.border);
  }

  function ensureUiMounted() {
    if (mountPromise) return mountPromise;

    mountPromise = (async () => {
      let host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement("div");
        host.id = HOST_ID;
        document.documentElement.appendChild(host);
      }
      hostEl = host;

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
            placeholder="Search tabs, actions, sessions, bookmarks, history..."
            autocomplete="off"
            spellcheck="false"
          />
          <span class="oc-count">0</span>
        </div>
        <div class="oc-mode-banner" hidden></div>
        <div class="oc-cat-bar" role="tablist" aria-label="Palette categories">
          <button type="button" class="oc-cat-pill is-active" data-cat="all">All</button>
          <button type="button" class="oc-cat-pill" data-cat="tabs">Tabs</button>
          <button type="button" class="oc-cat-pill" data-cat="actions">Actions</button>
          <button type="button" class="oc-cat-pill" data-cat="stash">Stash</button>
          <button type="button" class="oc-cat-pill" data-cat="snapshots">Snapshots</button>
          <button type="button" class="oc-cat-pill" data-cat="extensions">Extensions</button>
          <span class="oc-cat-hint">Tab ⇄</span>
        </div>
        <div class="oc-bridge-banner" hidden>
          <span class="oc-bridge-text">Standalone Mode · Install Hyprland bridge for 35 Super+* shortcuts</span>
          <div class="oc-bridge-actions">
            <button type="button" class="oc-bridge-btn" data-bridge="copy">Copy Install Cmd</button>
            <button type="button" class="oc-bridge-dismiss" data-bridge="dismiss" aria-label="Dismiss">&times;</button>
          </div>
        </div>
        <div class="oc-list" role="listbox"></div>
        <div class="oc-footer">
          <div class="oc-hints">
            <span class="oc-hint"><kbd class="oc-kbd">↑/↓</kbd><kbd class="oc-kbd">Ctrl+J/K</kbd></span>
            <span class="oc-hint"><kbd class="oc-kbd">Enter</kbd></span>
            <span class="oc-hint"><kbd class="oc-kbd">Esc</kbd></span>
          </div>
          <span class="oc-inline-hints"></span>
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
            <span class="oc-hint"><kbd class="oc-kbd">↑/↓</kbd><kbd class="oc-kbd">Ctrl+J/K</kbd></span>
            <span class="oc-hint"><kbd class="oc-kbd">Enter</kbd> run</span>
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
      modeBannerEl = backdropEl.querySelector(".oc-mode-banner");
      catBarEl = backdropEl.querySelector(".oc-cat-bar");
      bridgeBannerEl = backdropEl.querySelector(".oc-bridge-banner");
      listEl = backdropEl.querySelector(".oc-list");
      countEl = backdropEl.querySelector(".oc-count");
      inlineHintsEl = backdropEl.querySelector(".oc-inline-hints");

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
        if (pendingSessionScope) return;
        selectedIndex = 0;
        applyFilter(inputEl.value);
      });

      inputEl.addEventListener("keydown", handlePaletteKeydown);

      if (catBarEl) {
        catBarEl.addEventListener("mousedown", (e) => {
          const btn = e.target && e.target.closest ? e.target.closest(".oc-cat-pill") : null;
          if (btn && btn.dataset && btn.dataset.cat) {
            e.preventDefault();
            setActiveCategory(btn.dataset.cat);
          }
        });
      }

      if (bridgeBannerEl) {
        bridgeBannerEl.addEventListener("mousedown", (e) => {
          const btn = e.target && e.target.closest ? e.target.closest("[data-bridge]") : null;
          if (!btn || !btn.dataset) return;
          e.preventDefault();
          if (btn.dataset.bridge === "copy") {
            const cmd = buildBridgeInstallCommand();
            copyToClipboard(cmd).then(() => {
              showToast("Copied Hyprland bridge install command");
            });
          } else if (btn.dataset.bridge === "dismiss") {
            bridgeBannerEl.hidden = true;
            chrome.runtime.sendMessage({ type: "OMARCHROME_DISMISS_BRIDGE_HINT" }).catch(() => {});
          }
        });
      }

      if (listEl) {
        listEl.addEventListener("mousemove", (e) => {
          const row = e.target && e.target.closest ? e.target.closest(".oc-item") : null;
          if (!row || !row.dataset) return;
          const index = Number(row.dataset.index);
          if (Number.isInteger(index) && index !== selectedIndex) {
            updateSelection(index, false);
          }
        });
        listEl.addEventListener("click", (e) => {
          const row = e.target && e.target.closest ? e.target.closest(".oc-item") : null;
          if (!row || !row.dataset) return;
          const index = Number(row.dataset.index);
          if (Number.isInteger(index) && filteredItems[index]) {
            executeItem(filteredItems[index]);
          }
        });
      }

      cheatsheetInputEl.addEventListener("input", () => {
        cheatsheetSelectedIndex = 0;
        renderCheatsheet(cheatsheetInputEl.value);
      });

      if (cheatsheetBodyEl) {
        cheatsheetBodyEl.addEventListener("mousemove", (e) => {
          const row = e.target && e.target.closest ? e.target.closest(".oc-cs-row") : null;
          if (!row || !row.dataset) return;
          const idx = Number(row.dataset.csIndex);
          if (Number.isInteger(idx) && idx !== cheatsheetSelectedIndex) {
            updateCheatsheetSelection(idx, false);
          }
        });
        cheatsheetBodyEl.addEventListener("click", (e) => {
          const row = e.target && e.target.closest ? e.target.closest(".oc-cs-row") : null;
          if (!row || !row.dataset) return;
          const idx = Number(row.dataset.csIndex);
          if (Number.isInteger(idx) && cheatsheetItems[idx]) {
            executeCheatsheetItem(cheatsheetItems[idx]);
          }
        });
      }

      cheatsheetInputEl.addEventListener("keydown", (event) => {
        event.stopPropagation();
        const key = event.key;
        const lower = typeof key === "string" ? key.toLowerCase() : "";
        if (key === "Escape") {
          event.preventDefault();
          closeCheatsheet();
          return;
        }
        if (key === "Enter") {
          event.preventDefault();
          const chosen = cheatsheetItems[cheatsheetSelectedIndex];
          if (chosen) executeCheatsheetItem(chosen);
          return;
        }
        if (!cheatsheetItems.length) return;
        if (key === "ArrowDown" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "j")) {
          event.preventDefault();
          updateCheatsheetSelection(cheatsheetSelectedIndex + 1, true);
          return;
        }
        if (key === "ArrowUp" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "k")) {
          event.preventDefault();
          updateCheatsheetSelection(cheatsheetSelectedIndex - 1, true);
          return;
        }
        if (key === "PageDown") {
          event.preventDefault();
          updateCheatsheetSelection(Math.min(cheatsheetItems.length - 1, cheatsheetSelectedIndex + 8), true);
          return;
        }
        if (key === "PageUp") {
          event.preventDefault();
          updateCheatsheetSelection(Math.max(0, cheatsheetSelectedIndex - 8), true);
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
      categoryBuckets = null;
      return;
    }

    const {
      tabs = [],
      sessions = [],
      stash = [],
      snapshots = [],
      extensions = [],
      extensionProfiles = [],
      actionFrecency: frecencyData = {},
      bookmarks = [],
      history = [],
      theme = null,
      nativeConnected = true,
      hideBridgeHint = false,
      extensionId = "",
    } = response.data;
    currentExtensionId = extensionId || currentExtensionId;
    if (bridgeBannerEl) {
      bridgeBannerEl.hidden = Boolean(nativeConnected || hideBridgeHint);
    }
    actionFrecency = frecencyData && typeof frecencyData === "object" ? frecencyData : {};
    if (theme && hostEl) {
      applyTheme(hostEl, theme);
    }
    const seenUrls = new Set();

    const tabItems = tabs.map((tab) => {
      if (tab.url) seenUrls.add(tab.url);
      const tags = [];
      if (tab.windowLabel) tags.push(tab.windowLabel);
      if (tab.groupTitle) tags.push(tab.groupTitle);
      if (tab.pinned) tags.push("PIN");
      if (tab.muted) tags.push("MUTE");
      if (tab.active) tags.push("ACTIVE");

      return {
        id: `tab:${tab.id}`,
        type: "tab",
        tabId: tab.id,
        windowLabel: tab.windowLabel || "",
        pinned: Boolean(tab.pinned),
        muted: Boolean(tab.muted),
        active: Boolean(tab.active),
        groupTitle: tab.groupTitle || "",
        title: tab.title,
        subtitle: formatDisplayUrl(tab.url),
        category: "Tab",
        tags,
        keywords: `${tab.url} ${tab.groupTitle || ""} ${tab.windowLabel || ""}`,
      };
    });

    const sessionItems = sessions.map((session) => ({
      id: `session:${session.id}`,
      type: "session",
      sessionId: session.id,
      title: session.name,
      subtitle: `${(session.tabs || []).length} tab(s) saved`,
      category: "Session",
      tags: ["WORKSPACE"],
      keywords: `session workspace ${session.name} ${(session.tabs || []).map((t) => t.title || t.url).join(" ")}`,
    }));

    const stashItems = stash.map((item) => ({
      id: `stash:${item.id}`,
      type: "stash",
      stashId: item.id,
      url: item.url,
      title: item.title,
      subtitle: formatDisplayUrl(item.url),
      category: "Stash",
      tags: item.domain ? [item.domain] : [],
      keywords: `stash read later ${item.url} ${item.domain || ""}`,
    }));

    const snapshotItems = snapshots.map((snap) => {
      const timeStr = snap.createdAt ? new Date(snap.createdAt).toLocaleString() : snap.id;
      return {
        id: `snapshot:${snap.id}`,
        type: "snapshot",
        snapshotId: snap.id,
        title: `Restore Snapshot (${timeStr})`,
        subtitle: `${snap.windowCount} window(s) · ${snap.tabCount} tab(s) · ${snap.pinnedCount} pinned · ${snap.groupCount} group(s)`,
        category: "Snapshot",
        tags: [`${snap.windowCount}W`, `${snap.tabCount}T`],
        keywords: `snapshot restore crash backup recovery ${timeStr}`,
      };
    });

    const extProfileItems = extensionProfiles.map((prof) => ({
      id: `extprof:${prof.id}`,
      type: "ext-profile",
      profileId: prof.id,
      title: `Profile: ${prof.name}`,
      subtitle: `${(prof.enabledIds || []).length} extension(s) enabled`,
      category: "ExtProfile",
      tags: ["PROFILE"],
      keywords: `extension profile preset ${prof.name}`,
    }));

    const extensionItems = extensions.map((ext) => ({
      id: `ext:${ext.id}`,
      type: "extension",
      extensionId: ext.id,
      enabled: Boolean(ext.enabled),
      optionsUrl: ext.optionsUrl || "",
      title: ext.name,
      subtitle: ext.description || `v${ext.version}`,
      category: "Extension",
      tags: [ext.enabled ? "ON" : "OFF"],
      keywords: `extension plugin addon ${ext.name} ${ext.description || ""} ${ext.enabled ? "enabled" : "disabled"}`,
    }));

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

    const sortedActions = [...BUILTIN_ACTIONS].sort((a, b) => {
      const fa = actionFrecency[a.actionId];
      const fb = actionFrecency[b.actionId];
      const scoreA = fa ? (fa.count || 0) * 1000000 + (fa.lastUsed || 0) / 1000000 : 0;
      const scoreB = fb ? (fb.count || 0) * 1000000 + (fb.lastUsed || 0) / 1000000 : 0;
      return scoreB - scoreA;
    });

    allItems = [
      ...tabItems,
      ...sessionItems,
      ...stashItems,
      ...snapshotItems,
      ...extProfileItems,
      ...sortedActions,
      ...extensionItems,
      ...bookmarkItems,
      ...historyItems,
    ];

    categoryBuckets = {
      all: allItems,
      tabs: [...tabItems, ...sessionItems],
      actions: sortedActions,
      stash: stashItems,
      snapshots: [...snapshotItems, ...sessionItems],
      extensions: [...extProfileItems, ...extensionItems],
    };
  }

  function removeItemById(id) {
    allItems = allItems.filter((x) => x.id !== id);
    if (categoryBuckets) {
      for (const key of Object.keys(categoryBuckets)) {
        categoryBuckets[key] = categoryBuckets[key].filter((x) => x.id !== id);
      }
    }
  }

  function setActiveCategory(catId) {
    const nextCat = catId || "all";
    if (nextCat === activeCategory && filteredItems.length) return;
    activeCategory = nextCat;
    if (catBarEl && typeof catBarEl.querySelectorAll === "function") {
      const pills = catBarEl.querySelectorAll(".oc-cat-pill");
      for (const pill of pills) {
        pill.classList.toggle("is-active", pill.dataset && pill.dataset.cat === activeCategory);
      }
    }
    selectedIndex = 0;
    if (listEl) listEl.scrollTop = 0;
    applyFilter(inputEl ? inputEl.value : "");
  }

  function matchesCategory(item, cat) {
    if (cat === "all") return true;
    if (cat === "tabs") return item.type === "tab" || item.type === "session";
    if (cat === "actions") return item.type === "action";
    if (cat === "stash") return item.type === "stash";
    if (cat === "snapshots") return item.type === "snapshot" || item.type === "session";
    if (cat === "extensions") return item.type === "extension" || item.type === "ext-profile";
    return true;
  }

  function applyFilter(query) {
    let raw = String(query || "").trim();
    let effectiveCat = activeCategory;

    if (raw.startsWith(">")) {
      effectiveCat = "actions";
      raw = raw.slice(1).trim();
    } else if (raw.startsWith("@")) {
      effectiveCat = "extensions";
      raw = raw.slice(1).trim();
    } else if (raw.startsWith("#")) {
      effectiveCat = "stash";
      raw = raw.slice(1).trim();
    }

    const pool =
      categoryBuckets && categoryBuckets[effectiveCat]
        ? categoryBuckets[effectiveCat]
        : allItems.filter((item) => matchesCategory(item, effectiveCat));
    const trimmed = raw.toLowerCase();
    if (!trimmed) {
      filteredItems = pool.slice(0, MAX_RENDERED_ITEMS);
    } else {
      const tokens = trimmed.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const item of pool) {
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

      fragment.appendChild(row);
    });

    listEl.appendChild(fragment);
    updateInlineHints();
  }

  function updateInlineHints() {
    if (!inlineHintsEl) return;
    const chosen = filteredItems[selectedIndex];
    if (pendingSessionScope) {
      inlineHintsEl.textContent = "Enter save · Esc cancel";
    } else if (chosen && chosen.type === "tab") {
      inlineHintsEl.textContent = "Ctrl+W close · Ctrl+M mute · Ctrl+P pin";
    } else if (chosen && chosen.type === "session") {
      inlineHintsEl.textContent = "Enter restore · Ctrl+W delete";
    } else {
      inlineHintsEl.textContent = "";
    }
  }

  function rebuildTabTags(item) {
    const tags = [];
    if (item.groupTitle) tags.push(item.groupTitle);
    if (item.pinned) tags.push("PIN");
    if (item.muted) tags.push("MUTE");
    if (item.active) tags.push("ACTIVE");
    item.tags = tags;
  }

  function enterSessionPrompt(scope) {
    pendingSessionScope = scope;
    if (modeBannerEl) {
      modeBannerEl.hidden = false;
      if (scope === "assign-site") {
        modeBannerEl.textContent =
          "Assign current site to category (e.g. Work, Dev, AI, Docs, Media) — press Enter";
      } else if (scope === "ext-profile") {
        modeBannerEl.textContent =
          "Save enabled extensions as profile (e.g. Dev Debug, Minimal) — press Enter";
      } else {
        modeBannerEl.textContent =
          scope === "group"
            ? "Save active tab group as workspace — enter a name and press Enter"
            : "Save current window as workspace — enter a name and press Enter";
      }
    }
    if (inputEl) {
      inputEl.value = "";
      inputEl.placeholder =
        scope === "assign-site"
          ? "Category name (Work, Dev, AI, Docs, Media)..."
          : scope === "ext-profile"
            ? "Extension profile name..."
            : "Workspace session name...";
      inputEl.focus();
    }
    updateInlineHints();
  }

  function exitSessionPrompt() {
    pendingSessionScope = null;
    if (modeBannerEl) {
      modeBannerEl.hidden = true;
      modeBannerEl.textContent = "";
    }
    if (inputEl) {
      inputEl.placeholder = "Search tabs, actions, sessions, bookmarks, history...";
    }
    updateInlineHints();
  }

  async function submitSessionPrompt() {
    const scope = pendingSessionScope;
    const name = (inputEl ? inputEl.value : "").trim();
    if (!name) {
      showToast(scope === "assign-site" ? "Please enter a category name" : "Please enter a workspace session name");
      return;
    }
    exitSessionPrompt();
    closePalette();
    if (scope === "assign-site") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_ASSIGN_SITE_CATEGORY",
        category: name,
      });
      if (res && res.message) {
        showToast(res.message);
      }
      return;
    }
    if (scope === "ext-profile") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_SAVE_EXT_PROFILE",
        name,
      });
      if (res && res.message) {
        showToast(res.message);
      }
      return;
    }
    const res = await chrome.runtime.sendMessage({
      type: "OMARCHROME_SAVE_SESSION",
      name,
      scope,
    });
    if (res && res.message) {
      showToast(res.message);
    }
  }

  async function handleInlineTabAction(item, action) {
    if (item.type === "session" && action === "close") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_DELETE_SESSION",
        sessionId: item.sessionId,
      });
      if (res && res.ok) {
        removeItemById(item.id);
        applyFilter(inputEl ? inputEl.value : "");
        showToast(res.message || "Deleted workspace session");
      }
      return;
    }

    if (item.type !== "tab") return;

    if (action === "close") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_CLOSE_TAB",
        tabId: item.tabId,
      });
      if (res && res.ok) {
        removeItemById(item.id);
        applyFilter(inputEl ? inputEl.value : "");
      }
      return;
    }

    if (action === "mute") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_TOGGLE_TAB_MUTE",
        tabId: item.tabId,
      });
      if (res && res.ok) {
        item.muted = Boolean(res.muted);
        rebuildTabTags(item);
        renderList();
      }
      return;
    }

    if (action === "pin") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_TOGGLE_TAB_PIN",
        tabId: item.tabId,
      });
      if (res && res.ok) {
        item.pinned = Boolean(res.pinned);
        rebuildTabTags(item);
        renderList();
      }
    }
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
    updateInlineHints();
  }

  async function executeItem(item) {
    if (item.type === "action" && item.actionId === "copy-bridge-install") {
      closePalette();
      const cmd = buildBridgeInstallCommand();
      await copyToClipboard(cmd);
      showToast("Copied Hyprland bridge install command");
      return;
    }
    if (item.type === "action" && (item.actionId === "session-save-window" || item.actionId === "session-save-group")) {
      enterSessionPrompt(item.actionId === "session-save-group" ? "group" : "window");
      return;
    }
    if (item.type === "action" && item.actionId === "group-assign-site") {
      enterSessionPrompt("assign-site");
      return;
    }
    if (item.type === "action" && item.actionId === "ext-save-profile") {
      enterSessionPrompt("ext-profile");
      return;
    }

    if (item.type === "extension") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_TOGGLE_EXTENSION",
        extensionId: item.extensionId,
      });
      if (res && res.ok) {
        item.enabled = Boolean(res.enabled);
        item.tags = [item.enabled ? "ON" : "OFF"];
        renderList();
        if (res.message) showToast(res.message);
      } else if (res && res.message) {
        showToast(res.message);
      }
      return;
    }

    closePalette();

    if (item.type === "tab") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_SWITCH_TAB", tabId: item.tabId });
      return;
    }

    if (item.type === "stash") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_OPEN_STASH_ITEM", stashId: item.stashId });
      if (res && res.message) showToast(res.message);
      return;
    }

    if (item.type === "snapshot") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_RESTORE_SNAPSHOT", snapshotId: item.snapshotId });
      if (res && res.message) showToast(res.message);
      return;
    }

    if (item.type === "ext-profile") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_APPLY_EXT_PROFILE", profileId: item.profileId });
      if (res && res.message) showToast(res.message);
      return;
    }

    if (item.type === "session") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_RESTORE_SESSION",
        sessionId: item.sessionId,
      });
      if (res && res.message) {
        showToast(res.message);
      }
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
      if (item.actionId === "url-copy-markdown") {
        await handleCopyMarkdownUrl();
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
    const lowerKey = typeof key === "string" ? key.toLowerCase() : "";

    if (pendingSessionScope) {
      if (key === "Escape") {
        event.preventDefault();
        exitSessionPrompt();
        if (inputEl) {
          inputEl.value = "";
          applyFilter("");
        }
        return;
      }
      if (key === "Enter") {
        event.preventDefault();
        submitSessionPrompt();
        return;
      }
      return;
    }

    if (key === "Escape") {
      event.preventDefault();
      closePalette();
      return;
    }

    if (key === "Tab") {
      event.preventDefault();
      const idx = PALETTE_CATEGORIES.findIndex((c) => c.id === activeCategory);
      const step = event.shiftKey ? -1 : 1;
      const next = PALETTE_CATEGORIES[(idx + step + PALETTE_CATEGORIES.length) % PALETTE_CATEGORIES.length];
      setActiveCategory(next.id);
      return;
    }

    if (key === "ArrowDown" || (event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "j")) {
      event.preventDefault();
      updateSelection(selectedIndex + 1, true);
      return;
    }

    if (key === "ArrowUp" || (event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "k")) {
      event.preventDefault();
      updateSelection(selectedIndex - 1, true);
      return;
    }

    const chosen = filteredItems[selectedIndex];
    if (chosen && chosen.type === "extension" && event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "o") {
      event.preventDefault();
      closePalette();
      chrome.runtime.sendMessage({
        type: "OMARCHROME_OPEN_EXTENSION_OPTIONS",
        extensionId: chosen.extensionId,
      });
      return;
    }

    if (chosen && (chosen.type === "stash" || chosen.type === "ext-profile")) {
      if (key === "Delete" || (event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "w")) {
        event.preventDefault();
        const msg =
          chosen.type === "stash"
            ? { type: "OMARCHROME_DELETE_STASH_ITEM", stashId: chosen.stashId }
            : { type: "OMARCHROME_DELETE_EXT_PROFILE", profileId: chosen.profileId };
        chrome.runtime.sendMessage(msg).then((res) => {
          if (res && res.ok) {
            removeItemById(chosen.id);
            applyFilter(inputEl ? inputEl.value : "");
            if (res.message) showToast(res.message);
          }
        });
        return;
      }
    }

    if (chosen && (chosen.type === "tab" || chosen.type === "session")) {
      if (
        key === "Delete" ||
        (event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "w")
      ) {
        event.preventDefault();
        handleInlineTabAction(chosen, "close");
        return;
      }
      if (chosen.type === "tab" && event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "m") {
        event.preventDefault();
        handleInlineTabAction(chosen, "mute");
        return;
      }
      if (chosen.type === "tab" && event.ctrlKey && !event.altKey && !event.metaKey && lowerKey === "p") {
        event.preventDefault();
        handleInlineTabAction(chosen, "pin");
        return;
      }
    }

    if (key === "Enter") {
      event.preventDefault();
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

  function updateCheatsheetSelection(nextIndex, shouldScroll = true) {
    if (!cheatsheetBodyEl || !cheatsheetItems.length) return;
    const count = cheatsheetItems.length;
    cheatsheetSelectedIndex = ((nextIndex % count) + count) % count;

    const rows = cheatsheetBodyEl.querySelectorAll(".oc-cs-row");
    for (const row of rows) {
      const idx = Number(row.dataset && row.dataset.csIndex);
      const isSelected = idx === cheatsheetSelectedIndex;
      row.classList.toggle("is-selected", isSelected);
      row.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected && shouldScroll && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest" });
      }
    }
  }

  async function executeCheatsheetItem(item) {
    if (!item || !item.actionId) return;
    closeCheatsheet();

    if (item.actionId === "open-palette") {
      openPalette();
      return;
    }
    if (item.actionId === "close-cheatsheet") {
      return;
    }
    if (item.actionId === "url-copy-clean") {
      const result = await copyCleanUrl();
      if (result && result.message) showToast(result.message);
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

  function renderCheatsheet(query) {
    if (!cheatsheetBodyEl || !cheatsheetCountEl) return;

    const trimmed = (query || "").trim().toLowerCase();
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    cheatsheetBodyEl.textContent = "";
    cheatsheetItems = [];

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
        const idx = matchCount;
        matchCount += 1;
        cheatsheetItems.push(item);

        const rowEl = document.createElement("div");
        rowEl.className = idx === cheatsheetSelectedIndex ? "oc-cs-row is-selected" : "oc-cs-row";
        rowEl.setAttribute("role", "option");
        rowEl.setAttribute("aria-selected", idx === cheatsheetSelectedIndex ? "true" : "false");
        rowEl.dataset.csIndex = String(idx);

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

    if (cheatsheetSelectedIndex >= cheatsheetItems.length) {
      cheatsheetSelectedIndex = Math.max(0, cheatsheetItems.length - 1);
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

  async function openCheatsheet(orientation = "auto", theme = null) {
    await ensureUiMounted();
    if (theme && hostEl) applyTheme(hostEl, theme);
    closePalette();
    isCheatsheetOpen = true;
    cheatsheetSelectedIndex = 0;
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

  function toggleCheatsheet(orientation = "auto", theme = null) {
    if (isCheatsheetOpen) {
      closeCheatsheet();
      return;
    }
    return openCheatsheet(orientation, theme);
  }

  async function openPalette(theme = null) {
    await ensureUiMounted();
    if (theme && hostEl) applyTheme(hostEl, theme);
    closeCheatsheet();
    exitSessionPrompt();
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
    exitSessionPrompt();
    isOpen = false;
    backdropEl.hidden = true;
    inputEl.blur();
  }

  function togglePalette(theme = null) {
    if (isOpen) {
      closePalette();
    } else {
      openPalette(theme);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Listeners (Messages & Alt+1..9 Workspace Shortcuts)
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "OMARCHROME_TOGGLE_PALETTE") {
      togglePalette(message.theme || null);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "OMARCHROME_TOGGLE_CHEATSHEET") {
      toggleCheatsheet(message.orientation || "auto", message.theme || null);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "OMARCHROME_SHOW_TOAST") {
      if (message.message) {
        showToast(String(message.message));
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "OMARCHROME_COPY_TEXT") {
      (async () => {
        const ok = await copyToClipboard(String(message.text || ""));
        if (ok && message.toastMessage) {
          showToast(message.toastMessage);
        } else if (!ok) {
          showToast("Failed to copy text to clipboard");
        }
        sendResponse({ ok });
      })();
      return true;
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
          if (message.actionId === "url-copy-markdown") {
            const result = await handleCopyMarkdownUrl();
            sendResponse(result);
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
