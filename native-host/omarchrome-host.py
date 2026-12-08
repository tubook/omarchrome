#!/usr/bin/env python3
"""Omarchrome Native Messaging Host.

Bridges local UNIX domain socket requests from omarchrome-dispatch.sh and
omarchrome-cli.sh to the Chrome/Chromium Manifest V3 extension over Native
Messaging stdio framing.
Supports adaptive horizontal/vertical tab navigation by inspecting Chrome's
Preferences (`vertical_tabs.enabled`) or manual override state file, and
Omarchy theme synchronization from `colors.toml`.
Pure Python 3 standard library, zero external dependencies.
"""

import base64
import json
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid

try:
    import tomllib
except ImportError:  # pragma: no cover - Python < 3.11 fallback
    tomllib = None

MAX_MESSAGE_BYTES = 10 * 1024 * 1024
MAX_SOCKET_LINE_BYTES = 2 * 1024 * 1024
REQUEST_TIMEOUT_SEC = float(os.environ.get("OMARCHROME_HOST_TIMEOUT", "0.3"))

BROWSER_PREFS_RELPATHS = {
    "google-chrome": os.path.join("google-chrome", "Default", "Preferences"),
    "chromium": os.path.join("chromium", "Default", "Preferences"),
    "brave-browser": os.path.join("BraveSoftware", "Brave-Browser", "Default", "Preferences"),
    "microsoft-edge": os.path.join("microsoft-edge", "Default", "Preferences"),
}

FALLBACK_BROWSER_ORDER = ("google-chrome", "chromium")
VALID_ORIENTATION_MODES = ("auto", "horizontal", "vertical")
VALID_TAB_GROUP_COLORS = ("grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange")
TOML_KV_RE = re.compile(r'^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"\s*(?:#.*)?$')
EXT_ID_RE = re.compile(r"^[a-p]{32}$")
MAX_EXT_ICON_BYTES = 256 * 1024
EXT_ICON_MIME_BY_SUFFIX = {
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
}
BROWSER_CONFIG_RELDIRS = (
    "google-chrome",
    "google-chrome-beta",
    "google-chrome-unstable",
    "chromium",
    os.path.join("BraveSoftware", "Brave-Browser"),
    "vivaldi",
    "microsoft-edge",
    "thorium",
)


def _version_sort_key(name: str) -> tuple:
    parts = re.split(r"[^0-9]+", name)
    nums = tuple(int(p) for p in parts if p)
    return (nums, name)


def _discover_browser_profiles(config_home: str | None = None) -> list[str]:
    base = config_home or os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    profiles: list[str] = []
    for rel in BROWSER_CONFIG_RELDIRS:
        root = os.path.join(base, rel)
        if not os.path.isdir(root):
            continue
        default_dir = os.path.join(root, "Default")
        if os.path.isdir(default_dir):
            profiles.append(default_dir)
        try:
            entries = sorted(os.listdir(root))
        except OSError:
            entries = []
        for entry in entries:
            if entry.startswith("Profile "):
                full = os.path.join(root, entry)
                if os.path.isdir(full):
                    profiles.append(full)
    return profiles


def _pick_manifest_icon_relpath(manifest: dict) -> str:
    candidates: list[tuple[int, str]] = []
    icon_sources = [manifest.get("icons")]
    for action_key in ("action", "browser_action", "page_action"):
        action_obj = manifest.get(action_key)
        if isinstance(action_obj, dict):
            icon_sources.append(action_obj.get("default_icon"))

    for src in icon_sources:
        if isinstance(src, str) and src.strip():
            candidates.append((32, src.strip()))
            break
        if isinstance(src, dict):
            for size_key, relpath in src.items():
                if not isinstance(relpath, str) or not relpath.strip():
                    continue
                try:
                    size_num = int(str(size_key).strip())
                except ValueError:
                    size_num = 0
                candidates.append((size_num, relpath.strip()))
            if candidates:
                break

    if not candidates:
        return ""
    candidates.sort(key=lambda item: item[0])
    for size_num, relpath in candidates:
        if size_num >= 32:
            return relpath
    return candidates[-1][1]


def _read_extension_icon_from_dir(ext_dir: str) -> str:
    manifest_path = os.path.join(ext_dir, "manifest.json")
    if not os.path.isfile(manifest_path):
        return ""
    try:
        with open(manifest_path, "r", encoding="utf-8") as fh:
            manifest = json.load(fh)
    except (OSError, ValueError, TypeError):
        return ""
    if not isinstance(manifest, dict):
        return ""

    relpath = _pick_manifest_icon_relpath(manifest).lstrip("/\\")
    if not relpath:
        return ""

    root_real = os.path.realpath(ext_dir)
    icon_real = os.path.realpath(os.path.join(root_real, relpath))
    if not (icon_real == root_real or icon_real.startswith(root_real + os.sep)):
        return ""
    if not os.path.isfile(icon_real):
        return ""

    suffix = os.path.splitext(icon_real)[1].lower()
    mime = EXT_ICON_MIME_BY_SUFFIX.get(suffix)
    if not mime:
        return ""

    try:
        if os.path.getsize(icon_real) > MAX_EXT_ICON_BYTES:
            return ""
        with open(icon_real, "rb") as fh:
            raw = fh.read(MAX_EXT_ICON_BYTES + 1)
    except OSError:
        return ""
    if not raw or len(raw) > MAX_EXT_ICON_BYTES:
        return ""

    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:{mime};base64,{b64}"


