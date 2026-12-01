-- Omarchrome - Omarchy / Hyprland Lua keybindings & window rules (zero-conflict)
-- Installed by install.sh to ~/.config/hypr/omarchrome.lua and loaded via
-- require("hypr.omarchrome") in ~/.config/hypr/hyprland.lua.
-- Note: Omarchy already defines Picture-in-Picture window rules in
-- /usr/share/omarchy/default/hypr/apps/pip.lua, so legacy windowrulev2 rules are omitted here.

local config_home = os.getenv("XDG_CONFIG_HOME")
if not config_home or config_home == "" then
  config_home = (os.getenv("HOME") or "") .. "/.config"
end

local dispatch = config_home .. "/hypr/omarchrome/omarchrome-dispatch.sh"

local CHROMIUM_CLASSES = {
  ["google-chrome"] = true,
  ["chromium"] = true,
  ["brave-browser"] = true,
  ["microsoft-edge"] = true,
}

local function is_chromium_window(win)
  if not win or type(win.class) ~= "string" then
    return false
  end
  return CHROMIUM_CLASSES[string.lower(win.class)] == true
end

local function exec_omarchrome(action)
  hl.exec_cmd(dispatch .. " " .. action)
end

local function browser_or_native(action, native_fn)
  return function()
    if is_chromium_window(hl.get_active_window()) then
      exec_omarchrome(action)
    else
      native_fn()
    end
  end
end

local function browser_only(action)
  return function()
    if is_chromium_window(hl.get_active_window()) then
      exec_omarchrome(action)
    end
  end
end

-- ============================================================================
-- Section 1: 1:1 Omarchy native keybinding overrides (in-process native dispatch for non-browsers)
-- ============================================================================

-- Smart close (Super + W / Super + Q)
local close_handler = browser_or_native("smart-close", function()
  hl.dispatch(hl.dsp.window.close())
end)
o.rebind("SUPER + W", "Omarchrome smart close", close_handler)
o.rebind("SUPER + Q", "Omarchrome smart close", close_handler)

-- Adaptive 4-way boundary-crossing navigation (Super + Left / Right / Up / Down)
o.rebind("SUPER + LEFT", "Omarchrome navigate left", browser_or_native("nav-left", function()
  hl.dispatch(hl.dsp.focus({ direction = "l" }))
end))
o.rebind("SUPER + RIGHT", "Omarchrome navigate right", browser_or_native("nav-right", function()
  hl.dispatch(hl.dsp.focus({ direction = "r" }))
end))
o.rebind("SUPER + UP", "Omarchrome navigate up", browser_or_native("nav-up", function()
  hl.dispatch(hl.dsp.focus({ direction = "u" }))
end))
o.rebind("SUPER + DOWN", "Omarchrome navigate down", browser_or_native("nav-down", function()
  hl.dispatch(hl.dsp.focus({ direction = "d" }))
end))

-- Adaptive 4-way tab reordering / window swap (Super + Shift + Left / Right / Up / Down)
o.rebind("SUPER + SHIFT + LEFT", "Omarchrome swap left", browser_or_native("swap-left", function()
  hl.dispatch(hl.dsp.window.swap({ direction = "l" }))
end))
o.rebind("SUPER + SHIFT + RIGHT", "Omarchrome swap right", browser_or_native("swap-right", function()
  hl.dispatch(hl.dsp.window.swap({ direction = "r" }))
end))
o.rebind("SUPER + SHIFT + UP", "Omarchrome swap up", browser_or_native("swap-up", function()
  hl.dispatch(hl.dsp.window.swap({ direction = "u" }))
end))
o.rebind("SUPER + SHIFT + DOWN", "Omarchrome swap down", browser_or_native("swap-down", function()
  hl.dispatch(hl.dsp.window.swap({ direction = "d" }))
end))

