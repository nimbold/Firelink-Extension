const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const popupI18n = require("../popup/locales.js");
const captureRulesApi = require("../capture-rules.js");
const popupSource = fs.readFileSync(path.join(__dirname, "..", "popup", "popup.js"), "utf8");

function createPopupFixture({
  activeTabs = [{ id: 42, url: "https://example.com/watch" }],
  storage = {},
  manifest = null,
  signedFetch = async () => ({ ok: true })
} = {}) {
  const elements = new Map();
  const messages = [];
  const messageCallbacks = [];
  const timers = [];
  let optionsOpened = 0;
  let domReady;
  const runtime = {
    lastError: null,
    getManifest: manifest ? () => manifest : undefined,
    openOptionsPage(callback) {
      optionsOpened += 1;
      callback?.();
    },
    getURL(relativePath) {
      return `chrome-extension://test/${relativePath}`;
    },
    sendMessage(message, callback) {
      messages.push(message);
      messageCallbacks.push(callback);
    }
  };

  const makeElement = () => ({
    addEventListener(type, listener) {
      this.listeners ||= {};
      this.listeners[type] = listener;
    },
    setAttribute() {},
    querySelector() { return makeElement(); },
    replaceChildren() {},
    classList: { add() {}, remove() {} },
    dataset: {},
    style: {},
    closest() { return null; },
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: ""
  });

  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label"
  ];
  ids.forEach(id => elements.set(id, makeElement()));
  const statusIndicator = makeElement();
  const statusText = makeElement();
  elements.set("__statusIndicator", statusIndicator);
  elements.set("__statusText", statusText);
  elements.get("connection-status").querySelector = (selector) =>
    selector === ".status-text" ? statusText : statusIndicator;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") domReady = listener;
      },
      getElementById(id) { return elements.get(id); },
      createElement() { return makeElement(); }
    },
    window: {
      matchMedia() {
        return { matches: false, addEventListener() {}, addListener() {} };
      }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkCaptureRules: captureRulesApi,
    FirelinkProtocol: { signedFetch },
    chrome: {
      runtime,
      tabs: {
        query(_query, callback) {
          callback(activeTabs);
        }
      },
      storage: {
        local: {
          get(_keys, callback) {
            callback({ globalCapture: false, siteToggles: {}, extensionToken: "", ...storage });
          },
          set(_value, callback) { callback?.(); }
        },
        onChanged: { addListener() {} }
      }
    },
    setTimeout(callback, delay) {
      const timer = { callback, delay, active: true };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (timer) timer.active = false;
    }
  });

  vm.runInContext(popupSource, context);
  domReady();

  return {
    elements,
    messages,
    messageCallbacks,
    timers,
    runtime,
    getOptionsOpened: () => optionsOpened,
    ready: new Promise(resolve => setImmediate(resolve))
  };
}

test("matches Firelink's supported locale and theme sets", () => {
  assert.deepEqual(popupI18n.localeCodes, ["en", "zh-CN", "he", "fa", "uk", "ru"]);
  assert.deepEqual(popupI18n.languagePreferences, ["system", "en", "zh-CN", "he", "fa", "uk", "ru"]);
  assert.deepEqual(popupI18n.themes, ["system", "light", "dark", "dracula", "nord"]);
  assert.equal(popupI18n.catalogs.he.direction, "rtl");
  assert.equal(popupI18n.catalogs.fa.direction, "rtl");
  assert.equal(popupI18n.catalogs.uk.direction, "ltr");
});

test("resolves browser language tags like the desktop app", () => {
  assert.equal(popupI18n.resolveLocale("en-US"), "en");
  assert.equal(popupI18n.resolveLocale("zh-Hans-CN"), "zh-CN");
  assert.equal(popupI18n.resolveLocale("iw-IL"), "he");
  assert.equal(popupI18n.resolveLocale("fa-IR"), "fa");
  assert.equal(popupI18n.resolveLocale("uk-UA"), "uk");
  assert.equal(popupI18n.resolveLocale("ru-RU"), "ru");
  assert.equal(popupI18n.resolveLocale("de-DE"), "en");
});

