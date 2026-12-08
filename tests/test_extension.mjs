import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const EXT_DIR = fileURLToPath(new URL("../extension", import.meta.url));
const EXPECTED_EXT_ID = "gmgmefbhnpdeilebfbgpjdbaogeoakag";
const MANIFEST_PATH = path.join(EXT_DIR, "manifest.json");
const BG_PATH = path.join(EXT_DIR, "background.js");
const CONTENT_PATH = path.join(EXT_DIR, "content.js");
const CSS_PATH = path.join(EXT_DIR, "palette.css");
const PALETTE_HTML_PATH = path.join(EXT_DIR, "palette.html");
const PALETTE_PAGE_JS_PATH = path.join(EXT_DIR, "palette-page.js");

// ============================================================================
// 1. Manifest V3 & Asset Validation
// ============================================================================

test("Manifest V3: valid JSON, required fields, and referenced assets exist", () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(typeof manifest.name, "string");
  assert.equal(typeof manifest.version, "string");
  assert.equal(manifest.background?.service_worker, "background.js");
  assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length === 1);
  assert.ok(Array.isArray(manifest.web_accessible_resources) && manifest.web_accessible_resources.length === 1);

  for (const iconRel of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(EXT_DIR, iconRel)), `Missing icon: ${iconRel}`);
  }
  assert.ok(fs.existsSync(BG_PATH));
  assert.ok(fs.existsSync(CONTENT_PATH));
  assert.ok(fs.existsSync(CSS_PATH));
  assert.ok(Object.keys(manifest.commands).length <= 4, "Chrome allows at most 4 suggested_key commands");
});

test("Manifest V3: commands suggested_key modifier compliance (Ctrl and Alt cannot be combined)", () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const invalid = [];
  for (const [cmdName, cmdDef] of Object.entries(manifest.commands || {})) {
    const shortcut = cmdDef?.suggested_key?.default || "";
    const parts = shortcut.split("+").map((p) => p.trim());
    if (parts.includes("Ctrl") && parts.includes("Alt")) {
      invalid.push(`${cmdName}: ${shortcut}`);
    }
  }
  assert.deepEqual(
    invalid,
    [],
    `Chromium rejects commands combining Ctrl+Alt: ${invalid.join(", ")}`
  );
});

test("Manifest V3: deterministic key derives expected Extension ID and includes nativeMessaging + sessions + storage", () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.ok(typeof manifest.key === "string" && manifest.key.length > 100);
  assert.ok(manifest.permissions.includes("nativeMessaging"));
  assert.ok(manifest.permissions.includes("sessions"));
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("favicon"));
  assert.ok(manifest.web_accessible_resources[0].resources.includes("_favicon/*"));
  assert.ok(fs.existsSync(PALETTE_HTML_PATH));
  assert.ok(fs.existsSync(PALETTE_PAGE_JS_PATH));

  const der = Buffer.from(manifest.key, "base64");
  const hashHex = crypto.createHash("sha256").update(der).digest("hex").slice(0, 32);
  const derivedId = hashHex
    .split("")
    .map((ch) => String.fromCharCode("a".charCodeAt(0) + parseInt(ch, 16)))
    .join("");
  assert.equal(derivedId, EXPECTED_EXT_ID);
});

// ============================================================================
// 2. Background Service Worker Harness & Tests
// ============================================================================

function createBackgroundHarness(initialState = {}) {
  const state = {
    windows: structuredClone(
      initialState.windows || [{ id: 1, type: "normal", focused: true }]
    ),
    tabs: structuredClone(
      initialState.tabs || [
        { id: 10, windowId: 1, index: 0, active: true, title: "Tab 0", url: "https://example.com/0", groupId: -1, pinned: false, mutedInfo: { muted: false } },
        { id: 11, windowId: 1, index: 1, active: false, title: "Tab 1", url: "https://example.com/1", groupId: -1, pinned: false, mutedInfo: { muted: false } },
        { id: 12, windowId: 1, index: 2, active: false, title: "Tab 2", url: "https://example.com/2", groupId: -1, pinned: false, mutedInfo: { muted: false } },
      ]
    ),
    groups: structuredClone(initialState.groups || []),
    bookmarks: structuredClone(initialState.bookmarks || []),
    history: structuredClone(initialState.history || []),
    nextTabId: 100,
    nextWindowId: 200,
    nextGroupId: 300,
    calls: {
      tabsRemove: [],
      tabsUpdate: [],
      tabsCreate: [],
      tabsDuplicate: [],
      tabsMove: [],
      tabsGroup: [],
      tabsUngroup: [],
      tabsGoBack: [],
      tabsGoForward: [],
      tabsReload: [],
      tabsDiscard: [],
      tabsSendMessage: [],
      windowsRemove: [],
      windowsCreate: [],
      windowsUpdate: [],
      tabGroupsUpdate: [],
      executeScript: [],
      sessionsRestore: 0,
      connectNative: [],
      nativePosts: [],
    },
    storage: structuredClone(initialState.storage || {}),
    sendMessageBehavior: initialState.sendMessageBehavior || null,
    sessionsRestoreResult: initialState.sessionsRestoreResult !== undefined ? initialState.sessionsRestoreResult : { tab: { id: 999 } },
  };

  let commandListener = null;
  let messageListener = null;
  let tabActivatedListener = null;
  let tabRemovedListener = null;
  let tabCreatedListener = null;
  let tabUpdatedListener = null;
  let windowRemovedListener = null;
  let nativeMessageListener = null;
  let nativeDisconnectListener = null;
  const scheduledTimers = [];

  const chrome = {
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      async get(groupId) {
        const g = state.groups.find((x) => x.id === groupId);
        if (!g) throw new Error(`Group ${groupId} not found`);
        return g;
      },
      async query(q = {}) {
        return state.groups.filter((g) => (q.windowId !== undefined ? g.windowId === q.windowId : true));
      },
      async update(groupId, props) {
        state.calls.tabGroupsUpdate.push({ groupId, props });
        const g = state.groups.find((x) => x.id === groupId);
        if (!g) throw new Error(`Group ${groupId} not found`);
        Object.assign(g, props);
        return g;
      },
    },
    tabs: {
      async query(q = {}) {
        const focusedWin = state.windows.find((w) => w.focused) || state.windows[0];
        const currentWin = state.windows[0];
        return state.tabs.filter((t) => {
          if (q.lastFocusedWindow && focusedWin && t.windowId !== focusedWin.id) return false;
          if (q.currentWindow && currentWin && t.windowId !== currentWin.id) return false;
          if (q.windowId !== undefined && t.windowId !== q.windowId) return false;
          if (q.active !== undefined && Boolean(t.active) !== q.active) return false;
          return true;
        });
      },
      async get(tabId) {
        const t = state.tabs.find((x) => x.id === tabId);
        if (!t) throw new Error(`Tab ${tabId} not found`);
        return t;
      },
      async remove(ids) {
        const arr = Array.isArray(ids) ? ids : [ids];
        state.calls.tabsRemove.push(arr);
        state.tabs = state.tabs.filter((t) => !arr.includes(t.id));
      },
      async update(tabId, props) {
        state.calls.tabsUpdate.push({ tabId, props });
        const t = state.tabs.find((x) => x.id === tabId);
        if (!t) throw new Error(`Tab ${tabId} not found`);
        if (props.active) {
          for (const other of state.tabs) {
            if (other.windowId === t.windowId) other.active = other.id === tabId;
          }
        }
        if (props.muted !== undefined) t.mutedInfo = { muted: props.muted };
        if (props.pinned !== undefined) t.pinned = props.pinned;
        return t;
      },
      async create(props) {
        state.calls.tabsCreate.push(props);
        const focusedWin = state.windows.find((w) => w.focused) || state.windows[0];
        const tab = {
          id: state.nextTabId++,
          windowId: props.windowId ?? focusedWin.id,
          index: state.tabs.length,
          active: Boolean(props.active),
          url: props.url || "",
          title: props.url || "",
          groupId: -1,
          pinned: false,
          mutedInfo: { muted: false },
        };
        state.tabs.push(tab);
        return tab;
      },
      async duplicate(tabId) {
        state.calls.tabsDuplicate.push(tabId);
        const orig = state.tabs.find((t) => t.id === tabId);
        const dup = { ...structuredClone(orig), id: state.nextTabId++, index: state.tabs.length };
        state.tabs.push(dup);
        return dup;
      },
      async move(tabIds, props) {
        state.calls.tabsMove.push({ tabIds, props });
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        for (const id of ids) {
          const t = state.tabs.find((x) => x.id === id);
          if (t && props.windowId !== undefined) t.windowId = props.windowId;
        }
      },
      async group(opts) {
        state.calls.tabsGroup.push(opts);
        let groupId = opts.groupId;
        if (groupId === undefined) {
          groupId = state.nextGroupId++;
          state.groups.push({
            id: groupId,
            windowId: opts.createProperties.windowId,
            title: "",
            color: "grey",
            collapsed: false,
          });
        }
        for (const tid of opts.tabIds) {
          const t = state.tabs.find((x) => x.id === tid);
          if (t) t.groupId = groupId;
        }
        return groupId;
      },
      async ungroup(tabIds) {
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        state.calls.tabsUngroup.push(ids);
        for (const tid of ids) {
          const t = state.tabs.find((x) => x.id === tid);
          if (t) t.groupId = -1;
        }
      },
      async goBack(tabId) {
        state.calls.tabsGoBack.push(tabId);
      },
      async goForward(tabId) {
        state.calls.tabsGoForward.push(tabId);
      },
      async sendMessage(tabId, msg) {
        state.calls.tabsSendMessage.push({ tabId, msg });
        if (state.sendMessageBehavior) {
          return state.sendMessageBehavior(tabId, msg, state.calls.tabsSendMessage.length);
        }
        return { ok: true };
      },
      async reload(tabId, props) {
        state.calls.tabsReload.push({ tabId, props });
      },
      async discard(tabId) {
        state.calls.tabsDiscard.push(tabId);
        const t = state.tabs.find((x) => x.id === tabId);
        if (t) t.discarded = true;
      },
      onActivated: {
        addListener(fn) {
          tabActivatedListener = fn;
        },
      },
      onRemoved: {
        addListener(fn) {
          tabRemovedListener = fn;
        },
      },
      onCreated: {
        addListener(fn) {
          tabCreatedListener = fn;
        },
      },
      onUpdated: {
        addListener(fn) {
          tabUpdatedListener = fn;
        },
      },
    },
    sessions: {
      async restore() {
        state.calls.sessionsRestore += 1;
        if (state.sessionsRestoreResult instanceof Error) {
          throw state.sessionsRestoreResult;
        }
        return state.sessionsRestoreResult;
      },
    },
    windows: {
      async remove(windowId) {
        state.calls.windowsRemove.push(windowId);
        state.windows = state.windows.filter((w) => w.id !== windowId);
        state.tabs = state.tabs.filter((t) => t.windowId !== windowId);
        if (windowRemovedListener) windowRemovedListener(windowId);
      },
      onRemoved: {
        addListener(fn) {
          windowRemovedListener = fn;
        },
      },
      async create(opts) {
        state.calls.windowsCreate.push(opts);
        if (opts.focused) {
          for (const w of state.windows) w.focused = false;
        }
        const win = { id: state.nextWindowId++, type: "normal", focused: Boolean(opts.focused) };
        state.windows.push(win);
        if (opts.tabId !== undefined) {
          const t = state.tabs.find((x) => x.id === opts.tabId);
          if (t) t.windowId = win.id;
        }
        return win;
      },
      async update(windowId, props) {
        state.calls.windowsUpdate.push({ windowId, props });
        for (const w of state.windows) {
          if (props.focused) w.focused = w.id === windowId;
        }
        return state.windows.find((w) => w.id === windowId);
      },
      async getAll(opts = {}) {
        return state.windows
          .filter((w) => (!opts.windowTypes ? true : opts.windowTypes.includes(w.type)))
          .map((w) => ({
            ...w,
            tabs: opts.populate ? state.tabs.filter((t) => t.windowId === w.id) : undefined,
          }));
      },
    },
    bookmarks: {
      async getTree() {
        return state.bookmarks;
      },
    },
    history: {
      async search() {
        return state.history;
      },
    },
    scripting: {
      async executeScript(details) {
        state.calls.executeScript.push(details);
        return [{ result: null }];
      },
    },
    commands: {
      onCommand: {
        addListener(fn) {
          commandListener = fn;
        },
      },
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === "string") return { [key]: state.storage[key] };
          return { ...state.storage };
        },
        async set(obj) {
          Object.assign(state.storage, structuredClone(obj));
        },
      },
    },
    runtime: {
      lastError: null,
      getURL(p) {
        return `chrome-extension://${EXPECTED_EXT_ID}/${p}`;
      },
      onMessage: {
        addListener(fn) {
          messageListener = fn;
        },
      },
      onStartup: { addListener() {} },
      onInstalled: { addListener() {} },
      connectNative(name) {
        state.calls.connectNative.push(name);
        return {
          onMessage: {
            addListener(fn) {
              nativeMessageListener = fn;
            },
          },
          onDisconnect: {
            addListener(fn) {
              nativeDisconnectListener = fn;
            },
          },
          postMessage(msg) {
            state.calls.nativePosts.push(msg);
            if (msg && msg.type === "get-extension-icons" && nativeMessageListener) {
              Promise.resolve().then(() => {
                nativeMessageListener({
                  id: msg.id,
                  ok: true,
                  icons: initialState.hostExtensionIcons || {},
                });
              });
            }
            if (msg && msg.type === "get-theme" && nativeMessageListener) {
              Promise.resolve().then(() => {
                nativeMessageListener({ id: msg.id, ok: true, theme: initialState.mockTheme || null });
              });
            }
            if (msg && msg.type === "get-tab-group-rules" && nativeMessageListener) {
              Promise.resolve().then(() => {
                nativeMessageListener({ id: msg.id, ok: true, rules: initialState.mockTabGroupRules || [] });
              });
            }
            if (msg && msg.type === "assign-tab-group-rule" && nativeMessageListener) {
              Promise.resolve().then(() => {
                nativeMessageListener({
                  id: msg.id,
                  ok: true,
                  domain: msg.domain,
                  category: msg.category,
                  color: msg.color || "blue",
                  rules: [{ name: msg.category, color: msg.color || "blue", patterns: [msg.domain], locked: true }],
                });
              });
            }
            if (msg && msg.type === "sync-tab-group-rules" && nativeMessageListener) {
              Promise.resolve().then(() => {
                const synced = initialState.mockSyncedRules || [
                  { name: "Work", color: "orange", patterns: ["*.corp.test"] },
                ];
                nativeMessageListener({
                  id: msg.id,
                  ok: true,
                  domainsAnalyzed: 42,
                  rulesCount: synced.length,
                  rules: synced,
                });
              });
            }
          },
        };
      },
    },
  };

  const sandbox = {
    chrome,
    console,
    Map,
    Set,
    Promise,
    Number,
    Boolean,
    Error,
    String,
    Array,
    RegExp,
    Math,
    Date,
    URL,
    URLSearchParams,
    setTimeout(fn, ms) {
      scheduledTimers.push({ fn, ms });
      return scheduledTimers.length;
    },
    clearTimeout() {},
    btoa,
    Uint8Array,
    fetch: initialState.fetch || undefined,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(BG_PATH, "utf8"), sandbox, { filename: "background.js" });

  async function fireCommand(cmd) {
    commandListener(cmd);
    await new Promise((r) => setTimeout(r, 15));
  }

  async function fireNativeMessage(msg) {
    const before = state.calls.nativePosts.length;
    nativeMessageListener(msg);
    await new Promise((r) => setTimeout(r, 20));
    const posts = state.calls.nativePosts.slice(before);
    return posts.filter((p) => p && p.type !== "get-theme" && p.type !== "get-tab-group-rules");
  }

  function fireTabActivated(windowId, tabId) {
    for (const t of state.tabs) {
      if (t.windowId === windowId) t.active = t.id === tabId;
    }
    tabActivatedListener({ windowId, tabId });
  }

  function fireTabRemoved(windowId, tabId) {
    state.tabs = state.tabs.filter((t) => t.id !== tabId);
    tabRemovedListener(tabId, { windowId, isWindowClosing: false });
  }

  function fireTabCreated(tab) {
    if (tabCreatedListener) tabCreatedListener(tab);
  }

  function fireTabUpdated(tabId, changeInfo, tab) {
    if (tabUpdatedListener) tabUpdatedListener(tabId, changeInfo, tab);
  }

  async function flushTimers() {
    while (scheduledTimers.length) {
      const next = scheduledTimers.shift();
      if (next && typeof next.fn === "function") {
        await next.fn();
      }
    }
    await new Promise((r) => setTimeout(r, 15));
  }

  function fireNativeDisconnect() {
    chrome.runtime.lastError = { message: "Specified native messaging host not found." };
    nativeDisconnectListener();
    chrome.runtime.lastError = null;
  }

  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      const keepOpen = messageListener(msg, {}, (resp) => resolve(resp));
      if (!keepOpen) reject(new Error("Listener returned false"));
    });
  }

  return {
    state,
    chrome,
    scheduledTimers,
    fireCommand,
    fireNativeMessage,
    fireTabActivated,
    fireTabRemoved,
    fireTabCreated,
    fireTabUpdated,
    flushTimers,
    fireNativeDisconnect,
    sendMessage,
  };
}

