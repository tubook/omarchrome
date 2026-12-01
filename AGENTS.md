# AGENTS.md

Operational guide for AI coding agents working on **Omarchrome** (keyboard-first Chrome/Chromium controller for Arch Linux + Omarchy Hyprland).

## Architecture Map

| Path | Responsibility |
| :--- | :--- |
| `hyprland/omarchrome.lua` | Primary Omarchy Hyprland Lua keybindings (in-process `hl.dsp.*` outside browser) |
| `hyprland/omarchrome.conf` | Classic Hyprlang keybindings fallback |
| `hyprland/omarchrome-dispatch.sh` | Active-window router & UNIX socket client (`$XDG_RUNTIME_DIR/omarchrome.sock`) with offline Hyprland fallback |
| `hyprland/tab-groups.example.json` | Public example template for custom auto-grouping rules |
| `native-host/omarchrome-host.py` | Pure Python 3 stdlib Native Messaging host + UNIX socket bridge, Omarchy `colors.toml` theme sync, vertical/horizontal tab detection, disk ring snapshots, and manual group event log |
| `cli/omarchrome-cli.sh` | Terminal / Walker / fzf CLI (`list-tabs`, `focus-tab`, `open`, `action`, `search`, `sync-rules`, `learn-rules`) |
| `cli/omarchrome-classify.py` | Offline bookmark/history/manual-event classifier (with optional AI clustering) writing `~/.config/hypr/omarchrome/tab-groups.json` |
| `extension/manifest.json` | Chrome Manifest V3 definition (pinned deterministic Extension ID via `"key"`, 4 MV3 fallback commands) |
| `extension/background.js` | Service Worker: tab/window/group routing, auto-grouping, safe collapse, dual-write crash snapshots, Reading Stash, Extension Manager, Native Messaging reconnect |
| `extension/content.js` | Shadow DOM Command Palette, interactive Shortcuts Cheatsheet, `Alt+1..9` workspace shortcuts, PiP, Clean URL |
| `extension/palette.html` & `extension/palette-page.js` | Standalone floating popup fallback for restricted `chrome://` pages |
| `extension/palette.css` | Shared Omarchy-adaptive stylesheet for Shadow DOM and standalone popup |
| `install.sh` | Idempotent installer/uninstaller for Lua/Hyprlang config, NativeMessagingHosts, and `~/.local/bin` symlinks |
| `tests/` | `test_extension.mjs` (Node `node:test`), `test_native_host.py`, `test_classifier.py` (Python `unittest`) |

## Git & Pull Request Workflow

- **Never push directly to `main`.** All changes, bug fixes, and features must be developed on a dedicated branch and merged via a Pull Request against `main`.
- **Branch naming**: Use `<type>/<short-kebab-description>` (e.g., `feat/stash-export`, `fix/palette-layout`, `ci/upgrade-actions`, `docs/agents-guide`).
- **Commit style**: Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) (`feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `ci:`, `chore:`) in imperative English.
- **No co-author trailers**: Do not append `Co-Authored-By:` lines to commit messages.
- **Keep `main` clean**: Ensure all CI checks pass before requesting review or merging a PR. Never commit `__pycache__/`, `dist/`, `*.zip`, or `.fallow/` cache files.

## Hard Invariants

1. **English-Only Repository Policy (CI-Enforced)**
   - Every tracked file (code, comments, UI copy, tests, docs, commit messages, PR descriptions) must be 100% English.
   - CI fails immediately if any CJK character (`[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]`) exists anywhere in the repository.

2. **Strict Privacy Boundary**
   - Never commit personal usernames, company names, internal domains, private URLs, or personal `tab-groups.json` rules into git.
   - Personal auto-grouping rules belong strictly in `~/.config/hypr/omarchrome/tab-groups.json` (outside the repository). Use generic placeholders (`*.corp.example`, `example.com`) in tests and examples.

3. **Zero External Runtime Dependencies**
   - `native-host/omarchrome-host.py` and `cli/omarchrome-classify.py` must use **Python 3 stdlib only**.
   - `extension/` and `tests/test_extension.mjs` must use **zero npm packages** (vanilla JS + Node built-in `node:test`).

4. **Hyprland Lua & Omarchy Keybinding Compatibility**
   - Omarchy runs Hyprland Lua (`hyprland.lua`) where legacy `hyprctl dispatch killactive` / `movefocus` fail; use `hl.dsp.window.close()`, `hl.dsp.focus(...)`, `hl.dsp.window.swap(...)`, and `hl.dsp.group.*`.
   - Maintain feature parity between `hyprland/omarchrome.lua` and `hyprland/omarchrome.conf`.
   - Never conflict with Omarchy core shortcuts (`Super + Space`, `Super + 1..0`, `Super + Alt + L`, `Super + Shift + Space`).

5. **Chrome Manifest V3 & UI Constraints**
   - `manifest.json` `commands` are capped at 4 slots and **forbid combining `Ctrl` and `Alt`** (keep `Alt+Shift+{W,P,H,L}` as fallback; route primary shortcuts through Native Messaging).
   - Keep the RSA public `"key"` in `extension/manifest.json` untouched so Extension ID `gmgmefbhnpdeilebfbgpjdbaogeoakag` remains deterministic.
   - Always query tabs with `lastFocusedWindow: true` (never `currentWindow: true`) in `background.js` so dual-monitor / multi-window Chrome setups target the focused window.
   - Keep all injected UI encapsulated inside `#omarchrome-palette-host` Shadow DOM. Any fixed bar inside `.oc-panel` (`.oc-header`, `.oc-mode-banner`, `.oc-cat-bar`, `.oc-footer`, `.oc-cs-titlebar`) must set `flex-shrink: 0` so long scrollable lists never crush header bars.
   - Keep `extension/content.js` and `extension/palette-page.js` aligned when updating Command Palette or Shortcuts Cheatsheet behavior.

## Verification Commands

Run the full validation suite (mirrors `.github/workflows/ci.yml`) before opening or updating a PR:

```bash
# 1. Shell, Python, and JavaScript syntax checks
bash -n install.sh hyprland/omarchrome-dispatch.sh cli/omarchrome-cli.sh
PYTHONDONTWRITEBYTECODE=1 python3 -m py_compile native-host/omarchrome-host.py cli/omarchrome-classify.py
node --check extension/background.js extension/content.js extension/palette-page.js

# 2. Manifest V3 structure validation
jq -e '.manifest_version == 3 and (.commands | keys | length == 4)' extension/manifest.json >/dev/null

# 3. Full test suites
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
node --test tests/test_extension.mjs
```

When changing UI CSS or layout, verify visually with headless Chromium rendering or live Chrome inspection. After reloading the unpacked extension in `chrome://extensions`, remind users to **refresh (`F5`) already-open web pages** so updated Shadow DOM `content.js` / `palette.css` assets take effect.
