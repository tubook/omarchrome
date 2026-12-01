<div align="center">

# Omarchrome

**Keyboard-first Chrome & Chromium controller built for [Omarchy](https://omarchy.org) (Arch Linux + Hyprland).**

[![CI & Package Extension](https://github.com/tubook/omarchrome/actions/workflows/ci.yml/badge.svg)](https://github.com/tubook/omarchrome/actions/workflows/ci.yml)
[![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](extension/manifest.json)
[![Hyprland Lua](https://img.shields.io/badge/Hyprland-Lua%20%26%20Hyprlang-58E1FF?logo=linux&logoColor=white)](hyprland/omarchrome.lua)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-2ea44f)](native-host/omarchrome-host.py)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Features](#features) · [Quick Start](#quick-start) · [Keybindings](#keybindings) · [Command Palette](#command-palette) · [CLI](#cross-app-cli) · [Architecture](#architecture) · [Troubleshooting](#troubleshooting)

<br />

<img src="docs/assets/palette-preview.png" alt="Omarchrome Command Palette Preview" width="760" />

</div>

---

## Features

Omarchrome brings Omarchy's tiling-window, group, and pop-out muscle memory directly into **Chrome, Chromium, Brave, and Edge**—with **zero conflicts** against Omarchy core shortcuts (`Super + Space`, `Super + 1..0`, `Super + Alt + L`, `Super + Shift + Space`).

| Capability | What It Does |
| :--- | :--- |
| **Smart Close & Pin Guard** | `Super + W` / `Q` closes the active tab (or window on the last tab), protects pinned tabs with a 2-second double-tap guard, and falls back to native `hl.dsp.window.close()` outside Chrome. |
| **Adaptive Tab Navigation** | Auto-detects Chrome's `vertical_tabs.enabled` preference to route `Super + Arrows` and `Super + Shift + Arrows` to vertical or horizontal tabs, crossing smoothly into adjacent Hyprland windows at edges. |
| **Omarchy 1:1 Hotkey Parity** | Maps `Super + O`, `Super + G`, `Super + Alt + G`, `Super + Alt + 1..5`, `Super + Alt + Tab`, and `Super + Ctrl + Left/Right` to PiP, Tab Groups, Tear-Off/Merge, and Back/Forward. |
| **Walker-Style Command Palette** | `Super + Alt + P` opens a Shadow DOM overlay synced to Omarchy's live `colors.toml` theme—with category tabs (`Tab` / `>` / `@` / `#`), frecency-ranked actions, dual-monitor `W1`/`W2` badges, and inline `Ctrl + W/M/P/O` controls. |
| **Interactive Cheatsheet** | `Super + Shift + K` opens a searchable keybinding reference where you can navigate with `↑`/`↓` or `Ctrl + J/K` and press `Enter` (or click) to run any shortcut directly. |
| **Smart Auto-Grouping & Learning** | Groups unpinned tabs by semantic category or custom `tab-groups.json` rules, preserves 1-tab groups, collects singletons into `Other`, collapses safely without jumping into other groups, and learns from your manual grouping history. |
| **Crash-Proof Snapshots & Stash** | Dual-writes 30 rolling multi-window snapshots every 5 minutes (`chrome.storage.local` + `~/.local/state/omarchrome/snapshots/`), includes a searchable Reading Stash, and auto-sleeps stale tabs after 24h. |
| **Zero-Daemon Bridge & CLI** | Pure Python 3 stdlib Native Messaging host on `$XDG_RUNTIME_DIR/omarchrome.sock` (<5 ms roundtrips) + `omarchrome-cli` for terminal / `fzf` / `walker` tab control. |

> [!TIP]
> On restricted `chrome://` pages (Extensions, Settings, New Tab), `Super + Alt + P` and `Super + Shift + K` automatically open a centered floating popup (`palette.html`) styled with your active Omarchy theme.

---

## Quick Start

### 1. Install Prerequisites

```bash
sudo pacman -S python jq
```

### 2. Run the Installer

```bash
git clone https://github.com/tubook/omarchrome.git
cd omarchrome
./install.sh
```

`install.sh` automatically detects **Omarchy Lua** (`~/.config/hypr/hyprland.lua`) or **classic Hyprlang** (`~/.config/hypr/hyprland.conf`), installs the dispatcher, Native Messaging host, CLI (`~/.local/bin/omarchrome-cli`), and classifier (`~/.local/bin/omarchrome-classify`), registers `NativeMessagingHosts`, and reloads Hyprland.

> To uninstall cleanly at any time, run `./install.sh --uninstall`.

### 3. Load the Extension

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `omarchrome/extension`.
3. Confirm the pinned Extension ID is `gmgmefbhnpdeilebfbgpjdbaogeoakag` (derived automatically from `"key"` in `manifest.json`).
4. Press `Super + Shift + K` on any webpage to open the interactive Shortcuts Cheatsheet.

---

## Keybindings

| Layer | Count | Notes |
| :--- | :---: | :--- |
| **Hyprland 1:1 Omarchy Rebinds** | **22** | In-process native dispatch outside browser + automatic offline fallback |
| **Hyprland Browser-Only Shortcuts** | **13** | Free key slots; preserves `Super + Alt + L` and `Super + Shift + Space` |
| **Chrome MV3 Fallback Commands** | **4** | `Alt + Shift + {W,P,H,L}` fallback when Native Host is not used |
| **In-Page & Overlay Controls** | **22** | `Alt + 1..9`, palette categories, inline tab mutations, cheatsheet run |

### Most-Used Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Super + W` / `Q` | Smart close (tab → window; double-tap guard for pinned tabs) |
| `Super + Arrows` | Adaptive prev/next tab & Hyprland window boundary crossing |
| `Super + Shift + Arrows` | Reorder tab / Swap Hyprland window |
| `Super + Alt + P` | Toggle Command Palette |
| `Super + Shift + K` | Toggle Interactive Shortcuts Cheatsheet |
| `Super + G` / `Super + Alt + G` | Toggle/collapse tab group (safe focus) / Ungroup or tear off |
| `Super + Alt + W` / `A` / `U` | Send tab to other monitor / Stash tab / Auto-group unpinned tabs |

<details>
<summary><strong>All 22 Omarchy 1:1 Rebinds</strong> (<code>hyprland/omarchrome.lua</code> &amp; <code>omarchrome.conf</code>)</summary>

<br />

Outside Chromium browsers (or if the extension is offline), every key executes its original Omarchy native action with zero delay.

| Shortcut | Inside Browser (Connected) | Outside Browser / Offline Fallback |
| :--- | :--- | :--- |
| `Super + W` / `Super + Q` | Smart close (active tab, or window on last tab; pinned double-tap guard) | `hl.dsp.window.close()` |
| `Super + Left` / `Right` | Horizontal tabs: prev/next tab + edge cross; Vertical tabs: focus window | `hl.dsp.focus({ direction = "l" \| "r" })` |
| `Super + Up` / `Down` | Vertical tabs: prev/next tab + edge cross; Horizontal tabs: focus window | `hl.dsp.focus({ direction = "u" \| "d" })` |
| `Super + Shift + Left` / `Right` | Horizontal tabs: reorder tab; Vertical tabs: swap Hyprland window | `hl.dsp.window.swap({ direction = "l" \| "r" })` |
| `Super + Shift + Up` / `Down` | Vertical tabs: reorder tab; Horizontal tabs: swap Hyprland window | `hl.dsp.window.swap({ direction = "u" \| "d" })` |
| `Super + O` | Toggle HTML5 Video PiP (falls back to window pop-out if no video) | `omarchy-hyprland-window-pop` |
| `Super + G` | Collapse/expand current tab group (creates group if ungrouped) | `hl.dsp.group.toggle()` |
| `Super + Alt + G` | Ungroup active tab (or tear off to new tiling window if ungrouped) | `hl.dsp.window.move({ out_of_group = true })` |
| `Super + Alt + 1..5` | Switch to tab group `1..5` (falls back to tab `1..5`) | `hl.dsp.group.active({ index = 1..5 })` |
| `Super + Ctrl + Left` / `Right` | Page **Back** / **Forward** | `hl.dsp.group.prev()` / `next()` |
| `Super + Alt + Tab` / `Shift + Tab` | Cycle next / previous tab within the active tab group | `hl.dsp.group.next()` / `prev()` |

</details>

<details>
<summary><strong>All 13 Browser-Only Shortcuts</strong> (free Omarchy key slots)</summary>

<br />

| Shortcut | Action |
| :--- | :--- |
| `Super + Alt + P` | Toggle Walker-style Command Palette |
| `Super + Shift + K` | Toggle Interactive Shortcuts Cheatsheet |
| `Super + Alt + W` | Send active tab to other monitor's Chrome window |
| `Super + Alt + A` | Save active tab to Reading Stash and close it |
| `Super + Alt + U` | Auto-group unpinned tabs by semantic type & custom rules |
| `Super + Alt + T` | Open a new tab in the focused browser window |
| `Super + Alt + R` | Reopen the last closed tab or window (`chrome.sessions.restore`) |
| `Super + Alt + B` | Switch to the previously active tab (MRU toggle) |
| `Super + Alt + C` | Copy Clean URL (strips `utm_*`, `fbclid`, `gclid`, `spm`, etc.) |
| `Super + Alt + M` | Toggle mute on the active tab |
| `Super + Alt + D` | Duplicate the active tab |
| `Super + Alt + X` | Toggle pin on the active tab |
| `Super + Alt + O` | Tear off active tab to a new window (or merge solo window into main) |

</details>

<details>
<summary><strong>Overlay, In-Page &amp; MV3 Fallback Shortcuts</strong></summary>

<br />

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Alt + 1..9` | Web page (non-input) | Switch to tab group workspace `1..9` |
| `Tab` / `Shift + Tab` | Command Palette | Cycle categories (`All / Tabs / Actions / Stash / Snapshots / Extensions`) |
| `>` / `@` / `#` | Palette input prefix | Quick-filter `Actions` (`>`), `Extensions` (`@`), or `Reading Stash` (`#`) |
| `↑` / `↓`, `Ctrl + K` / `J` | Palette or Cheatsheet | Move active selection up / down |
| `PageUp` / `PageDown` | Cheatsheet | Jump selection by 8 rows |
| `Enter` | Palette or Cheatsheet | Execute selected item or run selected shortcut |
| `Ctrl + W` / `Delete` | Palette (row selected) | Close tab or delete saved session / stash item / extension profile in-place |
| `Ctrl + M` / `Ctrl + P` | Palette (tab selected) | Toggle mute / pin in-place |
| `Ctrl + O` | Palette (extension) | Open selected extension's options page |
| `Esc` | Palette or Cheatsheet | Close overlay / standalone popup |
| `Alt + Shift + {W,P,H,L}` | MV3 Fallback (4 slots) | `smart-close`, `toggle-palette`, `tab-prev`, `tab-next` without Native Host |

</details>

---

## Command Palette

Press `Super + Alt + P` to fuzzy-search across **Open Tabs**, **Saved Sessions**, **Reading Stash**, **Crash Snapshots**, **Installed Extensions & Profiles**, **Bookmarks**, **Recent History**, and **64 built-in actions**.

<details>
<summary><strong>Browse all 64 Built-in Actions by category</strong></summary>

<br />

| Category | Built-in Actions |
| :--- | :--- |
| **Workspace Groups** | `Switch to Group 1..9`, `Move Tab to Group 1..9`, `Collapse All Groups` |
| **Sessions & Snapshots** | `Save Current Window as Workspace`, `Save Active Tab Group as Workspace`, `Capture All Windows Now`, restore any of 30 rolling snapshots |
| **Reading Stash** | `Save Active Tab to Reading Stash`, `Save Active Tab Group to Reading Stash`, `Export Reading Stash as Markdown`, `Toggle Auto-Sleep Stale Tabs` |
| **Tabs & Dual-Monitor** | `New Tab`, `Reopen Closed Tab`, `Previous Active Tab (MRU)`, `Reload`, `Move Tab Earlier/Later`, `Send Tab to Other Chrome Window`, `Tear Off`, `Merge Window`, `Toggle Mute/Pin`, `Duplicate`, `Close Other Tabs` |
| **Tab Hygiene** | `Deduplicate Open Tabs`, `Group Tabs by Domain`, `Sort Tabs by Domain`, `Discard Inactive Tabs`, `Mute All Audible Tabs`, `Copy Markdown Link`, `Export Window Tabs as Markdown` |
| **Smart Auto-Grouping** | `Auto-Group Tabs by Type`, `Toggle Auto-Grouping`, `Toggle Focus Mode`, `Assign Current Site to Category`, `Sync Rules from Bookmarks & History`, `Learn Rules from Manual Grouping`, `Ungroup All Tabs`, `Ungroup or Tear Off` |
| **Extensions** | Fuzzy-search installed extensions (`Enter` toggle, `Ctrl + O` options), `Save Current Enabled Set as Profile` |
| **URL, Media & Layout** | `Copy Clean URL`, `Toggle Picture-in-Picture`, `Navigation: Back/Forward`, `Tab Direction Auto / Horizontal / Vertical`, `Show Shortcuts Cheatsheet` |

</details>

---

## Cross-App CLI

`install.sh` symlinks `omarchrome-cli` into `~/.local/bin/omarchrome-cli` for terminals, scripts, `fzf`, and `walker`:

```bash
omarchrome-cli list-tabs          # Print open tabs as TSV (tabId, title, url)
omarchrome-cli list-tabs --json   # Print open tabs as raw JSON
omarchrome-cli search             # Interactive fuzzy picker (fzf / walker --dmenu)
omarchrome-cli focus-tab <tabId>  # Activate tab and focus its Chrome window
omarchrome-cli open <url>         # Open URL in the focused Chrome window
omarchrome-cli action <actionId>  # Trigger any action (e.g. tab-deduplicate)
omarchrome-cli sync-rules         # Analyze bookmarks & history offline -> tab-groups.json
omarchrome-cli learn-rules        # Learn & update rules from manual tab-grouping history
omarchrome-cli sync-rules --ai ollama --dry-run  # Optional AI clustering (ollama | gemini | openai)
```

---

## Architecture

No background systemd daemon required—Chrome spawns and reaps `omarchrome-host.py` automatically via Native Messaging:

```mermaid
flowchart TD
    Key["Hyprland / Omarchy Lua Keybind<br/>(hyprland/omarchrome.lua)"] --> Check{"Active window<br/>is Chromium?"}
    Check -- "No" --> Native["In-Process Native Lua<br/>hl.dsp.window.close / focus / swap / group"]
    Check -- "Yes" --> Dispatch["omarchrome-dispatch.sh<br/>UNIX Socket ($XDG_RUNTIME_DIR/omarchrome.sock)"]
    Dispatch -- "Offline / Timeout" --> Fallback["Safe Hyprland Fallback<br/>hl.dsp.* / omarchy-hyprland-window-pop"]
    Dispatch -- "< 5ms JSON" --> Host["native-host/omarchrome-host.py<br/>(Python 3 stdlib · theme · orientation · snapshots)"]
    Host --> Ext["Chrome MV3 Service Worker<br/>(extension/background.js · lastFocusedWindow)"]
    Ext --> Actions["Tabs · Groups · Stash · Snapshots · Extensions"]
    Ext --> Edge["Edge / Swap Directive<br/>hyprctl dispatch hl.dsp.focus / swap"]
    Ext --> UI["Shadow DOM Overlays / palette.html<br/>Command Palette &amp; Interactive Cheatsheet"]
```

---

## Troubleshooting

<details>
<summary><strong>1. Verify Native Messaging Bridge &amp; UNIX Socket</strong></summary>

<br />

```bash
ls -la "${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock"
pgrep -af omarchrome-host.py
```

If the socket is missing after updating files, click **Reload** on the Omarchrome card in `chrome://extensions` and refresh (`F5`) already-open web pages.

</details>

<details>
<summary><strong>2. Horizontal vs. Vertical Tab Direction</strong></summary>

<br />

By default (`auto` mode), `omarchrome-host.py` reads `vertical_tabs.enabled` from Chrome's `Default/Preferences`. Override anytime from the Command Palette (`Layout: Tab Direction Auto / Horizontal / Vertical`); overrides persist in `~/.local/state/omarchrome/tab-orientation`.

</details>

<details>
<summary><strong>3. Custom Auto-Grouping Rules &amp; Manual Rule Learning</strong></summary>

<br />

- Copy [hyprland/tab-groups.example.json](hyprland/tab-groups.example.json) to `~/.config/hypr/omarchrome/tab-groups.json` (set `"locked": true` to protect rules from auto-sync)—changes hot-reload automatically.
- Run `omarchrome-cli sync-rules` (offline bookmark/history analysis) or `omarchrome-cli learn-rules` (summarizes manual tab-group moves logged to `~/.local/state/omarchrome/group-events.jsonl`).
- Existing groups stay intact down to 1 tab, and collapsing an active group focuses an ungrouped/pinned tab (or opens a new tab) instead of jumping into another group.

</details>

<details>
<summary><strong>4. Other Chromium Forks (Window Class Mismatch)</strong></summary>

<br />

Check your browser's exact Hyprland class while focused:

```bash
hyprctl activewindow -j | jq -r '.class'
```

Add non-standard classes (e.g. `vivaldi-stable`) to `CHROMIUM_CLASSES` in `~/.config/hypr/omarchrome.lua` and `BROWSER_CLASS_REGEX` in `~/.config/hypr/omarchrome/omarchrome-dispatch.sh`, then run `hyprctl reload`.

</details>

---

## Testing & Contributing

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
node --test tests/test_extension.mjs
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for local debugging, Conventional Commits, and PR guidelines.

Released under the [MIT License](LICENSE).
