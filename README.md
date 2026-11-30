# Omarchrome

**Keyboard-first Chrome & Chromium controller deeply integrated with [Omarchy](https://omarchy.org) (Arch Linux + Hyprland).**

Omarchrome ports Omarchy's tiling-window, window-group, and pop-out muscle memory directly into Chrome, Chromium, Brave, and Edge—with native Hyprland Lua dispatch, a lightweight Python Native Messaging UNIX socket bridge (breaking Chrome's 4-command limit), automatic horizontal/vertical tab detection, and zero conflicts with Omarchy's core shortcuts (`Super + Space`, `Super + 1..0`, `Super + Alt + L`, `Super + Shift + Space`).

---

## Highlights

- **Smart Close (`Super + W` / `Super + Q`)**: Closes the active tab when multiple tabs are open; closes the browser window when only one tab remains; dispatches natively in-process (`hl.dsp.window.close()`) for non-browser windows and auto-falls back if the extension is offline.
- **Adaptive Horizontal / Vertical Tab Navigation (`Super + Arrows` & `Super + Shift + Arrows`)**: Automatically reads Chrome's `vertical_tabs.enabled` preference (`auto` mode, cached by file mtime):
  - **Vertical tabs**: `Super + Up / Down` switches tabs and crosses into upper/lower Hyprland windows at the edges; `Super + Shift + Up / Down` reorders tabs; `Super + Left / Right` & `Super + Shift + Left / Right` focus/swap Hyprland windows directly with zero Chrome roundtrips.
  - **Horizontal tabs**: `Super + Left / Right` switches tabs and crosses left/right boundaries; `Super + Shift + Left / Right` reorders tabs; `Super + Up / Down` focuses/swaps Hyprland windows directly.
- **Full Omarchy Hotkey Parity**: Maps Omarchy's window-group and pop-out workflows (`Super + O`, `Super + G`, `Super + Alt + G`, `Super + Alt + 1..5`, `Super + Alt + Tab`, `Super + Ctrl + Left / Right`) 1:1 to Chrome PiP, Tab Groups, Tear-Off/Merge, and Back/Forward—while keeping native Omarchy behavior outside the browser.
- **Walker-Style Command Palette (`Super + Alt + P`)**: Shadow DOM–isolated, high-contrast monochrome palette with real-time fuzzy search across **Open Tabs**, **Built-in Actions**, **Bookmarks**, and **Recent History**.
- **Searchable Shortcuts Cheatsheet (`Super + Shift + K`)**: Instant Shadow DOM overlay displaying all Omarchrome keybindings by category with a live vertical/horizontal mode badge and real-time search filter.
- **Zero-Hang Native Messaging Bridge**: Pure Python 3 stdlib host (`native-host/omarchrome-host.py`) listening on `$XDG_RUNTIME_DIR/omarchrome.sock` (`0600`) for sub-5ms JSON roundtrips, deterministic extension ID (`gmgmefbhnpdeilebfbgpjdbaogeoakag`), and automatic Hyprland fallback whenever the extension is not connected.

---

## Architecture

Omarchrome combines in-process Omarchy Hyprland Lua routing with a lightweight Chrome Native Messaging UNIX socket bridge (no background systemd daemon required—Chrome spawns and reaps the host automatically):

