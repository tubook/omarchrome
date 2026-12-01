#!/usr/bin/env bash
# Omarchrome - Hyprland window-aware dispatcher via Native Messaging UNIX socket.
# Sends JSON action requests to omarchrome-host.py over $XDG_RUNTIME_DIR/omarchrome.sock
# with automatic safe fallback to native Hyprland actions when the extension is offline
# or declines an action (e.g. pop-or-pip on a page without video).

set -euo pipefail

readonly BROWSER_CLASS_REGEX='^(google-chrome|chromium|brave-browser|microsoft-edge)$'
readonly HYPR_LUA="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/hyprland.lua"
readonly SOCK_PATH="${OMARCHROME_SOCKET:-${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock}"
readonly SOCK_TIMEOUT="${OMARCHROME_SOCK_TIMEOUT:-0.15}"

usage() {
    cat <<'EOF' >&2
Usage: omarchrome-dispatch.sh <action>

Actions:
  smart-close                Close active browser tab (or window if last tab), or close window outside browser
  nav-left|right|up|down     Adaptive 4-way tab navigation & window boundary crossing
  swap-left|right|up|down    Adaptive 4-way tab reordering or window swap
  tab-prev|tab-next          Switch to previous/next tab with boundary crossing
  pop-or-pip                 Toggle video PiP in browser, or fall back to Omarchy window pop
  group-toggle               Toggle/create Chrome tab group, or Hyprland window group
  group-ungroup-or-tearoff   Ungroup tab (or tear off to window), or move window out of group
  group-or-tab-1..5          Switch to tab group 1..5 (or Nth tab), or Hyprland group window 1..5
  history-back|forward       Browser history back/forward, or Hyprland group prev/next
  group-tab-prev|next        Cycle tabs inside current tab group, or Hyprland group prev/next
  toggle-palette             Toggle the Omarchrome Walker-style command palette inside browser
  toggle-cheatsheet          Toggle the Omarchrome shortcuts cheatsheet overlay inside browser
  tab-new|tab-reopen|tab-mru Open new tab, reopen closed tab, or switch to MRU tab
  tab-reload                 Reload active tab inside browser
  tab-toggle-mute|pin        Toggle mute or pin on active tab
  tab-duplicate              Duplicate active tab
  tab-tear-or-merge          Tear off active tab to new window or merge single-tab window
  tab-send-other-window      Move active tab to the Chrome window on the other monitor
  stash-active-tab           Save active tab to Reading Stash and close it
  group-auto-organize        Auto-group unpinned tabs by semantic type & custom rules
  url-copy-clean             Copy cleaned URL of active tab inside browser
  media-toggle-pip           Toggle Picture-in-Picture on active tab inside browser
EOF
    exit 1
}

get_active_window_json() {
    hyprctl activewindow -j 2>/dev/null || printf '{}'
}

get_window_class() {
    local window_json="$1"
    jq -r '(.class // "" | ascii_downcase)' <<<"$window_json" 2>/dev/null || printf ''
}

is_chromium_class() {
    local win_class="$1"
    [[ "$win_class" =~ $BROWSER_CLASS_REGEX ]]
}

hypr_dispatch_lua_or_conf() {
    local lua_expr="$1"
    shift
    if [[ -f "$HYPR_LUA" ]]; then
        hyprctl dispatch "$lua_expr" >/dev/null
    else
        hyprctl dispatch "$@" >/dev/null
    fi
}

hypr_close_active() {
    hypr_dispatch_lua_or_conf 'hl.dsp.window.close()' killactive
}

hypr_move_focus() {
    local direction="$1"
    hypr_dispatch_lua_or_conf "hl.dsp.focus({ direction = \"$direction\" })" movefocus "$direction"
}

hypr_swap_window() {
    local direction="$1"
    hypr_dispatch_lua_or_conf "hl.dsp.window.swap({ direction = \"$direction\" })" swapwindow "$direction"
}