test("Background: smart-close closes active tab when multiple tabs exist, closes window when single tab remains", async () => {
  const h = createBackgroundHarness();
  await h.fireCommand("smart-close");
  assert.deepEqual(h.state.calls.tabsRemove, [[10]]);
  assert.deepEqual(h.state.calls.windowsRemove, []);

  const hSingle = createBackgroundHarness({
    tabs: [{ id: 10, windowId: 1, index: 0, active: true, title: "Only", url: "https://example.com", groupId: -1 }],
  });
  await hSingle.fireCommand("smart-close");
  assert.deepEqual(hSingle.state.calls.tabsRemove, []);
  assert.deepEqual(hSingle.state.calls.windowsRemove, [1]);
});

test("Background: tab-prev and tab-next switch tabs, expand collapsed groups, and signal edges", async () => {
  const h = createBackgroundHarness({
    groups: [{ id: 50, windowId: 1, title: "Dev", collapsed: true }],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, title: "Left", url: "https://a.test", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, title: "Mid", url: "https://b.test", groupId: 50 },
      { id: 12, windowId: 1, index: 2, active: false, title: "Right", url: "https://c.test", groupId: -1 },
    ],
  });

  // Leftmost tab -> tab-prev signals left edge
  await h.fireCommand("tab-prev");
  assert.equal(h.state.calls.executeScript.length, 1);
  assert.equal(h.state.calls.executeScript[0].args[0], "[omarchrome:edge-left]");

  // Verify injected edge-signaling func sets and restores document.title
  const { func, args } = h.state.calls.executeScript[0];
  let scheduledCb = null;
  const mockPageCtx = {
    window: {},
    document: { title: "Left Page" },
    setTimeout(cb) { scheduledCb = cb; return 42; },
    clearTimeout() {},
  };
  vm.createContext(mockPageCtx);
  vm.runInContext(`(${func.toString()})(...${JSON.stringify(args)})`, mockPageCtx);
  assert.equal(mockPageCtx.document.title, "Left Page [omarchrome:edge-left]");
  scheduledCb();
  assert.equal(mockPageCtx.document.title, "Left Page");

  // tab-next moves from tab 10 to tab 11 and expands collapsed group 50
  await h.fireCommand("tab-next");
  assert.equal(h.state.tabs.find((t) => t.id === 11).active, true);
  assert.equal(h.state.groups.find((g) => g.id === 50).collapsed, false);

  // tab-next moves from tab 11 to tab 12
  await h.fireCommand("tab-next");
  assert.equal(h.state.tabs.find((t) => t.id === 12).active, true);

  // Rightmost tab -> tab-next signals right edge
  await h.fireCommand("tab-next");
  assert.equal(h.state.calls.executeScript.length, 2);
  assert.equal(h.state.calls.executeScript[1].args[0], "[omarchrome:edge-right]");
});

test("Background: toggle-palette sends message, falls back to on-demand injection, and skips chrome:// URLs", async () => {
  let attempts = 0;
  const h = createBackgroundHarness({
    sendMessageBehavior(_tabId, _msg, count) {
      attempts = count;
      if (count === 1) return Promise.reject(new Error("Receiving end does not exist"));
      return Promise.resolve({ ok: true });
    },
  });
  await h.fireCommand("toggle-palette");
  assert.equal(attempts, 2);
  assert.equal(h.state.calls.executeScript.length, 1);
  assert.deepEqual([...h.state.calls.executeScript[0].files], ["content.js"]);

  const hRestricted = createBackgroundHarness({
    tabs: [{ id: 10, windowId: 1, index: 0, active: true, url: "chrome://extensions", groupId: -1 }],
  });
  await hRestricted.fireCommand("toggle-palette");
  assert.equal(hRestricted.state.calls.tabsSendMessage.length, 0);
  assert.equal(hRestricted.state.calls.executeScript.length, 0);
  assert.equal(hRestricted.state.calls.windowsCreate.length, 1);
  assert.match(hRestricted.state.calls.windowsCreate[0].url, /palette\.html\?mode=palette/);
});

test("Background: workspace tab groups (switch, move, create, collapse all)", async () => {
  const h = createBackgroundHarness({
    groups: [
      { id: 101, windowId: 1, title: "Docs", collapsed: false },
      { id: 102, windowId: 1, title: "Code", collapsed: true },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, title: "Doc 1", url: "https://docs.test", groupId: 101 },
      { id: 11, windowId: 1, index: 1, active: false, title: "Code 1", url: "https://code.test", groupId: 102 },
      { id: 12, windowId: 1, index: 2, active: false, title: "Loose", url: "https://loose.test", groupId: -1 },
    ],
  });

  // Switch to group 2 ("Code")
  const sw = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "workspace-switch-2" });
  assert.equal(sw.ok, true);
  assert.match(sw.message, /Group 2 \(Code\)/);
  assert.equal(h.state.groups.find((g) => g.id === 102).collapsed, false);
  assert.equal(h.state.groups.find((g) => g.id === 101).collapsed, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).active, true);

  // Switch to non-existent group 5
  const missing = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "workspace-switch-5" });
  assert.equal(missing.ok, false);

  // Move active tab (11) to existing group 1
  const mv = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "workspace-move-1" });
  assert.equal(mv.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, 101);

  // Move active tab to non-existent group 3 -> creates new group
  const cr = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "workspace-move-3" });
  assert.equal(cr.ok, true);
  assert.match(cr.message, /Created Group 3/);
  assert.equal(h.state.groups.length, 3);

  // Collapse all groups
  const col = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "workspace-collapse-all" });
  assert.equal(col.ok, true);
  assert.ok(h.state.groups.every((g) => g.collapsed === true));
});

test("Background: built-in actions (pin, mute, duplicate, tear-off, merge, close-others)", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, mutedInfo: { muted: false }, url: "https://a.test", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: true, mutedInfo: { muted: false }, url: "https://b.test", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, mutedInfo: { muted: false }, url: "https://c.test", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, pinned: false, mutedInfo: { muted: false }, url: "https://m1.test", groupId: -1 },
      { id: 21, windowId: 2, index: 1, active: false, pinned: false, mutedInfo: { muted: false }, url: "https://m2.test", groupId: -1 },
    ],
  });

  // Toggle pin
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-toggle-pin" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 10).pinned, true);
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-toggle-pin" });
  assert.equal(h.state.tabs.find((t) => t.id === 10).pinned, false);

  // Toggle mute
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-toggle-mute" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 10).mutedInfo.muted, true);

  // Duplicate
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-duplicate" });
  assert.equal(res.ok, true);
  assert.deepEqual(h.state.calls.tabsDuplicate, [10]);

  // Close others (should close unpinned tab 12 + duplicated tab, keep active 10 and pinned 11)
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-close-others" });
  assert.equal(res.ok, true);
  const remainingWin1 = h.state.tabs.filter((t) => t.windowId === 1).map((t) => t.id);
  assert.deepEqual(remainingWin1, [10, 11]);

  // Tear off active tab (10) from window 1 (2 tabs remain in win 1 -> allowed)
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-tear-off" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.windowsCreate.length, 1);
  assert.equal(h.state.calls.windowsCreate[0].tabId, 10);

  // Merge window 1 (now only tab 11) into main window (window 2 has 2 tabs)
  h.state.tabs.find((t) => t.id === 11).active = true;
  h.state.windows.find((w) => w.id === 1).focused = true;
  h.state.windows.find((w) => w.id === 2).focused = false;
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-merge-main" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).windowId, 2);
});

// ============================================================================
// 3. Content Script Harness & Tests (Shadow DOM Palette, Fuzzy Search, Alt+1..9, Clean URL, PiP)
// ============================================================================

