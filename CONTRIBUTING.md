# Contributing to Omarchrome

Thank you for contributing to **Omarchrome**. Bug fixes, Hyprland/Omarchy improvements, extension enhancements, tests, and documentation updates are all welcome.

## Language & Privacy Policy

- **English-Only (CI-Enforced)**: All code, comments, UI copy, shell output, docs, commit messages, and pull requests must be written in clear **English**. CI fails if any CJK character appears in tracked files.
- **Strict Privacy Boundary**: Never commit personal usernames, company names, internal domains, private URLs, or personal `tab-groups.json` rules. Use generic placeholders (`example.com`, `*.corp.example`) in tests and examples.

## Repository Layout

```text
omarchrome/
├── install.sh                         # Idempotent installer & uninstaller (Lua / Hyprlang / NativeMessagingHosts)
├── hyprland/
│   ├── omarchrome.lua                 # Primary Omarchy Hyprland Lua keybindings
│   ├── omarchrome.conf                # Classic Hyprlang keybindings fallback
│   ├── omarchrome-dispatch.sh         # Active-window router & UNIX socket client with offline fallback
│   └── tab-groups.example.json        # Example auto-grouping rules template
├── native-host/
│   ├── omarchrome-host.py             # Pure Python 3 stdlib Native Messaging + UNIX socket bridge
│   └── com.omarchrome.host.json.tpl   # NativeMessagingHosts manifest template
├── cli/
│   ├── omarchrome-cli.sh              # Terminal / fzf / walker CLI (list-tabs, search, sync-rules, learn-rules)
│   └── omarchrome-classify.py         # Offline bookmark/history/manual-event rule classifier
├── extension/
│   ├── manifest.json                  # Chrome Manifest V3 definition (pinned ID + 4 MV3 fallback commands)
│   ├── background.js                  # Service Worker (tabs, groups, snapshots, stash, extensions, native host)
│   ├── content.js                     # Shadow DOM Command Palette, Interactive Cheatsheet, Alt+1..9, PiP, Clean URL
│   ├── palette.html                   # Standalone floating popup fallback for chrome:// pages
│   ├── palette-page.js                # Standalone popup controller
│   ├── palette.css                    # Omarchy-adaptive stylesheet shared by Shadow DOM & standalone popup
│   └── icons/                         # Monochrome SVG/PNG icons
├── tests/
│   ├── test_extension.mjs             # Node built-in test suite for MV3 extension
│   ├── test_native_host.py            # Python unittest suite for native host, dispatcher, CLI & installer
│   └── test_classifier.py             # Python unittest suite for rule classifier
├── docs/assets/                       # README preview assets
├── AGENTS.md                          # AI coding agent architecture & invariant guide
├── README.md
├── CONTRIBUTING.md
└── LICENSE
```

## Local Development & Debugging

### 1. Hyprland Integration & Native Messaging Host

After editing files under `hyprland/`, `native-host/`, or `cli/`, re-run `./install.sh` (which updates `~/.config/hypr/omarchrome/`, `~/.config/hypr/omarchrome.lua`, `~/.local/bin/omarchrome-{cli,classify}`, and reloads Hyprland):

```bash
./install.sh

# Inspect focused window class as seen by Hyprland
hyprctl activewindow -j | jq '{class, title}'

# Verify the Native Messaging host & UNIX socket
ls -la "${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock"
pgrep -af omarchrome-host.py
```

### 2. Chrome Manifest V3 Extension (`extension/`)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the local `extension/` folder.
3. Verify the deterministic Extension ID is `gmgmefbhnpdeilebfbgpjdbaogeoakag` (derived from `"key"` in `manifest.json`).
4. After editing `background.js`, `content.js`, `palette-page.js`, `palette.css`, or `manifest.json`:
   - Click **Reload** on the Omarchrome card in `chrome://extensions`.
   - **Refresh (`F5`)** any already-open web pages so updated Shadow DOM `content.js` / `palette.css` assets take effect.
5. **Inspecting the Service Worker**: click **Inspect views: service worker** on the Omarchrome card in `chrome://extensions`.
6. **Inspecting the Shadow DOM Overlay**: open DevTools on any webpage and expand `#omarchrome-palette-host` -> `#shadow-root (open)`.
7. **MV3 Fallback Shortcuts**: visit `chrome://extensions/shortcuts` to verify the 4 fallback commands (`Alt+Shift+{W,P,H,L}`).

## Design Constraints to Preserve

- **Zero External Runtime Dependencies**: Python scripts (`native-host/`, `cli/`) must use Python 3 stdlib only; `extension/` and `tests/test_extension.mjs` must use zero npm packages.
- **No Background Daemons**: Chrome spawns and reaps `omarchrome-host.py` automatically via Native Messaging.
- **Manifest V3 Constraints**: Keep `commands` at 4 slots without combining `Ctrl` + `Alt`; keep the RSA public `"key"` untouched; always query tabs with `lastFocusedWindow: true` (never `currentWindow: true`).
- **Shadow DOM & Layout Parity**: Keep injected UI inside `#omarchrome-palette-host`, set `flex-shrink: 0` on fixed overlay chrome bars, and keep `extension/content.js` aligned with `extension/palette-page.js`.
- **Zero Conflict with Omarchy**: Never override Omarchy core shortcuts (`Super + Space`, `Super + 1..0`, `Super + Alt + L`, `Super + Shift + Space`), and maintain parity between `hyprland/omarchrome.lua` and `hyprland/omarchrome.conf`.

## Verification Commands

Run the full validation suite before opening or updating a Pull Request:

```bash
bash -n install.sh hyprland/omarchrome-dispatch.sh cli/omarchrome-cli.sh
PYTHONDONTWRITEBYTECODE=1 python3 -m py_compile native-host/omarchrome-host.py cli/omarchrome-classify.py
node --check extension/background.js extension/content.js extension/palette-page.js
jq -e '.manifest_version == 3 and (.commands | keys | length == 4)' extension/manifest.json >/dev/null
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
node --test tests/test_extension.mjs
```

## Git & Pull Request Workflow

- **Always use Pull Requests**: Never push directly to `main`. Develop on a dedicated branch (`<type>/<short-kebab-description>`, e.g., `feat/stash-export`, `fix/palette-layout`, `docs/update-contributing`) and open a PR against `main`.
- **Commit Convention**: Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) (`feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `ci:`, `chore:`) in imperative English without `Co-Authored-By:` trailers.

## Pull Request Checklist

- [ ] All code, comments, UI copy, docs, and commits are in English with zero private data.
- [ ] Shell, Python, JS syntax checks and Manifest V3 validation pass.
- [ ] All Python (`unittest`) and Node (`node --test`) suites pass.
- [ ] Extension loads cleanly in Chrome/Chromium with zero console errors.
- [ ] Commits follow Conventional Commits and target `main` via PR.
