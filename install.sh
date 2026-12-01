#!/usr/bin/env bash
# Omarchrome - One-click installer for Omarchy (Arch Linux + Hyprland).
# Checks runtime dependencies, installs Hyprland config, dispatcher script, and
# Native Messaging host bridge, safely wires Hyprland config, and prints
# Chrome/Chromium extension instructions.

set -euo pipefail

SCRIPT_DIR=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
    SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
fi
SOURCE_DIR="$SCRIPT_DIR"
TEMP_REPO_DIR=""
STORE_EXT_ID="${OMARCHROME_STORE_EXT_ID:-}"
readonly REPO_TARBALL_URL="${OMARCHROME_TARBALL_URL:-https://github.com/tubook/omarchrome/archive/refs/heads/main.tar.gz}"
readonly CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
readonly HYPR_DIR="$CONFIG_HOME/hypr"
readonly HYPR_LUA="$HYPR_DIR/hyprland.lua"
readonly HYPR_CONF="$HYPR_DIR/hyprland.conf"
readonly INSTALL_DIR="$HYPR_DIR/omarchrome"
readonly HOST_INSTALL_FILE="$INSTALL_DIR/omarchrome-host.py"
readonly CLI_INSTALL_FILE="$INSTALL_DIR/omarchrome-cli.sh"
readonly CLASSIFY_INSTALL_FILE="$INSTALL_DIR/omarchrome-classify.py"
readonly LOCAL_BIN_DIR="${XDG_BIN_HOME:-$HOME/.local/bin}"
readonly CLI_SYMLINK="$LOCAL_BIN_DIR/omarchrome-cli"
readonly CLASSIFY_SYMLINK="$LOCAL_BIN_DIR/omarchrome-classify"
readonly HOST_MANIFEST_NAME="com.omarchrome.host.json"
readonly LUA_INSTALL_FILE="$HYPR_DIR/omarchrome.lua"
readonly LUA_COMMENT="-- Omarchrome browser keyboard workflow"
readonly LUA_REQUIRE_LINE='require("hypr.omarchrome")'
readonly CONF_COMMENT="# Omarchrome browser keyboard workflow"
readonly SOURCE_LINE="source = ~/.config/hypr/omarchrome/omarchrome.conf"

cleanup() {
    if [[ -n "$TEMP_REPO_DIR" && -d "$TEMP_REPO_DIR" ]]; then
        rm -rf "$TEMP_REPO_DIR"
    fi
}
trap cleanup EXIT