```text
               Hyprland / Omarchy Lua Keybind (hyprland/omarchrome.lua)
                                        │
                            hl.get_active_window().class
                                        │
           ┌────────────────────────────┴────────────────────────────┐
           │ Non-Browser Window                                      │ Chrome / Chromium / Brave / Edge
           ▼                                                         ▼
  In-Process Native Lua                               hyprland/omarchrome-dispatch.sh <action>
  hl.dsp.window.close() / focus() /                                  │
  window.swap() / group.* / pop                   UNIX Socket ($XDG_RUNTIME_DIR/omarchrome.sock, 150ms)
                                                                     │
                                              ┌──────────────────────┴──────────────────────┐
                                              │ Connected (<5ms JSON ACK)                   │ Offline / Timeout
                                              ▼                                             ▼
                                 native-host/omarchrome-host.py                    Automatic Safe Fallback
                                 (Python 3 stdlib, auto vertical/                  hl.dsp.window.close() /
                                  horizontal tab orientation)                      hl.dsp.focus() / swap() /
                                              │                                    omarchy-hyprland-window-pop
                                              ▼
                                 Chrome Manifest V3 Extension
                                 (extension/background.js — lastFocusedWindow)
                                              │
                 ┌────────────────────────────┼────────────────────────────┐
                 ▼                            ▼                            ▼
     Tab / Group / History Actions     Edge / Swap Directive       Shadow DOM Overlays
     (smart-close, tab-prev/next,      { edge: left|right|up|down, (extension/content.js:
      move, MRU, reopen, group-*)        swap: l|r|u|d }            Command Palette &
                                              │                     Shortcuts Cheatsheet)
                                              ▼
                                 hyprctl dispatch hl.dsp.focus() /
                                 hl.dsp.window.swap()
```

---

## Keybindings

### Keybinding Statistics

| Layer | Category | Count | Notes |
| :--- | :--- | :---: | :--- |
| **Hyprland** (`hyprland/omarchrome.lua` & `hyprland/omarchrome.conf`) | 1:1 Omarchy Native Rebinds (Section 1) | **22** | In-process native dispatch outside browser + offline fallback |
| **Hyprland** (`hyprland/omarchrome.lua` & `hyprland/omarchrome.conf`) | Browser-Only Shortcuts on Free Keys (Section 2) | **10** | Zero conflicts; preserves `Super+Alt+L` and `Super+Shift+Space` |
| **Chrome MV3 Fallback** (`extension/manifest.json`) | Preset Global Commands | **4** | `Alt+Shift+{W,P,H,L}` fallback when Native Host is not used |
| **In-Page & Overlay** (`extension/content.js`) | Web Page & Palette/Cheatsheet Controls | **15** | `Alt+1..9` (9) + `↑`, `↓`, `Ctrl+K`, `Ctrl+J`, `Enter`, `Esc` (6) |
| **Total Active Hyprland Bindings** | — | **32** | Verified 0 duplicates via `hyprctl binds -j` |

---

### 1. Omarchy 1:1 Rebinds (`hyprland/omarchrome.lua` — 22 Bindings)

Outside Chromium browsers (or if the extension is not loaded), every key below executes its original Omarchy native action with zero delay.

| Shortcut | Inside Browser (Connected) | Outside Browser / Offline Fallback |
| :--- | :--- | :--- |
| `Super + W` / `Super + Q` | Smart close (close active tab, or window if last tab) | `hl.dsp.window.close()` |
| `Super + Left` / `Right` | Horizontal tabs: prev/next tab + cross left/right window; Vertical tabs: focus left/right window | `hl.dsp.focus({ direction = "l" \| "r" })` |
| `Super + Up` / `Down` | Vertical tabs: prev/next tab + cross up/down window; Horizontal tabs: focus up/down window | `hl.dsp.focus({ direction = "u" \| "d" })` |
| `Super + Shift + Left` / `Right` | Horizontal tabs: reorder tab left/right; Vertical tabs: swap Hyprland window left/right | `hl.dsp.window.swap({ direction = "l" \| "r" })` |
| `Super + Shift + Up` / `Down` | Vertical tabs: reorder tab up/down; Horizontal tabs: swap Hyprland window up/down | `hl.dsp.window.swap({ direction = "u" \| "d" })` |
| `Super + O` | Toggle HTML5 Video Picture-in-Picture (falls back to window pop-out if no video is playing) | `omarchy-hyprland-window-pop` |
| `Super + G` | Collapse/expand current tab group (creates a new group if ungrouped) | `hl.dsp.group.toggle()` |
| `Super + Alt + G` | Ungroup active tab (or tear off to new tiling window if ungrouped) | `hl.dsp.window.move({ out_of_group = true })` |
| `Super + Alt + 1..5` | Switch to tab group `1..5` (falls back to tab `1..5` if no groups exist) | `hl.dsp.group.active({ index = 1..5 })` |
| `Super + Ctrl + Left` / `Right` | Navigate page **Back** / **Forward** | `hl.dsp.group.prev()` / `next()` |
| `Super + Alt + Tab` / `Shift + Tab` | Cycle next / previous tab within the active tab group (or window if ungrouped) | `hl.dsp.group.next()` / `prev()` |