test("guards persisted language and theme values", () => {
  assert.equal(popupI18n.normalizeLanguagePreference("fa"), "fa");
  assert.equal(popupI18n.normalizeLanguagePreference("not-a-locale"), "system");
  assert.equal(popupI18n.normalizeTheme("dracula"), "dracula");
  assert.equal(popupI18n.normalizeTheme("not-a-theme"), "system");
});

test("keeps every popup catalog structurally identical", () => {
  const englishKeys = Object.keys(popupI18n.catalogs.en).sort();
  for (const locale of popupI18n.localeCodes) {
    assert.deepEqual(Object.keys(popupI18n.catalogs[locale]).sort(), englishKeys, locale);
    assert.ok(popupI18n.catalogs[locale].pasteTokenPlaceholder.length <= 16, `${locale} token placeholder should fit the compact input`);
    assert.deepEqual(
      Object.keys(popupI18n.catalogs[locale].languageNames).sort(),
      popupI18n.localeCodes.slice().sort(),
      `${locale} language names`
    );
    assert.deepEqual(
      Object.keys(popupI18n.catalogs[locale].themes).sort(),
      popupI18n.themes.slice().sort(),
      `${locale} theme names`
    );
    assert.deepEqual(
      Object.keys(popupI18n.catalogs[locale].contextMenu).sort(),
      ["downloadLink", "downloadSelectedLinks", "fetchMedia"],
      `${locale} context menu labels`
    );
    assert.deepEqual(
      Object.keys(popupI18n.catalogs[locale].notifications).sort(),
      Object.keys(popupI18n.catalogs.en.notifications).sort(),
      `${locale} notification labels`
    );
    assert.deepEqual(
      Object.keys(popupI18n.catalogs[locale].options).sort(),
      Object.keys(popupI18n.catalogs.en.options).sort(),
      `${locale} options labels`
    );
  }
});

test("keeps popup localization and disclosure wiring safe for packaging", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "popup", "popup.html"), "utf8");
  const popupSource = fs.readFileSync(path.join(__dirname, "..", "popup", "popup.js"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "..", "popup", "styles.css"), "utf8");

  assert.match(html, /locales\.js/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-controls="pairing-content"/);
  assert.match(html, /id="media-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.doesNotMatch(popupSource, /innerHTML/);
  assert.match(popupSource, /connectionRequestId/);
  assert.match(popupSource, /isCurrentRequest/);
  assert.match(popupSource, /storage\.onChanged\?\.addListener/);
  assert.match(popupSource, /storageChangedDuringLoad/);
  assert.match(popupSource, /addEventListener\('change', onSystemThemeChange\)/);
  assert.match(styles, /:root\[data-theme="light"\]/);
  assert.match(styles, /:root\[data-theme="dracula"\]/);
  assert.match(styles, /:root\[data-theme="nord"\]/);
  assert.match(styles, /\.pairing-header-copy\s*\{[\s\S]*flex: 1/);
  assert.match(styles, /overflow-wrap: anywhere/);
  assert.match(styles, /overflow-y: auto/);
});