def resolve_extension_icons(ext_ids: list[str], config_home: str | None = None) -> dict[str, str]:
    valid_ids: list[str] = []
    seen: set[str] = set()
    for raw_id in ext_ids or []:
        ext_id = str(raw_id or "").strip()
        if ext_id and ext_id not in seen and EXT_ID_RE.match(ext_id):
            seen.add(ext_id)
            valid_ids.append(ext_id)
    if not valid_ids:
        return {}

    profiles = _discover_browser_profiles(config_home)
    if not profiles:
        return {}

    resolved: dict[str, str] = {}
    remaining = set(valid_ids)

    # 1. Check standard packed extension directories (<profile>/Extensions/<id>/<version>/)
    for profile_dir in profiles:
        if not remaining:
            break
        ext_root = os.path.join(profile_dir, "Extensions")
        if not os.path.isdir(ext_root):
            continue
        for ext_id in list(remaining):
            id_dir = os.path.join(ext_root, ext_id)
            if not os.path.isdir(id_dir):
                continue
            try:
                versions = [
                    d for d in os.listdir(id_dir)
                    if os.path.isdir(os.path.join(id_dir, d))
                ]
            except OSError:
                continue
            versions.sort(key=_version_sort_key, reverse=True)
            for ver in versions:
                data_url = _read_extension_icon_from_dir(os.path.join(id_dir, ver))
                if data_url:
                    resolved[ext_id] = data_url
                    remaining.discard(ext_id)
                    break

    # 2. Fallback for unpacked / developer extensions recorded in Preferences
    if remaining:
        for profile_dir in profiles:
            if not remaining:
                break
            prefs_path = os.path.join(profile_dir, "Preferences")
            if not os.path.isfile(prefs_path):
                continue
            try:
                with open(prefs_path, "r", encoding="utf-8") as fh:
                    prefs = json.load(fh)
            except (OSError, ValueError, TypeError):
                continue
            settings = (
                prefs.get("extensions", {}).get("settings", {})
                if isinstance(prefs, dict)
                else {}
            )
            if not isinstance(settings, dict):
                continue
            for ext_id in list(remaining):
                entry = settings.get(ext_id)
                if not isinstance(entry, dict):
                    continue
                ext_path = entry.get("path")
                if not isinstance(ext_path, str) or not ext_path:
                    continue
                if not os.path.isabs(ext_path):
                    ext_path = os.path.join(profile_dir, "Extensions", ext_path)
                if os.path.isdir(ext_path):
                    data_url = _read_extension_icon_from_dir(ext_path)
                    if data_url:
                        resolved[ext_id] = data_url
                        remaining.discard(ext_id)

    return resolved


def get_socket_path() -> str:
    override = os.environ.get("OMARCHROME_SOCKET")
    if override:
        return override
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR") or "/tmp"
    return os.path.join(runtime_dir, "omarchrome.sock")


def get_config_home() -> str:
    return os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")


def get_state_home() -> str:
    return os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state")


def get_state_file_path() -> str:
    return os.path.join(get_state_home(), "omarchrome", "tab-orientation")


def get_tab_group_rules_path() -> str:
    return os.path.join(get_config_home(), "hypr", "omarchrome", "tab-groups.json")


def get_snapshots_dir() -> str:
    return os.path.join(get_state_home(), "omarchrome", "snapshots")


def get_group_events_path() -> str:
    return os.path.join(get_state_home(), "omarchrome", "group-events.jsonl")


MAX_GROUP_EVENTS = 2000
SAFE_SNAPSHOT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")


def find_classifier_script() -> str | None:
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = (
        os.path.join(here, "omarchrome-classify.py"),
        os.path.join(get_config_home(), "hypr", "omarchrome", "omarchrome-classify.py"),
        os.path.abspath(os.path.join(here, "..", "cli", "omarchrome-classify.py")),
    )
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def get_omarchy_theme_candidates() -> tuple[str, str]:
    return (
        os.path.join(get_state_home(), "omarchy", "current", "theme", "colors.toml"),
        os.path.join(get_config_home(), "omarchy", "current", "theme", "colors.toml"),
    )


def parse_simple_toml(text: str) -> dict[str, str]:
    parsed: dict[str, str] = {}
    for line in text.splitlines():
        match = TOML_KV_RE.match(line)
        if match:
            parsed[match.group(1)] = match.group(2)
    return parsed


