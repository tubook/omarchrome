#!/usr/bin/env python3
"""Comprehensive unit and end-to-end tests for Omarchrome Native Host,
Hyprland dispatcher, CLI bridge, and installer.
"""

import importlib.util
import json
import os
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
HOST_PY = os.path.join(REPO_ROOT, "native-host", "omarchrome-host.py")
DISPATCH_SH = os.path.join(REPO_ROOT, "hyprland", "omarchrome-dispatch.sh")
CLI_SH = os.path.join(REPO_ROOT, "cli", "omarchrome-cli.sh")
INSTALL_SH = os.path.join(REPO_ROOT, "install.sh")


def load_host_module():
    spec = importlib.util.spec_from_file_location("omarchrome_host", HOST_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read_native(stream):
    raw_len = stream.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    (n,) = struct.unpack("<I", raw_len)
    return json.loads(stream.read(n).decode("utf-8"))


def write_native(stream, obj):
    raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    stream.write(struct.pack("<I", len(raw)) + raw)
    stream.flush()


class ThemeResolverTests(unittest.TestCase):
    def setUp(self):
        self.mod = load_host_module()
        self.tmp = tempfile.TemporaryDirectory()
        self.orig_state = os.environ.get("XDG_STATE_HOME")
        self.orig_config = os.environ.get("XDG_CONFIG_HOME")
        os.environ["XDG_STATE_HOME"] = os.path.join(self.tmp.name, "state")
        os.environ["XDG_CONFIG_HOME"] = os.path.join(self.tmp.name, "config")

    def tearDown(self):
        if self.orig_state is None:
            os.environ.pop("XDG_STATE_HOME", None)
        else:
            os.environ["XDG_STATE_HOME"] = self.orig_state
        if self.orig_config is None:
            os.environ.pop("XDG_CONFIG_HOME", None)
        else:
            os.environ["XDG_CONFIG_HOME"] = self.orig_config
        self.tmp.cleanup()

    def test_missing_theme_returns_none(self):
        host = self.mod.OmarchromeNativeHost(os.path.join(self.tmp.name, "unused.sock"))
        self.assertIsNone(host.resolve_omarchy_theme())

    def test_dark_theme_and_mtime_cache(self):
        theme_dir = os.path.join(self.tmp.name, "state", "omarchy", "current", "theme")
        os.makedirs(theme_dir)
        colors_path = os.path.join(theme_dir, "colors.toml")
        name_path = os.path.join(theme_dir, "theme.name")
        with open(name_path, "w", encoding="utf-8") as fh:
            fh.write("tokyo-night\n")
        with open(colors_path, "w", encoding="utf-8") as fh:
            fh.write(
                'mode = "dark"\n'
                'accent = "#7aa2f7"\n'
                'selection = "#292e42"\n'
                'muted = "#414868"\n'
                'background = "#1a1b26"\n'
                'dark_background = "#13141c"\n'
                'lighter_background = "#24283b"\n'
                'foreground = "#a9b1d6"\n'
                'dark_foreground = "#565f89"\n'
                'bright_foreground = "#c0caf5"\n'
            )

        host = self.mod.OmarchromeNativeHost(os.path.join(self.tmp.name, "unused.sock"))
        theme = host.resolve_omarchy_theme()
        self.assertIsNotNone(theme)
        self.assertEqual(theme["name"], "tokyo-night")
        self.assertEqual(theme["mode"], "dark")
        self.assertEqual(theme["bg"], "#1a1b26")
        self.assertEqual(theme["bgDark"], "#13141c")
        self.assertEqual(theme["bgLight"], "#24283b")
        self.assertEqual(theme["fg"], "#a9b1d6")
        self.assertEqual(theme["fgMuted"], "#565f89")
        self.assertEqual(theme["fgBright"], "#c0caf5")
        self.assertEqual(theme["accent"], "#7aa2f7")
        self.assertEqual(theme["selection"], "#292e42")
        self.assertEqual(theme["border"], "#414868")

        # Cached read returns identical dict
        self.assertEqual(host.resolve_omarchy_theme(), theme)

        # Updating file invalidates cache (different size/mtime)
        with open(colors_path, "w", encoding="utf-8") as fh:
            fh.write(
                'mode = "light"\n'
                'accent = "#206bc4"\n'
                'selection = "#dce6f5"\n'
                'muted = "#cccccc"\n'
                'background = "#ffffff"\n'
                'dark_background = "#f5f5f5"\n'
                'lighter_background = "#fafafa"\n'
                'foreground = "#111111"\n'
                'dark_foreground = "#555555"\n'
                'bright_foreground = "#000000"\n'
            )
        updated = host.resolve_omarchy_theme()
        self.assertEqual(updated["mode"], "light")
        self.assertEqual(updated["bg"], "#ffffff")
        self.assertEqual(updated["accent"], "#206bc4")

    def test_simple_toml_fallback_parser(self):
        parsed = self.mod.parse_simple_toml(
            '# comment\nmode = "dark"\naccent = "#7aa2f7" # inline\nbackground = "#1a1b26"\n'
        )
        self.assertEqual(parsed["mode"], "dark")
        self.assertEqual(parsed["accent"], "#7aa2f7")
        self.assertEqual(parsed["background"], "#1a1b26")


class NativeHostEndToEndTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.sock_path = os.path.join(self.tmp.name, "omarchrome.sock")
        self.cfg_dir = os.path.join(self.tmp.name, "config")
        self.state_dir = os.path.join(self.tmp.name, "state")
        self.mock_bin = os.path.join(self.tmp.name, "bin")
        self.log_file = os.path.join(self.tmp.name, "calls.log")

        os.makedirs(os.path.join(self.cfg_dir, "hypr"))
        os.makedirs(os.path.join(self.cfg_dir, "google-chrome", "Default"))
        os.makedirs(os.path.join(self.cfg_dir, "chromium", "Default"))
        os.makedirs(os.path.join(self.state_dir, "omarchy", "current", "theme"))
        os.makedirs(self.mock_bin)

        with open(os.path.join(self.cfg_dir, "hypr", "hyprland.lua"), "w", encoding="utf-8") as fh:
            fh.write("-- test lua config\n")
        with open(
            os.path.join(self.cfg_dir, "google-chrome", "Default", "Preferences"),
            "w",
            encoding="utf-8",
        ) as fh:
            json.dump({"vertical_tabs": {"enabled": True}}, fh)
        with open(
            os.path.join(self.cfg_dir, "chromium", "Default", "Preferences"),
            "w",
            encoding="utf-8",
        ) as fh:
            json.dump({"vertical_tabs": {"enabled": False}}, fh)
        with open(
            os.path.join(self.state_dir, "omarchy", "current", "theme", "theme.name"),
            "w",
            encoding="utf-8",
        ) as fh:
            fh.write("tokyo-night\n")
        with open(
            os.path.join(self.state_dir, "omarchy", "current", "theme", "colors.toml"),
            "w",
            encoding="utf-8",
        ) as fh:
            fh.write(
                'mode = "dark"\n'
                'accent = "#7aa2f7"\n'
                'selection = "#292e42"\n'
                'muted = "#414868"\n'
                'background = "#1a1b26"\n'
                'dark_background = "#13141c"\n'
                'lighter_background = "#24283b"\n'
                'foreground = "#a9b1d6"\n'
                'dark_foreground = "#565f89"\n'
                'bright_foreground = "#c0caf5"\n'
            )

        mock_hyprctl = os.path.join(self.mock_bin, "hyprctl")
        with open(mock_hyprctl, "w", encoding="utf-8") as fh:
            fh.write(
                """#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "activewindow" && "${2:-}" == "-j" ]]; then
    printf '%s\\n' "$MOCK_WIN_JSON"
elif [[ "${1:-}" == "clients" && "${2:-}" == "-j" ]]; then
    printf '[{"address":"0xabc123","class":"google-chrome"}]\\n'
else
    printf 'hyprctl %s\\n' "$*" >> "$MOCK_LOG_FILE"
fi
"""
            )
        os.chmod(mock_hyprctl, 0o755)

        mock_pop = os.path.join(self.mock_bin, "omarchy-hyprland-window-pop")
        with open(mock_pop, "w", encoding="utf-8") as fh:
            fh.write('#!/usr/bin/env bash\nprintf "omarchy-hyprland-window-pop\\n" >> "$MOCK_LOG_FILE"\n')
        os.chmod(mock_pop, 0o755)

        host_env = os.environ.copy()
        host_env["OMARCHROME_SOCKET"] = self.sock_path
        host_env["OMARCHROME_HOST_TIMEOUT"] = "0.3"
        host_env["XDG_CONFIG_HOME"] = self.cfg_dir
        host_env["XDG_STATE_HOME"] = self.state_dir
        host_env["PYTHONDONTWRITEBYTECODE"] = "1"

        self.proc = subprocess.Popen(
            ["python3", HOST_PY],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=host_env,
        )

        self.chrome_received = []
        self.host_replies = []
        self.pip_has_video = True

        def fake_chrome():
            while True:
                msg = read_native(self.proc.stdout)
                if msg is None:
                    break
                if "effective" in msg or ("theme" in msg and "action" not in msg):
                    self.host_replies.append(msg)
                    continue
                self.chrome_received.append(msg)
                action = msg.get("action")
                if action == "tab-prev":
                    write_native(self.proc.stdin, {"id": msg["id"], "ok": True, "edge": "left", "message": "edge"})
                elif action == "tab-next":
                    write_native(self.proc.stdin, {"id": msg["id"], "ok": True, "edge": "right", "message": "edge"})
                elif action == "pop-or-pip" and not self.pip_has_video:
                    write_native(self.proc.stdin, {"id": msg["id"], "ok": False, "edge": None, "message": "No video"})
                elif action == "list-tabs":
                    write_native(
                        self.proc.stdin,
                        {
                            "id": msg["id"],
                            "ok": True,
                            "tabs": [
                                {"id": 101, "title": "GitHub", "url": "https://github.com"},
                                {"id": 102, "title": "Docs\tPage", "url": "https://docs.example.com"},
                            ],
                        },
                    )
                else:
                    write_native(self.proc.stdin, {"id": msg["id"], "ok": True, "edge": None, "message": "ok"})

        self.chrome_thread = threading.Thread(target=fake_chrome, daemon=True)
        self.chrome_thread.start()

        deadline = time.time() + 2.0
        while not os.path.exists(self.sock_path) and time.time() < deadline:
            time.sleep(0.02)
        self.assertTrue(os.path.exists(self.sock_path))

    def tearDown(self):
        for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            if stream is not None:
                try:
                    stream.close()
                except OSError:
                    pass
        self.proc.wait(timeout=3)
        self.tmp.cleanup()

    def _read_text(self, path: str) -> str:
        if not os.path.exists(path):
            return ""
        with open(path, encoding="utf-8") as fh:
            return fh.read()

    def run_dispatch(self, action: str, win_class: str, cfg_dir: str | None = None, sock: str | None = None):
        if os.path.exists(self.log_file):
            os.unlink(self.log_file)
        env = os.environ.copy()
        env["PATH"] = f"{self.mock_bin}:{env['PATH']}"
        env["MOCK_WIN_JSON"] = json.dumps({"class": win_class, "title": "Test"})
        env["MOCK_LOG_FILE"] = self.log_file
        env["XDG_CONFIG_HOME"] = cfg_dir or self.cfg_dir
        env["XDG_STATE_HOME"] = self.state_dir
        env["OMARCHROME_SOCKET"] = sock or self.sock_path
        env["OMARCHROME_SOCK_TIMEOUT"] = "0.3"
        res = subprocess.run(["bash", DISPATCH_SH, action], env=env, capture_output=True, text=True)
        logged = self._read_text(self.log_file).strip()
        return res.returncode, logged

    def run_cli(self, *args: str, extra_bin: str | None = None):
        if os.path.exists(self.log_file):
            os.unlink(self.log_file)
        env = os.environ.copy()
        path_parts = [self.mock_bin]
        if extra_bin:
            path_parts.insert(0, extra_bin)
        env["PATH"] = ":".join(path_parts) + ":" + env["PATH"]
        env["MOCK_LOG_FILE"] = self.log_file
        env["XDG_CONFIG_HOME"] = self.cfg_dir
        env["XDG_STATE_HOME"] = self.state_dir
        env["OMARCHROME_SOCKET"] = self.sock_path
        env["OMARCHROME_CLI_TIMEOUT"] = "0.5"
        res = subprocess.run(["bash", CLI_SH, *args], env=env, capture_output=True, text=True)
        logged = self._read_text(self.log_file).strip()
        return res, logged

    def test_socket_permissions(self):
        self.assertEqual(stat.S_IMODE(os.stat(self.sock_path).st_mode), 0o600)

    def test_vertical_and_horizontal_nav_and_swap(self):
        # Vertical (google-chrome)
        self.chrome_received.clear()
        rc, log = self.run_dispatch("nav-left", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.focus({ direction = "l" })')
        self.assertEqual(len(self.chrome_received), 0)

        rc, log = self.run_dispatch("nav-up", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.focus({ direction = "u" })')
        self.assertEqual(self.chrome_received[-1]["action"], "tab-prev")

        rc, log = self.run_dispatch("swap-right", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.window.swap({ direction = "r" })')

        rc, log = self.run_dispatch("swap-down", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, "")
        self.assertEqual(self.chrome_received[-1]["action"], "tab-move-next")

        # Horizontal (chromium)
        self.chrome_received.clear()
        rc, log = self.run_dispatch("nav-down", "chromium")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.focus({ direction = "d" })')
        self.assertEqual(len(self.chrome_received), 0)

        rc, log = self.run_dispatch("nav-right", "chromium")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.focus({ direction = "r" })')
        self.assertEqual(self.chrome_received[-1]["action"], "tab-next")

        rc, log = self.run_dispatch("swap-up", "chromium")
        self.assertEqual(rc, 0)
        self.assertEqual(log, 'hyprctl dispatch hl.dsp.window.swap({ direction = "u" })')

        rc, log = self.run_dispatch("swap-left", "chromium")
        self.assertEqual(rc, 0)
        self.assertEqual(log, "")
        self.assertEqual(self.chrome_received[-1]["action"], "tab-move-prev")

    def test_theme_and_orientation_attached_to_palette_and_cheatsheet(self):
        self.chrome_received.clear()
        rc, _ = self.run_dispatch("toggle-palette", "google-chrome")
        self.assertEqual(rc, 0)
        palette_msg = self.chrome_received[-1]
        self.assertEqual(palette_msg["action"], "toggle-palette")
        self.assertEqual(palette_msg["args"]["theme"]["name"], "tokyo-night")
        self.assertEqual(palette_msg["args"]["theme"]["accent"], "#7aa2f7")

        rc, _ = self.run_dispatch("toggle-cheatsheet", "google-chrome")
        self.assertEqual(rc, 0)
        cs_msg = self.chrome_received[-1]
        self.assertEqual(cs_msg["action"], "toggle-cheatsheet")
        self.assertEqual(cs_msg["args"]["orientation"], "vertical")
        self.assertEqual(cs_msg["args"]["theme"]["name"], "tokyo-night")

    def test_stdio_get_theme_and_orientation_queries(self):
        self.host_replies.clear()
        write_native(self.proc.stdin, {"id": "theme-1", "type": "get-theme"})
        write_native(self.proc.stdin, {"id": "orient-1", "type": "get-tab-orientation"})
        deadline = time.time() + 1.0
        while len(self.host_replies) < 2 and time.time() < deadline:
            time.sleep(0.02)
        self.assertEqual(len(self.host_replies), 2)
        self.assertTrue(self.host_replies[0]["ok"])
        self.assertEqual(self.host_replies[0]["theme"]["name"], "tokyo-night")
        self.assertEqual(self.host_replies[1], {"ok": True, "mode": "auto", "effective": "vertical", "id": "orient-1"})

    def test_pop_or_pip_fallback_and_offline_fallbacks(self):
        self.pip_has_video = True
        rc, log = self.run_dispatch("pop-or-pip", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, "")

        self.pip_has_video = False
        rc, log = self.run_dispatch("pop-or-pip", "google-chrome")
        self.assertEqual(rc, 0)
        self.assertEqual(log, "omarchy-hyprland-window-pop")

        # Offline fallback (Lua mode)
        missing = os.path.join(self.tmp.name, "missing.sock")
        rc, log = self.run_dispatch("smart-close", "google-chrome", sock=missing)
        self.assertEqual(rc, 0)
        self.assertEqual(log, "hyprctl dispatch hl.dsp.window.close()")

        # Offline fallback (classic .conf mode)
        conf_cfg = os.path.join(self.tmp.name, "cfg_conf")
        os.makedirs(os.path.join(conf_cfg, "hypr"), exist_ok=True)
        rc, log = self.run_dispatch("smart-close", "Alacritty", cfg_dir=conf_cfg, sock=missing)
        self.assertEqual(rc, 0)
        self.assertEqual(log, "hyprctl dispatch killactive")

    def test_cli_subcommands(self):
        res, _ = self.run_cli("list-tabs")
        self.assertEqual(res.returncode, 0, res.stderr)
        lines = res.stdout.strip().splitlines()
        self.assertEqual(lines, ["101\tGitHub\thttps://github.com", "102\tDocs Page\thttps://docs.example.com"])

        res, _ = self.run_cli("list-tabs", "--json")
        self.assertEqual(res.returncode, 0, res.stderr)
        parsed = json.loads(res.stdout)
        self.assertTrue(parsed["ok"])
        self.assertEqual(len(parsed["tabs"]), 2)

        res, log = self.run_cli("focus-tab", "101")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.chrome_received[-1]["action"], "focus-tab")
        self.assertEqual(self.chrome_received[-1]["args"], {"tabId": 101})
        self.assertIn('hyprctl dispatch hl.dsp.focus({ window = "address:0xabc123" })', log)

        res, _ = self.run_cli("open", "https://example.org/test?a=1")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.chrome_received[-1]["action"], "open-url")
        self.assertEqual(self.chrome_received[-1]["args"], {"url": "https://example.org/test?a=1"})

        res, _ = self.run_cli("action", "tab-new")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.chrome_received[-1]["action"], "tab-new")

        # Interactive search with mocked fzf
        fzf_bin = os.path.join(self.tmp.name, "fzf_bin")
        os.makedirs(fzf_bin)
        mock_fzf = os.path.join(fzf_bin, "fzf")
        with open(mock_fzf, "w", encoding="utf-8") as fh:
            fh.write("#!/usr/bin/env bash\nhead -n 1\n")
        os.chmod(mock_fzf, 0o755)
        res, _ = self.run_cli("search", extra_bin=fzf_bin)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.chrome_received[-1]["action"], "focus-tab")
        self.assertEqual(self.chrome_received[-1]["args"], {"tabId": 101})