test("popup toolbar Fetch media requests an active-tab handoff and prevents ambiguous retries", async () => {
  const fixture = createPopupFixture();
  await fixture.ready;

  const fetchButton = fixture.elements.get("fetch-media-btn");
  const mediaStatus = fixture.elements.get("media-status");
  assert.equal(fetchButton.disabled, false);

  fetchButton.listeners.click();

  assert.equal(fetchButton.disabled, true);
  assert.equal(mediaStatus.textContent, popupI18n.catalogs.en.discovering);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.messages)), [
    { action: "fetchMediaForActiveTab", tabId: 42, pageUrl: "https://example.com/watch" }
  ]);

  fixture.messageCallbacks[0]({ ok: true, ambiguous: false });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(mediaStatus.textContent, popupI18n.catalogs.en.opened);
  assert.equal(fetchButton.disabled, true);
  const successTimer = fixture.timers.find(timer => timer.active && timer.delay === 8000);
  assert.ok(successTimer, "successful handoff should schedule the status reset");
  successTimer.callback();
  assert.equal(fetchButton.disabled, false);
  assert.equal(mediaStatus.textContent, "example.com");

  fetchButton.listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.messages)), [
    { action: "fetchMediaForActiveTab", tabId: 42, pageUrl: "https://example.com/watch" },
    { action: "fetchMediaForActiveTab", tabId: 42, pageUrl: "https://example.com/watch" }
  ]);
  fixture.messageCallbacks[1]({ ok: false, ambiguous: true });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(mediaStatus.textContent, popupI18n.catalogs.en.mediaAmbiguous);
  assert.equal(fetchButton.disabled, true);
});

test("popup refreshes the tab after navigation and waits for a new click", async () => {
  const activeTabs = [{ id: 42, url: "https://example.com/first" }];
  const fixture = createPopupFixture({ activeTabs });
  await fixture.ready;
  const fetchButton = fixture.elements.get("fetch-media-btn");

  fetchButton.listeners.click();
  activeTabs[0] = { id: 42, url: "https://example.com/second" };
  fixture.messageCallbacks[0]({ ok: false, staleTab: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.messages.length, 1);
  assert.equal(fetchButton.disabled, false);

  fetchButton.listeners.click();
  assert.equal(fixture.messages[1].pageUrl, "https://example.com/second");
});

test("popup disables Fetch media on tabs with embedded URL credentials", async () => {
  const fixture = createPopupFixture({
    activeTabs: [{ id: 10, url: "https://user:pass@example.com/video" }]
  });
  await fixture.ready;
  await new Promise(resolve => setImmediate(resolve));

  const fetchButton = fixture.elements.get("fetch-media-btn");
  const mediaStatus = fixture.elements.get("media-status");
  assert.equal(fetchButton.disabled, true);
  assert.equal(mediaStatus.textContent, popupI18n.catalogs.en.openWebPage);
});

test("popup keeps Fetch media disabled when its background reply is lost", async () => {
  const fixture = createPopupFixture();
  await fixture.ready;

  const fetchButton = fixture.elements.get("fetch-media-btn");
  const mediaStatus = fixture.elements.get("media-status");
  fetchButton.listeners.click();
  fixture.runtime.lastError = { message: "The message port closed before a response was received." };
  fixture.messageCallbacks[0]();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(mediaStatus.textContent, popupI18n.catalogs.en.mediaAmbiguous);
  assert.equal(fetchButton.disabled, true);
});

test("persists the first site exclusion when storage has no siteToggles key", async () => {
  const elements = new Map();
  const storageWrites = [];
  let domReady;
  const makeElement = () => ({
    addEventListener(type, listener) {
      this.listeners ||= {};
      this.listeners[type] = listener;
    },
    setAttribute() {},
    querySelector() { return makeElement(); },
    replaceChildren() {},
    classList: { add() {}, remove() {} },
    dataset: {},
    style: {},
    closest() { return null; },
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: ""
  });
  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label"
  ];
  ids.forEach(id => elements.set(id, makeElement()));
  const statusIndicator = makeElement();
  const statusText = makeElement();
  elements.set("__statusIndicator", statusIndicator);
  elements.set("__statusText", statusText);
  elements.get("connection-status").querySelector = (selector) =>
    selector === ".status-text" ? statusText : statusIndicator;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") domReady = listener;
      },
      getElementById(id) { return elements.get(id); },
      createElement() { return makeElement(); }
    },
    window: {
      matchMedia() {
        return { matches: false, addEventListener() {}, addListener() {} };
      }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkProtocol: { signedFetch: async () => ({ ok: true }) },
    chrome: {
      runtime: { lastError: null, sendMessage() {} },
      tabs: {
        query(_query, callback) {
          callback([{ url: "https://example.com/page" }]);
        }
      },
      storage: {
        local: {
          get(_keys, callback) {
            callback({ globalCapture: true, extensionToken: "" });
          },
          set(value, callback) {
            storageWrites.push(value);
            callback?.();
          }
        },
        onChanged: { addListener() {} }
      }
    },
    setTimeout,
    clearTimeout
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setImmediate(resolve));

  const siteToggle = elements.get("site-toggle");
  siteToggle.listeners.change({ target: { checked: true } });
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(storageWrites.at(-1))), {
    siteToggles: { "example.com": true }
  });
});