function createContentHarness(options = {}) {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.id = "";
      this._className = "";
      this.hidden = false;
      this.value = "";
      this.textContent = "";
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.shadowRoot = null;
      this.isContentEditable = false;
      this.focused = false;
      this.classList = {
        _set: new Set(),
        add: (...cls) => {
          cls.forEach((c) => this.classList._set.add(c));
          this._className = [...this.classList._set].join(" ");
        },
        remove: (...cls) => {
          cls.forEach((c) => this.classList._set.delete(c));
          this._className = [...this.classList._set].join(" ");
        },
        toggle: (c, force) => {
          const on = force !== undefined ? force : !this.classList._set.has(c);
          if (on) this.classList._set.add(c);
          else this.classList._set.delete(c);
          this._className = [...this.classList._set].join(" ");
        },
        contains: (c) => this.classList._set.has(c),
      };
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || "");
      this.classList._set = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    set innerHTML(html) {
      this._innerHTML = html;
      // Minimal parser for palette and cheatsheet template elements
      if (html.includes("oc-cs-input")) {
        const input = new MockElement("input");
        input.className = "oc-input oc-cs-input";
        const body = new MockElement("div");
        body.className = "oc-cs-body";
        const mode = new MockElement("span");
        mode.className = "oc-cs-mode";
        const count = new MockElement("span");
        count.className = "oc-count oc-cs-count";
        this.children = [input, body, mode, count];
        this._byClass = {
          ".oc-cs-input": input,
          ".oc-cs-body": body,
          ".oc-cs-mode": mode,
          ".oc-cs-count": count,
        };
      } else if (html.includes("oc-input")) {
        const input = new MockElement("input");
        input.className = "oc-input";
        const modeBanner = new MockElement("div");
        modeBanner.className = "oc-mode-banner";
        modeBanner.hidden = true;
        const list = new MockElement("div");
        list.className = "oc-list";
        const count = new MockElement("span");
        count.className = "oc-count";
        const inlineHints = new MockElement("span");
        inlineHints.className = "oc-inline-hints";
        this.children = [input, modeBanner, list, count, inlineHints];
        this._byClass = {
          ".oc-input": input,
          ".oc-mode-banner": modeBanner,
          ".oc-list": list,
          ".oc-count": count,
          ".oc-inline-hints": inlineHints,
        };
      }
    }
    get innerHTML() {
      return this._innerHTML || "";
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k);
    }
    appendChild(child) {
      if (child.tagName === "#FRAGMENT") {
        for (const c of child.children) {
          c.parentNode = this;
          this.children.push(c);
        }
        return child;
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      }
    }
    attachShadow() {
      this.shadowRoot = new MockElement("#SHADOW");
      return this.shadowRoot;
    }
    querySelector(sel) {
      return this._byClass?.[sel] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          const cls = sel.startsWith(".") ? sel.slice(1) : null;
          if (
            sel === "*" ||
            (cls && c.className && c.className.split(/\s+/).includes(cls)) ||
            c.tagName === sel.toUpperCase()
          ) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, event = {}) {
      const fns = this.listeners.get(type) || [];
      for (const fn of fns) fn(event);
    }
    focus() {
      this.focused = true;
    }
    blur() {
      this.focused = false;
    }
    select() {}
    scrollIntoView() {}
    set textContent(v) {
      this._textContent = v;
      if (v === "") this.children = [];
    }
    get textContent() {
      return this._textContent || "";
    }
  }

  const rootDocEl = new MockElement("html");
  const bodyEl = new MockElement("body");
  rootDocEl.appendChild(bodyEl);

  const videos = options.videos || [];
  for (const v of videos) bodyEl.appendChild(v);

  const sentMessages = [];
  let runtimeOnMessage = null;
  const windowListeners = new Map();
  let clipboardText = null;
  let execCommandCopied = false;

  const document = {
    documentElement: rootDocEl,
    body: bodyEl,
    pictureInPictureEnabled: options.pictureInPictureEnabled ?? true,
    pictureInPictureElement: options.pictureInPictureElement ?? null,
    async exitPictureInPicture() {
      document.pictureInPictureElement = null;
      document._exitedPip = true;
    },
    getElementById(id) {
      const all = rootDocEl.querySelectorAll("*");
      return all.find((el) => el.id === id) || null;
    },
    createElement(tag) {
      return new MockElement(tag);
    },
    createElementNS(_ns, tag) {
      return new MockElement(tag);
    },
    createDocumentFragment() {
      return new MockElement("#FRAGMENT");
    },
    querySelectorAll(sel) {
      return rootDocEl.querySelectorAll(sel);
    },
    execCommand(cmd) {
      if (cmd === "copy") {
        execCommandCopied = true;
        return true;
      }
      return false;
    },
  };

  const windowObj = {
    location: { href: options.href || "https://example.com/article?id=42&utm_source=twitter&utm_medium=social&fbclid=abc123&gclid=xyz&spm=a1.b2&q=omarchy#top" },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    dispatchKeydown(event) {
      const fns = windowListeners.get("keydown") || [];
      for (const fn of fns) fn(event);
    },
  };

  const paletteData = options.paletteData || {
    activeTabId: 1,
    tabs: [
      { id: 1, windowId: 1, title: "GitHub - Omarchrome", url: "https://github.com/omarchrome", active: true, pinned: true, muted: false, groupTitle: "Dev" },
      { id: 2, windowId: 1, title: "Hyprland Wiki", url: "https://wiki.hyprland.org/Configuring", active: false, pinned: false, muted: true, groupTitle: "" },
    ],
    bookmarks: [
      { id: "b1", title: "Arch Linux Packages", url: "https://archlinux.org/packages" },
    ],
    history: [
      { id: "h1", title: "GitHub - Omarchrome", url: "https://github.com/omarchrome", lastVisitTime: 100 },
      { id: "h2", title: "MDN Shadow DOM", url: "https://developer.mozilla.org/shadow-dom", lastVisitTime: 90 },
    ],
  };

  const chrome = {
    runtime: {
      getURL(p) {
        return `chrome-extension://test-id/${p}`;
      },
      onMessage: {
        addListener(fn) {
          runtimeOnMessage = fn;
        },
      },
      async sendMessage(msg) {
        sentMessages.push(msg);
        if (msg.type === "OMARCHROME_GET_PALETTE_DATA") {
          return { ok: true, data: paletteData };
        }
        if (msg.type === "OMARCHROME_EXECUTE_ACTION") {
          return { ok: true, message: `Executed ${msg.actionId}` };
        }
        if (msg.type === "OMARCHROME_CLOSE_TAB") {
          return { ok: true };
        }
        if (msg.type === "OMARCHROME_TOGGLE_TAB_MUTE") {
          return { ok: true, muted: true };
        }
        if (msg.type === "OMARCHROME_TOGGLE_TAB_PIN") {
          return { ok: true, pinned: true };
        }
        if (msg.type === "OMARCHROME_SAVE_SESSION") {
          return { ok: true, message: `Saved session "${msg.name}"` };
        }
        if (msg.type === "OMARCHROME_RESTORE_SESSION") {
          return { ok: true, message: "Restored session" };
        }
        if (msg.type === "OMARCHROME_DELETE_SESSION") {
          return { ok: true, message: "Deleted workspace session" };
        }
        return { ok: true };
      },
    },
  };

  const navigator = {
    clipboard: options.clipboardFails
      ? { async writeText() { throw new Error("NotAllowedError"); } }
      : { async writeText(text) { clipboardText = text; } },
  };

  const sandbox = {
    window: windowObj,
    document,
    navigator,
    chrome,
    HTMLElement: MockElement,
    URL,
    Set,
    Map,
    Array,
    Math,
    Number,
    String,
    Boolean,
    Error,
    RegExp,
    Promise,
    setTimeout,
    clearTimeout,
    console,
    async fetch() {
      return { async text() { return fs.readFileSync(CSS_PATH, "utf8"); } };
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(CONTENT_PATH, "utf8"), sandbox, { filename: "content.js" });

  async function togglePalette() {
    let resp;
    runtimeOnMessage({ type: "OMARCHROME_TOGGLE_PALETTE" }, {}, (r) => { resp = r; });
    await new Promise((r) => setTimeout(r, 20));
    return resp;
  }

  function sendRuntimeMessage(msg) {
    return new Promise((resolve) => {
      const keepOpen = runtimeOnMessage(msg, {}, (r) => resolve(r));
      if (!keepOpen) resolve(undefined);
    });
  }

  function getPaletteEls() {
    const host = document.getElementById("omarchrome-palette-host");
    const sr = host?.shadowRoot;
    const backdrop = sr?.children.find((c) => c.className === "oc-backdrop");
    const csBackdrop = sr?.children.find((c) => c.className.includes("oc-cheatsheet-backdrop"));
    const toast = sr?.children.find((c) => c.className.includes("oc-toast"));
    const input = backdrop?.querySelector(".oc-input");
    const list = backdrop?.querySelector(".oc-list");
    const count = backdrop?.querySelector(".oc-count");
    const csInput = csBackdrop?.querySelector(".oc-cs-input");
    const csBody = csBackdrop?.querySelector(".oc-cs-body");
    const csMode = csBackdrop?.querySelector(".oc-cs-mode");
    const csCount = csBackdrop?.querySelector(".oc-cs-count");
    return { host, sr, backdrop, csBackdrop, toast, input, list, count, csInput, csBody, csMode, csCount };
  }

  return {
    MockElement,
    windowObj,
    document,
    sentMessages,
    togglePalette,
    sendRuntimeMessage,
    getPaletteEls,
    getClipboardText: () => clipboardText,
    wasExecCommandCopied: () => execCommandCopied,
  };
}

test("Content: Shadow DOM palette mount, fuzzy search, keyboard navigation, and execution", async () => {
  const h = createContentHarness();
  const resp = await h.togglePalette();
  assert.equal(resp?.ok, true);

  const { host, sr, backdrop, input, list, count } = h.getPaletteEls();
  assert.ok(host && sr, "Shadow DOM host and shadowRoot should be mounted");
  assert.equal(backdrop.hidden, false);
  assert.ok(sr.children.some((c) => c.tagName === "STYLE" && c.textContent.includes(".oc-backdrop")));

  // History entry duplicating open tab URL should be deduplicated in default All view
  const getRowTitle = (row) => row.querySelectorAll(".oc-item-title")[0]?.textContent || "";
  const renderedTitles = list.children.map(getRowTitle);
  assert.equal(renderedTitles.filter((t) => t === "GitHub - Omarchrome").length, 1);
  assert.ok(Number(count.textContent) > 20);

  // Fuzzy search: multi-token query for "hypr wiki"
  input.value = "hypr wiki";
  input.dispatch("input");
  assert.equal(list.children.length, 1);
  assert.equal(getRowTitle(list.children[0]), "Hyprland Wiki");

  // Search with multiple results and test Ctrl+J / ArrowDown / Ctrl+K / ArrowUp wrap-around
  input.value = "tab";
  input.dispatch("input");
  const total = list.children.length;
  assert.ok(total >= 3);
  assert.equal(list.children[0].getAttribute("aria-selected"), "true");

  const makeKey = (key, extra = {}) => ({
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  });

  input.dispatch("keydown", makeKey("j", { ctrlKey: true }));
  assert.equal(list.children[1].getAttribute("aria-selected"), "true");

  input.dispatch("keydown", makeKey("k", { ctrlKey: true }));
  assert.equal(list.children[0].getAttribute("aria-selected"), "true");

  // Wrap around from 0 to last
  input.dispatch("keydown", makeKey("ArrowUp"));
  assert.equal(list.children[total - 1].getAttribute("aria-selected"), "true");

  // Filter directly to "Hyprland Wiki" and press Enter -> switches tab
  input.value = "hyprland";
  input.dispatch("input");
  input.dispatch("keydown", makeKey("Enter"));
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(backdrop.hidden, true);
  assert.ok(h.sentMessages.some((m) => m.type === "OMARCHROME_SWITCH_TAB" && m.tabId === 2));

  // Reopen and press Escape -> closes palette
  await h.togglePalette();
  assert.equal(backdrop.hidden, false);
  input.dispatch("keydown", makeKey("Escape"));
  assert.equal(backdrop.hidden, true);
});

