# Chrome Web Store Submission Pack — Omarchrome

Everything required to publish **Omarchrome** on the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) is prepared below. Copy-paste each field directly into the dashboard form.

---

## 1. Upload Package & Graphic Assets

| Asset | File Path | Exact Size | Status |
| :--- | :--- | :---: | :---: |
| **Extension ZIP** (key stripped) | `dist/omarchrome-cws-v1.0.0.zip` *(or download from GitHub Actions artifact)* | ~57 KB | Ready |
| **Store Icon** | `docs/store/icon-128.png` | `128 × 128` | Ready |
| **Screenshot 1 — Command Palette** | `docs/store/screenshot-1-palette.png` | `1280 × 800` | Ready |
| **Screenshot 2 — Interactive Cheatsheet** | `docs/store/screenshot-2-cheatsheet.png` | `1280 × 800` | Ready |
| **Screenshot 3 — Snapshots & Stash** | `docs/store/screenshot-3-snapshots-stash.png` | `1280 × 800` | Ready |
| **Small Promo Tile** | `docs/store/promo-small-440x280.png` | `440 × 280` | Ready |
| **Marquee Promo Tile** | `docs/store/promo-marquee-1400x560.png` | `1400 × 560` | Ready |

---

## 2. Store Listing Copy

### Extension Name
```text
Omarchrome
```

### Short Summary (90 / 132 characters)
```text
Keyboard-first Chrome controller with Command Palette, smart auto-grouping, and snapshots.
```

### Category & Language
- **Category**: `Workflow & Planning` (or `Tools` / `Productivity`)
- **Language**: `English`
- **Homepage URL**: `https://github.com/tubook/omarchrome`
- **Support URL**: `https://github.com/tubook/omarchrome/issues`
- **Privacy Policy URL**: `https://github.com/tubook/omarchrome/blob/main/PRIVACY.md`

### Detailed Description (Copy-Paste Ready)
```text
Omarchrome turns Chrome and Chromium into a fast, keyboard-first workspace. Find any tab, organize dozens of open pages automatically, stash long-form articles, and recover from browser crashes without reaching for the mouse.

KEY FEATURES

• Command Palette (Alt + Shift + P, or Super + Alt + P with Hyprland)
  - Fuzzy-search open tabs across multiple windows (with W1 / W2 badges), saved workspace sessions, Reading Stash items, crash snapshots, installed extensions, bookmarks, and recent history.
  - Switch categories instantly with Tab / Shift+Tab or quick prefixes (> Actions, @ Extensions, # Stash).
  - Manage tabs without closing the palette: Ctrl+W closes a tab, Ctrl+M toggles mute, Ctrl+P toggles pin, and Ctrl+O opens an extension's options page.

• Smart Auto-Grouping & Safe Collapse
  - Automatically groups unpinned tabs into color-coded categories (Dev, AI, Docs, Video, Social, Mail, Design, Shopping) plus an Other catch-all group.
  - Keeps 1-tab groups intact instead of dissolving them.
  - Collapses groups safely by focusing an ungrouped or pinned tab instead of jumping into another group.
  - Supports Focus Mode (auto-collapse inactive groups) and custom domain rules.

• Crash-Proof Multi-Window Snapshots
  - Automatically saves a complete snapshot of all open windows, pinned tabs, and colored tab groups every 5 minutes (up to 30 rolling backups).
  - Restore any previous state in one keypress—even if you already opened new pages after a crash.

• Reading Stash & RAM Saver
  - Save articles out of your tab bar into a searchable Reading Stash and export your stash as Markdown anytime.
  - Optional 24-hour auto-sleep puts stale unpinned tabs to sleep to save memory without closing them.

• Interactive Shortcuts Cheatsheet & Extension Profiles
  - Filter shortcuts by keyword, navigate with ↑/↓ or Ctrl+J/K, and press Enter to execute directly.
  - Toggle installed extensions on/off and switch between saved Extension Profiles right from the palette.

• Optional Omarchy / Hyprland Desktop Integration (Linux)
  - Works standalone in any Chrome/Chromium browser out of the box.
  - On Arch Linux / Omarchy Hyprland, install the optional 1-line local bridge to unlock 35 zero-conflict Super+* shortcuts, automatic vertical/horizontal tab direction detection, and live desktop theme sync.

PRIVACY FIRST
Omarchrome runs 100% locally on your device. It has no backend servers, no analytics, no tracking, and never transmits your browsing data anywhere.
```