test("serializes pairing-token saves so the latest value wins", async () => {
  const elements = new Map();
  const tokenSetCalls = [];
  const pendingTokenSets = [];
  let domReady;
  const makeElement = () => ({
    addEventListener(type, listener) {
      this.listeners ||= {};
      this.listeners[type] = listener;
    },
    setAttribute() {},
    querySelector() { return makeElement(); },
    replaceChildren() {},
    classList: { add() {}, remove() {} },
    dataset: {},
    style: {},
    closest() { return null; },
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: ""
  });
  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label"
  ];
  ids.forEach(id => elements.set(id, makeElement()));
  const statusIndicator = makeElement();
  const statusText = makeElement();
  elements.set("__statusIndicator", statusIndicator);
  elements.set("__statusText", statusText);
  elements.get("connection-status").querySelector = (selector) =>
    selector === ".status-text" ? statusText : statusIndicator;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") domReady = listener;
      },
      getElementById(id) { return elements.get(id); },
      createElement() { return makeElement(); }
    },
    window: {
      matchMedia() {
        return { matches: false, addEventListener() {}, addListener() {} };
      }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkProtocol: { signedFetch: async () => ({ ok: true }) },
    chrome: {
      runtime: { lastError: null, sendMessage() {} },
      tabs: {
        query(_query, callback) { callback([]); }
      },
      storage: {
        local: {
          get(_keys, callback) {
            callback({ globalCapture: true, extensionToken: "" });
          },
          set(value) {
            if (Object.prototype.hasOwnProperty.call(value, "extensionToken")) {
              tokenSetCalls.push(value.extensionToken);
              return new Promise(resolve => pendingTokenSets.push(resolve));
            }
            return Promise.resolve();
          }
        },
        onChanged: { addListener() {} }
      }
    },
    setTimeout() { return 1; },
    clearTimeout() {}
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setImmediate(resolve));

  const tokenInput = elements.get("extension-token");
  const saveTokenButton = elements.get("save-token-btn");
  tokenInput.value = "old-token";
  tokenInput.listeners.input();
  saveTokenButton.listeners.click();
  tokenInput.value = "new-token";
  tokenInput.listeners.input();
  saveTokenButton.listeners.click();

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(tokenSetCalls, ["old-token"]);
  pendingTokenSets.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(tokenSetCalls, ["old-token", "new-token"]);
  pendingTokenSets.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tokenSetCalls.at(-1), "new-token");
});