ensure_source_files() {
    if [[ -n "$SOURCE_DIR" && -f "$SOURCE_DIR/hyprland/omarchrome.lua" && -f "$SOURCE_DIR/native-host/omarchrome-host.py" ]]; then
        return 0
    fi

    if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
        error "Remote install requires 'curl' and 'tar' (or clone the repository and run ./install.sh)."
        exit 1
    fi

    TEMP_REPO_DIR="$(mktemp -d)"
    info "Downloading Omarchrome release files..."
    curl -fsSL "$REPO_TARBALL_URL" | tar -xz -C "$TEMP_REPO_DIR" --strip-components=1
    SOURCE_DIR="$TEMP_REPO_DIR"
}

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

    for dep in python3 jq hyprctl; do
        if ! command -v "$dep" >/dev/null 2>&1; then
            missing+=("$dep")
        fi
    done

    if [[ ${#missing[@]} -gt 0 ]]; then
        error "Missing required dependencies: ${missing[*]}"
        printf '\nInstall missing packages on Arch Linux / Omarchy:\n' >&2
        printf '  sudo pacman -S python jq hyprland\n\n' >&2
        exit 1
    fi

    info "All required dependencies found (python3, jq, hyprctl)."
}

is_lua_config() {
    [[ -f "$HYPR_LUA" ]]
}

install_hyprland_files() {
    mkdir -p "$INSTALL_DIR"

    chmod +x "$SOURCE_DIR/hyprland/omarchrome-dispatch.sh"
    cp "$SOURCE_DIR/hyprland/omarchrome-dispatch.sh" "$INSTALL_DIR/omarchrome-dispatch.sh"
    chmod +x "$INSTALL_DIR/omarchrome-dispatch.sh"

    chmod +x "$SOURCE_DIR/native-host/omarchrome-host.py"
    cp "$SOURCE_DIR/native-host/omarchrome-host.py" "$HOST_INSTALL_FILE"
    chmod +x "$HOST_INSTALL_FILE"

    chmod +x "$SOURCE_DIR/cli/omarchrome-cli.sh"
    cp "$SOURCE_DIR/cli/omarchrome-cli.sh" "$CLI_INSTALL_FILE"
    chmod +x "$CLI_INSTALL_FILE"
    chmod +x "$SOURCE_DIR/cli/omarchrome-classify.py"
    cp "$SOURCE_DIR/cli/omarchrome-classify.py" "$CLASSIFY_INSTALL_FILE"
    chmod +x "$CLASSIFY_INSTALL_FILE"
    mkdir -p "$LOCAL_BIN_DIR"
    ln -sf "$CLI_INSTALL_FILE" "$CLI_SYMLINK"
    ln -sf "$CLASSIFY_INSTALL_FILE" "$CLASSIFY_SYMLINK"

    if is_lua_config; then
        cp "$SOURCE_DIR/hyprland/omarchrome.lua" "$LUA_INSTALL_FILE"
        info "Installed Hyprland dispatcher, native host, and CLI to $INSTALL_DIR ($CLI_SYMLINK) and Lua module to $LUA_INSTALL_FILE."
    else
        cp "$SOURCE_DIR/hyprland/omarchrome.conf" "$INSTALL_DIR/omarchrome.conf"
        info "Installed Hyprland files, native host, and CLI to $INSTALL_DIR ($CLI_SYMLINK)."
    fi
}

install_native_messaging_hosts() {
    local installed_any=0
    local browser_dir target_dir target_file
    local -a candidates=(
        "google-chrome|google-chrome,google-chrome-stable"
        "chromium|chromium"
        "BraveSoftware/Brave-Browser|brave,brave-browser"
        "microsoft-edge|microsoft-edge,microsoft-edge-stable"
    )

    local entry rel_dir cmds cmd should_install
    for entry in "${candidates[@]}"; do
        rel_dir="${entry%%|*}"
        cmds="${entry#*|}"
        browser_dir="$CONFIG_HOME/$rel_dir"
        should_install=0

        if [[ -d "$browser_dir" ]]; then
            should_install=1
        else
            IFS=',' read -r -a cmd_list <<<"$cmds"
            for cmd in "${cmd_list[@]}"; do
                if command -v "$cmd" >/dev/null 2>&1; then
                    should_install=1
                    break
                fi
            done
        fi

        if [[ "$should_install" -eq 1 ]]; then
            target_dir="$browser_dir/NativeMessagingHosts"
            target_file="$target_dir/$HOST_MANIFEST_NAME"
            mkdir -p "$target_dir"
            python3 - "$SOURCE_DIR/native-host/com.omarchrome.host.json.tpl" "$target_file" "$HOST_INSTALL_FILE" "$STORE_EXT_ID" <<'PY'
import json
import sys

tpl_path, out_path, host_path, store_ext_id = sys.argv[1:5]
with open(tpl_path, "r", encoding="utf-8") as src:
    data = json.load(src)
data["path"] = host_path
origins = list(data.get("allowed_origins") or [])
if store_ext_id:
    origin = f"chrome-extension://{store_ext_id}/"
    if origin not in origins:
        origins.append(origin)
data["allowed_origins"] = origins
with open(out_path, "w", encoding="utf-8") as dst:
    json.dump(data, dst, indent=2)
    dst.write("\n")
PY
            info "Installed Native Messaging host manifest: $target_file"
            installed_any=1
        fi
    done

    if [[ "$installed_any" -eq 0 ]]; then
        warn "No Chromium-based browser detected; skipped Native Messaging host manifest installation."
    fi
}

wire_hyprland_conf() {
    mkdir -p "$HYPR_DIR"

    if is_lua_config; then
        # Clean up any previously commented-out omarchrome lines to avoid duplicates
        if grep -Eq '^[[:space:]]*--[[:space:]]*require\("hypr\.omarchrome"\)' "$HYPR_LUA"; then
            local tmp_lua
            tmp_lua="$(mktemp)"
            grep -Ev '^[[:space:]]*--[[:space:]]*Omarchrome browser keyboard workflow' "$HYPR_LUA" \
                | grep -Ev '^[[:space:]]*--[[:space:]]*require\("hypr\.omarchrome"\)' >"$tmp_lua" || true
            mv "$tmp_lua" "$HYPR_LUA"
        fi

        if grep -Eq '^[[:space:]]*require\("hypr\.omarchrome"\)' "$HYPR_LUA"; then
            info "Hyprland Lua config already requires Omarchrome ($HYPR_LUA)."
        else
            printf '\n%s\n%s\n' "$LUA_COMMENT" "$LUA_REQUIRE_LINE" >>"$HYPR_LUA"
            info "Appended Omarchrome require line to $HYPR_LUA."
        fi
        return
    fi

    if [[ ! -f "$HYPR_CONF" ]]; then
        touch "$HYPR_CONF"
        warn "Created new Hyprland config at $HYPR_CONF."
    fi

    if grep -Fq -- "$SOURCE_LINE" "$HYPR_CONF"; then
        info "Hyprland config already sources Omarchrome ($HYPR_CONF)."
    else
        printf '\n%s\n%s\n' "$CONF_COMMENT" "$SOURCE_LINE" >>"$HYPR_CONF"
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
    if [[ -f "$HYPR_LUA" ]] && grep -Fq -- "hypr.omarchrome" "$HYPR_LUA"; then
        local tmp_lua
        tmp_lua="$(mktemp)"
        grep -Fv -- "$LUA_REQUIRE_LINE" "$HYPR_LUA" \
            | grep -Ev '^[[:space:]]*--[[:space:]]*Omarchrome browser keyboard workflow' >"$tmp_lua" || true
        mv "$tmp_lua" "$HYPR_LUA"
        info "Removed Omarchrome require line from $HYPR_LUA."
    fi

    if [[ -f "$LUA_INSTALL_FILE" ]]; then
        rm -f "$LUA_INSTALL_FILE"
        info "Removed $LUA_INSTALL_FILE."
    fi

    if [[ -f "$HYPR_CONF" ]] && grep -Fq -- "$SOURCE_LINE" "$HYPR_CONF"; then
        local tmp_file
        tmp_file="$(mktemp)"
        grep -Fv -- "$SOURCE_LINE" "$HYPR_CONF" \
            | grep -Fv -- "$CONF_COMMENT" >"$tmp_file" || true
        mv "$tmp_file" "$HYPR_CONF"
        info "Removed Omarchrome source line from $HYPR_CONF."
    fi

    local rel_dir manifest_file
    for rel_dir in "google-chrome" "chromium" "BraveSoftware/Brave-Browser" "microsoft-edge"; do
        manifest_file="$CONFIG_HOME/$rel_dir/NativeMessagingHosts/$HOST_MANIFEST_NAME"
        if [[ -f "$manifest_file" ]]; then
            rm -f "$manifest_file"
            info "Removed $manifest_file."
        fi
    done

    if [[ -L "$CLI_SYMLINK" || -f "$CLI_SYMLINK" ]]; then
        rm -f "$CLI_SYMLINK"
        info "Removed $CLI_SYMLINK."
    fi

    if [[ -L "$CLASSIFY_SYMLINK" || -f "$CLASSIFY_SYMLINK" ]]; then
        rm -f "$CLASSIFY_SYMLINK"
        info "Removed $CLASSIFY_SYMLINK."
    fi

    if [[ -d "$INSTALL_DIR" ]]; then
        rm -rf "$INSTALL_DIR"
        info "Removed $INSTALL_DIR."
    fi

    reload_hyprland
    info "Uninstall complete. Remove the unpacked extension from chrome://extensions if desired."
}

print_extension_instructions() {
    local ext_hint
    if [[ -n "$SCRIPT_DIR" && -d "$SCRIPT_DIR/extension" ]]; then
        ext_hint="$SCRIPT_DIR/extension"
    else
        ext_hint="Install from Chrome Web Store, or load unpacked from a local clone"
    fi
    cat <<EOF

================================================================================
  Omarchrome Hyprland & Native Messaging Setup Complete
================================================================================

Next step - Load (or reload) the Chrome / Chromium Manifest V3 extension:

  1. Open Chrome, Chromium, Brave, or Edge and navigate to:
       chrome://extensions

  2. If using the unpacked extension, enable "Developer mode", click
     "Load unpacked", and select:
       $ext_hint

  3. Native Messaging host registered as:
       com.omarchrome.host -> $HOST_INSTALL_FILE
     (Reload the extension and press F5 on open pages to activate.)

Hyprland keybindings active (Omarchy Lua zero-conflict layout):
  - Super + W / Super + Q       : Smart close (tab -> window; native close outside browser)
  - Super + Left/Right/Up/Down  : Adaptive tab navigation (auto-detects horizontal/vertical tabs)
  - Super + Shift + Arrows      : Adaptive tab reorder / window swap
  - Super + O                   : Video PiP (falls back to Omarchy window pop)
  - Super + G / Super + Alt + G : Toggle tab group / ungroup or tear off
  - Super + Alt + 1..5          : Switch to tab group 1..5 (or Nth tab)
  - Super + Ctrl + Left/Right   : Browser history back / forward
  - Super + Alt + (Shift+)Tab   : Cycle tabs within current tab group
  - Super + Alt + P/T/R/B       : Command palette / new tab / reopen tab / MRU tab
  - Super + Alt + C/M/D/X/O     : Copy clean URL / mute / duplicate / pin / tear-or-merge
  - Super + Alt + W/A/U         : Send tab to other monitor / stash tab / auto-group tabs
  - Super + Shift + K           : Toggle interactive Omarchrome shortcuts cheatsheet
  - Alt + 1..9 (in web pages)   : Switch tab group workspace 1..9

================================================================================
EOF
}

main() {
    local do_uninstall=0
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --uninstall)
                do_uninstall=1
                shift
                ;;
            --store-id)
                if [[ -z "${2:-}" || ! "$2" =~ ^[a-p]{32}$ ]]; then
                    error "Invalid --store-id value (expected 32 lowercase a-p Chrome extension ID)."
                    exit 1
                fi
                STORE_EXT_ID="$2"
                shift 2
                ;;
            --help|-h)
                printf 'Usage: %s [--uninstall] [--store-id <chrome-extension-id>]\n' "$0"
                exit 0
                ;;
            *)
                error "Unknown option: $1"
                printf 'Usage: %s [--uninstall] [--store-id <chrome-extension-id>]\n' "$0" >&2
                exit 1
                ;;
        esac
    done

    if [[ "$do_uninstall" -eq 1 ]]; then
        uninstall
        exit 0
    fi

    check_dependencies
    ensure_source_files
    install_hyprland_files
    install_native_messaging_hosts
    wire_hyprland_conf
    reload_hyprland
    print_extension_instructions
}

main "$@"
