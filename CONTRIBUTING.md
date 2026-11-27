# Contributing to Omarchrome

Thank you for your interest in contributing to **Omarchrome**. All contributions—bug fixes, Wayland/Hyprland compatibility improvements, extension enhancements, and documentation updates—are welcome.

## Language Policy

Omarchrome is a public open-source project. All code, identifiers, comments, UI copy, shell output, configuration comments, documentation, issue descriptions, pull requests, and commit messages must be written in clear, idiomatic **English**.

## Repository Layout

```text
omarchrome/
├── install.sh                         # One-click installer & dependency checker
├── hyprland/
│   ├── omarchrome.conf                # Hyprland bindings and PiP window rules
│   └── omarchrome-dispatch.sh         # Active-window router & wtype key forwarder
├── extension/
│   ├── manifest.json                  # Chrome Manifest V3 manifest (4-command quota)
│   ├── background.js                  # Service Worker (tabs, groups, edge signaling)
│   ├── content.js                     # Shadow DOM palette, Alt+1..9, PiP, URL cleaner
│   ├── palette.css                    # Omarchy monochrome stylesheet
│   └── icons/                         # Minimalist monochrome SVG/PNG icons
├── README.md
├── CONTRIBUTING.md
└── LICENSE
```

## Local Development & Debugging Workflow

### 1. Hyprland Dispatcher (`hyprland/omarchrome-dispatch.sh`)

Run the dispatcher manually from a terminal or inspect active window metadata:

```bash
# Inspect active window class and title as seen by Hyprland
hyprctl activewindow -j | jq '{class, title}'

# Syntax-check shell scripts
bash -n install.sh hyprland/omarchrome-dispatch.sh

# Test boundary-crossing timing (optional override in seconds)
OMARCHROME_EDGE_WAIT=0.05 ./hyprland/omarchrome-dispatch.sh tab-prev
```

After editing `hyprland/omarchrome.conf` or `hyprland/omarchrome-dispatch.sh`, re-run `./install.sh` (or copy the updated files to `~/.config/hypr/omarchrome/`) and reload Hyprland:

```bash
hyprctl reload
```

### 2. Chrome Manifest V3 Extension (`extension/`)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` directory in your local clone.
3. After editing `background.js`, `content.js`, `palette.css`, or `manifest.json`:
   - Click the **Reload** icon on the Omarchrome card at `chrome://extensions`.
   - Refresh any already-open web pages to reload the updated `content.js`.
4. **Inspecting the Service Worker**:
   - On `chrome://extensions`, click **Inspect views: service worker** under Omarchrome to open DevTools for `background.js`.
5. **Inspecting the Shadow DOM Palette**:
   - Open regular DevTools on any web page, expand `#omarchrome-palette-host` -> `#shadow-root (open)` in the Elements panel, and check the Console for `content.js` logs.
6. **Verifying Shortcuts**:
   - Visit `chrome://extensions/shortcuts` and confirm all four commands are bound to `Ctrl+Alt+Shift+{W,P,H,L}`.

### 3. Design Constraints to Preserve

- **Zero Native Messaging / Zero Daemons**: Keep the architecture lightweight using only `hyprctl`, `jq`, `wtype`, and Chrome Manifest V3 APIs.
- **4-Command Quota**: Chrome Manifest V3 allows at most 4 preset `commands` in `manifest.json`. New features should be exposed through the Walker-style command palette rather than consuming global command slots.
- **Shadow DOM Isolation**: All injected UI must remain inside `#omarchrome-palette-host`'s Shadow Root so host page CSS never leaks into the palette and palette CSS never affects host pages.
- **Zero Conflict with Omarchy**: Never override `Super + Space` (Walker) or `Super + H/L` (Hyprland tiling focus).

## Commit Convention (Conventional Commits)

This project follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

Format:

```text
<type>(<optional scope>): <imperative summary>

[optional body]

[optional footer(s)]
```

Common types:
- `feat`: A new feature (e.g., `feat(palette): add fuzzy match highlighting`)
- `fix`: A bug fix (e.g., `fix(hyprland): match uppercase chromium window class`)
- `docs`: Documentation changes (e.g., `docs(readme): add Wayland ozone flag notes`)
- `style`: Formatting or CSS adjustments with no logic change
- `refactor`: Code restructuring without behavior change
- `chore`: Maintenance, tooling, or asset updates

## Pull Request Checklist

- [ ] Code is clean, complete, and contains no `TODO` placeholders.
- [ ] All code, comments, UI text, and documentation are in English.
- [ ] Shell scripts pass `bash -n` without errors.
- [ ] Extension loads cleanly in Chrome/Chromium with zero console errors.
- [ ] Commits follow the Conventional Commits format.