test("rolls back optimistic settings when browser storage rejects", async () => {
  const elements = new Map();
  let domReady;
  const makeElement = () => ({
    addEventListener(type, listener) {
      this.listeners ||= {};
      this.listeners[type] = listener;
    },
    setAttribute() {},
    querySelector() { return makeElement(); },
    replaceChildren() {},
    classList: { add() {}, remove() {} },
    dataset: {},
    style: {},
    closest() { return null; },
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: ""
  });
  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label"
  ];
  ids.forEach(id => elements.set(id, makeElement()));
  const statusIndicator = makeElement();
  const statusText = makeElement();
  elements.set("__statusIndicator", statusIndicator);
  elements.set("__statusText", statusText);
  elements.get("connection-status").querySelector = (selector) =>
    selector === ".status-text" ? statusText : statusIndicator;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") domReady = listener;
      },
      getElementById(id) { return elements.get(id); },
      createElement() { return makeElement(); }
    },
    window: {
      matchMedia() {
        return { matches: false, addEventListener() {}, addListener() {} };
      }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkProtocol: { signedFetch: async () => ({ ok: true }) },
    chrome: {
      runtime: { lastError: null, sendMessage() {} },
      tabs: {
        query(_query, callback) { callback([]); }
      },
      storage: {
        local: {
          get(_keys, callback) {
            callback({ globalCapture: false, language: "system", theme: "system", extensionToken: "" });
          },
          set() {
            return Promise.reject(new Error("storage unavailable"));
          }
        },
        onChanged: { addListener() {} }
      }
    },
    setTimeout() { return 1; },
    clearTimeout() {}
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setImmediate(resolve));

  const globalToggle = elements.get("global-toggle");
  const languageSelect = elements.get("language-select");
  const themeSelect = elements.get("theme-select");
  globalToggle.checked = true;
  globalToggle.listeners.change({ target: globalToggle });
  languageSelect.value = "fa";
  languageSelect.listeners.change();
  themeSelect.value = "dark";
  themeSelect.listeners.change();

  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(globalToggle.checked, false);
  assert.equal(languageSelect.value, "system");
  assert.equal(themeSelect.value, "system");
});

test("popup summarizes capture rules, opens options page, and hides row without downloads permission", async () => {
  const filteredFixture = createPopupFixture({
    storage: {
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["dmg", "iso"],
        domains: ["blender.org"]
      }
    }
  });
  await filteredFixture.ready;

  assert.equal(
    filteredFixture.elements.get("capture-rules-summary").textContent,
    "≥ 500 MB · 2 ext · 1 domain"
  );
  filteredFixture.elements.get("capture-rules-btn").listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(filteredFixture.getOptionsOpened(), 1);

  const safariFixture = createPopupFixture({
    manifest: { permissions: ["contextMenus", "storage", "alarms", "activeTab", "scripting"] }
  });
  await safariFixture.ready;
  assert.equal(safariFixture.elements.get("capture-rules-btn").hidden, true);
});

test("popup distinguishes HTTP 426 (update required) and HTTP 503 (starting) from offline", async () => {
  const updateError = new Error("Update required");
  updateError.serverReached = true;
  updateError.status = 426;
  const updateFixture = createPopupFixture({
    storage: { extensionToken: "pairing-token" },
    signedFetch: async () => { throw updateError; }
  });
  await updateFixture.ready;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updateFixture.elements.get("__statusText").textContent, "Firelink Update Required");

  const startingError = new Error("Starting");
  startingError.serverReached = true;
  startingError.status = 503;
  const startingFixture = createPopupFixture({
    storage: { extensionToken: "pairing-token" },
    signedFetch: async () => { throw startingError; }
  });
  await startingFixture.ready;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(startingFixture.elements.get("__statusText").textContent, "Firelink Is Starting");
});

