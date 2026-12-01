#!/usr/bin/env bash
# Omarchrome CLI - Terminal and Walker/fzf bridge to Chrome/Chromium via Native Messaging UNIX socket.

set -euo pipefail

readonly SOCK_PATH="${OMARCHROME_SOCKET:-${XDG_RUNTIME_DIR:-/tmp}/omarchrome.sock}"
readonly SOCK_TIMEOUT="${OMARCHROME_CLI_TIMEOUT:-1.0}"
readonly HYPR_LUA="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/hyprland.lua"
readonly BROWSER_CLASS_REGEX='^(google-chrome|chromium|brave-browser|microsoft-edge)$'

usage() {
    cat <<'EOF' >&2
Usage: omarchrome-cli <command> [args...]

Commands:
  list-tabs [--json]   List all open browser tabs (TSV by default, or raw JSON)
  focus-tab <tabId>    Activate the given tab ID and focus the browser window
  open <url>           Open a URL in a new active tab
  action <actionId>    Trigger any Omarchrome extension action
  search               Interactive tab picker via fzf or walker --dmenu
  sync-rules [flags]   Analyze bookmarks & history to update tab-groups.json
  learn-rules [flags]  Learn & update tab-groups.json from manual tab-grouping history
EOF
    exit 1
}

send_request() {
    local action="$1"
    local args_json="${2-}"
    if [[ -z "$args_json" ]]; then
        args_json='{}'
    fi

    if [[ ! -S "$SOCK_PATH" ]]; then
        printf 'omarchrome-cli: socket not found at %s (is Chrome running with the Omarchrome extension?)\n' "$SOCK_PATH" >&2
        return 1
    fi

    python3 - "$SOCK_PATH" "$action" "$args_json" "$SOCK_TIMEOUT" <<'PY'
import json
import os
import socket
import sys
import time

sock_path = sys.argv[1]
action = sys.argv[2]
args_raw = sys.argv[3]
timeout = float(sys.argv[4])

args = json.loads(args_raw) if args_raw else {}
req_id = f"cli-{os.getpid()}-{int(time.time() * 1000)}"
payload = (
    json.dumps({"id": req_id, "action": action, "args": args}, separators=(",", ":")) + "\n"
).encode("utf-8")

s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(timeout)
try:
    s.connect(sock_path)
    s.sendall(payload)
    chunks = []
    while True:
        chunk = s.recv(65536)
        if not chunk:
            break
        chunks.append(chunk)
        if b"\n" in chunk:
            break
    raw = b"".join(chunks)
    if not raw:
        sys.stderr.write("omarchrome-cli: empty response from native host\n")
        sys.exit(1)
    line = raw.split(b"\n", 1)[0].decode("utf-8")
    resp = json.loads(line)
    if not isinstance(resp, dict) or resp.get("ok") is not True:
        msg = resp.get("message", "request failed") if isinstance(resp, dict) else "invalid response"
        sys.stderr.write(f"omarchrome-cli: {msg}\n")
        sys.exit(1)
    sys.stdout.write(line + "\n")
except Exception as exc:
    sys.stderr.write(f"omarchrome-cli: {exc}\n")
    sys.exit(1)
finally:
    try:
        s.close()
    except OSError:
        pass
PY
}

focus_browser_window() {
    command -v hyprctl >/dev/null 2>&1 || return 0
    command -v jq >/dev/null 2>&1 || return 0

    local addr=""
    addr="$(hyprctl clients -j 2>/dev/null \
        | jq -r --arg re "$BROWSER_CLASS_REGEX" \
            '[.[] | select((.class // "" | ascii_downcase) | test($re))] | .[0].address // empty' \
        2>/dev/null || true)"

    if [[ -n "$addr" ]]; then
        if [[ -f "$HYPR_LUA" ]]; then
            hyprctl dispatch "hl.dsp.focus({ window = \"address:$addr\" })" >/dev/null 2>&1 || true
        else
            hyprctl dispatch focuswindow "address:$addr" >/dev/null 2>&1 || true
        fi
    fi
}

cmd_list_tabs() {
    local as_json=0
    if [[ "${1:-}" == "--json" ]]; then
        as_json=1
    elif [[ -n "${1:-}" ]]; then
        usage
    fi

    local resp
    resp="$(send_request "list-tabs")"

    if [[ "$as_json" -eq 1 ]]; then
        printf '%s\n' "$resp"
        return 0
    fi

    python3 -c '
import json, sys
data = json.loads(sys.stdin.read())
for tab in data.get("tabs") or []:
    tab_id = tab.get("id", "")
    title = str(tab.get("title") or "").replace("\t", " ").replace("\n", " ")
    url = str(tab.get("url") or "").replace("\t", " ").replace("\n", " ")
    print(f"{tab_id}\t{title}\t{url}")
' <<<"$resp"
}

cmd_focus_tab() {
    local tab_id="${1:-}"
    if [[ ! "$tab_id" =~ ^[0-9]+$ ]]; then
        printf 'omarchrome-cli: focus-tab requires a numeric tab ID\n' >&2
        exit 1
    fi

    send_request "focus-tab" "{\"tabId\":$tab_id}" >/dev/null
    focus_browser_window
}

cmd_open() {
    local url="${1:-}"
    if [[ -z "$url" ]]; then
        usage
    fi

    local args_json
    args_json="$(python3 -c 'import json, sys; print(json.dumps({"url": sys.argv[1]}))' "$url")"
    send_request "open-url" "$args_json" >/dev/null
}

cmd_action() {
    local action_id="${1:-}"
    if [[ -z "$action_id" ]]; then
        usage
    fi

    send_request "$action_id"
}

cmd_search() {
    local tabs_tsv selected tab_id
    tabs_tsv="$(cmd_list_tabs)"
    if [[ -z "$tabs_tsv" ]]; then
        return 0
    fi

    if command -v fzf >/dev/null 2>&1; then
        selected="$(printf '%s\n' "$tabs_tsv" | fzf --delimiter=$'\t' --with-nth=2,3 --prompt='Omarchrome > ' || true)"
    elif command -v walker >/dev/null 2>&1; then
        selected="$(printf '%s\n' "$tabs_tsv" | walker --dmenu || true)"
    else
        printf 'omarchrome-cli: neither fzf nor walker is installed for interactive search\n' >&2
        exit 1
    fi

    if [[ -n "$selected" ]]; then
        tab_id="${selected%%$'\t'*}"
        cmd_focus_tab "$tab_id"
    fi
}

cmd_sync_rules() {
    local script_dir classifier
    script_dir="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
    classifier="$script_dir/omarchrome-classify.py"
    if [[ ! -f "$classifier" ]]; then
        classifier="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/omarchrome/omarchrome-classify.py"
    fi
    if [[ ! -f "$classifier" ]]; then
        printf 'omarchrome-cli: classifier script not found (%s)\n' "$classifier" >&2
        exit 1
    fi
    exec python3 "$classifier" "$@"
}

main() {
    local cmd="${1:-}"
    if [[ -z "$cmd" ]]; then
        usage
    fi
    shift

    case "$cmd" in
        list-tabs)
            cmd_list_tabs "$@"
            ;;
        focus-tab)
            cmd_focus_tab "$@"
            ;;
        open)
            cmd_open "$@"
            ;;
        action)
            cmd_action "$@"
            ;;
        search)
            cmd_search "$@"
            ;;
        sync-rules|learn-rules)
            cmd_sync_rules "$@"
            ;;
        -h|--help)
            usage
            ;;
        *)
            usage
            ;;
    esac
}

main "$@"
