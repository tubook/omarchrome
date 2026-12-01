<div align="center">

# Omarchrome

**Use Chrome & Chromium with your [Omarchy](https://omarchy.org) Hyprland muscle memory.**

[![CI & Package Extension](https://github.com/tubook/omarchrome/actions/workflows/ci.yml/badge.svg)](https://github.com/tubook/omarchrome/actions/workflows/ci.yml)
[![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Chromium%20%7C%20Brave%20%7C%20Edge-4285F4?logo=googlechrome&logoColor=white)](extension/manifest.json)
[![Hyprland](https://img.shields.io/badge/Omarchy-Hyprland-58E1FF?logo=linux&logoColor=white)](hyprland/omarchrome.lua)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Quick Start](#quick-start) · [Daily Workflows](#daily-workflows) · [Keybindings](#keybindings) · [Custom Rules & CLI](#custom-rules--cli) · [FAQ & Troubleshooting](#faq--troubleshooting)

<br />

<img src="docs/assets/palette-preview.png" alt="Omarchrome Command Palette Preview" width="760" />

</div>

---

## Why Omarchrome?

If you live in **Omarchy (Arch Linux + Hyprland)**, switching from tiling windows to a browser breaks your flow: `Super + W` kills the whole browser instead of one tab, `Super + Arrows` skips over your tabs, and finding one tab among fifty takes a mouse.

**Omarchrome** makes Chrome, Chromium, Brave, and Edge feel like a native part of Hyprland—without changing any of your existing shortcuts outside the browser (`Super + Space`, `Super + 1..0`, `Super + Alt + L`, and `Super + Shift + Space` remain untouched).

---

## Quick Start

### 1. Install the Hyprland bridge (1-line command)

```bash
curl -fsSL https://raw.githubusercontent.com/tubook/omarchrome/main/install.sh | bash
```

> Prefer cloning locally or installing via Arch AUR? Run `git clone https://github.com/tubook/omarchrome.git && cd omarchrome && ./install.sh`, or build from [`packaging/aur/PKGBUILD`](packaging/aur/PKGBUILD). To uninstall cleanly, run `./install.sh --uninstall`.

### 2. Load the browser extension

1. Open `chrome://extensions` in Chrome, Chromium, Brave, or Edge.
2. Turn on **Developer mode** (top right) and click **Load unpacked** → select `omarchrome/extension` *(or install from the Chrome Web Store once published)*.
3. Refresh any already-open web pages (`F5`) and press **`Super + Shift + K`** to try the interactive Shortcuts Cheatsheet.

> [!NOTE]
> **Standalone Mode works too**: Even without the Hyprland bridge, the extension works standalone via `Alt + Shift + {W,P,H,L}` (Command Palette, smart close, tab switch, auto-grouping, Stash, snapshots, and extensions). If the bridge isn't connected yet, the Command Palette offers a one-click **Copy Install Cmd** button (automatically pre-filled with your Extension ID) to unlock all 35 `Super + *` Hyprland shortcuts.

---

## Daily Workflows

### 1. Navigate & Close Tabs Like Hyprland Windows

| What you want to do | Press |
| :--- | :--- |
| Close the current tab (or close the window on the last tab) | `Super + W` or `Super + Q` |
| Protect pinned tabs from accidental closing | Press `Super + W` once to warn, twice within 2s to confirm |
| Switch tabs & seamlessly cross into adjacent Hyprland windows at the edges | `Super + Arrows` *(auto-adapts to vertical or horizontal tabs)* |
| Reorder tabs (or swap Hyprland windows on the perpendicular axis) | `Super + Shift + Arrows` |
| Jump back to the tab you were just on | `Super + Alt + B` |
| Page Back / Forward | `Super + Ctrl + Left` / `Right` |

> [!TIP]
> Using **vertical tabs** in Chrome? Omarchrome detects it automatically—`Super + Up/Down` moves through tabs while `Super + Left/Right` moves between Hyprland windows. You can also override the direction anytime in the Command Palette (`Layout: Horizontal / Vertical Tabs`).

---

### 2. Find & Control Anything with the Command Palette (`Super + Alt + P`)

One overlay synced automatically to your active Omarchy theme—works on normal web pages **and** internal `chrome://` pages:

- **Switch categories with `Tab` / `Shift + Tab`**: `All` · `Tabs` · `Actions` · `Stash` · `Snapshots` · `Extensions`.
- **Jump straight to a category with prefixes**: type `>` for Actions, `@` for Extensions, or `#` for Reading Stash.
- **Act on items without closing the palette**:
  - `Ctrl + W` / `Delete` — close the highlighted tab (or delete a saved session / stash item)
  - `Ctrl + M` — mute or unmute the highlighted tab
  - `Ctrl + P` — pin or unpin the highlighted tab
  - `Ctrl + O` — open the highlighted extension's Settings/Options page
- **Manage extensions & profiles**: search any extension and press `Enter` to toggle it on/off, or save your current enabled extensions as a reusable **Extension Profile**.

---

### 3. Keep Tabs Organized Automatically

- **Auto-group by topic (`Super + Alt + U`)**: automatically organizes unpinned tabs into color-coded groups (`Dev`, `AI`, `Docs`, `Video`, `Social`, `Mail`, `Design`, `Shopping`) plus a grey **`Other`** catch-all group.
- **Safe group collapse (`Super + G`)**: collapses your current group and focuses an ungrouped/pinned tab (or opens a clean tab) instead of pulling you into another group.
- **1-tab groups stay intact**: closing tabs down to a single tab in a group keeps your group intact instead of dissolving it.
- **Focus Mode**: enable `Group: Toggle Focus Mode` in the Command Palette to auto-collapse inactive groups as you switch around.
- **Teach Omarchrome your habits**: move tabs into groups manually as usual, then run `Group: Learn Rules from Manual Grouping` in the palette (or `omarchrome-cli learn-rules`) to turn your manual patterns into automatic rules.

---

### 4. Dual-Monitor, Reading Stash & Crash-Proof Snapshots

- **Dual-monitor Chrome**: every tab in the Command Palette shows a `W1` / `W2` badge; press **`Super + Alt + W`** to send the active tab straight to the Chrome window on your other monitor.
- **Reading Stash (`Super + Alt + A`)**: save long-lived articles out of your tab bar into a searchable Reading Stash and close the tab in one keypress. Export your stash to Markdown anytime via `Stash: Export Reading Stash as Markdown`.
- **Save RAM automatically**: enable `Tab: Toggle Auto-Sleep Stale Tabs` to put unpinned tabs inactive for 24h to sleep without closing them.
- **Never lose your tabs after a crash**: Omarchrome automatically saves a full multi-window snapshot (windows, pinned tabs, and colored Tab Groups) every 5 minutes—keeping 30 rolling backups both in Chrome and on disk. Open `Super + Alt + P` → **`Snapshots`** → `Enter` to restore any point in time, even if you already opened new pages after a crash.

---

### 5. Interactive Shortcuts Cheatsheet (`Super + Shift + K`)

Forgot a shortcut? Press **`Super + Shift + K`** to open the live cheatsheet:
- Type to filter by shortcut or description.
- Navigate with `↑` / `↓`, `Ctrl + J` / `K`, or `PageUp` / `PageDown`.
- Press **`Enter`** (or click any row) to execute that shortcut immediately.

---

## Keybindings

### Essential Everyday Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Super + W` / `Q` | Smart close (tab → window; double-tap guard for pinned tabs) |
| `Super + Arrows` | Adaptive prev/next tab & Hyprland window crossing |
| `Super + Shift + Arrows` | Reorder tab / Swap Hyprland window |
| `Super + Alt + P` | Open Command Palette |
| `Super + Shift + K` | Open Interactive Shortcuts Cheatsheet |
| `Super + G` / `Super + Alt + G` | Collapse/expand group (safe focus) / Ungroup or tear off |
| `Super + O` / `Super + Alt + O` | Video Picture-in-Picture / Tear off or merge window |
| `Super + Alt + W` / `A` / `U` | Send tab to other monitor / Stash tab / Auto-group tabs |

<details>
<summary><strong>Full Shortcut Reference (all 35 Hyprland bindings + 22 in-page &amp; overlay keys)</strong></summary>

<br />

#### 1. Omarchy 1:1 Rebinds (native Omarchy behavior outside browser)

| Shortcut | Inside Browser | Outside Browser |
| :--- | :--- | :--- |
| `Super + W` / `Q` | Smart close (with pinned-tab double-tap guard) | Close window |
| `Super + Left` / `Right` | Horizontal tabs: prev/next + edge cross · Vertical: focus window | Focus left / right window |
| `Super + Up` / `Down` | Vertical tabs: prev/next + edge cross · Horizontal: focus window | Focus up / down window |
| `Super + Shift + Arrows` | Reorder tab along tab axis · Swap window on other axis | Swap Hyprland window |
| `Super + O` | Toggle HTML5 Video PiP (or pop window out if no video) | Pop window out |
| `Super + G` | Collapse / expand (or create) tab group | Toggle window group |
| `Super + Alt + G` | Ungroup tab (or tear off into new tiling window) | Move window out of group |
| `Super + Alt + 1..5` | Switch to tab group `1..5` (or tab `1..5`) | Focus group window `1..5` |
| `Super + Ctrl + Left` / `Right` | Page Back / Forward | Prev / next window in group |
| `Super + Alt + Tab` / `Shift + Tab` | Next / previous tab inside current group | Next / prev window in group |

#### 2. Browser-Only Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Super + Alt + P` | Toggle Command Palette |
| `Super + Shift + K` | Toggle Interactive Shortcuts Cheatsheet |
| `Super + Alt + W` | Send active tab to the other monitor's Chrome window |
| `Super + Alt + A` | Save active tab to Reading Stash and close it |
| `Super + Alt + U` | Auto-group unpinned tabs by category |
| `Super + Alt + T` / `R` / `B` | New tab / Reopen closed tab / Previous active tab (MRU) |
| `Super + Alt + C` | Copy Clean URL (strips `utm_*`, `fbclid`, `gclid`, `spm`, etc.) |
| `Super + Alt + M` / `D` / `X` | Toggle mute / Duplicate tab / Toggle pin |
| `Super + Alt + O` | Tear off tab to new window (or merge solo window back into main) |

#### 3. In-Page, Overlay & Fallback Controls

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Alt + 1..9` | Web page | Jump directly to tab group `1..9` |
| `Tab` / `Shift + Tab` | Command Palette | Switch category (`All / Tabs / Actions / Stash / Snapshots / Extensions`) |
| `>` / `@` / `#` | Palette input | Filter `Actions`, `Extensions`, or `Reading Stash` |
| `↑` / `↓`, `Ctrl + K` / `J` | Palette & Cheatsheet | Move selection up / down |
| `PageUp` / `PageDown` | Cheatsheet | Jump selection by 8 rows |
| `Enter` / `Esc` | Palette & Cheatsheet | Run selected item or shortcut / Close |
| `Ctrl + W` / `Delete` | Palette | Close tab or delete saved session / stash item / extension profile |
| `Ctrl + M` / `P` / `O` | Palette | Mute tab / Pin tab / Open extension options |
| `Alt + Shift + {W,P,H,L}` | Chrome MV3 Fallback | Close tab, Command Palette, Prev tab, Next tab |

</details>

<details>
<summary><strong>All 64 Built-in Command Palette Actions</strong></summary>

<br />

| Category | Actions |
| :--- | :--- |
| **Workspaces** | Switch to Group `1..9`, Move Tab to Group `1..9`, Collapse All Groups |
| **Sessions & Snapshots** | Save Window as Workspace, Save Group as Workspace, Capture Snapshot Now, restore any of 30 snapshots |
| **Reading Stash** | Stash Active Tab, Stash Active Group, Export Stash as Markdown, Toggle 24h Auto-Sleep Stale Tabs |
| **Tabs & Dual-Monitor** | New Tab, Reopen Closed, Previous Tab (MRU), Reload, Move Earlier/Later, Send to Other Window, Tear Off, Merge Window, Mute, Pin, Duplicate, Close Other Tabs |
| **Tab Hygiene** | Deduplicate Tabs, Group by Domain, Sort by Domain, Discard Inactive Tabs, Mute All Audible Tabs, Copy Markdown Link, Export Window Tabs as Markdown |
| **Auto-Grouping** | Auto-Group by Type, Toggle Auto-Grouping, Toggle Focus Mode, Assign Current Site to Category, Sync Rules from Bookmarks & History, Learn Rules from Manual Grouping, Ungroup All Tabs |
| **Extensions & Layout** | Toggle any extension, Save Extension Profile, Copy Clean URL, Toggle PiP, Back/Forward, Tab Direction (`Auto` / `Horizontal` / `Vertical`), Show Shortcuts Cheatsheet |

</details>

---

## Custom Rules & CLI

### Customize Auto-Grouping Rules

- **Quick one-site override**: open `Super + Alt + P` → `Group: Assign Current Site to Category`.
- **Edit rules file directly**: copy [hyprland/tab-groups.example.json](hyprland/tab-groups.example.json) to `~/.config/hypr/omarchrome/tab-groups.json` (set `"locked": true` on rules you want protected). Changes take effect immediately—no restart needed.
- **Auto-generate rules from your browsing**:

```bash
omarchrome-cli sync-rules                         # Analyze bookmarks & history offline
omarchrome-cli learn-rules                        # Learn from your manual tab-grouping moves
omarchrome-cli sync-rules --ai ollama --dry-run   # Preview optional AI clustering (ollama | gemini | openai)
```

### Control Chrome from Your Terminal or Launcher

```bash
omarchrome-cli search             # Fuzzy-pick an open tab via fzf or walker and jump to it
omarchrome-cli list-tabs          # Print open tabs as TSV (or --json)
omarchrome-cli open <url>         # Open a URL in the focused Chrome window
omarchrome-cli action <actionId>  # Run any Omarchrome action (e.g. tab-deduplicate)
```

---

## FAQ & Troubleshooting

<details>
<summary><strong>Shortcuts aren't responding after updating or reloading the extension</strong></summary>

<br />

1. Open `chrome://extensions` and click **Reload** on the Omarchrome card.
2. Press **`F5`** on already-open web pages so they pick up the reloaded Command Palette & Cheatsheet.
3. Confirm the local bridge is running:

```bash
ls -la "${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock"
pgrep -af omarchrome-host.py
```

</details>

<details>
<summary><strong>I use Vivaldi, Ungoogled Chromium, or another Chromium fork</strong></summary>

<br />

Focus your browser and check its Hyprland window class:

```bash
hyprctl activewindow -j | jq -r '.class'
```

Add that class name to `CHROMIUM_CLASSES` in `~/.config/hypr/omarchrome.lua` and `BROWSER_CLASS_REGEX` in `~/.config/hypr/omarchrome/omarchrome-dispatch.sh`, then run `hyprctl reload`.

</details>

<details>
<summary><strong>How does it work under the hood? (Architecture &amp; Development)</strong></summary>

<br />

Omarchrome requires no background systemd service—Chrome automatically starts and stops the lightweight Python 3 stdlib bridge via Native Messaging:

```mermaid
flowchart TD
    Key["Hyprland / Omarchy Keybind"] --> Check{"Active window<br/>is Chromium?"}
    Check -- "No" --> Native["Native Hyprland Action<br/>(in-process, zero delay)"]
    Check -- "Yes" --> Dispatch["omarchrome-dispatch.sh<br/>(UNIX socket, <5ms)"]
    Dispatch -- "Offline" --> Fallback["Safe Hyprland Fallback"]
    Dispatch -- "Connected" --> Host["omarchrome-host.py<br/>(theme · tab direction · snapshots)"]
    Host --> Ext["Chrome MV3 Extension<br/>(tabs · groups · stash · palette)"]
```

For development, testing, and pull request guidelines, see [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

</details>

---

Released under the [MIT License](LICENSE) · [Privacy Policy](PRIVACY.md).