test("Content: Alt+1..9 workspace shortcuts trigger on normal targets and ignore editable inputs", async () => {
  const h = createContentHarness();
  const divTarget = new h.MockElement("div");
  const inputTarget = new h.MockElement("input");
  const editableDiv = new h.MockElement("div");
  editableDiv.isContentEditable = true;

  // Normal target: Alt+3 -> workspace-switch-3
  let prevented = false;
  h.windowObj.dispatchKeydown({
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    code: "Digit3",
    key: "3",
    target: divTarget,
    composedPath: () => [divTarget],
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(prevented, true);
  assert.ok(
    h.sentMessages.some((m) => m.type === "OMARCHROME_EXECUTE_ACTION" && m.actionId === "workspace-switch-3")
  );

  // Input target: Alt+4 -> ignored
  h.sentMessages.length = 0;
  h.windowObj.dispatchKeydown({
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    code: "Digit4",
    key: "4",
    target: inputTarget,
    composedPath: () => [inputTarget],
    preventDefault() {},
    stopPropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.sentMessages.length, 0);

  // ContentEditable target: Alt+5 -> ignored
  h.windowObj.dispatchKeydown({
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    code: "Digit5",
    key: "5",
    target: editableDiv,
    composedPath: () => [editableDiv],
    preventDefault() {},
    stopPropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.sentMessages.length, 0);
});

test("Content: Clean URL action strips tracking parameters and preserves legitimate params & hash", async () => {
  const h = createContentHarness({
    href: "https://example.com/post?id=99&UTM_SOURCE=hn&utm_campaign=launch&fbclid=fb1&gclid=gc1&spm=1.2&spm_id_from=3&si=abc&page=2#sec",
  });
  await h.togglePalette();
  const { input, toast } = h.getPaletteEls();
  input.value = "copy clean url";
  input.dispatch("input");
  input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(h.getClipboardText(), "https://example.com/post?id=99&page=2#sec");
  assert.match(toast.textContent, /Copied clean URL: https:\/\/example\.com\/post\?id=99&page=2#sec/);

  // Fallback to execCommand("copy") when navigator.clipboard rejects
  const hFallback = createContentHarness({
    href: "https://example.com/?utm_source=x&ok=1",
    clipboardFails: true,
  });
  await hFallback.togglePalette();
  const els = hFallback.getPaletteEls();
  els.input.value = "copy clean url";
  els.input.dispatch("input");
  els.input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hFallback.wasExecCommandCopied(), true);
});

test("Content: Picture-in-Picture action selects playing video (including inside shadow DOM) and toggles exit", async () => {
  const h = createContentHarness();
  const pausedBig = new h.MockElement("video");
  pausedBig.readyState = 4;
  pausedBig.paused = true;
  pausedBig.ended = false;
  pausedBig.getBoundingClientRect = () => ({ width: 1280, height: 720 });
  pausedBig.requestPictureInPicture = async () => { pausedBig._pip = true; };

  const shadowHost = new h.MockElement("div");
  const innerShadow = shadowHost.attachShadow({ mode: "open" });
  const playingShadowVid = new h.MockElement("video");
  playingShadowVid.readyState = 4;
  playingShadowVid.paused = false;
  playingShadowVid.ended = false;
  playingShadowVid.disablePictureInPicture = true;
  playingShadowVid.getBoundingClientRect = () => ({ width: 640, height: 360 });
  playingShadowVid.requestPictureInPicture = async () => {
    playingShadowVid._pip = true;
    h.document.pictureInPictureElement = playingShadowVid;
  };
  innerShadow.appendChild(playingShadowVid);

  h.document.body.appendChild(pausedBig);
  h.document.body.appendChild(shadowHost);

  // Enter PiP -> chooses playing video inside shadow DOM and clears disablePictureInPicture
  await h.togglePalette();
  const { input, toast } = h.getPaletteEls();
  input.value = "picture in picture";
  input.dispatch("input");
  input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(playingShadowVid.disablePictureInPicture, false);
  assert.equal(playingShadowVid._pip, true);
  assert.equal(pausedBig._pip, undefined);
  assert.equal(toast.textContent, "Entered Picture-in-Picture");

  // Trigger again while in PiP -> exits PiP
  await h.togglePalette();
  input.value = "picture in picture";
  input.dispatch("input");
  input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(h.document._exitedPip, true);
  assert.equal(toast.textContent, "Exited Picture-in-Picture");
});

test("Background: new actions (tab-new, tab-reopen, tab-mru with cleanup, tab-reload, page actions)", async () => {
  const h = createBackgroundHarness();

  // tab-new
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-new" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsCreate.length, 1);

  // tab-reopen (success)
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-reopen" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.sessionsRestore, 1);

  // tab-reopen (nothing to restore)
  const hEmptyRestore = createBackgroundHarness({ sessionsRestoreResult: null });
  res = await hEmptyRestore.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-reopen" });
  assert.equal(res.ok, false);

  // tab-reload & tab-hard-reload
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-reload" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsReload[0].props.bypassCache, false);
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-hard-reload" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsReload[1].props.bypassCache, true);

  // MRU tracking: activate 10 -> 11 -> 12, then remove 11 -> tab-mru should jump from 12 to 10
  h.fireTabActivated(1, 10);
  h.fireTabActivated(1, 11);
  h.fireTabActivated(1, 12);
  h.fireTabRemoved(1, 11);
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-mru" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 10).active, true);

  // url-copy-clean & media-toggle-pip forwarded via OMARCHROME_RUN_PAGE_ACTION
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "url-copy-clean" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsSendMessage.at(-1).msg.type, "OMARCHROME_RUN_PAGE_ACTION");
  assert.equal(h.state.calls.tabsSendMessage.at(-1).msg.actionId, "url-copy-clean");
});

test("Background: Native Messaging host protocol (req/reply, edge without title flicker, backoff reconnect)", async () => {
  const h = createBackgroundHarness();
  assert.deepEqual(h.state.calls.connectNative, ["com.omarchrome.host"]);

  // Leftmost tab (index 0 active) -> tab-prev returns edge: "left" WITHOUT calling executeScript
  let [reply] = await h.fireNativeMessage({ id: "req-1", action: "tab-prev", args: {} });
  assert.equal(reply.id, "req-1");
  assert.equal(reply.ok, true);
  assert.equal(reply.edge, "left");
  assert.equal(h.state.calls.executeScript.length, 0);

  // tab-next moves to index 1 -> edge: null
  [reply] = await h.fireNativeMessage({ id: "req-2", action: "tab-next", args: {} });
  assert.equal(reply.id, "req-2");
  assert.equal(reply.ok, true);
  assert.equal(reply.edge, null);
  assert.equal(h.state.tabs.find((t) => t.id === 11).active, true);

  // smart-close via Native Messaging
  [reply] = await h.fireNativeMessage({ id: "req-3", action: "smart-close" });
  assert.equal(reply.id, "req-3");
  assert.equal(reply.ok, true);
  assert.equal(reply.edge, null);

  // Disconnect triggers exponential backoff reconnect without throwing
  h.fireNativeDisconnect();
  assert.equal(h.scheduledTimers.length, 1);
  assert.equal(h.scheduledTimers[0].ms, 1000);
  h.scheduledTimers[0].fn();
  assert.equal(h.state.calls.connectNative.length, 2);
});

test("Content: new built-in actions in palette and OMARCHROME_RUN_PAGE_ACTION handler", async () => {
  const h = createContentHarness({
    href: "https://example.com/page?utm_source=test&fbclid=123&keep=yes",
  });

  // Verify new actions are searchable in palette
  await h.togglePalette();
  const { input, list } = h.getPaletteEls();
  input.value = "reopen closed";
  input.dispatch("input");
  assert.ok(list.children.length >= 1);
  assert.match(list.children[0].querySelectorAll(".oc-item-title")[0]?.textContent || "", /Reopen Closed Tab/);

  // Invoke url-copy-clean directly via OMARCHROME_RUN_PAGE_ACTION
  const pageRes = await h.sendRuntimeMessage({
    type: "OMARCHROME_RUN_PAGE_ACTION",
    actionId: "url-copy-clean",
  });
  assert.equal(pageRes?.ok, true);
  assert.equal(h.getClipboardText(), "https://example.com/page?keep=yes");

  // Invoke tab-mru from palette
  input.value = "mru";
  input.dispatch("input");
  input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(h.sentMessages.some((m) => m.type === "OMARCHROME_EXECUTE_ACTION" && m.actionId === "tab-mru"));
});

test("Background: multi-window lastFocusedWindow targets focused window 2 instead of window 1", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: false },
      { id: 2, type: "normal", focused: true },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, title: "W1-0", url: "https://w1.test/0", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, title: "W1-1", url: "https://w1.test/1", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, title: "W2-0", url: "https://w2.test/0", groupId: -1 },
      { id: 21, windowId: 2, index: 1, active: false, title: "W2-1", url: "https://w2.test/1", groupId: -1 },
    ],
  });

  // tab-next should switch tab in window 2 (20 -> 21), NOT window 1
  const [navReply] = await h.fireNativeMessage({ id: "mw-1", action: "tab-next" });
  assert.equal(navReply.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 21).active, true);
  assert.equal(h.state.tabs.find((t) => t.id === 10).active, true);

  // smart-close should close active tab in window 2 (21), NOT window 1
  const [closeReply] = await h.fireNativeMessage({ id: "mw-2", action: "smart-close" });
  assert.equal(closeReply.ok, true);
  assert.deepEqual(h.state.calls.tabsRemove, [[21]]);
});

test("Background: layout-tabs-{auto,horizontal,vertical} sends set-tab-orientation and handles disconnect", async () => {
  const h = createBackgroundHarness();

  const rAuto = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "layout-tabs-auto" });
  assert.equal(rAuto.ok, true);
  assert.match(rAuto.message, /Auto/i);
  assert.deepEqual(
    { ...h.state.calls.nativePosts.at(-1) },
    { type: "set-tab-orientation", mode: "auto" }
  );

  const rHoriz = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "layout-tabs-horizontal" });
  assert.equal(rHoriz.ok, true);
  assert.match(rHoriz.message, /Horizontal/i);
  assert.deepEqual(
    { ...h.state.calls.nativePosts.at(-1) },
    { type: "set-tab-orientation", mode: "horizontal" }
  );

  const rVert = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "layout-tabs-vertical" });
  assert.equal(rVert.ok, true);
  assert.match(rVert.message, /Vertical/i);
  assert.deepEqual(
    { ...h.state.calls.nativePosts.at(-1) },
    { type: "set-tab-orientation", mode: "vertical" }
  );

  // Host acknowledgment without `action` field must NOT trigger an echo reply
  const postsBefore = h.state.calls.nativePosts.length;
  await h.fireNativeMessage({ id: null, ok: true, mode: "vertical", effective: "vertical" });
  assert.equal(h.state.calls.nativePosts.length, postsBefore);

  // When native host is disconnected, return { ok: false, message: "Native host not connected" }
  h.fireNativeDisconnect();
  const rOffline = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "layout-tabs-vertical" });
  assert.equal(rOffline.ok, false);
  assert.equal(rOffline.message, "Native host not connected");
});

test("Content: Layout tab direction actions appear in palette search", async () => {
  const h = createContentHarness();
  await h.togglePalette();
  const { input, list } = h.getPaletteEls();

  input.value = "layout vertical";
  input.dispatch("input");
  assert.ok(list.children.length >= 1);
  assert.match(list.children[0].querySelectorAll(".oc-item-title")[0]?.textContent || "", /Layout: Vertical Tabs/);

  input.value = "layout horizontal";
  input.dispatch("input");
  assert.ok(list.children.length >= 1);
  assert.match(list.children[0].querySelectorAll(".oc-item-title")[0]?.textContent || "", /Layout: Horizontal Tabs/);

  input.value = "layout auto";
  input.dispatch("input");
  assert.ok(list.children.length >= 1);
  assert.match(list.children[0].querySelectorAll(".oc-item-title")[0]?.textContent || "", /Layout: Tab Direction Auto/);
});

test("Background: tab-move-prev/next respects pinned zone boundary", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: false, pinned: true, url: "https://p.test", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: true, pinned: false, url: "https://a.test", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, url: "https://b.test", groupId: -1 },
    ],
  });

  // Unpinned tab 11 at index 1 cannot move earlier into pinned tab 10's zone
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-move-prev" });
  assert.equal(res.ok, true);
  assert.match(res.message, /edge/i);
  assert.equal(h.state.calls.tabsMove.length, 0);

  // Moving later moves tab 11 to index 2
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-move-next" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsMove.length, 1);
  assert.equal(h.state.calls.tabsMove[0].tabIds, 11);
  assert.equal(h.state.calls.tabsMove[0].props.index, 2);
});

