#!/usr/bin/env python3
"""Omarchrome Native Messaging Host.

Bridges local UNIX domain socket requests from omarchrome-dispatch.sh to the
Chrome/Chromium Manifest V3 extension over Native Messaging stdio framing.
Supports adaptive horizontal/vertical tab navigation by inspecting Chrome's
Preferences (`vertical_tabs.enabled`) or manual override state file.
Pure Python 3 standard library, zero external dependencies.
"""

import json
import os
import signal
import socket
import struct
import sys
import threading
import uuid

MAX_MESSAGE_BYTES = 10 * 1024 * 1024
MAX_SOCKET_LINE_BYTES = 64 * 1024
REQUEST_TIMEOUT_SEC = float(os.environ.get("OMARCHROME_HOST_TIMEOUT", "0.3"))

BROWSER_PREFS_RELPATHS = {
    "google-chrome": os.path.join("google-chrome", "Default", "Preferences"),
    "chromium": os.path.join("chromium", "Default", "Preferences"),
    "brave-browser": os.path.join("BraveSoftware", "Brave-Browser", "Default", "Preferences"),
    "microsoft-edge": os.path.join("microsoft-edge", "Default", "Preferences"),
}

FALLBACK_BROWSER_ORDER = ("google-chrome", "chromium")
VALID_ORIENTATION_MODES = ("auto", "horizontal", "vertical")


def get_socket_path() -> str:
    override = os.environ.get("OMARCHROME_SOCKET")
    if override:
        return override
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR") or "/tmp"
    return os.path.join(runtime_dir, "omarchrome.sock")


def get_config_home() -> str:
    return os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")


def get_state_file_path() -> str:
    state_home = os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state")
    return os.path.join(state_home, "omarchrome", "tab-orientation")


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
        # Check user override state file first (horizontal / vertical)
        override = self._read_override_mode()
        if override in ("horizontal", "vertical"):
            return override

        # Auto mode: read vertical_tabs.enabled from browser Default/Preferences, cached by (mtime_ns, size)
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

        if action == "toggle-cheatsheet":
            forwarded = dict(req)
            args = dict(forwarded.get("args") or {})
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

    def _serve_unix_socket(self) -> None:
        sock_dir = os.path.dirname(self.sock_path)
        if sock_dir:
            os.makedirs(sock_dir, exist_ok=True)

        if os.path.exists(self.sock_path):
            try:
                os.unlink(self.sock_path)
            except OSError:
                pass

        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.server_sock = server
        try:
            server.bind(self.sock_path)
            os.chmod(self.sock_path, 0o600)
            server.listen(16)
            server.settimeout(0.25)

            while not self.stop_event.is_set():
                try:
                    conn, _ = server.accept()
                except socket.timeout:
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
                os.unlink(self.sock_path)
            except OSError:
                pass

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

                if msg.get("type") == "set-tab-orientation":
                    self._handle_set_tab_orientation(msg)
                    continue

                if msg.get("type") == "get-tab-orientation":
                    self._handle_get_tab_orientation(msg)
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