---

## 3. Privacy Practices Tab (Copy-Paste Ready)

### Single Purpose Description
```text
Omarchrome provides a unified keyboard-first command palette and tab workspace manager to search, navigate, group, stash, snapshot, and control browser tabs, sessions, and extensions locally.
```

### Permission Justifications

Copy each justification into its matching box in the Chrome Web Store Privacy Practices tab:

- **`tabs`**:
  > Required to list open tabs in the Command Palette, switch/reorder/pin/mute/duplicate/discard tabs, move tabs between dual-monitor windows, and capture/restore crash recovery snapshots.
- **`tabGroups`**:
  > Required to create, color-code, collapse, expand, switch, and auto-group tabs into semantic workspaces and restore tab group layouts from saved sessions or snapshots.
- **`bookmarks`**:
  > Required so users can fuzzy-search and open their existing Chrome bookmarks directly from the Command Palette.
- **`history`**:
  > Required so users can fuzzy-search and reopen recently visited pages directly from the Command Palette.
- **`sessions`**:
  > Required to support the "Reopen Closed Tab" action so users can restore recently closed tabs or windows via keyboard shortcut or the Command Palette.
- **`storage`**:
  > Required to persist Workspace Sessions, Reading Stash items, rolling multi-window crash snapshots, Extension Profiles, action frecency rankings, and UI preferences locally in chrome.storage.local.
- **`alarms`**:
  > Required to schedule periodic 5-minute crash-recovery snapshots and 24-hour stale-tab auto-sleep checks reliably across Manifest V3 service worker restarts.
- **`management`**:
  > Required so users can search installed extensions, toggle extensions on/off, open extension options pages, and save/apply Extension Profiles directly from the Command Palette.
- **`scripting`**:
  > Required to inject the isolated Command Palette overlay, Shortcuts Cheatsheet, Clean URL copier, and HTML5 Video Picture-in-Picture toggle on demand into the active tab.
- **`activeTab`**:
  > Required to interact with the currently active tab when executing user-triggered actions such as toggling Picture-in-Picture or copying a cleaned URL without tracking parameters.
- **`nativeMessaging`**:
  > Optional local desktop bridge for Linux / Hyprland users to receive global desktop shortcuts, sync desktop theme colors, detect vertical vs. horizontal tab layout, and write local crash-recovery snapshots to disk. The extension operates fully standalone without this host.
- **Host Permission (`<all_urls>`)**:
  > Required so the keyboard-triggered Command Palette, Interactive Shortcuts Cheatsheet, and Alt+1..9 workspace hotkeys work immediately on any webpage the user visits, without requiring per-site setup. No page content is ever collected or transmitted.
- **Remote Code**:
  > Select **"No, I am not using Remote code"**. All JavaScript and CSS are bundled directly inside the extension package.

### Data Usage Certification
- **Does your extension collect or use user data?**: Leave **all** data collection checkboxes **unchecked** (Omarchrome collects zero user data and makes zero network requests).
- Check all 3 certification boxes confirming compliance with the Chrome Web Store Developer Program Policies.

---

## 4. After Store Approval

Once Google assigns your official Chrome Web Store Extension ID (32 lowercase letters `a-p`):
1. Add `"chrome-extension://<YOUR_STORE_ID>/"` to `native-host/com.omarchrome.host.json.tpl` via a quick PR.
2. Add the Chrome Web Store badge/link to `README.md`.
3. Even before step 1, store users who click **Copy Install Cmd** inside the Command Palette automatically get `curl -fsSL .../install.sh | bash -s -- --store-id <THEIR_STORE_ID>`, so it works immediately on day one!