test("Background: group-toggle, group-ungroup-or-tearoff, group-or-tab-N, group-tab-next/prev", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, url: "https://a.test", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, url: "https://b.test", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, url: "https://c.test", groupId: -1 },
    ],
  });

  // group-or-tab-2 with no groups falls back to activating 2nd tab (id 11)
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-or-tab-2" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).active, true);

  // group-toggle on ungrouped tab 11 creates a new group
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle" });
  assert.equal(res.ok, true);
  const newGid = h.state.tabs.find((t) => t.id === 11).groupId;
  assert.notEqual(newGid, -1);

  // group-toggle on grouped tab 11 toggles collapsed -> true
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle" });
  assert.equal(res.ok, true);
  assert.equal(h.state.groups.find((g) => g.id === newGid).collapsed, true);

  // Add tab 12 to same group, re-focus tab 11, and test group-tab-next wrap-around within group only (11 -> 12 -> 11, skipping 10)
  h.state.tabs.find((t) => t.id === 12).groupId = newGid;
  for (const t of h.state.tabs) t.active = t.id === 11;
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-tab-next" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 12).active, true);
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-tab-next" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).active, true);

  // group-ungroup-or-tearoff on grouped tab 11 ungroups it
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-ungroup-or-tearoff" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, -1);

  // group-ungroup-or-tearoff again on now-ungrouped tab 11 tears it off into new window
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-ungroup-or-tearoff" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.windowsCreate.length, 1);
  assert.equal(h.state.calls.windowsCreate[0].tabId, 11);
});

test("Background: history-back/forward, tab-tear-or-merge, and pop-or-pip forwarding", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, url: "https://a.test", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, url: "https://b.test", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, url: "https://m.test", groupId: -1 },
    ],
    sendMessageBehavior(_tabId, msg) {
      if (msg.actionId === "media-toggle-pip") {
        return Promise.resolve({ ok: false, message: "No video element found on this page" });
      }
      return Promise.resolve({ ok: true });
    },
  });

  // history-back / history-forward
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "history-back" });
  assert.equal(res.ok, true);
  assert.deepEqual(h.state.calls.tabsGoBack, [10]);

  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "history-forward" });
  assert.equal(res.ok, true);
  assert.deepEqual(h.state.calls.tabsGoForward, [10]);

  // pop-or-pip returns ok: false when content script reports no video
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "pop-or-pip" });
  assert.equal(res.ok, false);
  assert.match(res.message, /No video/i);

  // tab-tear-or-merge: window 1 has 2 tabs -> tears off tab 10 into new window
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-tear-or-merge" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.windowsCreate.length, 1);

  // tab-tear-or-merge: new window now has 1 solo tab (10) -> merges back into main window
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-tear-or-merge" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsMove.length, 1);
});

test("Content: pop-or-pip returns ok:false when no video exists and new actions appear in palette", async () => {
  const h = createContentHarness();
  const res = await h.sendRuntimeMessage({
    type: "OMARCHROME_RUN_PAGE_ACTION",
    actionId: "media-toggle-pip",
  });
  assert.equal(res?.ok, false);
  assert.match(res?.message || "", /No video element found/i);

  await h.togglePalette();
  const { input, list } = h.getPaletteEls();
  for (const [query, expected] of [
    ["move tab earlier", /Tab: Move Tab Earlier/],
    ["move tab later", /Tab: Move Tab Later/],
    ["toggle group", /Group: Toggle Group \/ Collapse/],
    ["ungroup or tear", /Group: Ungroup or Tear Off/],
    ["navigation back", /Navigation: Back/],
    ["navigation forward", /Navigation: Forward/],
  ]) {
    input.value = query;
    input.dispatch("input");
    assert.ok(list.children.length >= 1, `Expected palette match for "${query}"`);
    assert.match(list.children[0].querySelectorAll(".oc-item-title")[0]?.textContent || "", expected);
  }
});

test("Background: toggle-cheatsheet forwards orientation to active tab content script", async () => {
  const h = createBackgroundHarness();
  const [reply] = await h.fireNativeMessage({
    id: "cs-1",
    action: "toggle-cheatsheet",
    args: { orientation: "vertical" },
  });
  assert.equal(reply.id, "cs-1");
  assert.equal(reply.ok, true);
  assert.equal(h.state.calls.tabsSendMessage.at(-1).msg.type, "OMARCHROME_TOGGLE_CHEATSHEET");
  assert.equal(h.state.calls.tabsSendMessage.at(-1).msg.orientation, "vertical");
});

test("Content: Shortcuts Cheatsheet opens with live mode badge, filters shortcuts, and closes cleanly", async () => {
  const h = createContentHarness();

  // Open palette first, then toggle cheatsheet -> palette closes, cheatsheet opens
  await h.togglePalette();
  await h.sendRuntimeMessage({ type: "OMARCHROME_TOGGLE_CHEATSHEET", orientation: "vertical" });
  await new Promise((r) => setTimeout(r, 20));

  const { backdrop, csBackdrop, csInput, csBody, csMode, csCount } = h.getPaletteEls();
  assert.equal(backdrop.hidden, true);
  assert.equal(csBackdrop.hidden, false);
  assert.equal(csMode.textContent, "Vertical Tabs: Super+Up/Down");
  assert.equal(csBody.children.length, 4); // 4 sections
  assert.equal(csCount.textContent, "26");

  // ArrowDown / ArrowUp move active selection across cheatsheet rows
  const firstSectionRows = csBody.children[0].children.slice(1);
  assert.equal(firstSectionRows[0].attributes.get("aria-selected"), "true");
  assert.equal(firstSectionRows[1].attributes.get("aria-selected"), "false");
  csInput.dispatch("keydown", { key: "ArrowDown", ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(firstSectionRows[0].attributes.get("aria-selected"), "false");
  assert.equal(firstSectionRows[1].attributes.get("aria-selected"), "true");
  csInput.dispatch("keydown", { key: "ArrowUp", ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(firstSectionRows[0].attributes.get("aria-selected"), "true");

  // Filter by description ("mru") -> 1 section, 1 shortcut; Enter executes it
  csInput.value = "mru";
  csInput.dispatch("input");
  assert.equal(csCount.textContent, "1");
  assert.equal(csBody.children.length, 1);
  csInput.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(csBackdrop.hidden, true);
  assert.equal(h.sentMessages.at(-1).type, "OMARCHROME_EXECUTE_ACTION");
  assert.equal(h.sentMessages.at(-1).actionId, "tab-mru");

  // Reopen cheatsheet to verify empty state & Escape close
  await h.sendRuntimeMessage({ type: "OMARCHROME_TOGGLE_CHEATSHEET", orientation: "vertical" });
  await new Promise((r) => setTimeout(r, 10));

  // Filter with no match -> empty state
  csInput.value = "zzzz-nonexistent";
  csInput.dispatch("input");
  assert.equal(csCount.textContent, "0");
  assert.equal(csBody.children[0].className, "oc-empty");

  // Escape closes cheatsheet
  csInput.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(csBackdrop.hidden, true);

  // Opening via command palette action "Help: Show Shortcuts Cheatsheet" works
  await h.togglePalette();
  const { input } = h.getPaletteEls();
  input.value = "cheatsheet";
  input.dispatch("input");
  input.dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(csBackdrop.hidden, false);
  assert.equal(csMode.textContent, "Adaptive Tabs");
});

test("Background: chrome:// popup fallback toggles standalone palette/cheatsheet popup open and closed", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [{ id: 10, windowId: 1, index: 0, active: true, url: "chrome://settings", groupId: -1 }],
  });

  // Open standalone cheatsheet popup on chrome://settings
  let [reply] = await h.fireNativeMessage({
    id: "pop-1",
    action: "toggle-cheatsheet",
    args: { orientation: "vertical" },
  });
  assert.equal(reply.ok, true);
  assert.equal(h.state.calls.windowsCreate.length, 1);
  assert.equal(h.state.calls.windowsCreate[0].type, "popup");
  assert.match(h.state.calls.windowsCreate[0].url, /palette\.html\?mode=cheatsheet&orientation=vertical/);

  // Toggling again closes the existing standalone popup window
  [reply] = await h.fireNativeMessage({ id: "pop-2", action: "toggle-cheatsheet" });
  assert.equal(reply.ok, true);
  assert.equal(h.state.calls.windowsRemove.length, 1);
});

test("Background: all 7 tab hygiene actions (deduplicate, group, sort, discard, mute audible, markdown copy/export)", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, audible: false, title: "Zeta", url: "https://zeta.test/page?utm_source=x", groupId: -1, mutedInfo: { muted: false } },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, audible: true, title: "Zeta Dup", url: "https://zeta.test/page", groupId: -1, mutedInfo: { muted: false } },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, audible: false, title: "Alpha 1", url: "https://alpha.test/1", groupId: -1, mutedInfo: { muted: false } },
      { id: 13, windowId: 1, index: 3, active: false, pinned: false, audible: false, title: "Alpha 2", url: "https://alpha.test/2", groupId: -1, mutedInfo: { muted: false } },
    ],
  });

  // 1. tab-deduplicate closes tab 11 (duplicate of active tab 10 after stripping utm_source)
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-deduplicate" });
  assert.equal(res.ok, true);
  assert.equal(h.state.calls.tabsRemove.length, 1);
  assert.deepEqual([...h.state.calls.tabsRemove[0]], [11]);

  // 2. tab-group-by-domain groups alpha.test tabs (12 & 13)
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-group-by-domain" });
  assert.equal(res.ok, true);
  assert.equal(h.state.groups.length, 1);
  assert.equal(h.state.groups[0].title, "alpha");

  // 3. tab-sort-by-domain moves alpha tabs before zeta
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-sort-by-domain" });
  assert.equal(res.ok, true);
  assert.ok(h.state.calls.tabsMove.length >= 3);

  // 4. tab-discard-inactive discards inactive unpinned silent tabs (12, 13)
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-discard-inactive" });
  assert.equal(res.ok, true);
  assert.deepEqual(h.state.calls.tabsDiscard.sort(), [12, 13]);

  // 5. media-mute-all-audible mutes audible tabs, then unmutes when all audible are muted
  h.state.tabs.find((t) => t.id === 12).audible = true;
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "media-mute-all-audible" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 12).mutedInfo.muted, true);
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "media-mute-all-audible" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 12).mutedInfo.muted, false);

  // 6. url-copy-markdown returns clean Markdown link
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "url-copy-markdown" });
  assert.equal(res.ok, true);
  assert.equal(res.text, "[Zeta](https://zeta.test/page)");

  // 7. tab-export-markdown returns Markdown list for all tabs and forwards OMARCHROME_COPY_TEXT
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-export-markdown" });
  assert.equal(res.ok, true);
  assert.match(res.text, /- \[Zeta\]\(https:\/\/zeta\.test\/page\)/);
  assert.match(res.text, /- \[Alpha 1\]\(https:\/\/alpha\.test\/1\)/);
  assert.equal(h.state.calls.tabsSendMessage.at(-1).msg.type, "OMARCHROME_COPY_TEXT");
});

test("Background: Workspace Sessions (save, list in palette data, restore as group, delete) and inline tab mutations", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "Docs", url: "https://docs.test", groupId: -1, mutedInfo: { muted: false } },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "Repo", url: "https://repo.test", groupId: -1, mutedInfo: { muted: false } },
    ],
  });

  // Save session
  const saved = await h.sendMessage({ type: "OMARCHROME_SAVE_SESSION", name: "Work", scope: "window" });
  assert.equal(saved.ok, true);
  assert.equal(saved.session.name, "Work");
  assert.equal(saved.session.tabs.length, 2);

  // Palette data includes saved sessions
  const paletteRes = await h.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(paletteRes.ok, true);
  assert.equal(paletteRes.data.sessions.length, 1);

  // Restore session creates tabs and groups them under "Work"
  const restored = await h.sendMessage({ type: "OMARCHROME_RESTORE_SESSION", sessionId: saved.session.id });
  assert.equal(restored.ok, true);
  assert.equal(h.state.calls.tabsCreate.length, 2);
  assert.ok(h.state.groups.some((g) => g.title === "Work"));

  // Delete session
  const deleted = await h.sendMessage({ type: "OMARCHROME_DELETE_SESSION", sessionId: saved.session.id });
  assert.equal(deleted.ok, true);
  assert.equal(h.state.storage.omarchrome_sessions.length, 0);

  // Inline tab actions: mute, pin, close
  const muted = await h.sendMessage({ type: "OMARCHROME_TOGGLE_TAB_MUTE", tabId: 11 });
  assert.equal(muted.ok, true);
  assert.equal(muted.muted, true);
  const pinned = await h.sendMessage({ type: "OMARCHROME_TOGGLE_TAB_PIN", tabId: 11 });
  assert.equal(pinned.ok, true);
  assert.equal(pinned.pinned, true);
  const closed = await h.sendMessage({ type: "OMARCHROME_CLOSE_TAB", tabId: 11 });
  assert.equal(closed.ok, true);
  assert.equal(h.state.tabs.some((t) => t.id === 11), false);
});