---

### 2. Browser-Only Shortcuts (`hyprland/omarchrome.lua` — 10 Bindings)

Bound to free Omarchy key slots (no-op outside Chromium browsers; preserves `Super + Alt + L` for layout cycling and `Super + Shift + Space` for toggling the top bar):

| Shortcut | Action |
| :--- | :--- |
| `Super + Alt + P` | Toggle Walker-style Command Palette |
| `Super + Shift + K` | Toggle Searchable Shortcuts Cheatsheet |
| `Super + Alt + T` | Open a new tab in the focused browser window |
| `Super + Alt + R` | Reopen the last closed tab or window (`chrome.sessions.restore`) |
| `Super + Alt + B` | Switch to the previously active tab (MRU toggle) |
| `Super + Alt + C` | Copy Clean URL (strips `utm_*`, `fbclid`, `gclid`, `spm`, etc.) |
| `Super + Alt + M` | Toggle mute on the active tab |
| `Super + Alt + D` | Duplicate the active tab |
| `Super + Alt + X` | Toggle pin on the active tab |
| `Super + Alt + O` | Tear off active tab to a new window (or merge solo window back into main browser) |

---

### 3. Chrome MV3 Fallback Commands (`extension/manifest.json` — 4 Commands)

Manifest V3 limits preset global commands to 4 slots. Omarchrome keeps MV3-compliant `Alt + Shift` bindings as a fallback when running without the Native Messaging host:

| Command ID | Shortcut | Purpose |
| :--- | :--- | :--- |
| `smart-close` | `Alt + Shift + W` | Close active tab, or close window if last tab |
| `toggle-palette` | `Alt + Shift + P` | Open / close the Shadow DOM command palette |
| `tab-prev` | `Alt + Shift + H` | Switch to previous tab |
| `tab-next` | `Alt + Shift + L` | Switch to next tab |

---

### 4. Web Page & Overlay Shortcuts (`extension/content.js` — 15 Shortcuts)

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Alt + 1..9` | Web page (non-input focus) | Switch to tab group workspace `1..9` |
| `↑` / `↓` or `Ctrl + K` / `Ctrl + J` | Command palette open | Move selection up / down |
| `Enter` | Command palette open | Execute selected tab, action, bookmark, or history item |
| `Esc` | Palette or Cheatsheet open | Close overlay |

---

## Built-in Command Palette Actions

Open the palette with `Super + Alt + P` and fuzzy-search across **Open Tabs**, **Bookmarks**, **Recent History**, and **41 built-in actions**:

- **Workspace Tab Groups**: `Workspace: Switch to Group 1..9`, `Workspace: Move Tab to Group 1..9`, `Workspace: Collapse All Groups`
- **Tab Management**: `Tab: New Tab`, `Tab: Reopen Closed Tab`, `Tab: Switch to Previous Active Tab (MRU)`, `Tab: Reload Tab`, `Tab: Move Tab Earlier`, `Tab: Move Tab Later`, `Tab: Tear Off to New Window`, `Tab: Merge Window into Main Browser`, `Tab: Toggle Mute`, `Tab: Toggle Pin`, `Tab: Duplicate`, `Tab: Close Other Tabs`
- **Groups & Navigation**: `Group: Toggle Group / Collapse`, `Group: Ungroup or Tear Off`, `Navigation: Back`, `Navigation: Forward`
- **URL & Media**: `URL: Copy Clean URL`, `Media: Toggle Picture-in-Picture`
- **Tab Direction Layout**: `Layout: Tab Direction Auto (Follow Chrome)`, `Layout: Horizontal Tabs (Super + Left/Right)`, `Layout: Vertical Tabs (Super + Up/Down)`
- **Help**: `Help: Show Shortcuts Cheatsheet`

---

## Installation

### Prerequisites

Install `python`, `jq`, and `hyprctl` (standard on Arch Linux / Omarchy):

```bash
sudo pacman -S python jq
```

### 1. Install Hyprland Integration & Native Messaging Host

```bash
git clone https://github.com/tubook/omarchrome.git
cd omarchrome
./install.sh
```

`install.sh` automatically performs the following steps:
1. Detects **Omarchy Lua mode** (`~/.config/hypr/hyprland.lua`) or **classic Hyprlang mode** (`~/.config/hypr/hyprland.conf`).
2. Installs `omarchrome-dispatch.sh` and `omarchrome-host.py` into `~/.config/hypr/omarchrome/` and marks both executable.
3. Installs `~/.config/hypr/omarchrome.lua` (wiring `require("hypr.omarchrome")` into `hyprland.lua`) or `omarchrome.conf` (sourcing in `hyprland.conf`) idempotently.
4. Registers `NativeMessagingHosts/com.omarchrome.host.json` for Chrome, Chromium, Brave, and Edge (pinned to deterministic Extension ID `gmgmefbhnpdeilebfbgpjdbaogeoakag`).
5. Reloads Hyprland if an active session is detected.

To uninstall cleanly:

```bash
./install.sh --uninstall
```

### 2. Load the Chrome / Chromium Extension

1. Open `chrome://extensions` in Chrome, Chromium, Brave, or Edge.
2. Toggle **Developer mode** on (top-right corner).
3. Click **Load unpacked** and select the `omarchrome/extension` folder.
4. Verify the assigned Extension ID is `gmgmefbhnpdeilebfbgpjdbaogeoakag` (fixed automatically via the `"key"` field in `manifest.json`). Chrome immediately starts `omarchrome-host.py` and opens `$XDG_RUNTIME_DIR/omarchrome.sock`.
5. Press `Super + Shift + K` on any normal webpage to open the Omarchrome Shortcuts Cheatsheet.