-- Video PiP / Pop window out (Super + O): toggles video PiP when available, falls back to Omarchy pop
o.rebind("SUPER + O", "Omarchrome PiP / pop window", browser_or_native("pop-or-pip", function()
  hl.exec_cmd("omarchy-hyprland-window-pop")
end))

-- Tab groups / Hyprland window groups (Super + G / Super + Alt + G / Super + Alt + 1..5)
o.rebind("SUPER + G", "Omarchrome toggle tab group", browser_or_native("group-toggle", function()
  hl.dispatch(hl.dsp.group.toggle())
end))
o.rebind("SUPER + ALT + G", "Omarchrome ungroup or tear off tab", browser_or_native("group-ungroup-or-tearoff", function()
  hl.dispatch(hl.dsp.window.move({ out_of_group = true }))
end))
for i = 1, 5 do
  local idx = i
  o.rebind(
    "SUPER + ALT + code:" .. tostring(idx + 9),
    "Omarchrome group or tab " .. tostring(idx),
    browser_or_native("group-or-tab-" .. tostring(idx), function()
      hl.dispatch(hl.dsp.group.active({ index = idx }))
    end)
  )
end

-- Browser history navigation and in-group tab cycling (Super + Ctrl + Left/Right, Super + Alt + Tab)
o.rebind("SUPER + CTRL + LEFT", "Omarchrome history back", browser_or_native("history-back", function()
  hl.dispatch(hl.dsp.group.prev())
end))
o.rebind("SUPER + CTRL + RIGHT", "Omarchrome history forward", browser_or_native("history-forward", function()
  hl.dispatch(hl.dsp.group.next())
end))
o.rebind("SUPER + ALT + TAB", "Omarchrome next tab in group", browser_or_native("group-tab-next", function()
  hl.dispatch(hl.dsp.group.next())
end))
o.rebind("SUPER + ALT + SHIFT + TAB", "Omarchrome previous tab in group", browser_or_native("group-tab-prev", function()
  hl.dispatch(hl.dsp.group.prev())
end))

-- ============================================================================
-- Section 2: Browser-only shortcuts on free Omarchy keys (preserves Super+Alt+L / Super+Shift+Space)
-- ============================================================================
o.bind("SUPER + ALT + P", "Omarchrome command palette", browser_only("toggle-palette"))
o.bind("SUPER + ALT + T", "Omarchrome new tab", browser_only("tab-new"))
o.bind("SUPER + ALT + R", "Omarchrome reopen closed tab", browser_only("tab-reopen"))
o.bind("SUPER + ALT + B", "Omarchrome previous active tab (MRU)", browser_only("tab-mru"))
o.bind("SUPER + ALT + C", "Omarchrome copy clean URL", browser_only("url-copy-clean"))
o.bind("SUPER + ALT + M", "Omarchrome toggle tab mute", browser_only("tab-toggle-mute"))
o.bind("SUPER + ALT + D", "Omarchrome duplicate tab", browser_only("tab-duplicate"))
o.bind("SUPER + ALT + X", "Omarchrome toggle tab pin", browser_only("tab-toggle-pin"))
o.bind("SUPER + ALT + O", "Omarchrome tear off or merge tab", browser_only("tab-tear-or-merge"))
o.bind("SUPER + ALT + W", "Omarchrome send tab to other window", browser_only("tab-send-other-window"))
o.bind("SUPER + ALT + A", "Omarchrome stash tab to Reading Stash", browser_only("stash-active-tab"))
o.bind("SUPER + ALT + U", "Omarchrome auto-group tabs by type", browser_only("group-auto-organize"))
o.bind("SUPER + SHIFT + K", "Omarchrome keybindings", browser_only("toggle-cheatsheet"))

-- ============================================================================
-- Section 3: Centered floating window rule for standalone palette / cheatsheet popup
-- ============================================================================
o.window({ title = "^(Omarchrome (Palette|Keybindings))$" }, {
  float = true,
  center = true,
  size = { 680, 540 },
})