test("Background: CLI actions (list-tabs, focus-tab, open-url) via Native Messaging", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, title: "One", url: "https://one.test", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, title: "Two", url: "https://two.test", groupId: -1 },
    ],
  });

  let [reply] = await h.fireNativeMessage({ id: "cli-1", action: "list-tabs" });
  assert.equal(reply.ok, true);
  assert.equal(reply.tabs.length, 2);

  [reply] = await h.fireNativeMessage({ id: "cli-2", action: "focus-tab", args: { tabId: 20 } });
  assert.equal(reply.ok, true);
  assert.equal(h.state.windows.find((w) => w.id === 2).focused, true);

  [reply] = await h.fireNativeMessage({ id: "cli-3", action: "open-url", args: { url: "https://omarchy.org" } });
  assert.equal(reply.ok, true);
  assert.equal(h.state.calls.tabsCreate.at(-1).url, "https://omarchy.org");
});

test("Content: Omarchy theme application, inline Ctrl+W/M/P tab actions, and inline session save prompt", async () => {
  const theme = {
    name: "tokyo-night",
    mode: "dark",
    bg: "#1a1b26",
    bgDark: "#16161e",
    bgLight: "#24283b",
    fg: "#c0caf5",
    fgMuted: "#565f89",
    fgBright: "#ffffff",
    accent: "#7aa2f7",
    selection: "#33467c",
    border: "#414868",
  };
  const h = createContentHarness({
    paletteData: {
      activeTabId: 1,
      theme,
      tabs: [
        { id: 1, windowId: 1, title: "Tab One", url: "https://one.test", active: true, pinned: false, muted: false, groupTitle: "" },
        { id: 2, windowId: 1, title: "Tab Two", url: "https://two.test", active: false, pinned: false, muted: false, groupTitle: "" },
      ],
      sessions: [
        { id: "s1", name: "Research", tabs: [{ title: "A", url: "https://a.test" }] },
      ],
      bookmarks: [],
      history: [],
    },
  });

  await h.togglePalette();
  const { host, backdrop, input, list } = h.getPaletteEls();
  assert.equal(host.style["--oc-bg"], "#1a1b26");
  assert.equal(host.style["--oc-accent"], "#7aa2f7");
  assert.equal(host.style["--oc-selection"], "#33467c");

  const makeKey = (key, extra = {}) => ({
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  });

  // Inline Ctrl+M mutes highlighted tab 1 in-place without closing palette
  input.dispatch("keydown", makeKey("m", { ctrlKey: true }));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(backdrop.hidden, false);
  assert.ok(h.sentMessages.some((m) => m.type === "OMARCHROME_TOGGLE_TAB_MUTE" && m.tabId === 1));

  // Inline Ctrl+P pins highlighted tab 1 in-place
  input.dispatch("keydown", makeKey("p", { ctrlKey: true }));
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(h.sentMessages.some((m) => m.type === "OMARCHROME_TOGGLE_TAB_PIN" && m.tabId === 1));

  // Inline Ctrl+W closes highlighted tab 1 in-place and keeps palette open
  input.dispatch("keydown", makeKey("w", { ctrlKey: true }));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(backdrop.hidden, false);
  assert.ok(h.sentMessages.some((m) => m.type === "OMARCHROME_CLOSE_TAB" && m.tabId === 1));
  assert.ok(!list.children.some((row) => row.textContent.includes("Alpha Tab")));

  // Trigger inline session naming prompt and submit "Sprint 1"
  input.value = "save current window as workspace";
  input.dispatch("input");
  input.dispatch("keydown", makeKey("Enter"));
  assert.equal(backdrop.hidden, false);
  input.value = "Sprint 1";
  input.dispatch("keydown", makeKey("Enter"));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(backdrop.hidden, true);
  assert.ok(
    h.sentMessages.some(
      (m) => m.type === "OMARCHROME_SAVE_SESSION" && m.name === "Sprint 1" && m.scope === "window"
    )
  );
});

test("Background: two-tier auto tab grouping (semantic categories, custom rules, same-site fallback, anti-annoyance, auto-dissolve, toggle)", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "GitHub", url: "https://github.com/a/b", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "SO", url: "https://stackoverflow.com/questions/1", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, title: "Site A", url: "https://example.org/one", groupId: -1 },
      { id: 13, windowId: 1, index: 3, active: false, pinned: false, title: "Site B", url: "https://example.org/two", groupId: -1 },
      { id: 14, windowId: 1, index: 4, active: false, pinned: false, title: "Pinned GitHub", url: "https://github.com/pinned", groupId: -1 },
      { id: 15, windowId: 1, index: 5, active: false, pinned: false, title: "Manual GitHub", url: "https://github.com/manual", groupId: 99 },
    ],
    groups: [{ id: 99, windowId: 1, title: "MyProject", color: "yellow", collapsed: false }],
  });
  h.state.tabs.find((t) => t.id === 14).pinned = true;

  // Manual organize groups Dev (10,11) in blue and example (12,13), never touching pinned (14) or existing group 99 (15)
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-auto-organize" });
  assert.equal(res.ok, true);
  const devGroup = h.state.groups.find((g) => g.title === "Dev");
  const siteGroup = h.state.groups.find((g) => g.title === "example");
  assert.ok(devGroup, "Expected Dev semantic group");
  assert.equal(devGroup.color, "blue");
  assert.ok(siteGroup, "Expected example same-site fallback group");
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, devGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, devGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 14).groupId, -1);
  assert.equal(h.state.tabs.find((t) => t.id === 15).groupId, 99);

  // Manually ungrouping tab 10 marks it detached; remaining 1-tab Dev group stays intact
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-ungroup-or-tearoff" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, -1);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, devGroup.id);

  // Toggle auto-grouping off and back on persists in chrome.storage.local
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle-auto" });
  assert.equal(res.ok, true);
  assert.equal(res.enabled, false);
  assert.equal(h.state.storage.omarchrome_auto_group_enabled, false);

  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle-auto" });
  assert.equal(res.ok, true);
  assert.equal(res.enabled, true);
  assert.equal(h.state.storage.omarchrome_auto_group_enabled, true);
});

test("Background: group-sync-rules triggers native host classifier and organizes matching tabs", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "Portal", url: "https://app.corp.test/home", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "Docs", url: "https://wiki.corp.test/doc", groupId: -1 },
    ],
    mockTabGroupRules: [{ name: "Work", color: "orange", patterns: ["*.corp.test"] }],
    mockSyncedRules: [{ name: "Work", color: "orange", patterns: ["*.corp.test"] }],
  });

  const res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-sync-rules" });
  assert.equal(res.ok, true);
  assert.equal(res.rulesCount, 1);
  assert.equal(res.domainsAnalyzed, 42);
  const workGroup = h.state.groups.find((g) => g.title === "Work");
  assert.ok(workGroup, "Expected Work group created from synced rules");
  assert.equal(workGroup.color, "orange");

  // One-click ungroup all removes all tabs from groups and marks them detached
  const ungrouped = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-ungroup-all" });
  assert.equal(ungrouped.ok, true);
  assert.equal(ungrouped.count, 2);
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, -1);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, -1);
});

test("Background: Other catch-all group, promotion from Other, Focus Mode, and assign-site", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "Misc A", url: "https://alpha-only.test/1", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "Misc B", url: "https://beta-only.test/1", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, title: "GitHub 1", url: "https://github.com/a", groupId: -1 },
      { id: 13, windowId: 1, index: 3, active: false, pinned: false, title: "GitHub 2", url: "https://github.com/b", groupId: -1 },
    ],
  });

  // 1. Auto-organize puts GitHub tabs into Dev and remaining 2 singletons into Other (grey)
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-auto-organize" });
  assert.equal(res.ok, true);
  const devGroup = h.state.groups.find((g) => g.title === "Dev");
  const otherGroup = h.state.groups.find((g) => g.title === "Other");
  assert.ok(devGroup, "Expected Dev group");
  assert.ok(otherGroup, "Expected Other catch-all group");
  assert.equal(otherGroup.color, "grey");
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, otherGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, otherGroup.id);

  // 2. Opening a second alpha-only.test tab promotes tab 10 out of Other into its own group, dissolving 1-tab Other
  h.state.tabs.push({
    id: 14,
    windowId: 1,
    index: 4,
    active: false,
    pinned: false,
    title: "Misc A2",
    url: "https://alpha-only.test/2",
    groupId: -1,
  });
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-auto-organize" });
  assert.equal(res.ok, true);
  const alphaGroup = h.state.groups.find((g) => g.title === "alpha-only");
  assert.ok(alphaGroup, "Expected tab 10 promoted out of Other into alpha-only group");
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, alphaGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 14).groupId, alphaGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 11).groupId, otherGroup.id, "1-tab Other group stays intact");

  // 3. Focus Mode collapses inactive groups and keeps active tab's group expanded
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle-focus" });
  assert.equal(res.ok, true);
  assert.equal(res.enabled, true);
  assert.equal(h.state.storage.omarchrome_focus_mode_enabled, true);
  assert.equal(alphaGroup.collapsed, false);
  assert.equal(devGroup.collapsed, true);

  // 4. Assign current site (alpha-only.test) to Work moves tabs 10 & 14 into Work
  res = await h.sendMessage({ type: "OMARCHROME_ASSIGN_SITE_CATEGORY", category: "Work" });
  assert.equal(res.ok, true);
  assert.equal(res.domain, "alpha-only.test");
  const workGroup = h.state.groups.find((g) => g.title === "Work");
  assert.ok(workGroup, "Expected Work group created by assign-site");
  assert.equal(h.state.tabs.find((t) => t.id === 10).groupId, workGroup.id);
  assert.equal(h.state.tabs.find((t) => t.id === 14).groupId, workGroup.id);
});