---

## Troubleshooting

### 1. Verify Native Messaging Bridge & Socket

Check that Chrome spawned `omarchrome-host.py` and the UNIX socket exists:

```bash
ls -la "${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock"
pgrep -af omarchrome-host.py
```

If the socket is missing after updating files, click the **Reload** icon on the Omarchrome card in `chrome://extensions` so Chrome restarts the service worker and Native Messaging host.

### 2. Horizontal vs. Vertical Tab Direction

By default (`auto` mode), `omarchrome-host.py` reads `vertical_tabs.enabled` from your browser's `Default/Preferences` file. To override it manually at any time without reloading Hyprland, open the Command Palette (`Super + Alt + P`) and pick:
- `Layout: Tab Direction Auto (Follow Chrome)`
- `Layout: Horizontal Tabs (Super + Left/Right)`
- `Layout: Vertical Tabs (Super + Up/Down)`

The override is persisted in `~/.local/state/omarchrome/tab-orientation`.

### 3. Window Class Mismatch

Omarchrome matches the focused window's `.class` (case-insensitively) against `google-chrome`, `chromium`, `brave-browser`, and `microsoft-edge`. Check your browser's exact Hyprland class while focused:

```bash
hyprctl activewindow -j | jq -r '.class'
```

If you use another Chromium fork (for example, `vivaldi-stable` or `ungoogled-chromium`), add its class to `CHROMIUM_CLASSES` in `~/.config/hypr/omarchrome.lua` and `BROWSER_CLASS_REGEX` in `~/.config/hypr/omarchrome/omarchrome-dispatch.sh`, then run `hyprctl reload`.

### 4. Internal `chrome://` Pages

Chrome forbids content script injection on internal pages (`chrome://extensions`, `chrome://settings`, `chrome://newtab`, Chrome Web Store). Tab and window actions (`smart-close`, `nav-*`, `swap-*`, `tab-new`, `tab-reopen`, `tab-mru`, `group-*`, `history-*`) work everywhere including internal pages, while the Shadow DOM Command Palette (`Super + Alt + P`), Shortcuts Cheatsheet (`Super + Shift + K`), Clean URL copy, and PiP require a standard webpage (`http://`, `https://`, `file://`).

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local debugging instructions and Conventional Commits guidelines.

## License

Released under the [MIT License](LICENSE).