test("popup renders live transfers card, controls, exclusion summary, and detected stream picker", async () => {
  const controlsSent = [];
  const elements = new Map();
  const messages = [];
  const windowListeners = {};
  let domReady;

  const makeEl = (tag = "div") => ({
    tag,
    children: [],
    listeners: {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {} },
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: "",
    title: "",
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute() {},
    closest() { return null; },
    querySelector() { return makeEl(); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...nodes) { this.children = nodes; }
  });

  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label",
    "detected-streams-section", "detected-streams-heading", "detected-streams-list",
    "transfers-card", "transfers-heading", "transfers-speed", "speed-limit-pill",
    "transfers-list", "pause-all-btn", "resume-all-btn", "open-app-btn"
  ];
  ids.forEach(id => elements.set(id, makeEl()));
  const statusText = makeEl("span");
  elements.get("connection-status").querySelector = () => statusText;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, fn) { if (type === "DOMContentLoaded") domReady = fn; },
      getElementById(id) { return elements.get(id); },
      createElement(tag) { return makeEl(tag); }
    },
    window: {
      addEventListener(type, fn) { windowListeners[type] = fn; },
      matchMedia() { return { matches: false, addEventListener() {}, addListener() {} }; }
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    FirelinkPopupI18n: popupI18n,
    FirelinkCaptureRules: captureRulesApi,
    FirelinkProtocol: {
      signedFetch: async () => ({ ok: true }),
      fetchDesktopStatus: async () => ({
        activeCount: 1,
        queuedCount: 2,
        completedCount: 4,
        totalDownloadSpeedBps: 2 * 1024 * 1024,
        totalUploadSpeedBps: 0,
        speedLimit: "5 MB/s",
        activeTransfers: [{
          id: "dl-1",
          fileName: "ubuntu.iso",
          status: "downloading",
          fraction: 0.424,
          speed: "2.0 MB/s",
          eta: "1m"
        }]
      }),
      sendDesktopControl: async (_token, action) => {
        controlsSent.push(action);
        return { ok: true };
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(msg, cb) {
          messages.push(msg);
          if (msg.action === "getObservedMediaStreams") {
            cb({ ok: true, streams: [{ url: "https://cdn.example/master.m3u8", kind: "hls", master: true }] });
            return;
          }
          cb({ ok: true });
        }
      },
      tabs: {
        query(_q, cb) { cb([{ id: 7, url: "https://video.example/watch" }]); }
      },
      storage: {
        local: {
          get(_keys, cb) {
            cb({
              globalCapture: true,
              extensionToken: "pairing-token",
              captureRules: { mode: "all", excludedExtensions: ["pdf"] }
            });
          },
          set(_val, cb) { cb?.(); }
        }
      }
    }
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(elements.get("capture-rules-summary").textContent, "All downloads · 1 exclusion");
  assert.equal(elements.get("transfers-card").hidden, false);
  assert.equal(elements.get("transfers-speed").textContent, "↓ 2.0 MB/s");
  assert.equal(elements.get("speed-limit-pill").textContent, "Limit: 5 MB/s");
  assert.equal(elements.get("transfers-list").children.length, 1);
  assert.equal(elements.get("transfers-list").children[0].children[0].children[1].textContent, "42% · 2.0 MB/s");

  elements.get("pause-all-btn").listeners.click();
  elements.get("speed-limit-pill").listeners.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(controlsSent, ["pause-all", "toggle-speed-limit"]);
  assert.ok(messages.some(m => m.action === "syncActionBadge" && m.activeCount === 1));

  assert.equal(elements.get("detected-streams-section").hidden, false);
  assert.equal(elements.get("detected-streams-list").children.length, 1);
  const sendBtn = elements.get("detected-streams-list").children[0].children[2];
  sendBtn.listeners.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(messages.some(m => m.action === "sendObservedMediaStream" && m.url === "https://cdn.example/master.m3u8"));

  // Closing the popup must stop recursive status polling cleanly.
  windowListeners.pagehide?.();
});