# Send an action request to the Native Messaging Host UNIX socket.
# On success (ok=true), prints any control directive (edge:<dir> / swap:<dir> / empty) and exits 0;
# on connection failure, timeout, or ok!=true, exits non-zero so the caller can fall back safely.
send_socket_action() {
    local action="$1"
    local browser_class="$2"
    [[ -S "$SOCK_PATH" ]] || return 1

    python3 - "$SOCK_PATH" "$action" "$browser_class" "$SOCK_TIMEOUT" <<'PY'
import json
import os
import socket
import sys
import time

sock_path = sys.argv[1]
action = sys.argv[2]
browser = sys.argv[3]
timeout = float(sys.argv[4])
req_id = f"{os.getpid()}-{int(time.time() * 1000)}"
payload = (
    json.dumps({"id": req_id, "action": action, "browser": browser}, separators=(",", ":")) + "\n"
).encode("utf-8")

s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(timeout)
try:
    s.connect(sock_path)
    s.sendall(payload)
    data = bytearray()
    while len(data) < 65536:
        chunk = s.recv(4096)
        if not chunk:
            break
        data.extend(chunk)
        if b"\n" in chunk:
            break
    if not data:
        sys.exit(1)
    line = bytes(data).split(b"\n", 1)[0].decode("utf-8")
    resp = json.loads(line)
    if not isinstance(resp, dict) or resp.get("ok") is not True:
        sys.exit(1)
    edge = resp.get("edge")
    swap = resp.get("swap")
    if edge in ("left", "right", "up", "down"):
        sys.stdout.write(f"edge:{edge}")
    elif swap in ("l", "r", "u", "d"):
        sys.stdout.write(f"swap:{swap}")
    sys.exit(0)
except Exception:
    sys.exit(1)
finally:
    try:
        s.close()
    except OSError:
        pass
PY
}

fallback_action() {
    local action="$1"
    case "$action" in
        smart-close)
            hypr_close_active
            ;;
        tab-prev|nav-left)
            hypr_move_focus "l"
            ;;
        tab-next|nav-right)
            hypr_move_focus "r"
            ;;
        nav-up)
            hypr_move_focus "u"
            ;;
        nav-down)
            hypr_move_focus "d"
            ;;
        swap-left)
            hypr_swap_window "l"
            ;;
        swap-right)
            hypr_swap_window "r"
            ;;
        swap-up)
            hypr_swap_window "u"
            ;;
        swap-down)
            hypr_swap_window "d"
            ;;
        pop-or-pip)
            if command -v omarchy-hyprland-window-pop >/dev/null 2>&1; then
                omarchy-hyprland-window-pop >/dev/null 2>&1 || true
            fi
            ;;
        group-toggle)
            hypr_dispatch_lua_or_conf 'hl.dsp.group.toggle()' togglegroup
            ;;
        group-ungroup-or-tearoff)
            hypr_dispatch_lua_or_conf 'hl.dsp.window.move({ out_of_group = true })' moveoutofgroup
            ;;
        group-or-tab-[1-5])
            local idx="${action#group-or-tab-}"
            hypr_dispatch_lua_or_conf "hl.dsp.group.active({ index = $idx })" changegroupactive "$idx"
            ;;
        history-back|group-tab-prev)
            hypr_dispatch_lua_or_conf 'hl.dsp.group.prev()' changegroupactive b
            ;;
        history-forward|group-tab-next)
            hypr_dispatch_lua_or_conf 'hl.dsp.group.next()' changegroupactive f
            ;;
        *)
            # Browser-only actions exit quietly when the extension is offline to avoid hanging or errors
            ;;
    esac
}

main() {
    if [[ $# -ne 1 ]]; then
        usage
    fi

    local action="$1"
    case "$action" in
        smart-close|nav-left|nav-right|nav-up|nav-down|swap-left|swap-right|swap-up|swap-down|tab-prev|tab-next|pop-or-pip|group-toggle|group-ungroup-or-tearoff|group-or-tab-[1-5]|history-back|history-forward|group-tab-prev|group-tab-next|toggle-palette|toggle-cheatsheet|tab-new|tab-reopen|tab-mru|tab-reload|tab-toggle-mute|tab-duplicate|tab-toggle-pin|tab-tear-or-merge|tab-send-other-window|stash-active-tab|group-auto-organize|url-copy-clean|media-toggle-pip)
            ;;
        *)
            usage
            ;;
    esac

    local window_json win_class
    window_json="$(get_active_window_json)"
    win_class="$(get_window_class "$window_json")"

    if ! is_chromium_class "$win_class"; then
        fallback_action "$action"
        return 0
    fi

    local directive=""
    if directive="$(send_socket_action "$action" "$win_class")"; then
        case "$directive" in
            edge:left)  hypr_move_focus "l" ;;
            edge:right) hypr_move_focus "r" ;;
            edge:up)    hypr_move_focus "u" ;;
            edge:down)  hypr_move_focus "d" ;;
            swap:l)     hypr_swap_window "l" ;;
            swap:r)     hypr_swap_window "r" ;;
            swap:u)     hypr_swap_window "u" ;;
            swap:d)     hypr_swap_window "d" ;;
        esac
    else
        fallback_action "$action"
    fi
}

main "$@"