class InstallerSandboxTests(unittest.TestCase):
    def _mock_env(self, cfg_dir: str, bin_dir: str):
        mock_tools = os.path.join(cfg_dir, "_mock_tools")
        os.makedirs(mock_tools, exist_ok=True)
        for tool in ("hyprctl", "chromium"):
            p = os.path.join(mock_tools, tool)
            with open(p, "w", encoding="utf-8") as fh:
                fh.write("#!/usr/bin/env bash\nexit 0\n")
            os.chmod(p, 0o755)
        env = os.environ.copy()
        env["PATH"] = f"{mock_tools}:{env['PATH']}"
        env["XDG_CONFIG_HOME"] = cfg_dir
        env["XDG_BIN_HOME"] = bin_dir
        env["HYPRLAND_INSTANCE_SIGNATURE"] = ""
        return env

    def test_lua_mode_install_idempotency_and_uninstall(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = os.path.join(tmp, "config")
            local_bin = os.path.join(tmp, "bin")
            os.makedirs(os.path.join(cfg, "hypr"))
            lua_conf = os.path.join(cfg, "hypr", "hyprland.lua")
            with open(lua_conf, "w", encoding="utf-8") as fh:
                fh.write('-- existing\nrequire("hypr.bindings")\n')

            env = self._mock_env(cfg, local_bin)
            subprocess.run([INSTALL_SH], env=env, check=True, stdout=subprocess.DEVNULL)
            subprocess.run([INSTALL_SH], env=env, check=True, stdout=subprocess.DEVNULL)

            self.assertTrue(os.access(os.path.join(cfg, "hypr", "omarchrome", "omarchrome-dispatch.sh"), os.X_OK))
            self.assertTrue(os.access(os.path.join(cfg, "hypr", "omarchrome", "omarchrome-host.py"), os.X_OK))
            self.assertTrue(os.access(os.path.join(cfg, "hypr", "omarchrome", "omarchrome-cli.sh"), os.X_OK))
            self.assertTrue(os.path.islink(os.path.join(local_bin, "omarchrome-cli")))
            self.assertTrue(os.path.isfile(os.path.join(cfg, "hypr", "omarchrome.lua")))
            self.assertFalse(os.path.exists(os.path.join(cfg, "hypr", "hyprland.conf")))
            with open(lua_conf, encoding="utf-8") as fh:
                self.assertEqual(fh.read().count('require("hypr.omarchrome")'), 1)
            self.assertTrue(os.path.isfile(os.path.join(cfg, "chromium", "NativeMessagingHosts", "com.omarchrome.host.json")))

            subprocess.run([INSTALL_SH, "--uninstall"], env=env, check=True, stdout=subprocess.DEVNULL)
            self.assertFalse(os.path.exists(os.path.join(cfg, "hypr", "omarchrome")))
            self.assertFalse(os.path.exists(os.path.join(cfg, "hypr", "omarchrome.lua")))
            self.assertFalse(os.path.lexists(os.path.join(local_bin, "omarchrome-cli")))
            self.assertFalse(os.path.exists(os.path.join(cfg, "chromium", "NativeMessagingHosts", "com.omarchrome.host.json")))
            with open(lua_conf, encoding="utf-8") as fh:
                self.assertNotIn("omarchrome", fh.read())

    def test_classic_conf_mode_install_and_uninstall(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = os.path.join(tmp, "config")
            local_bin = os.path.join(tmp, "bin")
            os.makedirs(os.path.join(cfg, "hypr"))
            hypr_conf = os.path.join(cfg, "hypr", "hyprland.conf")
            with open(hypr_conf, "w", encoding="utf-8") as fh:
                fh.write("# classic hyprland.conf\n")

            env = self._mock_env(cfg, local_bin)
            subprocess.run([INSTALL_SH], env=env, check=True, stdout=subprocess.DEVNULL)
            subprocess.run([INSTALL_SH], env=env, check=True, stdout=subprocess.DEVNULL)

            self.assertTrue(os.path.isfile(os.path.join(cfg, "hypr", "omarchrome", "omarchrome.conf")))
            self.assertTrue(os.path.islink(os.path.join(local_bin, "omarchrome-cli")))
            with open(hypr_conf, encoding="utf-8") as fh:
                self.assertEqual(
                    fh.read().count("source = ~/.config/hypr/omarchrome/omarchrome.conf"),
                    1,
                )

            subprocess.run([INSTALL_SH, "--uninstall"], env=env, check=True, stdout=subprocess.DEVNULL)
            self.assertFalse(os.path.exists(os.path.join(cfg, "hypr", "omarchrome")))
            self.assertFalse(os.path.lexists(os.path.join(local_bin, "omarchrome-cli")))
            with open(hypr_conf, encoding="utf-8") as fh:
                self.assertNotIn("omarchrome", fh.read())


class TestTabGroupRulesResolver(unittest.TestCase):
    def test_custom_rules_loaded_cached_and_validated(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = os.path.join(tmp, "config")
            rules_dir = os.path.join(cfg, "hypr", "omarchrome")
            os.makedirs(rules_dir)
            rules_path = os.path.join(rules_dir, "tab-groups.json")

            old_cfg = os.environ.get("XDG_CONFIG_HOME")
            os.environ["XDG_CONFIG_HOME"] = cfg
            try:
                host_mod = load_host_module()
                host = host_mod.OmarchromeNativeHost(os.path.join(tmp, "test.sock"))
                # Missing file returns empty list cleanly
                self.assertEqual(host.resolve_tab_group_rules(), [])

                with open(rules_path, "w", encoding="utf-8") as fh:
                    json.dump(
                        {
                            "rules": [
                                {"name": "Work", "color": "orange", "patterns": ["*.corp.example", "jira.local"]},
                                {"name": "InvalidColor", "color": "neon", "patterns": ["foo.test"]},
                                {"name": "", "color": "blue", "patterns": ["ignored.test"]},
                            ]
                        },
                        fh,
                    )

                rules = host.resolve_tab_group_rules()
                self.assertEqual(len(rules), 2)
                self.assertEqual(rules[0], {"name": "Work", "color": "orange", "patterns": ["*.corp.example", "jira.local"]})
                self.assertEqual(rules[1], {"name": "InvalidColor", "color": "grey", "patterns": ["foo.test"]})

                # Second call hits mtime cache
                self.assertEqual(host.resolve_tab_group_rules(), rules)
            finally:
                if old_cfg is None:
                    os.environ.pop("XDG_CONFIG_HOME", None)
                else:
                    os.environ["XDG_CONFIG_HOME"] = old_cfg

    def test_get_tab_group_rules_over_stdio(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = os.path.join(tmp, "config")
            rules_dir = os.path.join(cfg, "hypr", "omarchrome")
            os.makedirs(rules_dir)
            with open(os.path.join(rules_dir, "tab-groups.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {"rules": [{"name": "Local", "color": "cyan", "patterns": ["localhost"]}]},
                    fh,
                )

            sock_path = os.path.join(tmp, "omarchrome.sock")
            env = os.environ.copy()
            env["XDG_CONFIG_HOME"] = cfg
            env["OMARCHROME_SOCKET"] = sock_path
            proc = subprocess.Popen(
                [sys.executable, HOST_PY],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
            )
            try:
                req = json.dumps({"type": "get-tab-group-rules", "id": "r-1"}).encode("utf-8")
                proc.stdin.write(struct.pack("<I", len(req)) + req)
                proc.stdin.flush()

                raw_len = proc.stdout.read(4)
                self.assertEqual(len(raw_len), 4)
                (msg_len,) = struct.unpack("<I", raw_len)
                resp = json.loads(proc.stdout.read(msg_len).decode("utf-8"))
                self.assertEqual(resp["id"], "r-1")
                self.assertTrue(resp["ok"])
                self.assertEqual(
                    resp["rules"],
                    [{"name": "Local", "color": "cyan", "patterns": ["localhost"]}],
                )
            finally:
                proc.stdin.close()
                proc.wait(timeout=5)


class TestDiskRingSnapshots(unittest.TestCase):
    def test_save_list_load_prune_and_reject_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            state_dir = os.path.join(tmp, "state")
            sock_path = os.path.join(tmp, "omarchrome.sock")
            env = os.environ.copy()
            env["XDG_STATE_HOME"] = state_dir
            env["OMARCHROME_SOCKET"] = sock_path
            proc = subprocess.Popen(
                [sys.executable, HOST_PY],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
            )

            def rpc(payload):
                raw = json.dumps(payload).encode("utf-8")
                proc.stdin.write(struct.pack("<I", len(raw)) + raw)
                proc.stdin.flush()
                raw_len = proc.stdout.read(4)
                (n,) = struct.unpack("<I", raw_len)
                return json.loads(proc.stdout.read(n).decode("utf-8"))

            try:
                # Save 6 snapshots with maxSnapshots=5 -> ring prunes oldest
                for i in range(6):
                    resp = rpc({
                        "type": "save-snapshot",
                        "id": f"s-{i}",
                        "maxSnapshots": 5,
                        "snapshot": {
                            "id": f"1000{i}",
                            "createdAt": 1000 + i,
                            "windowCount": 2,
                            "tabCount": 10 + i,
                            "pinnedCount": 2,
                            "groupCount": 1,
                            "windows": [{"groups": [], "tabs": [{"url": f"https://example.com/{i}"}]}],
                        },
                    })
                    self.assertTrue(resp["ok"])
                    time.sleep(0.01)

                listed = rpc({"type": "list-snapshots", "id": "list-1"})
                self.assertTrue(listed["ok"])
                self.assertEqual(len(listed["snapshots"]), 5)
                self.assertEqual(listed["snapshots"][0]["id"], "10005")

                loaded = rpc({"type": "load-snapshot", "id": "load-1", "snapshotId": "10005"})
                self.assertTrue(loaded["ok"])
                self.assertEqual(loaded["snapshot"]["tabCount"], 15)

                bad = rpc({"type": "load-snapshot", "id": "bad-1", "snapshotId": "../etc/passwd"})
                self.assertFalse(bad["ok"])
            finally:
                proc.stdin.close()
                proc.stdout.close()
                proc.stderr.close()
                proc.wait(timeout=5)


class TestExtensionIconResolver(unittest.TestCase):
    def test_packed_unpacked_and_traversal_rejection(self) -> None:
        host_mod = load_host_module()
        packed_id = "a" * 32
        unpacked_id = "b" * 32
        traversal_id = "c" * 32
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = os.path.join(tmpdir, "config")
            profile = os.path.join(cfg, "google-chrome", "Default")

            # 1. Packed extension with 16px and 48px icons -> prefers 48px (>= 32)
            packed_ver = os.path.join(profile, "Extensions", packed_id, "1.2.0_0")
            os.makedirs(os.path.join(packed_ver, "icons"), exist_ok=True)
            with open(os.path.join(packed_ver, "manifest.json"), "w", encoding="utf-8") as fh:
                json.dump({"icons": {"16": "icons/16.png", "48": "icons/48.png"}}, fh)
            with open(os.path.join(packed_ver, "icons", "16.png"), "wb") as fh:
                fh.write(b"\x89PNGsmall")
            with open(os.path.join(packed_ver, "icons", "48.png"), "wb") as fh:
                fh.write(png_bytes)

            # 2. Unpacked extension referenced in Preferences
            unpacked_dir = os.path.join(tmpdir, "my-unpacked-ext")
            os.makedirs(unpacked_dir, exist_ok=True)
            with open(os.path.join(unpacked_dir, "manifest.json"), "w", encoding="utf-8") as fh:
                json.dump({"action": {"default_icon": "logo.svg"}}, fh)
            with open(os.path.join(unpacked_dir, "logo.svg"), "wb") as fh:
                fh.write(b"<svg xmlns='http://www.w3.org/2000/svg'/>")
            with open(os.path.join(profile, "Preferences"), "w", encoding="utf-8") as fh:
                json.dump(
                    {"extensions": {"settings": {unpacked_id: {"path": unpacked_dir}}}},
                    fh,
                )

            # 3. Malicious traversal icon path in manifest -> must be ignored
            trav_ver = os.path.join(profile, "Extensions", traversal_id, "1.0.0_0")
            os.makedirs(trav_ver, exist_ok=True)
            with open(os.path.join(trav_ver, "manifest.json"), "w", encoding="utf-8") as fh:
                json.dump({"icons": {"48": "../../../../etc/passwd"}}, fh)

            icons = host_mod.resolve_extension_icons(
                [packed_id, unpacked_id, traversal_id, "../bad"],
                config_home=cfg,
            )
            self.assertIn(packed_id, icons)
            self.assertTrue(icons[packed_id].startswith("data:image/png;base64,"))
            self.assertIn(unpacked_id, icons)
            self.assertTrue(icons[unpacked_id].startswith("data:image/svg+xml;base64,"))
            self.assertNotIn(traversal_id, icons)
            self.assertNotIn("../bad", icons)


if __name__ == "__main__":
    unittest.main()
