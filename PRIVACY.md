# Privacy Policy — Omarchrome

**Effective Date:** 2026-12-01

Omarchrome is an open-source, keyboard-first Chrome & Chromium controller designed for local desktop use. **Your privacy is respected by design: Omarchrome collects, transmits, sells, or shares zero user data.**

## 1. 100% Local Processing

- All tab management, fuzzy search, Reading Stash items, Workspace Sessions, Extension Profiles, crash-recovery snapshots, and auto-grouping rules are processed **strictly on your local device**.
- Omarchrome operates **no backend servers**, includes **no analytics or telemetry**, and makes **zero outbound network requests** from the browser extension.
- Optional AI clustering in the local CLI tool (`omarchrome-classify.py`) is strictly opt-in and never invoked automatically by the extension.

## 2. Local Storage

Data stored locally on your machine is used solely to deliver core features:
- `chrome.storage.local`: Workspace Sessions, Reading Stash, rolling crash snapshots, Extension Profiles, action frecency counters, and UI preferences.
- Optional local filesystem bridge (`~/.local/state/omarchrome/` and `~/.config/hypr/omarchrome/`): disk-backed crash snapshots, custom `tab-groups.json` rules, manual grouping history for offline rule learning, and tab-direction overrides.

You can clear all stored data at any time by removing the extension or running `./install.sh --uninstall`.

## 3. Browser Permissions Explained

| Permission | Purpose |
| :--- | :--- |
| `tabs` | Switch, reorder, pin, mute, duplicate, discard, move across windows, and search open tabs. |
| `tabGroups` | Create, collapse, expand, switch, and auto-group tabs by semantic category. |
| `bookmarks` | Fuzzy-search your bookmarks inside the Command Palette. |
| `history` | Fuzzy-search your recent browsing history inside the Command Palette. |
| `sessions` | Reopen recently closed tabs and windows (`Super + Alt + R`). |
| `storage` | Persist Workspace Sessions, Reading Stash, crash snapshots, Extension Profiles, and preferences locally. |
| `alarms` | Schedule periodic 5-minute crash snapshots and 24-hour stale-tab auto-sleep checks. |
| `management` | List, toggle, and switch Extension Profiles directly inside the Command Palette. |
| `scripting` & `activeTab` | Inject the Shadow DOM Command Palette, Shortcuts Cheatsheet, Clean URL copier, and Picture-in-Picture toggle. |
| `nativeMessaging` | Optional local UNIX socket bridge to Hyprland / Omarchy for 35 global `Super + *` shortcuts, live theme sync, and disk snapshots. |

## 4. Contact

Questions or security reports can be filed via GitHub Issues at [https://github.com/tubook/omarchrome/issues](https://github.com/tubook/omarchrome/issues).