test("Background: v3 pinned double-tap guard, dual-window send & badges, Reading Stash, auto-snapshots, and Extension Manager", async () => {
  const mockExtensions = [
    { id: "ext-react", name: "React DevTools", version: "5.0", enabled: true, type: "extension", optionsUrl: "chrome-extension://ext-react/options.html", description: "Debug React" },
    { id: "ext-ublock", name: "uBlock", version: "1.5", enabled: false, type: "extension", optionsUrl: "", description: "Ad blocker" },
  ];
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: true, title: "Pinned Mail", url: "https://mail.google.com", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "Article 1", url: "https://blog.test/article-1?utm_source=x", groupId: -1 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, title: "Article 2", url: "https://blog.test/article-2", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, pinned: false, title: "Second Screen", url: "https://docs.test/guide", groupId: -1 },
    ],
  });

  // Inject chrome.management mock onto the harness sandbox
  h.chrome.management = {
    async getAll() {
      return mockExtensions.map((e) => ({ ...e }));
    },
    async get(id) {
      const found = mockExtensions.find((e) => e.id === id);
      if (!found) throw new Error("Not found");
      return { ...found };
    },
    async setEnabled(id, enabled) {
      const found = mockExtensions.find((e) => e.id === id);
      if (found) found.enabled = Boolean(enabled);
    },
  };

  // 1. Pinned tab double-tap Super+W guard: 1st press protects, 2nd press within 2s closes
  let res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "smart-close" });
  assert.equal(res.ok, true);
  assert.equal(res.protected, true);
  assert.ok(h.state.tabs.some((t) => t.id === 10), "Pinned tab must survive 1st press");

  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "smart-close" });
  assert.equal(res.ok, true);
  assert.equal(h.state.tabs.some((t) => t.id === 10), false, "Pinned tab closes on 2nd press within 2s");

  // Make tab 11 active in window 1
  h.state.tabs.find((t) => t.id === 11).active = true;

  // 2. Dual-monitor: palette data includes W1/W2 labels, and tab-send-other-window moves tab 11 to window 2
  const pal = await h.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(pal.ok, true);
  assert.equal(pal.data.tabs.find((t) => t.id === 11).windowLabel, "W1");
  assert.equal(pal.data.tabs.find((t) => t.id === 20).windowLabel, "W2");
  assert.equal(pal.data.extensions.length, 2);

  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "tab-send-other-window" });
  assert.equal(res.ok, true);
  assert.equal(res.targetWindowId, 2);

  // 3. Reading Stash: stash active tab 11 (now focused in window 2), export markdown, reopen & remove
  res = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "stash-active-tab" });
  assert.equal(res.ok, true);
  assert.equal(res.stashed, 1);
  assert.equal(h.state.storage.omarchrome_reading_stash.length, 1);

  const mdRes = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "stash-export-markdown" });
  assert.equal(mdRes.ok, true);
  assert.match(mdRes.text, /https:\/\/blog\.test\/article-1/);

  const stashId = h.state.storage.omarchrome_reading_stash[0].id;
  const openStashRes = await h.sendMessage({ type: "OMARCHROME_OPEN_STASH_ITEM", stashId });
  assert.equal(openStashRes.ok, true);
  assert.equal(h.state.storage.omarchrome_reading_stash.length, 0);

  // 4. Crash-proof Auto Snapshot: capture & restore multi-window snapshot
  const snapRes = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "snapshot-capture-now" });
  assert.equal(snapRes.ok, true);
  assert.ok(snapRes.snapshot.id);
  const restoreRes = await h.sendMessage({
    type: "OMARCHROME_RESTORE_SNAPSHOT",
    snapshotId: snapRes.snapshot.id,
  });
  assert.equal(restoreRes.ok, true);
  assert.ok(restoreRes.restoredWindows >= 1);

  // 5. Extension Manager & Extension Profiles
  const toggleExt = await h.sendMessage({ type: "OMARCHROME_TOGGLE_EXTENSION", extensionId: "ext-ublock" });
  assert.equal(toggleExt.ok, true);
  assert.equal(toggleExt.enabled, true);

  const saveProf = await h.sendMessage({ type: "OMARCHROME_SAVE_EXT_PROFILE", name: "FullDev" });
  assert.equal(saveProf.ok, true);
  assert.equal(saveProf.profile.enabledIds.length, 2);

  await h.sendMessage({ type: "OMARCHROME_TOGGLE_EXTENSION", extensionId: "ext-react" });
  assert.equal(mockExtensions[0].enabled, false);

  const applyProf = await h.sendMessage({
    type: "OMARCHROME_APPLY_EXT_PROFILE",
    profileId: saveProf.profile.id,
  });
  assert.equal(applyProf.ok, true);
  assert.equal(mockExtensions[0].enabled, true);
});

test("Background: v4 safe collapse focuses ungrouped/pinned tab (or new tab) instead of jumping into another group", async () => {
  // Case 1: ungrouped tab exists -> collapsing active group activates ungrouped tab
  const h1 = createBackgroundHarness({
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "G1 Tab", url: "https://a.test", groupId: 101 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "G2 Tab", url: "https://b.test", groupId: 102 },
      { id: 12, windowId: 1, index: 2, active: false, pinned: false, title: "Free Tab", url: "https://free.test", groupId: -1 },
    ],
    groups: [
      { id: 101, windowId: 1, title: "Dev", color: "blue", collapsed: false },
      { id: 102, windowId: 1, title: "AI", color: "purple", collapsed: false },
    ],
  });

  let res = await h1.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle" });
  assert.equal(res.ok, true);
  assert.equal(h1.state.groups.find((g) => g.id === 101).collapsed, true);
  assert.equal(h1.state.tabs.find((t) => t.id === 12).active, true, "Should focus ungrouped tab 12");
  assert.equal(h1.state.tabs.find((t) => t.id === 11).active, false, "Must not jump into group 102");

  // Case 2: all tabs are in groups -> creates a neutral new tab before collapsing
  const h2 = createBackgroundHarness({
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: false, title: "G1 Tab", url: "https://a.test", groupId: 101 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "G2 Tab", url: "https://b.test", groupId: 102 },
    ],
    groups: [
      { id: 101, windowId: 1, title: "Dev", color: "blue", collapsed: false },
      { id: 102, windowId: 1, title: "AI", color: "purple", collapsed: false },
    ],
  });
  res = await h2.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle" });
  assert.equal(res.ok, true);
  assert.equal(h2.state.calls.tabsCreate.length, 1, "Should create neutral new tab when all tabs are grouped");
  assert.equal(h2.state.groups.find((g) => g.id === 101).collapsed, true);
});

test("Palette: URL rows render MV3 _favicon icons and non-URL rows render semantic SVG icons", async () => {
  const bg = createBackgroundHarness({
    tabs: [
      {
        id: 10,
        windowId: 1,
        index: 0,
        active: true,
        title: "GitHub",
        url: "https://github.com/omarchrome",
        favIconUrl: "https://github.githubassets.com/favicons/favicon.svg",
        groupId: -1,
        pinned: false,
        mutedInfo: { muted: false },
      },
      {
        id: 11,
        windowId: 1,
        index: 1,
        active: false,
        title: "Extensions",
        url: "chrome://extensions",
        favIconUrl: "",
        groupId: -1,
        pinned: false,
        mutedInfo: { muted: false },
      },
    ],
  });

  const palData = await bg.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(palData.ok, true);
  assert.equal(
    palData.data.tabs.find((t) => t.id === 10).favIconUrl,
    "https://github.githubassets.com/favicons/favicon.svg"
  );
  assert.equal(palData.data.tabs.find((t) => t.id === 11).favIconUrl, "");

  const h = createContentHarness({
    paletteData: {
      activeTabId: 10,
      tabs: palData.data.tabs,
      sessions: [{ id: "s1", name: "Work Session", tabs: [{ title: "Docs", url: "https://docs.example.com" }] }],
      stash: [{ id: "st1", title: "Saved Article", url: "https://blog.example.com/post" }],
      snapshots: [{ id: "sn1", createdAt: Date.now(), windowCount: 1, tabCount: 3 }],
      extensions: [{ id: "e1", name: "Test Ext", enabled: true }],
      extensionProfiles: [{ id: "ep1", name: "Focus Profile", enabledIds: ["e1"] }],
      bookmarks: [{ id: "b1", title: "Arch Linux", url: "https://archlinux.org" }],
      history: [{ id: "h1", title: "MDN Docs", url: "https://developer.mozilla.org", lastVisitTime: 100 }],
    },
  });

  await h.togglePalette();
  const { input, list } = h.getPaletteEls();

  // 1. HTTPS tab -> <img class="oc-item-favicon"> pointing to MV3 _favicon endpoint
  const githubRow = list.children[0];
  const githubIconWrap = githubRow.querySelectorAll(".oc-item-icon")[0];
  assert.ok(githubIconWrap, "HTTPS tab row should render .oc-item-icon");
  const githubImg = githubIconWrap.querySelectorAll(".oc-item-favicon")[0];
  assert.ok(githubImg, "HTTPS tab row should render .oc-item-favicon image");
  const parsedUrl = new URL(githubImg.src);
  assert.equal(parsedUrl.protocol, "chrome-extension:");
  assert.equal(parsedUrl.host, "test-id");
  assert.equal(parsedUrl.pathname, "/_favicon/");
  assert.equal(parsedUrl.searchParams.get("pageUrl"), "https://github.com/omarchrome");
  assert.equal(parsedUrl.searchParams.get("size"), "32");

  // Triggering error on the image falls back cleanly to semantic globe SVG icon
  githubImg.dispatch("error");
  assert.equal(githubIconWrap.querySelectorAll(".oc-item-favicon").length, 0);
  const fallbackSvg = githubIconWrap.querySelectorAll("svg")[0];
  assert.ok(fallbackSvg);
  assert.equal(fallbackSvg.getAttribute("data-icon"), "globe");

  // 2. chrome:// tab -> renders fallback globe SVG directly without <img>
  const extRow = list.children[1];
  const extIconWrap = extRow.querySelectorAll(".oc-item-icon")[0];
  assert.ok(extIconWrap, "chrome:// tab row should render .oc-item-icon");
  assert.equal(extIconWrap.querySelectorAll(".oc-item-favicon").length, 0);
  assert.equal(extIconWrap.querySelectorAll("svg")[0]?.getAttribute("data-icon"), "globe");

  // 3. Stash, Bookmark, History rows use real _favicon <img>
  for (const [query, expectedUrl] of [
    ["Saved Article", "https://blog.example.com/post"],
    ["Arch Linux", "https://archlinux.org"],
    ["MDN Docs", "https://developer.mozilla.org"],
  ]) {
    input.value = query;
    input.dispatch("input");
    const img = list.children[0]?.querySelectorAll(".oc-item-favicon")[0];
    assert.ok(img, `Expected _favicon <img> for ${query}`);
    assert.equal(new URL(img.src).searchParams.get("pageUrl"), expectedUrl);
  }

  // 4. Actions and non-URL entities render exact semantic SVG icons
  for (const [query, expectedIcon] of [
    ["Tab: Toggle Mute", "mute"],
    ["Tab: Toggle Pin", "pin"],
    ["Media: Toggle Video Picture-in-Picture", "pip"],
    ["Shortcuts Cheatsheet", "keyboard"],
    ["Layout: Vertical Tabs", "layout-vertical"],
    ["Work Session", "layers"],
    ["Test Ext", "puzzle"],
    ["Focus Profile", "sliders"],
  ]) {
    input.value = query;
    input.dispatch("input");
    const svg = list.children[0]?.querySelectorAll("svg")[0];
    assert.ok(svg, `Expected semantic SVG icon for ${query}`);
    assert.equal(svg.getAttribute("data-icon"), expectedIcon, `Semantic icon mismatch for ${query}`);
  }
});

test("Palette: ArrowLeft and ArrowRight switch category tabs when input is empty or with Alt", async () => {
  const h = createContentHarness({
    paletteData: {
      activeTabId: 1,
      tabs: [
        { id: 1, windowId: 1, title: "GitHub", url: "https://github.com", active: true, pinned: false, muted: false, groupTitle: "" },
        { id: 2, windowId: 1, title: "Hyprland Wiki", url: "https://wiki.hyprland.org", active: false, pinned: false, muted: false, groupTitle: "" },
      ],
      extensions: [{ id: "e1", name: "uBlock", enabled: true }],
      bookmarks: [],
      history: [],
    },
  });
  await h.togglePalette();
  const { input, list } = h.getPaletteEls();
  const badges = () => list.children.map((r) => r.querySelectorAll(".oc-badge")[0]?.textContent);
  const sendKey = (key, extra = {}) => {
    let prevented = false;
    input.dispatch("keydown", {
      key,
      preventDefault() { prevented = true; },
      stopPropagation() {},
      ...extra,
    });
    return prevented;
  };

  // Initially on "all": includes both Tab and Action items
  assert.ok(badges().includes("Tab") && badges().includes("Action"));

  // Empty input: ArrowRight moves all -> tabs -> actions; ArrowLeft moves actions -> tabs -> all -> extensions (wrap)
  assert.equal(sendKey("ArrowRight"), true);
  assert.deepEqual(badges(), ["Tab", "Tab"]);

  assert.equal(sendKey("ArrowRight"), true);
  assert.ok(badges().length > 0 && badges().every((b) => b === "Action"));

  assert.equal(sendKey("ArrowLeft"), true);
  assert.deepEqual(badges(), ["Tab", "Tab"]);
  assert.equal(sendKey("ArrowLeft"), true);
  assert.ok(badges().includes("Tab") && badges().includes("Action"));
  assert.equal(sendKey("ArrowLeft"), true);
  assert.deepEqual(badges(), ["Extension"]);

  // Non-empty input: plain ArrowRight preserves text caret editing (does not switch category)
  input.value = "ublock";
  input.dispatch("input");
  assert.equal(sendKey("ArrowRight"), false);
  assert.deepEqual(badges(), ["Extension"]);

  // Non-empty input + Alt+ArrowRight switches category (extensions -> all)
  input.value = "hyprland wiki";
  input.dispatch("input");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].className, "oc-empty");
  assert.equal(sendKey("ArrowRight", { altKey: true }), true);
  assert.deepEqual(badges(), ["Tab"]);
});