def read_exact(stream, num_bytes: int) -> bytes | None:
    chunks = []
    remaining = num_bytes
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_native_message(stream) -> dict | None:
    raw_length = read_exact(stream, 4)
    if raw_length is None:
        return None
    (msg_length,) = struct.unpack("<I", raw_length)
    if msg_length == 0 or msg_length > MAX_MESSAGE_BYTES:
        return None
    payload = read_exact(stream, msg_length)
    if payload is None:
        return None
    return json.loads(payload.decode("utf-8"))


class OmarchromeNativeHost:
    def __init__(self, sock_path: str) -> None:
        self.sock_path = sock_path
        self.stdout_lock = threading.Lock()
        self.pending_lock = threading.Lock()
        self.pending: dict[str, tuple[threading.Event, list[dict]]] = {}
        self.prefs_cache_lock = threading.Lock()
        self.prefs_cache: dict[str, tuple[int, int, str]] = {}
        self.theme_cache_lock = threading.Lock()
        self.theme_cache: dict[str, tuple[int, int, int, int, dict]] = {}
        self.rules_cache_lock = threading.Lock()
        self.rules_cache: dict[str, tuple[int, int, list[dict]]] = {}
        self.stop_event = threading.Event()
        self.server_sock: socket.socket | None = None

    def _find_prefs_path(self, browser_class: str) -> str | None:
        config_home = get_config_home()
        normalized = (browser_class or "").strip().lower()

        if normalized in BROWSER_PREFS_RELPATHS:
            candidate = os.path.join(config_home, BROWSER_PREFS_RELPATHS[normalized])
            if os.path.isfile(candidate):
                return candidate

        for fallback_browser in FALLBACK_BROWSER_ORDER:
            candidate = os.path.join(config_home, BROWSER_PREFS_RELPATHS[fallback_browser])
            if os.path.isfile(candidate):
                return candidate

        return None

    def _read_override_mode(self) -> str:
        state_path = get_state_file_path()
        try:
            with open(state_path, "r", encoding="utf-8") as fh:
                override = fh.read().strip().lower()
            if override in VALID_ORIENTATION_MODES:
                return override
        except OSError:
            pass
        return "auto"

    def resolve_tab_orientation(self, browser_class: str = "") -> str:
        # Check manual override state file first (horizontal / vertical).
        override = self._read_override_mode()
        if override in ("horizontal", "vertical"):
            return override

        # Auto mode: inspect browser Default/Preferences vertical_tabs.enabled, cached by (mtime_ns, size).
        prefs_path = self._find_prefs_path(browser_class)
        if not prefs_path:
            return "horizontal"

        try:
            st = os.stat(prefs_path)
        except OSError:
            return "horizontal"

        with self.prefs_cache_lock:
            cached = self.prefs_cache.get(prefs_path)
            if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                return cached[2]

        orientation = "horizontal"
        try:
            with open(prefs_path, "r", encoding="utf-8") as fh:
                prefs = json.load(fh)
            if isinstance(prefs, dict):
                vt = prefs.get("vertical_tabs")
                if isinstance(vt, dict) and vt.get("enabled") is True:
                    orientation = "vertical"
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            orientation = "horizontal"

        with self.prefs_cache_lock:
            self.prefs_cache[prefs_path] = (st.st_mtime_ns, st.st_size, orientation)

        return orientation

    def resolve_omarchy_theme(self) -> dict | None:
        colors_path = None
        for candidate in get_omarchy_theme_candidates():
            if os.path.isfile(candidate):
                colors_path = candidate
                break

        if not colors_path:
            return None

        try:
            st = os.stat(colors_path)
        except OSError:
            return None

        theme_dir = os.path.dirname(colors_path)
        name_candidates = (
            os.path.join(os.path.dirname(theme_dir), "theme.name"),
            os.path.join(theme_dir, "theme.name"),
        )
        theme_name_path = ""
        name_mtime = 0
        name_size = 0
        for candidate_name in name_candidates:
            try:
                name_st = os.stat(candidate_name)
                theme_name_path = candidate_name
                name_mtime = name_st.st_mtime_ns
                name_size = name_st.st_size
                break
            except OSError:
                continue

        with self.theme_cache_lock:
            cached = self.theme_cache.get(colors_path)
            if (
                cached is not None
                and cached[0] == st.st_mtime_ns
                and cached[1] == st.st_size
                and cached[2] == name_mtime
                and cached[3] == name_size
            ):
                return dict(cached[4])

        try:
            with open(colors_path, "r", encoding="utf-8") as fh:
                raw_text = fh.read()
        except (OSError, UnicodeDecodeError):
            return None

        if tomllib is not None:
            try:
                data = tomllib.loads(raw_text)
            except Exception:
                data = parse_simple_toml(raw_text)
        else:
            data = parse_simple_toml(raw_text)

        if not isinstance(data, dict):
            return None

        theme_name = ""
        if theme_name_path:
            try:
                with open(theme_name_path, "r", encoding="utf-8") as fh:
                    theme_name = fh.read().strip()
            except OSError:
                pass

        raw_mode = str(data.get("mode") or "").strip().lower()
        mode = "light" if raw_mode == "light" else "dark"

        theme = {
            "name": theme_name,
            "mode": mode,
            "bg": str(data.get("background") or ""),
            "bgDark": str(data.get("dark_background") or ""),
            "bgLight": str(data.get("lighter_background") or ""),
            "fg": str(data.get("foreground") or ""),
            "fgMuted": str(data.get("dark_foreground") or ""),
            "fgBright": str(data.get("bright_foreground") or ""),
            "accent": str(data.get("accent") or ""),
            "selection": str(data.get("selection") or ""),
            "border": str(data.get("muted") or ""),
        }

        with self.theme_cache_lock:
            self.theme_cache[colors_path] = (
                st.st_mtime_ns,
                st.st_size,
                name_mtime,
                name_size,
                dict(theme),
            )

        return theme

    def _handle_set_tab_orientation(self, msg: dict) -> None:
        mode = str(msg.get("mode") or "").strip().lower()
        req_id = msg.get("id")

        if mode not in VALID_ORIENTATION_MODES:
            resp: dict = {
                "ok": False,
                "message": f"invalid tab orientation mode: {mode}",
            }
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        state_path = get_state_file_path()
        try:
            os.makedirs(os.path.dirname(state_path), exist_ok=True)
            with open(state_path, "w", encoding="utf-8") as fh:
                fh.write(mode + "\n")
            effective = self.resolve_tab_orientation("")
            resp = {
                "ok": True,
                "mode": mode,
                "effective": effective,
            }
        except OSError as exc:
            resp = {
                "ok": False,
                "message": f"failed to write tab orientation: {exc}",
            }

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_get_tab_orientation(self, msg: dict) -> None:
        resp: dict = {
            "ok": True,
            "mode": self._read_override_mode(),
            "effective": self.resolve_tab_orientation(""),
        }
        req_id = msg.get("id")
        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def resolve_tab_group_rules(self) -> list[dict]:
        rules_path = get_tab_group_rules_path()
        try:
            st = os.stat(rules_path)
        except OSError:
            return []

        with self.rules_cache_lock:
            cached = self.rules_cache.get(rules_path)
            if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                return [dict(item) for item in cached[2]]

        rules: list[dict] = []
        try:
            with open(rules_path, "r", encoding="utf-8") as fh:
                raw = json.load(fh)
            entries = raw.get("rules", []) if isinstance(raw, dict) else raw
            if isinstance(entries, list):
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    name = str(entry.get("name") or "").strip()
                    raw_patterns = entry.get("patterns")
                    if not name or not isinstance(raw_patterns, list):
                        continue
                    patterns = [
                        str(p).strip().lower()
                        for p in raw_patterns
                        if isinstance(p, str) and p.strip()
                    ]
                    if not patterns:
                        continue
                    raw_color = str(entry.get("color") or "grey").strip().lower()
                    color = raw_color if raw_color in VALID_TAB_GROUP_COLORS else "grey"
                    rules.append({"name": name, "color": color, "patterns": patterns})
        except (OSError, ValueError, TypeError):
            rules = []

        with self.rules_cache_lock:
            self.rules_cache[rules_path] = (st.st_mtime_ns, st.st_size, [dict(item) for item in rules])

        return rules

    def _handle_get_theme(self, msg: dict) -> None:
        resp: dict = {
            "ok": True,
            "theme": self.resolve_omarchy_theme(),
        }
        req_id = msg.get("id")
        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_get_tab_group_rules(self, msg: dict) -> None:
        resp: dict = {
            "ok": True,
            "rules": self.resolve_tab_group_rules(),
        }
        req_id = msg.get("id")
        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_sync_tab_group_rules(self, msg: dict) -> None:
        req_id = msg.get("id")
        classifier = find_classifier_script()
        if not classifier:
            resp: dict = {
                "ok": False,
                "message": "omarchrome-classify.py not found",
            }
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        cmd = [sys.executable, classifier, "--json"]
        ai_provider = str(msg.get("ai") or "none").strip().lower()
        if ai_provider in ("ollama", "gemini", "openai"):
            cmd.extend(["--ai", ai_provider])

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            if proc.returncode != 0:
                err_msg = (proc.stderr or proc.stdout or "classifier failed").strip()
                resp = {"ok": False, "message": err_msg}
            else:
                summary = json.loads(proc.stdout or "{}")
                rules = self.resolve_tab_group_rules()
                resp = {
                    "ok": True,
                    "domainsAnalyzed": int(summary.get("domainsAnalyzed") or 0),
                    "rulesCount": len(rules),
                    "rules": rules,
                }
        except Exception as exc:
            resp = {"ok": False, "message": f"failed to sync rules: {exc}"}

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_assign_tab_group_rule(self, msg: dict) -> None:
        req_id = msg.get("id")
        domain = str(msg.get("domain") or "").strip().lower()
        category = str(msg.get("category") or "").strip()
        raw_color = str(msg.get("color") or "").strip().lower()

        if not domain or not category:
            resp: dict = {"ok": False, "message": "domain and category are required"}
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        if domain.startswith("www."):
            domain = domain[4:]

        rules_path = get_tab_group_rules_path()
        try:
            existing_rules: list[dict] = []
            if os.path.isfile(rules_path):
                with open(rules_path, "r", encoding="utf-8") as fh:
                    raw = json.load(fh)
                entries = raw.get("rules", []) if isinstance(raw, dict) else raw
                if isinstance(entries, list):
                    existing_rules = [dict(e) for e in entries if isinstance(e, dict)]

            cleaned_rules: list[dict] = []
            target_rule: dict | None = None
            for entry in existing_rules:
                name = str(entry.get("name") or "").strip()
                pats = [
                    str(p).strip().lower()
                    for p in (entry.get("patterns") or [])
                    if isinstance(p, str) and p.strip()
                ]
                if name.lower() == category.lower():
                    if domain not in pats:
                        pats.append(domain)
                    entry["name"] = name or category
                    entry["patterns"] = pats
                    entry["locked"] = True
                    if raw_color in VALID_TAB_GROUP_COLORS:
                        entry["color"] = raw_color
                    elif str(entry.get("color") or "").lower() not in VALID_TAB_GROUP_COLORS:
                        entry["color"] = "blue"
                    target_rule = entry
                    cleaned_rules.append(entry)
                else:
                    filtered = [p for p in pats if p != domain]
                    if filtered:
                        entry["patterns"] = filtered
                        cleaned_rules.append(entry)

            if target_rule is None:
                color = raw_color if raw_color in VALID_TAB_GROUP_COLORS else "blue"
                target_rule = {
                    "name": category,
                    "color": color,
                    "patterns": [domain],
                    "locked": True,
                }
                cleaned_rules.insert(0, target_rule)

            os.makedirs(os.path.dirname(rules_path), exist_ok=True)
            payload = {
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "rules": cleaned_rules,
            }
            tmp_fd, tmp_path = tempfile.mkstemp(
                prefix=".tab-groups.",
                suffix=".tmp",
                dir=os.path.dirname(rules_path),
            )
            try:
                with os.fdopen(tmp_fd, "w", encoding="utf-8") as fh:
                    json.dump(payload, fh, indent=2, ensure_ascii=False)
                    fh.write("\n")
                os.replace(tmp_path, rules_path)
            except Exception:
                if os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                raise

            rules = self.resolve_tab_group_rules()
            resp = {
                "ok": True,
                "domain": domain,
                "category": target_rule["name"],
                "color": target_rule["color"],
                "rules": rules,
            }
        except Exception as exc:
            resp = {"ok": False, "message": f"failed to assign rule: {exc}"}

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_save_snapshot(self, msg: dict) -> None:
        req_id = msg.get("id")
        snapshot = msg.get("snapshot")
        max_snapshots = max(5, min(100, int(msg.get("maxSnapshots") or 10)))
        max_age_sec = max(3600, int(msg.get("maxAgeSeconds") or (7 * 24 * 3600)))

        if not isinstance(snapshot, dict) or not snapshot.get("id"):
            resp: dict = {"ok": False, "message": "invalid snapshot payload"}
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        snap_id = str(snapshot["id"]).strip()
        if not SAFE_SNAPSHOT_ID_RE.match(snap_id):
            resp = {"ok": False, "message": "invalid snapshot id"}
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        snap_dir = get_snapshots_dir()
        try:
            os.makedirs(snap_dir, exist_ok=True)
            filename = f"snapshot-{snap_id}.json"
            dest_path = os.path.join(snap_dir, filename)
            tmp_fd, tmp_path = tempfile.mkstemp(prefix=".snap.", suffix=".tmp", dir=snap_dir)
            try:
                with os.fdopen(tmp_fd, "w", encoding="utf-8") as fh:
                    json.dump(snapshot, fh, indent=2, ensure_ascii=False)
                    fh.write("\n")
                os.chmod(tmp_path, 0o600)
                os.replace(tmp_path, dest_path)
            except Exception:
                if os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                raise

            # Prune snapshots older than max_age_sec (default 7 days) and beyond ring buffer limit
            cutoff_ts = time.time() - max_age_sec
            raw_entries = [
                f for f in os.listdir(snap_dir)
                if f.startswith("snapshot-") and f.endswith(".json")
            ]
            fresh_entries: list[str] = []
            for name in raw_entries:
                full = os.path.join(snap_dir, name)
                try:
                    if os.path.getmtime(full) < cutoff_ts:
                        os.unlink(full)
                        continue
                except OSError:
                    continue
                fresh_entries.append(name)

            entries = sorted(
                fresh_entries,
                key=lambda name: os.path.getmtime(os.path.join(snap_dir, name)),
                reverse=True,
            )
            for old_name in entries[max_snapshots:]:
                try:
                    os.unlink(os.path.join(snap_dir, old_name))
                except OSError:
                    pass

            resp = {"ok": True, "id": snap_id, "count": min(len(entries), max_snapshots)}
        except Exception as exc:
            resp = {"ok": False, "message": f"failed to save snapshot: {exc}"}

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_list_snapshots(self, msg: dict) -> None:
        req_id = msg.get("id")
        snap_dir = get_snapshots_dir()
        max_snapshots = max(5, min(100, int(msg.get("maxSnapshots") or 10)))
        max_age_sec = max(3600, int(msg.get("maxAgeSeconds") or (7 * 24 * 3600)))
        cutoff_ts = time.time() - max_age_sec
        snapshots: list[dict] = []
        if os.path.isdir(snap_dir):
            names = sorted(
                (
                    f for f in os.listdir(snap_dir)
                    if f.startswith("snapshot-") and f.endswith(".json")
                ),
                key=lambda name: os.path.getmtime(os.path.join(snap_dir, name)),
                reverse=True,
            )
            for name in names:
                full_path = os.path.join(snap_dir, name)
                try:
                    if os.path.getmtime(full_path) < cutoff_ts:
                        os.unlink(full_path)
                        continue
                    if len(snapshots) >= max_snapshots:
                        continue
                    with open(full_path, "r", encoding="utf-8") as fh:
                        data = json.load(fh)
                    if not isinstance(data, dict) or not data.get("id"):
                        continue
                    snapshots.append({
                        "id": str(data["id"]),
                        "createdAt": data.get("createdAt", 0),
                        "windowCount": int(data.get("windowCount") or len(data.get("windows") or [])),
                        "tabCount": int(data.get("tabCount") or 0),
                        "pinnedCount": int(data.get("pinnedCount") or 0),
                        "groupCount": int(data.get("groupCount") or 0),
                    })
                except (OSError, ValueError, TypeError):
                    continue

        resp: dict = {"ok": True, "snapshots": snapshots}
        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_get_extension_icons(self, msg: dict) -> None:
        req_id = msg.get("id")
        raw_ids = msg.get("ids")
        ext_ids = raw_ids if isinstance(raw_ids, list) else []
        icons = resolve_extension_icons(ext_ids[:200])
        resp: dict = {"ok": True, "icons": icons}
        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_load_snapshot(self, msg: dict) -> None:
        req_id = msg.get("id")
        snap_id = str(msg.get("snapshotId") or "").strip()
        if not SAFE_SNAPSHOT_ID_RE.match(snap_id):
            resp: dict = {"ok": False, "message": "invalid snapshot id"}
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        full_path = os.path.join(get_snapshots_dir(), f"snapshot-{snap_id}.json")
        try:
            with open(full_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            resp = {"ok": True, "snapshot": data}
        except OSError:
            resp = {"ok": False, "message": "snapshot not found"}
        except ValueError as exc:
            resp = {"ok": False, "message": f"invalid snapshot JSON: {exc}"}

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def _handle_log_group_event(self, msg: dict) -> None:
        req_id = msg.get("id")
        domain = str(msg.get("domain") or "").strip().lower()
        group_title = str(msg.get("groupTitle") or "").strip()
        if not domain or not group_title:
            resp: dict = {"ok": False, "message": "domain and groupTitle are required"}
            if req_id is not None:
                resp["id"] = req_id
            self.write_native_message(resp)
            return

        if domain.startswith("www."):
            domain = domain[4:]
        raw_color = str(msg.get("groupColor") or "grey").strip().lower()
        color = raw_color if raw_color in VALID_TAB_GROUP_COLORS else "grey"
        entry = {
            "ts": int(msg.get("ts") or int(time.time() * 1000)),
            "domain": domain,
            "title": str(msg.get("title") or "").strip()[:120],
            "groupTitle": group_title[:40],
            "groupColor": color,
        }

        events_path = get_group_events_path()
        try:
            os.makedirs(os.path.dirname(events_path), exist_ok=True)
            lines: list[str] = []
            if os.path.isfile(events_path):
                with open(events_path, "r", encoding="utf-8") as fh:
                    lines = [ln for ln in fh.read().splitlines() if ln.strip()]
            lines.append(json.dumps(entry, ensure_ascii=False, separators=(",", ":")))
            if len(lines) > MAX_GROUP_EVENTS:
                lines = lines[-MAX_GROUP_EVENTS:]

            tmp_fd, tmp_path = tempfile.mkstemp(
                prefix=".group-events.",
                suffix=".tmp",
                dir=os.path.dirname(events_path),
            )
            try:
                with os.fdopen(tmp_fd, "w", encoding="utf-8") as fh:
                    fh.write("\n".join(lines) + "\n")
                os.chmod(tmp_path, 0o600)
                os.replace(tmp_path, events_path)
            except Exception:
                if os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                raise
            resp = {"ok": True, "logged": True}
        except OSError as exc:
            resp = {"ok": False, "message": f"failed to log group event: {exc}"}

        if req_id is not None:
            resp["id"] = req_id
        self.write_native_message(resp)

    def write_native_message(self, payload: dict) -> None:
        encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        frame = struct.pack("<I", len(encoded)) + encoded
        with self.stdout_lock:
            sys.stdout.buffer.write(frame)
            sys.stdout.buffer.flush()

    def _read_socket_line(self, conn: socket.socket) -> bytes:
        data = bytearray()
        while len(data) < MAX_SOCKET_LINE_BYTES:
            chunk = conn.recv(4096)
            if not chunk:
                break
            data.extend(chunk)
            if b"\n" in chunk:
                break
        line = bytes(data).split(b"\n", 1)[0]
        return line

    def _forward_to_chrome(self, req: dict, req_id: str) -> dict:
        event = threading.Event()
        box: list[dict] = []
        with self.pending_lock:
            self.pending[req_id] = (event, box)

        try:
            self.write_native_message(req)
            completed = event.wait(timeout=REQUEST_TIMEOUT_SEC)
        finally:
            with self.pending_lock:
                self.pending.pop(req_id, None)

        if completed and box:
            return dict(box[0])

        return {
            "id": req_id,
            "ok": False,
            "edge": None,
            "message": "timeout waiting for extension response",
        }

    def _dispatch_request(self, req: dict, req_id: str) -> dict:
        action = str(req.get("action") or "")
        browser_class = str(req.get("browser") or "").strip().lower()

        if action in ("nav-left", "nav-right", "nav-up", "nav-down"):
            orientation = self.resolve_tab_orientation(browser_class)

            if orientation == "vertical":
                if action == "nav-left":
                    return {
                        "id": req_id,
                        "ok": True,
                        "edge": "left",
                        "message": "Vertical tabs: focus left",
                    }
                if action == "nav-right":
                    return {
                        "id": req_id,
                        "ok": True,
                        "edge": "right",
                        "message": "Vertical tabs: focus right",
                    }
                if action == "nav-up":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-prev"
                    resp = self._forward_to_chrome(forwarded, req_id)
                    if resp.get("ok") is True and resp.get("edge") == "left":
                        resp["edge"] = "up"
                    return resp
                if action == "nav-down":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-next"
                    resp = self._forward_to_chrome(forwarded, req_id)
                    if resp.get("ok") is True and resp.get("edge") == "right":
                        resp["edge"] = "down"
                    return resp
            else:
                if action == "nav-up":
                    return {
                        "id": req_id,
                        "ok": True,
                        "edge": "up",
                        "message": "Horizontal tabs: focus up",
                    }
                if action == "nav-down":
                    return {
                        "id": req_id,
                        "ok": True,
                        "edge": "down",
                        "message": "Horizontal tabs: focus down",
                    }
                if action == "nav-left":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-prev"
                    return self._forward_to_chrome(forwarded, req_id)
                if action == "nav-right":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-next"
                    return self._forward_to_chrome(forwarded, req_id)

        if action in ("swap-left", "swap-right", "swap-up", "swap-down"):
            orientation = self.resolve_tab_orientation(browser_class)

            if orientation == "vertical":
                if action == "swap-left":
                    return {
                        "id": req_id,
                        "ok": True,
                        "swap": "l",
                        "message": "Vertical tabs: swap window",
                    }
                if action == "swap-right":
                    return {
                        "id": req_id,
                        "ok": True,
                        "swap": "r",
                        "message": "Vertical tabs: swap window",
                    }
                if action == "swap-up":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-move-prev"
                    return self._forward_to_chrome(forwarded, req_id)
                if action == "swap-down":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-move-next"
                    return self._forward_to_chrome(forwarded, req_id)
            else:
                if action == "swap-up":
                    return {
                        "id": req_id,
                        "ok": True,
                        "swap": "u",
                        "message": "Horizontal tabs: swap window",
                    }
                if action == "swap-down":
                    return {
                        "id": req_id,
                        "ok": True,
                        "swap": "d",
                        "message": "Horizontal tabs: swap window",
                    }
                if action == "swap-left":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-move-prev"
                    return self._forward_to_chrome(forwarded, req_id)
                if action == "swap-right":
                    forwarded = dict(req)
                    forwarded["action"] = "tab-move-next"
                    return self._forward_to_chrome(forwarded, req_id)

        if action in ("toggle-palette", "toggle-cheatsheet"):
            forwarded = dict(req)
            args = dict(forwarded.get("args") or {})
            args["theme"] = self.resolve_omarchy_theme()
            if action == "toggle-cheatsheet":
                args["orientation"] = self.resolve_tab_orientation(browser_class)
            forwarded["args"] = args
            return self._forward_to_chrome(forwarded, req_id)

        return self._forward_to_chrome(req, req_id)

    def _handle_client(self, conn: socket.socket) -> None:
        try:
            conn.settimeout(REQUEST_TIMEOUT_SEC)
            raw_line = self._read_socket_line(conn)
            if not raw_line:
                return

            try:
                req = json.loads(raw_line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                err_resp = {
                    "id": "",
                    "ok": False,
                    "edge": None,
                    "message": f"invalid json: {exc}",
                }
                conn.sendall((json.dumps(err_resp) + "\n").encode("utf-8"))
                return

            if not isinstance(req, dict):
                err_resp = {
                    "id": "",
                    "ok": False,
                    "edge": None,
                    "message": "request must be a JSON object",
                }
                conn.sendall((json.dumps(err_resp) + "\n").encode("utf-8"))
                return

            req_id = str(req.get("id") or uuid.uuid4().hex)
            req["id"] = req_id

            resp = self._dispatch_request(req, req_id)
            conn.sendall((json.dumps(resp, separators=(",", ":")) + "\n").encode("utf-8"))
        except OSError:
            pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def _bind_unix_socket(self) -> socket.socket:
        sock_dir = os.path.dirname(self.sock_path)
        if sock_dir:
            os.makedirs(sock_dir, exist_ok=True)

        if os.path.exists(self.sock_path):
            try:
                os.unlink(self.sock_path)
            except OSError:
                pass

        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(self.sock_path)
        os.chmod(self.sock_path, 0o600)
        try:
            self._bound_sock_ino = os.stat(self.sock_path).st_ino
        except OSError:
            self._bound_sock_ino = None
        server.listen(16)
        server.settimeout(0.25)
        self.server_sock = server
        return server

    def _serve_unix_socket(self) -> None:
        self._bound_sock_ino: int | None = None
        server = self._bind_unix_socket()
        try:
            while not self.stop_event.is_set():
                try:
                    conn, _ = server.accept()
                except socket.timeout:
                    if not os.path.exists(self.sock_path):
                        try:
                            server.close()
                        except OSError:
                            pass
                        try:
                            server = self._bind_unix_socket()
                        except OSError:
                            pass
                    continue
                except OSError:
                    break

                worker = threading.Thread(
                    target=self._handle_client,
                    args=(conn,),
                    daemon=True,
                )
                worker.start()
        finally:
            self.cleanup_socket()

    def cleanup_socket(self) -> None:
        if self.server_sock is not None:
            try:
                self.server_sock.close()
            except OSError:
                pass
            self.server_sock = None

        if os.path.exists(self.sock_path):
            try:
                cur_ino = os.stat(self.sock_path).st_ino
                if self._bound_sock_ino is None or cur_ino == self._bound_sock_ino:
                    os.unlink(self.sock_path)
            except OSError:
                pass
        self._bound_sock_ino = None

    def stop(self) -> None:
        self.stop_event.set()
        with self.pending_lock:
            for event, _ in self.pending.values():
                event.set()
        self.cleanup_socket()

    def run(self) -> None:
        server_thread = threading.Thread(target=self._serve_unix_socket, daemon=True)
        server_thread.start()

        try:
            while not self.stop_event.is_set():
                msg = read_native_message(sys.stdin.buffer)
                if msg is None:
                    break

                if not isinstance(msg, dict):
                    continue

                msg_type = msg.get("type")
                if msg_type == "set-tab-orientation":
                    self._handle_set_tab_orientation(msg)
                    continue

                if msg_type == "get-tab-orientation":
                    self._handle_get_tab_orientation(msg)
                    continue

                if msg_type == "get-theme":
                    self._handle_get_theme(msg)
                    continue

                if msg_type == "get-tab-group-rules":
                    self._handle_get_tab_group_rules(msg)
                    continue

                if msg_type == "sync-tab-group-rules":
                    self._handle_sync_tab_group_rules(msg)
                    continue

                if msg_type == "assign-tab-group-rule":
                    self._handle_assign_tab_group_rule(msg)
                    continue

                if msg_type == "save-snapshot":
                    self._handle_save_snapshot(msg)
                    continue

                if msg_type == "list-snapshots":
                    self._handle_list_snapshots(msg)
                    continue

                if msg_type == "load-snapshot":
                    self._handle_load_snapshot(msg)
                    continue

                if msg_type == "log-group-event":
                    self._handle_log_group_event(msg)
                    continue

                if msg_type == "get-extension-icons":
                    self._handle_get_extension_icons(msg)
                    continue

                req_id = msg.get("id")
                if req_id is None:
                    continue

                with self.pending_lock:
                    entry = self.pending.get(str(req_id))
                    if entry is not None:
                        event, box = entry
                        box.append(msg)
                        event.set()
        finally:
            self.stop()
            server_thread.join(timeout=1.0)


def main() -> None:
    host = OmarchromeNativeHost(get_socket_path())

    def handle_signal(_signum, _frame) -> None:
        host.stop()

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    host.run()


if __name__ == "__main__":
    main()
