#!/usr/bin/env bash
# Omarchrome - One-click installer for Omarchy (Arch Linux + Hyprland).
# Checks runtime dependencies, installs Hyprland config and dispatcher script,
# safely wires hyprland.conf, and prints Chrome/Chromium extension instructions.

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
readonly HYPR_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/hypr"
readonly HYPR_CONF="$HYPR_DIR/hyprland.conf"
readonly INSTALL_DIR="$HYPR_DIR/omarchrome"
readonly SOURCE_LINE="source = ~/.config/hypr/omarchrome/omarchrome.conf"
readonly EXTENSION_DIR="$SCRIPT_DIR/extension"

info() {
    printf '[omarchrome] %s\n' "$1"
}

warn() {
    printf '[omarchrome] WARNING: %s\n' "$1" >&2
}

error() {
    printf '[omarchrome] ERROR: %s\n' "$1" >&2
}

check_dependencies() {
    local missing=()
    local dep

    for dep in jq wtype hyprctl; do
        if ! command -v "$dep" >/dev/null 2>&1; then
            missing+=("$dep")
        fi
    done

    if [[ ${#missing[@]} -gt 0 ]]; then
        error "Missing required dependencies: ${missing[*]}"
        printf '\nInstall missing packages on Arch Linux / Omarchy:\n' >&2
        printf '  sudo pacman -S jq wtype hyprland\n\n' >&2
        exit 1
    fi

    info "All required dependencies found (jq, wtype, hyprctl)."
}

install_hyprland_files() {
    mkdir -p "$INSTALL_DIR"

    chmod +x "$SCRIPT_DIR/hyprland/omarchrome-dispatch.sh"
    cp "$SCRIPT_DIR/hyprland/omarchrome-dispatch.sh" "$INSTALL_DIR/omarchrome-dispatch.sh"
    chmod +x "$INSTALL_DIR/omarchrome-dispatch.sh"

    cp "$SCRIPT_DIR/hyprland/omarchrome.conf" "$INSTALL_DIR/omarchrome.conf"

    info "Installed Hyprland files to $INSTALL_DIR."
}

wire_hyprland_conf() {
    mkdir -p "$HYPR_DIR"

    if [[ ! -f "$HYPR_CONF" ]]; then
        touch "$HYPR_CONF"
        warn "Created new Hyprland config at $HYPR_CONF."
    fi

    if grep -Fq "$SOURCE_LINE" "$HYPR_CONF"; then
        info "Hyprland config already sources Omarchrome ($HYPR_CONF)."
    else
        printf '\n# Omarchrome browser keyboard workflow\n%s\n' "$SOURCE_LINE" >>"$HYPR_CONF"
        info "Appended Omarchrome source line to $HYPR_CONF."
    fi
}

reload_hyprland() {
    if [[ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]]; then
        if hyprctl reload >/dev/null 2>&1; then
            info "Reloaded Hyprland configuration."
        else
            warn "Could not reload Hyprland automatically. Run 'hyprctl reload' manually."
        fi
    else
        info "Hyprland session not detected in environment; reload manually with 'hyprctl reload'."
    fi
}

uninstall() {
    if [[ -f "$HYPR_CONF" ]]; then
        local tmp_file
        tmp_file="$(mktemp)"
        grep -Fv "$SOURCE_LINE" "$HYPR_CONF" \
            | grep -Fv "# Omarchrome browser keyboard workflow" >"$tmp_file" || true
        mv "$tmp_file" "$HYPR_CONF"
        info "Removed Omarchrome source line from $HYPR_CONF."
    fi

    if [[ -d "$INSTALL_DIR" ]]; then
        rm -rf "$INSTALL_DIR"
        info "Removed $INSTALL_DIR."
    fi

    reload_hyprland
    info "Uninstall complete. Remove the unpacked extension from chrome://extensions if desired."
}

print_extension_instructions() {
    cat <<EOF

================================================================================
  Omarchrome Hyprland Setup Complete
================================================================================

Next step - Load the Chrome / Chromium Manifest V3 extension:

  1. Open Chrome, Chromium, Brave, or Edge and navigate to:
       chrome://extensions

  2. Enable "Developer mode" using the toggle in the top-right corner.

  3. Click "Load unpacked" and select the extension directory:
       $EXTENSION_DIR

  4. Verify shortcuts at:
       chrome://extensions/shortcuts
     Expected bindings (configured automatically):
       - Smart Close           : Ctrl+Alt+Shift+W
       - Toggle Command Palette: Ctrl+Alt+Shift+P
       - Previous Tab          : Ctrl+Alt+Shift+H
       - Next Tab              : Ctrl+Alt+Shift+L

  5. Ensure Chrome/Chromium runs natively on Wayland (required for wtype):
       --ozone-platform=wayland

Hyprland keybindings active:
  - Super + W / Super + Q      : Smart close (tab -> window -> killactive)
  - Super + Alt + H / L        : Previous / Next tab (with window boundary crossing)
  - Super + Shift + Space      : Toggle Walker-style browser command palette
  - Alt + 1..9 (in web pages)  : Switch tab group workspace 1..9

================================================================================
EOF
}

main() {
    case "${1:-}" in
        --uninstall)
            uninstall
            exit 0
            ;;
        --help|-h)
            printf 'Usage: %s [--uninstall]\n' "$0"
            exit 0
            ;;
        "")
            ;;
        *)
            error "Unknown option: $1"
            printf 'Usage: %s [--uninstall]\n' "$0" >&2
            exit 1
            ;;
    esac

    check_dependencies
    install_hyprland_files
    wire_hyprland_conf
    reload_hyprland
    print_extension_instructions
}

main "$@"