test("Palette: installed extensions resolve icons via native host without calling fetch on chrome:// URLs", async () => {
  let fetchCalls = 0;
  const hostDataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const mockExtensions = [
    {
      id: "ext-ok",
      type: "extension",
      name: "uBlock Origin",
      version: "1.60.0",
      enabled: true,
      icons: [
        { size: 16, url: "chrome://extension-icon/ext-ok/16/0" },
        { size: 32, url: "chrome://extension-icon/ext-ok/32/0" },
        { size: 128, url: "chrome://extension-icon/ext-ok/128/0" },
      ],
    },
    {
      id: "ext-blocked",
      type: "extension",
      name: "Private Helper",
      version: "0.1.0",
      enabled: false,
      icons: [{ size: 48, url: "chrome://extension-icon/ext-blocked/48/0" }],
    },
  ];
  const bg = createBackgroundHarness({
    hostExtensionIcons: {
      "ext-ok": hostDataUrl,
    },
    async fetch() {
      fetchCalls += 1;
      throw new Error("Should never fetch chrome:// URLs");
    },
  });
  bg.chrome.management = {
    async getAll() {
      return mockExtensions.map((e) => ({ ...e }));
    },
  };

  const pal1 = await bg.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(pal1.ok, true);
  const extOk = pal1.data.extensions.find((e) => e.id === "ext-ok");
  const extBlocked = pal1.data.extensions.find((e) => e.id === "ext-blocked");
  assert.equal(extOk.iconUrl, "chrome://extension-icon/ext-ok/32/0");
  assert.equal(extOk.iconDataUrl, hostDataUrl);
  assert.equal(extBlocked.iconUrl, "chrome://extension-icon/ext-blocked/48/0");
  assert.equal(extBlocked.iconDataUrl, "");
  assert.equal(fetchCalls, 0, "Must never call fetch() on chrome://extension-icon/ URLs");

  // Content script renders data:image/png for ext-ok and puzzle SVG for ext-blocked (never chrome://)
  const h = createContentHarness({
    paletteData: {
      activeTabId: 1,
      tabs: [],
      extensions: pal1.data.extensions,
      bookmarks: [],
      history: [],
    },
  });
  await h.togglePalette();
  const { input, list } = h.getPaletteEls();

  input.value = "uBlock Origin";
  input.dispatch("input");
  const okImg = list.children[0]?.querySelectorAll(".oc-item-favicon")[0];
  assert.ok(okImg, "Extension with iconDataUrl should render <img>");
  assert.equal(okImg.src, extOk.iconDataUrl);

  input.value = "Private Helper";
  input.dispatch("input");
  assert.equal(list.children[0]?.querySelectorAll(".oc-item-favicon").length, 0);
  assert.equal(list.children[0]?.querySelectorAll("svg")[0]?.getAttribute("data-icon"), "puzzle");
});

test("Palette: preserves natural tab order with colored group tags and Focus Mode collapses groups even on ungrouped tabs", async () => {
  const bg = createBackgroundHarness({
    tabs: [
      { id: 1, windowId: 1, index: 0, active: true, pinned: false, title: "Free Page", url: "https://free.example", groupId: -1 },
      { id: 2, windowId: 1, index: 1, active: false, pinned: false, title: "GitHub PR", url: "https://github.com/org/repo", groupId: 10 },
      { id: 3, windowId: 1, index: 2, active: false, pinned: false, title: "Claude Chat", url: "https://claude.ai", groupId: 20 },
      { id: 4, windowId: 1, index: 3, active: false, pinned: false, title: "MDN Docs", url: "https://developer.mozilla.org", groupId: 10 },
    ],
    groups: [
      { id: 10, windowId: 1, title: "Dev", color: "blue", collapsed: false },
      { id: 20, windowId: 1, title: "AI", color: "purple", collapsed: false },
    ],
  });

  // 1. Toggle Focus Mode while active tab (1) is ungrouped -> must collapse ALL inactive groups
  const focusRes = await bg.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-toggle-focus" });
  assert.equal(focusRes.ok, true);
  assert.equal(focusRes.enabled, true);
  assert.equal(bg.state.groups.find((g) => g.id === 10).collapsed, true);
  assert.equal(bg.state.groups.find((g) => g.id === 20).collapsed, true);

  // 2. Activating tab 2 in Dev group expands Dev and keeps AI collapsed
  bg.fireTabActivated(1, 2);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bg.state.groups.find((g) => g.id === 10).collapsed, false);
  assert.equal(bg.state.groups.find((g) => g.id === 20).collapsed, true);

  // 3. Activating ungrouped tab 1 again auto-collapses Dev as well
  bg.fireTabActivated(1, 1);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bg.state.groups.find((g) => g.id === 10).collapsed, true);
  assert.equal(bg.state.groups.find((g) => g.id === 20).collapsed, true);

  // 4. Palette defaults to All; ArrowRight switches to Tabs in natural order with colored group tags
  const pal = await bg.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  const h = createContentHarness({ paletteData: pal.data });
  await h.togglePalette();
  const { input, list } = h.getPaletteEls();

  input.dispatch("keydown", { key: "ArrowRight", preventDefault() {}, stopPropagation() {} });
  assert.equal(list.querySelectorAll(".oc-group-header").length, 0);
  const items = list.querySelectorAll(".oc-item");
  assert.deepEqual(
    items.map((r) => r.querySelectorAll(".oc-item-title")[0]?.textContent),
    ["Free Page", "GitHub PR", "Claude Chat", "MDN Docs"]
  );
  const devTag = items[1].querySelectorAll(".oc-tag-group")[0];
  assert.ok(devTag);
  assert.equal(devTag.getAttribute("data-group-color"), "blue");
});

test("Background: tabs opened via link from another page (openerTabId) are not hijacked into another group by auto-grouping", async () => {
  const h = createBackgroundHarness({
    tabs: [
      { id: 1, windowId: 1, index: 0, active: false, pinned: false, title: "Repo", url: "https://github.com/org/repo", groupId: 10 },
      { id: 2, windowId: 1, index: 1, active: false, pinned: false, title: "Docs", url: "https://developer.mozilla.org", groupId: 10 },
      { id: 3, windowId: 1, index: 2, active: true, pinned: false, title: "Article", url: "https://news.example.com/post", groupId: -1 },
      { id: 4, windowId: 1, index: 3, active: false, pinned: false, title: "Linked GitHub Issue", url: "https://github.com/org/repo/issues/1", groupId: -1, openerTabId: 3 },
    ],
    groups: [
      { id: 10, windowId: 1, title: "Dev", color: "blue", collapsed: true },
    ],
  });

  // Trigger background auto-grouping (non-forced) as happens on tabs.onUpdated
  h.fireTabUpdated(4, { status: "complete" }, h.state.tabs.find((t) => t.id === 4));
  await h.flushTimers();

  // Child tab 4 opened from tab 3 must stay ungrouped (not teleported into collapsed Dev group 10)
  assert.equal(h.state.tabs.find((t) => t.id === 4).groupId, -1);

  // Explicit manual "Group: Auto-Group Tabs by Type" still organizes it on demand
  const manualRes = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "group-auto-organize" });
  assert.equal(manualRes.ok, true);
  assert.equal(h.state.tabs.find((t) => t.id === 4).groupId, 10);
});

test("Palette & Stash: MRU tab ordering by lastAccessed, AUDIO badge, port-preserving URL, and stash-stale-tabs", async () => {
  const now = Date.now();
  const h = createBackgroundHarness({
    tabs: [
      { id: 1, windowId: 1, index: 0, active: false, pinned: false, audible: false, title: "Old Article", url: "https://blog.example.com/old", lastAccessed: now - 6 * 3600 * 1000, groupId: -1 },
      { id: 2, windowId: 1, index: 1, active: false, pinned: true, audible: false, title: "Pinned Old", url: "https://mail.example.com", lastAccessed: now - 8 * 3600 * 1000, groupId: -1 },
      { id: 3, windowId: 1, index: 2, active: false, pinned: false, audible: true, title: "Music Stream", url: "https://music.example.com", lastAccessed: now - 5 * 3600 * 1000, groupId: -1 },
      { id: 4, windowId: 1, index: 3, active: false, pinned: false, audible: false, title: "Local App", url: "http://localhost:3000/dashboard", lastAccessed: now - 2 * 60 * 1000, groupId: -1 },
      { id: 5, windowId: 1, index: 4, active: true, pinned: false, audible: false, title: "Current Work", url: "https://github.com/org/repo", lastAccessed: now, groupId: -1 },
    ],
  });

  // 1. getPaletteData returns tabs sorted by MRU (most recently accessed first)
  const pal = await h.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(pal.ok, true);
  assert.deepEqual(
    pal.data.tabs.map((t) => t.id),
    [5, 4, 3, 1, 2]
  );

  // 2. Content palette renders AUDIO tag, port in localhost subtitle, and relative age
  const ch = createContentHarness({ paletteData: pal.data });
  await ch.togglePalette();
  const { list } = ch.getPaletteEls();
  const tabRows = list.querySelectorAll(".oc-item").slice(0, 5);
  assert.equal(tabRows[0].querySelectorAll(".oc-item-title")[0]?.textContent, "Current Work");
  assert.equal(tabRows[1].querySelectorAll(".oc-item-title")[0]?.textContent, "Local App");
  assert.match(tabRows[1].querySelectorAll(".oc-item-subtitle")[0]?.textContent || "", /2m · localhost:3000\/dashboard/);
  assert.ok(tabRows[2].querySelectorAll(".oc-tag-audio").length === 1, "Audible tab should render .oc-tag-audio");

  // 3. stash-stale-tabs stashes ONLY tab 1 (unpinned, inactive, non-audible, idle 4h+)
  const stashRes = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "stash-stale-tabs" });
  assert.equal(stashRes.ok, true);
  assert.equal(stashRes.stashed, 1);
  assert.deepEqual(
    h.state.tabs.map((t) => t.id),
    [2, 3, 4, 5]
  );
  assert.equal(h.state.storage.omarchrome_reading_stash.length, 1);
  assert.equal(h.state.storage.omarchrome_reading_stash[0].url, "https://blog.example.com/old");
});

test("Background: snapshots are recorded independently per browser window with per-window restore", async () => {
  const h = createBackgroundHarness({
    windows: [
      { id: 1, type: "normal", focused: true },
      { id: 2, type: "normal", focused: false },
    ],
    tabs: [
      { id: 10, windowId: 1, index: 0, active: true, pinned: true, title: "W1 Main", url: "https://w1.example.com/a", groupId: -1 },
      { id: 11, windowId: 1, index: 1, active: false, pinned: false, title: "W1 Docs", url: "https://w1.example.com/b", groupId: -1 },
      { id: 20, windowId: 2, index: 0, active: true, pinned: false, title: "W2 Dashboard", url: "https://w2.example.com/c", groupId: -1 },
    ],
  });

  const capRes = await h.sendMessage({ type: "OMARCHROME_EXECUTE_ACTION", actionId: "snapshot-capture-now" });
  assert.equal(capRes.ok, true);
  assert.equal(capRes.snapshots.length, 2, "Expected one snapshot per browser window");

  const snapW1 = capRes.snapshots.find((s) => s.windowId === 1);
  const snapW2 = capRes.snapshots.find((s) => s.windowId === 2);
  assert.ok(snapW1 && snapW2);
  assert.equal(snapW1.windowLabel, "W1");
  assert.equal(snapW1.windowTitle, "W1 Main");
  assert.equal(snapW1.windowCount, 1);
  assert.equal(snapW1.tabCount, 2);
  assert.equal(snapW2.windowLabel, "W2");
  assert.equal(snapW2.windowTitle, "W2 Dashboard");
  assert.equal(snapW2.tabCount, 1);

  // Restoring snapW2 restores ONLY Window 2 (1 window with W2's URL)
  const restoreRes = await h.sendMessage({ type: "OMARCHROME_RESTORE_SNAPSHOT", snapshotId: snapW2.id });
  assert.equal(restoreRes.ok, true);
  assert.equal(restoreRes.restoredWindows, 1);
  assert.equal(h.state.calls.windowsCreate.length, 1);
  assert.equal(h.state.calls.windowsCreate[0].url, "https://w2.example.com/c");

  // Snapshots older than 7 days are pruned and total stored snapshots are capped at 10
  const now = Date.now();
  const seeded = [
    { id: "expired-old", createdAt: now - 8 * 24 * 3600 * 1000, windowCount: 1, tabCount: 2, windows: [] },
    ...Array.from({ length: 12 }, (_, idx) => ({
      id: `fresh-${idx}`,
      createdAt: now - (idx + 1) * 3600 * 1000,
      windowCount: 1,
      tabCount: 2,
      windows: [],
    })),
  ];
  h.state.storage.omarchrome_auto_snapshots = seeded;
  const pal = await h.sendMessage({ type: "OMARCHROME_GET_PALETTE_DATA" });
  assert.equal(pal.data.snapshots.length, 10);
  assert.ok(!pal.data.snapshots.some((s) => s.id === "expired-old"));
});