test("popup uses savedToken during unsaved edits, deduplicates in-flight controls, and clears badge on control failure", async () => {
  const elements = new Map();
  const windowListeners = {};
  const controlTokens = [];
  const messages = [];
  let domReady = null;
  let releaseToggle = null;
  let failNextControl = false;

  const makeEl = (tag = "div") => ({
    tagName: tag,
    children: [],
    listeners: {},
    attributes: {},
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    title: "",
    className: "",
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute(name, val) { this.attributes[name] = val; },
    querySelector() { return null; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...nodes) { this.children = nodes; }
  });

  const ids = [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-downloads-row", "capture-rules-btn", "capture-rules-label",
    "capture-rules-summary", "settings-toggle", "settings-panel",
    "language-label", "theme-label", "language-select", "theme-select",
    "connection-status", "extension-token", "save-token-btn",
    "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label",
    "detected-streams-section", "detected-streams-heading", "detected-streams-list",
    "transfers-card", "transfers-heading", "transfers-speed", "speed-limit-pill",
    "transfers-list", "pause-all-btn", "resume-all-btn", "open-app-btn"
  ];
  ids.forEach(id => elements.set(id, makeEl()));
  const statusText = makeEl("span");
  elements.get("connection-status").querySelector = () => statusText;

  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      activeElement: null,
      documentElement: { dataset: {}, style: {} },
      addEventListener(type, fn) { if (type === "DOMContentLoaded") domReady = fn; },
      getElementById(id) { return elements.get(id); },
      createElement(tag) { return makeEl(tag); }
    },
    window: {
      addEventListener(type, fn) { windowListeners[type] = fn; },
      matchMedia() { return { matches: false, addEventListener() {}, addListener() {} }; }
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    FirelinkPopupI18n: popupI18n,
    FirelinkCaptureRules: captureRulesApi,
    FirelinkProtocol: {
      signedFetch: async () => ({ ok: true }),
      fetchDesktopStatus: async () => ({
        activeCount: 2,
        queuedCount: 0,
        completedCount: 0,
        totalDownloadSpeedBps: 1024,
        totalUploadSpeedBps: 0,
        speedLimit: "",
        activeTransfers: []
      }),
      sendDesktopControl: async (token, action) => {
        controlTokens.push([token, action]);
        if (failNextControl) {
          throw Object.assign(new Error("offline"), { serverReached: false });
        }
        if (action === "toggle-speed-limit") {
          await new Promise(resolve => { releaseToggle = resolve; });
        }
        return { ok: true };
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(msg, cb) {
          messages.push(msg);
          cb?.({ ok: true, streams: [] });
        }
      },
      tabs: {
        query(_q, cb) { cb([{ id: 9, url: "https://example.com" }]); }
      },
      storage: {
        local: {
          get(_keys, cb) {
            cb({ globalCapture: true, extensionToken: "saved-token" });
          },
          set(_val, cb) { cb?.(); }
        }
      }
    }
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setTimeout(resolve, 20));

  // Unsaved edits in the token field must not hijack desktop controls.
  elements.get("extension-token").value = "half-typed-unsaved";
  elements.get("speed-limit-pill").listeners.click();
  elements.get("speed-limit-pill").listeners.click();
  assert.deepEqual(controlTokens, [["saved-token", "toggle-speed-limit"]]);
  assert.equal(elements.get("speed-limit-pill").disabled, true);
  releaseToggle();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(elements.get("speed-limit-pill").disabled, false);

  // Control failure must mark connection offline and clear the toolbar badge.
  failNextControl = true;
  elements.get("pause-all-btn").listeners.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(elements.get("transfers-card").hidden, true);
  assert.ok(messages.some(m => m.action === "syncActionBadge" && m.activeCount === 0));

  windowListeners.pagehide?.();
});

