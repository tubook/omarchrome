/**
 * Omarchrome - Standalone Popup Page Controller (chrome:// fallback)
 * Renders the Walker-style Command Palette or Shortcuts Cheatsheet in a
 * floating extension popup window when the active tab cannot be scripted.
 */

(() => {
  const MAX_RENDERED_ITEMS = 60;

  const BUILTIN_ACTIONS = [
    ...Array.from({ length: 9 }, (_, idx) => {
      const i = idx + 1;
      return {
        id: `action:workspace-switch-${i}`,
        type: "action",
        actionId: `workspace-switch-${i}`,
        title: `Workspace: Switch to Group ${i}`,
        subtitle: `Expand tab group ${i} and collapse all other groups (Alt+${i})`,
        category: "Action",
        keywords: `workspace group switch ${i} alt+${i}`,
      };
    }),
    ...Array.from({ length: 9 }, (_, idx) => {
      const i = idx + 1;
      return {
        id: `action:workspace-move-${i}`,
        type: "action",
        actionId: `workspace-move-${i}`,
        title: `Workspace: Move Tab to Group ${i}`,
        subtitle: `Assign the active tab to tab group ${i}`,
        category: "Action",
        keywords: `workspace group move tab ${i}`,
      };
    }),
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
      id: "action:tab-close-others",
      type: "action",
      actionId: "tab-close-others",
      title: "Tab: Close Other Tabs",
      subtitle: "Close all other unpinned tabs in the current window",
      category: "Action",
      keywords: "tab close others clean prune",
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
  ];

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

  function applyTheme(targetEl, theme) {
    if (!targetEl || !theme || typeof theme !== "object" || !targetEl.style) return;
    const setVar = (name, val) => {
      if (typeof val === "string" && val) {
        targetEl.style.setProperty(name, val);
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

  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname === "/" ? "" : u.pathname;
      return `${u.hostname}${path}`;
    } catch {
      return rawUrl || "";
    }
  }

  function scoreToken(token, text) {
    if (!token) return 0;
    if (token.length > text.length) return -1;
    const exactIdx = text.indexOf(token);
    if (exactIdx !== -1) {
      let bonus = 100 - exactIdx * 0.5;
      if (exactIdx === 0 || /[\s/:._-]/.test(text[exactIdx - 1])) bonus += 30;
      return bonus;
    }
    let score = 0;
    let ti = 0;
    let prev = -1;
    for (let si = 0; si < text.length && ti < token.length; si += 1) {
      if (text[si] === token[ti]) {
        score += 10;
        if (prev === si - 1) score += 12;
        if (si === 0 || /[\s/:._-]/.test(text[si - 1])) score += 15;
        prev = si;
        ti += 1;
      }
    }
    return ti === token.length ? score - (text.length - token.length) * 0.05 : -1;
  }

  function scoreItem(tokens, item) {
    const titleLower = (item.title || "").toLowerCase();
    const subtitleLower = (item.subtitle || "").toLowerCase();
    const metaLower = `${item.category || ""} ${item.keywords || ""}`.toLowerCase();
    let total = 0;
    for (const token of tokens) {
      const t = scoreToken(token, titleLower);
      const s = scoreToken(token, subtitleLower);
      const m = scoreToken(token, metaLower);
      const best = Math.max(t >= 0 ? t * 1.4 : -1, s >= 0 ? s * 0.9 : -1, m >= 0 ? m * 0.7 : -1);
      if (best < 0) return -1;
      total += best;
    }
    if (item.type === "tab") total += 18;
    if (item.type === "action") total += 12;
    return total;
  }

  function formatOrientationBadge(orientation) {
    if (orientation === "vertical") return "Vertical Tabs: Super+Up/Down";
    if (orientation === "horizontal") return "Horizontal Tabs: Super+Left/Right";
    return "Adaptive Tabs";
  }

  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode") === "cheatsheet" ? "cheatsheet" : "palette";
  const orientation = params.get("orientation") || "auto";

  const paletteBackdrop = document.getElementById("palette-backdrop");
  const paletteInput = document.getElementById("palette-input");
  const paletteModeBanner = document.getElementById("palette-mode-banner");
  const paletteList = document.getElementById("palette-list");
  const paletteCount = document.getElementById("palette-count");
  const paletteInlineHints = document.getElementById("palette-inline-hints");

  const csBackdrop = document.getElementById("cheatsheet-backdrop");
  const csInput = document.getElementById("cs-input");
  const csBody = document.getElementById("cs-body");
  const csMode = document.getElementById("cs-mode");
  const csCount = document.getElementById("cs-count");

  let allItems = [];
  let filteredItems = [];
  let selectedIndex = 0;
  let pendingSessionScope = null;
  let csItems = [];
  let csSelectedIndex = 0;

  function updateCsSelection(nextIndex, shouldScroll = true) {
    if (!csBody || !csItems.length) return;
    const count = csItems.length;
    csSelectedIndex = ((nextIndex % count) + count) % count;
    const rows = csBody.querySelectorAll(".oc-cs-row");
    for (const row of rows) {
      const idx = Number(row.dataset && row.dataset.csIndex);
      const isSelected = idx === csSelectedIndex;
      row.classList.toggle("is-selected", isSelected);
      row.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected && shouldScroll && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest" });
      }
    }
  }

  async function executeCsItem(item) {
    if (!item || !item.actionId) return;
    if (item.actionId === "close-cheatsheet") {
      window.close();
      return;
    }
    if (item.actionId === "open-palette") {
      if (typeof showPaletteMode === "function") {
        await showPaletteMode();
      }
      return;
    }
    await chrome.runtime.sendMessage({
      type: "OMARCHROME_EXECUTE_ACTION",
      actionId: item.actionId,
    });
    window.close();
  }

  function renderCheatsheet(query) {
    const trimmed = (query || "").trim().toLowerCase();
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    csBody.textContent = "";
    csItems = [];
    let count = 0;
    const frag = document.createDocumentFragment();

    for (const section of CHEATSHEET_SECTIONS) {
      const matched = section.items.filter((item) => {
        if (!tokens.length) return true;
        const hay = `${section.title} ${item.keys} ${item.desc}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      });
      if (!matched.length) continue;

      const secEl = document.createElement("div");
      secEl.className = "oc-cs-section";
      const headEl = document.createElement("div");
      headEl.className = "oc-cs-section-title";
      headEl.textContent = section.title;
      secEl.appendChild(headEl);

      for (const item of matched) {
        const idx = count;
        count += 1;
        csItems.push(item);
        const rowEl = document.createElement("div");
        rowEl.className = idx === csSelectedIndex ? "oc-cs-row is-selected" : "oc-cs-row";
        rowEl.setAttribute("role", "option");
        rowEl.setAttribute("aria-selected", idx === csSelectedIndex ? "true" : "false");
        rowEl.dataset.csIndex = String(idx);
        const keyEl = document.createElement("kbd");
        keyEl.className = "oc-kbd oc-cs-keys";
        keyEl.textContent = item.keys;
        const descEl = document.createElement("span");
        descEl.className = "oc-cs-desc";
        descEl.textContent = item.desc;
        rowEl.appendChild(keyEl);
        rowEl.appendChild(descEl);
        secEl.appendChild(rowEl);
      }
      frag.appendChild(secEl);
    }

    if (csSelectedIndex >= csItems.length) {
      csSelectedIndex = Math.max(0, csItems.length - 1);
    }

    csCount.textContent = String(count);
    if (!count) {
      const empty = document.createElement("div");
      empty.className = "oc-empty";
      empty.textContent = "No matching shortcuts.";
      csBody.appendChild(empty);
      return;
    }
    csBody.appendChild(frag);
  }

  function showCheatsheetMode() {
    document.title = "Omarchrome Keybindings";
    paletteBackdrop.hidden = true;
    csBackdrop.hidden = false;
    csSelectedIndex = 0;
    csMode.textContent = formatOrientationBadge(orientation);
    csInput.value = "";
    renderCheatsheet("");
    csInput.focus();
  }

  function updateInlineHints() {
    const chosen = filteredItems[selectedIndex];
    if (pendingSessionScope) {
      paletteInlineHints.textContent = "Enter save · Esc cancel";
    } else if (chosen && chosen.type === "tab") {
      paletteInlineHints.textContent = "Ctrl+W close · Ctrl+M mute · Ctrl+P pin";
    } else if (chosen && chosen.type === "session") {
      paletteInlineHints.textContent = "Enter restore · Ctrl+W delete";
    } else {
      paletteInlineHints.textContent = "";
    }
  }

  function renderPaletteList() {
    paletteCount.textContent = String(filteredItems.length);
    paletteList.textContent = "";
    if (!filteredItems.length) {
      const empty = document.createElement("div");
      empty.className = "oc-empty";
      empty.textContent = "No matching tabs, actions, sessions, bookmarks, or history.";
      paletteList.appendChild(empty);
      updateInlineHints();
      return;
    }

    const frag = document.createDocumentFragment();
    filteredItems.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = idx === selectedIndex ? "oc-item is-selected" : "oc-item";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === selectedIndex ? "true" : "false");

      const main = document.createElement("div");
      main.className = "oc-item-main";
      const titleRow = document.createElement("div");
      titleRow.className = "oc-item-title-row";
      const titleEl = document.createElement("span");
      titleEl.className = "oc-item-title";
      titleEl.textContent = item.title;
      titleRow.appendChild(titleEl);
      const subEl = document.createElement("span");
      subEl.className = "oc-item-subtitle";
      subEl.textContent = item.subtitle;
      main.appendChild(titleRow);
      main.appendChild(subEl);

      const meta = document.createElement("div");
      meta.className = "oc-item-meta";
      for (const tag of item.tags || []) {
        const tagEl = document.createElement("span");
        tagEl.className = "oc-tag";
        tagEl.textContent = tag;
        meta.appendChild(tagEl);
      }
      const badgeEl = document.createElement("span");
      badgeEl.className = "oc-badge";
      badgeEl.textContent = item.category;
      meta.appendChild(badgeEl);

      row.appendChild(main);
      row.appendChild(meta);
      row.addEventListener("mousemove", () => {
        if (selectedIndex !== idx) updateSelection(idx, false);
      });
      row.addEventListener("click", () => executeItem(item));
      frag.appendChild(row);
    });
    paletteList.appendChild(frag);
    updateInlineHints();
  }

  function applyFilter(query) {
    const trimmed = (query || "").trim().toLowerCase();
    if (!trimmed) {
      filteredItems = allItems.slice(0, MAX_RENDERED_ITEMS);
    } else {
      const tokens = trimmed.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const item of allItems) {
        const score = scoreItem(tokens, item);
        if (score >= 0) scored.push({ item, score });
      }
      scored.sort((a, b) => b.score - a.score);
      filteredItems = scored.slice(0, MAX_RENDERED_ITEMS).map((e) => e.item);
    }
    if (selectedIndex >= filteredItems.length) {
      selectedIndex = Math.max(0, filteredItems.length - 1);
    }
    renderPaletteList();
  }

  function updateSelection(nextIdx, shouldScroll = true) {
    if (!filteredItems.length) return;
    const total = filteredItems.length;
    selectedIndex = ((nextIdx % total) + total) % total;
    const rows = paletteList.children;
    for (let i = 0; i < rows.length; i += 1) {
      const sel = i === selectedIndex;
      rows[i].classList.toggle("is-selected", sel);
      rows[i].setAttribute("aria-selected", sel ? "true" : "false");
    }
    if (shouldScroll && rows[selectedIndex]) {
      rows[selectedIndex].scrollIntoView({ block: "nearest" });
    }
    updateInlineHints();
  }

  function rebuildTabTags(item) {
    const tags = [];
    if (item.groupTitle) tags.push(item.groupTitle);
    if (item.pinned) tags.push("PIN");
    if (item.muted) tags.push("MUTE");
    if (item.active) tags.push("ACTIVE");
    item.tags = tags;
  }

  async function handleInlineAction(item, action) {
    if (item.type === "session" && action === "close") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_DELETE_SESSION",
        sessionId: item.sessionId,
      });
      if (res && res.ok) {
        allItems = allItems.filter((x) => x.id !== item.id);
        applyFilter(paletteInput.value);
      }
      return;
    }
    if (item.type !== "tab") return;
    if (action === "close") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_CLOSE_TAB", tabId: item.tabId });
      if (res && res.ok) {
        allItems = allItems.filter((x) => x.id !== item.id);
        applyFilter(paletteInput.value);
      }
    } else if (action === "mute") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_TOGGLE_TAB_MUTE", tabId: item.tabId });
      if (res && res.ok) {
        item.muted = Boolean(res.muted);
        rebuildTabTags(item);
        renderPaletteList();
      }
    } else if (action === "pin") {
      const res = await chrome.runtime.sendMessage({ type: "OMARCHROME_TOGGLE_TAB_PIN", tabId: item.tabId });
      if (res && res.ok) {
        item.pinned = Boolean(res.pinned);
        rebuildTabTags(item);
        renderPaletteList();
      }
    }
  }

  async function executeItem(item) {
    if (item.type === "action" && item.actionId === "copy-bridge-install") {
      const id = (chrome.runtime && chrome.runtime.id) || "";
      const devId = "gmgmefbhnpdeilebfbgpjdbaogeoakag";
      const base = "https://raw.githubusercontent.com/tubook/omarchrome/main/install.sh";
      const cmd =
        id && id !== devId && /^[a-p]{32}$/.test(id)
          ? `curl -fsSL ${base} | bash -s -- --store-id ${id}`
          : `curl -fsSL ${base} | bash`;
      try {
        await navigator.clipboard.writeText(cmd);
      } catch {
        // Ignore clipboard errors in restricted contexts.
      }
      showToast("Copied Hyprland bridge install command");
      return;
    }

    if (item.type === "action" && (item.actionId === "session-save-window" || item.actionId === "session-save-group")) {
      pendingSessionScope = item.actionId === "session-save-group" ? "group" : "window";
      paletteModeBanner.hidden = false;
      paletteModeBanner.textContent =
        pendingSessionScope === "group"
          ? "Save active tab group as workspace — enter a name and press Enter"
          : "Save current window as workspace — enter a name and press Enter";
      paletteInput.value = "";
      paletteInput.placeholder = "Workspace session name...";
      paletteInput.focus();
      updateInlineHints();
      return;
    }

    if (item.type === "action" && item.actionId === "toggle-cheatsheet") {
      showCheatsheetMode();
      return;
    }

    if (item.type === "tab") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_SWITCH_TAB", tabId: item.tabId });
      window.close();
      return;
    }

    if (item.type === "session") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_RESTORE_SESSION", sessionId: item.sessionId });
      window.close();
      return;
    }

    if (item.type === "bookmark" || item.type === "history") {
      await chrome.runtime.sendMessage({ type: "OMARCHROME_OPEN_URL", url: item.url });
      window.close();
      return;
    }

    if (item.type === "action") {
      const res = await chrome.runtime.sendMessage({
        type: "OMARCHROME_EXECUTE_ACTION",
        actionId: item.actionId,
      });
      if (res && typeof res.text === "string" && navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(res.text);
        } catch {
          // Ignore clipboard permission errors in popup.
        }
      }
      window.close();
    }
  }

  async function init() {
    const response = await chrome.runtime.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
    const data = response && response.ok && response.data ? response.data : {};
    if (data.theme) {
      applyTheme(document.documentElement, data.theme);
    }

    if (mode === "cheatsheet") {
      showCheatsheetMode();
      return;
    }

    document.title = "Omarchrome Palette";
    paletteBackdrop.hidden = false;
    csBackdrop.hidden = true;

    const seenUrls = new Set();
    const tabItems = (data.tabs || [])
      .filter((t) => !(t.url && t.url.includes("palette.html")))
      .map((tab) => {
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
          pinned: Boolean(tab.pinned),
          muted: Boolean(tab.muted),
          active: Boolean(tab.active),
          groupTitle: tab.groupTitle || "",
          title: tab.title,
          subtitle: formatDisplayUrl(tab.url),
          category: "Tab",
          tags,
          keywords: `${tab.url} ${tab.groupTitle || ""}`,
        };
      });

    const sessionItems = (data.sessions || []).map((s) => ({
      id: `session:${s.id}`,
      type: "session",
      sessionId: s.id,
      title: s.name,
      subtitle: `${(s.tabs || []).length} tab(s) saved`,
      category: "Session",
      tags: ["WORKSPACE"],
      keywords: `session workspace ${s.name}`,
    }));

    const bookmarkItems = (data.bookmarks || []).map((bm) => ({
      id: `bookmark:${bm.id}`,
      type: "bookmark",
      url: bm.url,
      title: bm.title,
      subtitle: formatDisplayUrl(bm.url),
      category: "Bookmark",
      tags: [],
      keywords: bm.url,
    }));

    const historyItems = (data.history || [])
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

    allItems = [...tabItems, ...sessionItems, ...BUILTIN_ACTIONS, ...bookmarkItems, ...historyItems];
    applyFilter("");
    paletteInput.focus();
  }

  paletteInput.addEventListener("input", () => {
    if (pendingSessionScope) return;
    selectedIndex = 0;
    applyFilter(paletteInput.value);
  });

  paletteInput.addEventListener("keydown", async (event) => {
    const key = event.key;
    const lower = typeof key === "string" ? key.toLowerCase() : "";

    if (pendingSessionScope) {
      if (key === "Escape") {
        event.preventDefault();
        pendingSessionScope = null;
        paletteModeBanner.hidden = true;
        paletteInput.value = "";
        paletteInput.placeholder = "Search tabs, actions, sessions, bookmarks, history...";
        applyFilter("");
        return;
      }
      if (key === "Enter") {
        event.preventDefault();
        const name = paletteInput.value.trim();
        if (name) {
          await chrome.runtime.sendMessage({
            type: "OMARCHROME_SAVE_SESSION",
            name,
            scope: pendingSessionScope,
          });
          window.close();
        }
        return;
      }
      return;
    }

    if (key === "Escape") {
      event.preventDefault();
      window.close();
      return;
    }
    if (key === "ArrowDown" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "j")) {
      event.preventDefault();
      updateSelection(selectedIndex + 1, true);
      return;
    }
    if (key === "ArrowUp" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "k")) {
      event.preventDefault();
      updateSelection(selectedIndex - 1, true);
      return;
    }
    const chosen = filteredItems[selectedIndex];
    if (chosen && (chosen.type === "tab" || chosen.type === "session")) {
      if (key === "Delete" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "w")) {
        event.preventDefault();
        await handleInlineAction(chosen, "close");
        return;
      }
      if (chosen.type === "tab" && event.ctrlKey && !event.altKey && !event.metaKey && lower === "m") {
        event.preventDefault();
        await handleInlineAction(chosen, "mute");
        return;
      }
      if (chosen.type === "tab" && event.ctrlKey && !event.altKey && !event.metaKey && lower === "p") {
        event.preventDefault();
        await handleInlineAction(chosen, "pin");
        return;
      }
    }
    if (key === "Enter") {
      event.preventDefault();
      if (chosen) await executeItem(chosen);
    }
  });

  csInput.addEventListener("input", () => {
    csSelectedIndex = 0;
    renderCheatsheet(csInput.value);
  });

  if (csBody) {
    csBody.addEventListener("mousemove", (e) => {
      const row = e.target && e.target.closest ? e.target.closest(".oc-cs-row") : null;
      if (!row || !row.dataset) return;
      const idx = Number(row.dataset.csIndex);
      if (Number.isInteger(idx) && idx !== csSelectedIndex) {
        updateCsSelection(idx, false);
      }
    });
    csBody.addEventListener("click", (e) => {
      const row = e.target && e.target.closest ? e.target.closest(".oc-cs-row") : null;
      if (!row || !row.dataset) return;
      const idx = Number(row.dataset.csIndex);
      if (Number.isInteger(idx) && csItems[idx]) {
        executeCsItem(csItems[idx]);
      }
    });
  }

  csInput.addEventListener("keydown", (event) => {
    const key = event.key;
    const lower = typeof key === "string" ? key.toLowerCase() : "";
    if (key === "Escape") {
      event.preventDefault();
      window.close();
      return;
    }
    if (key === "Enter") {
      event.preventDefault();
      const chosen = csItems[csSelectedIndex];
      if (chosen) executeCsItem(chosen);
      return;
    }
    if (!csItems.length) return;
    if (key === "ArrowDown" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "j")) {
      event.preventDefault();
      updateCsSelection(csSelectedIndex + 1, true);
      return;
    }
    if (key === "ArrowUp" || (event.ctrlKey && !event.altKey && !event.metaKey && lower === "k")) {
      event.preventDefault();
      updateCsSelection(csSelectedIndex - 1, true);
      return;
    }
    if (key === "PageDown") {
      event.preventDefault();
      updateCsSelection(Math.min(csItems.length - 1, csSelectedIndex + 8), true);
      return;
    }
    if (key === "PageUp") {
      event.preventDefault();
      updateCsSelection(Math.max(0, csSelectedIndex - 8), true);
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !pendingSessionScope) {
      event.preventDefault();
      window.close();
    }
  });

  init();
})();
