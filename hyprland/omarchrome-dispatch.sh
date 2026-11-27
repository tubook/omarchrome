#!/usr/bin/env bash
# Omarchrome - Hyprland window-aware dispatcher and wtype key forwarder.
# Routes keyboard shortcuts between Hyprland tiling actions and Chrome/Chromium
# Manifest V3 commands with zero-dependency window-title boundary crossing.

set -euo pipefail

readonly BROWSER_CLASS_REGEX='^(google-chrome|chromium|brave-browser|microsoft-edge)$'
readonly EDGE_LEFT_MARKER='[omarchrome:edge-left]'
readonly EDGE_RIGHT_MARKER='[omarchrome:edge-right]'
readonly EDGE_WAIT_SEC="${OMARCHROME_EDGE_WAIT:-0.03}"

usage() {
    cat <<'EOF' >&2
Usage: omarchrome-dispatch.sh <action>

Actions:
  smart-close      Close active browser tab (or window if last tab), or killactive outside browser
  tab-prev         Switch to previous tab; cross boundary to left Hyprland window at first tab
  tab-next         Switch to next tab; cross boundary to right Hyprland window at last tab
  toggle-palette   Toggle the Omarchrome Walker-style command palette inside browser
EOF
    exit 1
}

get_active_window_json() {
    hyprctl activewindow -j 2>/dev/null || printf '{}'
}

is_chromium_window() {
    local window_json="$1"
    jq -e --arg re "$BROWSER_CLASS_REGEX" \
        '(.class // "" | ascii_downcase) | test($re)' \
        <<<"$window_json" >/dev/null 2>&1
}

has_title_marker() {
    local window_json="$1"
    local marker="$2"
    jq -e --arg m "$marker" \
        '(.title // "") | contains($m)' \
        <<<"$window_json" >/dev/null 2>&1
}

send_chrome_command() {
    local key="$1"
    wtype -M ctrl -M alt -M shift -k "$key" -m shift -m alt -m ctrl
}

handle_smart_close() {
    local window_json="$1"
    if is_chromium_window "$window_json"; then
        send_chrome_command "w"
    else
        hyprctl dispatch killactive >/dev/null
    fi
}

handle_tab_switch() {
    local window_json="$1"
    local direction="$2"
    local key="$3"
    local marker="$4"

    if is_chromium_window "$window_json"; then
        send_chrome_command "$key"
        sleep "$EDGE_WAIT_SEC"

        local updated_json
        updated_json="$(get_active_window_json)"
        if has_title_marker "$updated_json" "$marker"; then
            hyprctl dispatch movefocus "$direction" >/dev/null
        fi
    else
        hyprctl dispatch movefocus "$direction" >/dev/null
    fi
}

handle_toggle_palette() {
    local window_json="$1"
    if is_chromium_window "$window_json"; then
        send_chrome_command "p"
    fi
}

main() {
    if [[ $# -ne 1 ]]; then
        usage
    fi

    local action="$1"
    local window_json
    window_json="$(get_active_window_json)"

    case "$action" in
        smart-close)
            handle_smart_close "$window_json"
            ;;
        tab-prev)
            handle_tab_switch "$window_json" "l" "h" "$EDGE_LEFT_MARKER"
            ;;
        tab-next)
            handle_tab_switch "$window_json" "r" "l" "$EDGE_RIGHT_MARKER"
            ;;
        toggle-palette)
            handle_toggle_palette "$window_json"
            ;;
        *)
            usage
            ;;
    esac
}

main "$@"