test("popup locks ambiguous observed stream sends and maps control 426 to updateRequired", async () => {
  const elements = new Map();
  let domReady;
  const windowListeners = {};
  const makeEl = (tag = "div") => ({
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    title: "",
    dir: "",
    className: "",
    dataset: {},
    style: {},
    children: [],
    listeners: {},
    classList: {
      values: new Set(),
      add(...items) { items.forEach(i => this.values.add(i)); },
      remove(...items) { items.forEach(i => this.values.delete(i)); },
      contains(item) { return this.values.has(item); }
    },
    addEventListener(type, listener) { this.listeners[type] = listener; },
    setAttribute() {},
    querySelector() { return makeEl(); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...items) { this.children = [...items]; }
  });
  for (const id of [
    "global-toggle", "site-toggle", "site-setting-row", "current-hostname",
    "capture-rules-btn", "capture-rules-label", "capture-rules-summary",
    "settings-toggle", "settings-panel", "language-label", "theme-label",
    "language-select", "theme-select", "connection-status", "extension-token",
    "save-token-btn", "pairing-section", "pairing-content", "pairing-toggle-btn",
    "pairing-desc", "fetch-media-btn", "media-status", "fetch-media-label",
    "capture-downloads-label", "disable-on-site-label", "pairing-label",
    "capture-downloads-row",
    "detected-streams-section", "detected-streams-heading", "detected-streams-list",
    "transfers-card", "transfers-heading", "transfers-speed", "speed-limit-pill",
    "transfers-list", "pause-all-btn", "resume-all-btn", "open-app-btn"
  ]) {
    elements.set(id, makeEl());
  }
  const statusText = makeEl("span");
  elements.get("connection-status").querySelector = () => statusText;

  let resolveStreamSend;
  const context = vm.createContext({
    console,
    URL,
    setTimeout,
    clearTimeout,
    navigator: { language: "he" },
    window: {
      matchMedia: () => ({ matches: true, addEventListener() {} }),
      addEventListener(type, fn) { windowListeners[type] = fn; }
    },
    document: {
      documentElement: { lang: "", dir: "", dataset: {}, style: {} },
      activeElement: null,
      addEventListener(type, listener) { if (type === "DOMContentLoaded") domReady = listener; },
      getElementById(id) { return elements.get(id) || null; },
      querySelectorAll() { return []; },
      createElement(tag) { return makeEl(tag); }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkCaptureRules: captureRulesApi,
    FirelinkProtocol: {
      async signedFetch() { return { ok: true, status: 200 }; },
      async fetchDesktopStatus() {
        return {
          activeCount: 1,
          queuedCount: 0,
          totalDownloadSpeedBps: 1024,
          speedLimit: "",
          activeTransfers: [{ id: "dl-1", fileName: "movie.mkv", fraction: 0.5, speed: "1 MB/s" }]
        };
      },
      async sendDesktopControl() {
        const error = new Error("Update required");
        error.status = 426;
        error.serverReached = true;
        throw error;
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        getManifest: () => ({ permissions: ["downloads"], content_scripts: [{}] }),
        sendMessage(message, cb) {
          if (message.action === "getObservedMediaStreams") {
            cb?.({ ok: true, streams: [{ url: "https://cdn.example/master.m3u8", kind: "hls", master: true }] });
            return;
          }
          if (message.action === "sendObservedMediaStream") {
            resolveStreamSend = cb;
            return;
          }
          cb?.({ ok: true });
        }
      },
      tabs: {
        query(_query, cb) {
          cb?.([{ id: 7, windowId: 1, url: "https://video.example/watch", active: true }]);
        }
      },
      storage: {
        onChanged: { addListener() {} },
        local: {
          get(_keys, cb) {
            cb?.({ extensionToken: "saved-token", language: "he", globalCapture: true, siteToggles: {} });
          },
          set(_val, cb) { cb?.(); }
        }
      }
    }
  });

  vm.runInContext(popupSource, context);
  domReady();
  await new Promise(resolve => setTimeout(resolve, 20));

  // Verify RTL BiDi isolation, MASTER badge, and pathHint formatting on stream row.
  const streamRow = elements.get("detected-streams-list").children[0];
  assert.equal(streamRow.children[0].textContent, "HLS · MASTER");
  assert.equal(streamRow.children[1].dir, "ltr");
  assert.equal(streamRow.children[1].textContent, "master.m3u8");
  const transferTop = elements.get("transfers-list").children[0].children[0];
  assert.equal(transferTop.children[1].dir, "ltr");

  // Click Send -> button stays disabled and ambiguous reply keeps it locked.
  streamRow.children[2].listeners.click();
  assert.equal(elements.get("detected-streams-list").children[0].children[2].disabled, true);
  resolveStreamSend({ ok: false, ambiguous: true });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(elements.get("detected-streams-list").children[0].children[2].disabled, true);

  // HTTP 426 on /control must map to updateRequired (not offline).
  elements.get("resume-all-btn").listeners.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(statusText.textContent, popupI18n.catalogs.he.notifications.updateTitle);

  windowListeners.pagehide?.();
});
