# Omarchrome

**Keyboard-first Chrome & Chromium controller deeply integrated with [Omarchy](https://omarchy.org) (Arch Linux + Hyprland).**

Omarchrome brings Hyprland's tiling-window muscle memory directly into Chrome, Chromium, Brave, and Edge—without conflicting with Omarchy's native shortcuts (`Super + Space` for Walker, `Super + H/L` for window focus) and without requiring Native Messaging hosts or background daemons.

---

## Highlights

- **Smart Close (`Super + W` / `Super + Q`)**: Closes the active tab when multiple tabs are open; closes the browser window when only one tab remains; falls back to `hyprctl dispatch killactive` for all non-browser windows.
- **Zero-Dependency Boundary Crossing (`Super + Alt + H/L`)**: Navigate tabs left and right. Hitting the leftmost or rightmost tab seamlessly hands focus off to the adjacent Hyprland tiling window.
- **Walker-Style Command Palette (`Super + Shift + Space`)**: Shadow DOM–isolated, high-contrast monochrome palette with real-time fuzzy search across **Open Tabs**, **Built-in Actions**, **Bookmarks**, and **Recent History**.
- **Workspace Tab Groups (`Alt + 1..9`)**: Instantly expand tab group `1..9` and collapse all others, mirroring Hyprland workspaces.
- **Auto-Docked Picture-in-Picture**: Built-in `Media: Toggle Picture-in-Picture` action paired with Hyprland `windowrulev2` rules that float, pin, size, and dock PiP videos in the bottom-right corner.
- **Clean URL Extraction**: Strips tracking parameters (`utm_*`, `fbclid`, `gclid`, `spm`, and more) before copying to the clipboard.

---

## Architecture

Omarchrome uses a lightweight, daemon-free pipeline combining Hyprland window inspection, `wtype` key forwarding, Chrome's 4-command Manifest V3 quota, and transient window-title signaling:

```text
                       Hyprland Keybind (Super+W / Super+Alt+H/L / Super+Shift+Space)
                                                    │
                                                    ▼
                                   hyprland/omarchrome-dispatch.sh
                                                    │
                              hyprctl activewindow -j  ──►  jq (.class)
                                                    │
                       ┌────────────────────────────┴────────────────────────────┐
                       │ Not Chromium                                            │ Chromium / Chrome / Brave / Edge
                       ▼                                                         ▼
          hyprctl dispatch killactive                           wtype Ctrl+Alt+Shift+{W,H,L,P}
          or hyprctl dispatch movefocus                                          │
                                                                                 ▼
                                                                  Chrome Manifest V3 Extension
                                                                   (extension/background.js)
                                                                                 │
                                           ┌─────────────────────────────────────┼─────────────────────────────────────┐
                                           ▼                                     ▼                                     ▼
                                      smart-close                         tab-prev / tab-next                    toggle-palette
                               (close tab or window)                             │                             (Shadow DOM Walker UI
                                                                                 │                              in extension/content.js)
                                                                  At leftmost or rightmost tab?
                                                                        ├── No  ──► Switch tab
                                                                        └── Yes ──► Append [omarchrome:edge-left|right]
                                                                                    to document.title for 150ms
                                                                                                │
                                                                                                ▼
                                                                             omarchrome-dispatch.sh sleeps 30ms,
                                                                             reads hyprctl activewindow -j (.title),
                                                                             dispatches `hyprctl dispatch movefocus l|r`
```

---

## Keybindings

### Hyprland Layer (`hyprland/omarchrome.conf`)

| Shortcut | Inside Browser | Outside Browser |
| :--- | :--- | :--- |
| `Super + W` / `Super + Q` | Smart close (closes active tab, or window if last tab) | `hyprctl dispatch killactive` |
| `Super + Alt + H` | Previous tab; crosses to left tiling window at first tab | `hyprctl dispatch movefocus l` |
| `Super + Alt + L` | Next tab; crosses to right tiling window at last tab | `hyprctl dispatch movefocus r` |
| `Super + Shift + Space` | Toggle Omarchrome Walker-style command palette | No-op (preserves `Super + Space` for Walker) |

### Chrome Manifest V3 Commands (`extension/manifest.json`)

Chrome limits Manifest V3 extensions to 4 preset global commands. Omarchrome assigns all 4 slots to the highest-frequency actions so they work reliably even on `chrome://newtab`:

| Command ID | Shortcut | Purpose |
| :--- | :--- | :--- |
| `smart-close` | `Ctrl + Alt + Shift + W` | Close active tab, or close window if last tab |
| `toggle-palette` | `Ctrl + Alt + Shift + P` | Open / close the Shadow DOM command palette |
| `tab-prev` | `Ctrl + Alt + Shift + H` | Switch to previous tab (signals left edge) |
| `tab-next` | `Ctrl + Alt + Shift + L` | Switch to next tab (signals right edge) |

### Web Page & Command Palette Shortcuts (`extension/content.js`)

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Alt + 1..9` | Web page (non-input focus) | Switch to tab group workspace `1..9` |
| `↑` / `↓` or `Ctrl + K` / `Ctrl + J` | Command palette open | Move selection up / down |
| `Enter` | Command palette open | Execute selected tab, action, bookmark, or history item |
| `Esc` | Command palette open | Close command palette |

---

## Built-in Command Palette Actions

Open the palette with `Super + Shift + Space` and fuzzy-search any of the following built-in actions:

- `Workspace: Switch to Group 1..9` — Expand target tab group and collapse all other groups
- `Workspace: Move Tab to Group 1..9` — Move active tab into group `1..9` (creates group if needed)
- `Workspace: Collapse All Groups` — Collapse every tab group in the current window
- `Tab: Tear Off to New Window` — Detach the active tab into its own Hyprland tiling window
- `Tab: Merge Window into Main Browser` — Merge all tabs from the current window back into the main browser window
- `Tab: Toggle Mute` — Mute or unmute the active tab
- `Tab: Toggle Pin` — Pin or unpin the active tab
- `Tab: Duplicate` — Duplicate the active tab
- `Tab: Close Other Tabs` — Close all other unpinned tabs in the current window
- `URL: Copy Clean URL` — Copy the current URL with tracking parameters stripped (`utm_*`, `fbclid`, `gclid`, `spm`, etc.)
- `Media: Toggle Picture-in-Picture` — Float or exit HTML5 video Picture-in-Picture

---

## Installation

### Prerequisites

Install `jq` and `wtype` on Arch Linux / Omarchy:

```bash
sudo pacman -S jq wtype
```

### 1. Install Hyprland Integration

```bash
git clone https://github.com/tubook/omarchrome.git
cd omarchrome
./install.sh
```

`install.sh` performs the following steps automatically:
1. Verifies `jq`, `wtype`, and `hyprctl` are installed.
2. Copies `omarchrome.conf` and `omarchrome-dispatch.sh` to `~/.config/hypr/omarchrome/` and marks the dispatcher executable.
3. Safely appends `source = ~/.config/hypr/omarchrome/omarchrome.conf` to `~/.config/hypr/hyprland.conf` (idempotent; will not duplicate).
4. Reloads Hyprland if an active session is detected.

To uninstall the Hyprland configuration later:

```bash
./install.sh --uninstall
```

### 2. Load the Chrome / Chromium Extension

1. Open `chrome://extensions` in Chrome, Chromium, Brave, or Edge.
2. Toggle **Developer mode** on (top-right corner).
3. Click **Load unpacked** and select the `omarchrome/extension` folder.
4. Open `chrome://extensions/shortcuts` to verify that all four Omarchrome commands are bound to `Ctrl+Alt+Shift+{W,P,H,L}`.

---

## Wayland & Chromium Troubleshooting

### 1. Chrome/Chromium Not Receiving `wtype` Keystrokes

`wtype` injects keystrokes via the Wayland virtual-keyboard protocol. If Chromium runs under XWayland, `wtype` input may be ignored or misrouted. Force native Wayland mode by adding the following flags to `~/.config/chromium-flags.conf` (or `~/.config/chrome-flags.conf` / `~/.config/brave-flags.conf`):

```text
--ozone-platform=wayland
--ozone-platform-hint=auto
--enable-features=UseOzonePlatform,WaylandWindowDecorations
```

Restart the browser completely and verify at `chrome://gpu` that **Ozone platform** reports `wayland`.

### 2. Window Class Mismatch

`omarchrome-dispatch.sh` matches the active window's `.class` (case-insensitively) against:

```regex
^(google-chrome|chromium|brave-browser|microsoft-edge)$
```

Check your browser's exact Hyprland class while focused:

```bash
hyprctl activewindow -j | jq -r '.class'
```

If you use a custom Chromium build (for example, `ungoogled-chromium` or `vivaldi-stable`), add its class to `BROWSER_CLASS_REGEX` in `~/.config/hypr/omarchrome/omarchrome-dispatch.sh`.

### 3. Boundary Crossing Feels Too Fast or Misses Focus Transfer

By default, `omarchrome-dispatch.sh` waits `30ms` (`0.03s`) after sending `Ctrl+Alt+Shift+H/L` before reading the window title for `[omarchrome:edge-left]` / `[omarchrome:edge-right]`. On heavily loaded machines, increase the wait window via an environment variable in `hyprland.conf`:

```ini
env = OMARCHROME_EDGE_WAIT,0.05
```

> **Note:** Chrome restricts `chrome.scripting` on internal pages (`chrome://newtab`, `chrome://settings`, Chrome Web Store). On those pages, `smart-close`, `tab-prev`, and `tab-next` still work normally, while transient title-based boundary crossing and the Shadow DOM command palette are only available on standard web pages (`http://`, `https://`, `file://`).

### 4. Picture-in-Picture Window Not Floating or Docking

Verify the exact PiP window title while a PiP window is open:

```bash
hyprctl clients -j | jq -r '.[] | select(.title | test("picture"; "i")) | .title'
```

`hyprland/omarchrome.conf` matches `^(Picture(-| )in(-| )[Pp]icture)$`. If your browser locale uses a localized title, update the `windowrulev2` regex in `~/.config/hypr/omarchrome/omarchrome.conf` and run `hyprctl reload`.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local debugging instructions and Conventional Commits guidelines.

## License

Released under the [MIT License](LICENSE).
