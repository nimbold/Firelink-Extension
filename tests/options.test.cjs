const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const popupI18n = require("../popup/locales.js");
const captureRulesApi = require("../capture-rules.js");
const optionsHtml = fs.readFileSync(path.join(__dirname, "..", "options", "options.html"), "utf8");
const optionsSource = fs.readFileSync(path.join(__dirname, "..", "options", "options.js"), "utf8");

function createOptionsFixture({ initialStorage = {}, rejectStorageSet = false, rejectStorageSetKey = null } = {}) {
  const elements = new Map();
  const storageWrites = [];
  const timers = [];
  let storageChangeListener = null;
  let domReady = null;
  const storageState = {
    language: "system",
    theme: "system",
    globalCapture: true,
    captureRules: captureRulesApi.cloneCaptureRules(captureRulesApi.DEFAULT_CAPTURE_RULES),
    siteToggles: {},
    ...initialStorage
  };

  const makeElement = (tagName = "div") => ({
    tagName,
    children: [],
    listeners: {},
    attributes: {},
    dataset: {},
    style: {},
    hidden: false,
    checked: false,
    disabled: false,
    value: "",
    textContent: "",
    placeholder: "",
    className: "",
    type: "",
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  });

  const ids = [
    "options-title", "options-subtitle", "save-status", "reset-rules-btn",
    "export-rules-btn", "import-rules-btn", "import-rules-file", "import-export-feedback",
    "global-capture-notice", "global-capture-notice-text", "mode-heading",
    "mode-all-option", "mode-rules-option", "mode-all", "mode-rules",
    "mode-all-title", "mode-all-desc", "mode-rules-title", "mode-rules-desc",
    "rules-section", "criteria-heading", "criteria-desc", "empty-rules-warning",
    "empty-rules-warning-text", "min-size-label", "min-size-hint",
    "min-size-toggle", "min-size-controls", "min-size-value", "min-size-unit",
    "min-size-feedback", "extensions-label", "extensions-hint", "extensions-form",
    "extensions-input", "add-extension-btn", "extensions-feedback", "extensions-list",
    "domains-label", "domains-hint", "domains-form", "domains-input",
    "add-domain-btn", "domains-feedback", "domains-list",
    "exclusions-section", "exclusions-heading", "exclusions-desc",
    "exclude-min-size-label", "exclude-min-size-hint", "exclude-min-size-toggle",
    "exclude-min-size-controls", "exclude-min-size-value", "exclude-min-size-unit",
    "exclude-min-size-feedback", "excluded-extensions-label", "excluded-extensions-hint",
    "excluded-extensions-form", "excluded-extensions-input", "add-excluded-extension-btn",
    "excluded-extensions-feedback", "excluded-extensions-list",
    "excluded-domains-label", "excluded-domains-hint", "excluded-domains-form",
    "excluded-domains-input", "add-excluded-domain-btn", "excluded-domains-feedback",
    "excluded-domains-list",
    "disabled-sites-heading", "disabled-sites-desc", "disabled-sites-list",
    "manual-note"
  ];
  ids.forEach((id) => elements.set(id, makeElement()));

  const documentElement = { dataset: {}, style: {}, lang: "", dir: "" };
  const context = vm.createContext({
    console,
    URL,
    navigator: { language: "en-US" },
    document: {
      title: "",
      activeElement: null,
      documentElement,
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") domReady = listener;
      },
      getElementById(id) {
        return elements.get(id);
      },
      createElement(tag) {
        return makeElement(tag);
      }
    },
    window: {
      matchMedia() {
        return { matches: false, addEventListener() {}, addListener() {} };
      }
    },
    FirelinkPopupI18n: popupI18n,
    FirelinkCaptureRules: captureRulesApi,
    chrome: {
      runtime: { lastError: null },
      storage: {
        local: {
          get(keys, callback) {
            const out = {};
            for (const key of keys) {
              out[key] = storageState[key];
            }
            callback(out);
          },
          set(values, callback) {
            if (rejectStorageSet || (rejectStorageSetKey && Object.prototype.hasOwnProperty.call(values, rejectStorageSetKey))) {
              return Promise.reject(new Error("storage failed"));
            }
            storageWrites.push(values);
            const changes = {};
            for (const [key, value] of Object.entries(values)) {
              changes[key] = { oldValue: storageState[key], newValue: value };
              storageState[key] = value;
            }
            storageChangeListener?.(changes, "local");
            callback?.();
            return undefined;
          }
        },
        onChanged: {
          addListener(listener) {
            storageChangeListener = listener;
          }
        }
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

  vm.runInContext(optionsSource, context);
  domReady();

  return {
    elements,
    documentElement,
    storageWrites,
    storageState,
    timers,
    emitStorageChange(changes) {
      storageChangeListener?.(changes, "local");
    },
    ready: new Promise((resolve) => setImmediate(resolve))
  };
}

test("keeps options page safe for MV3 CSP packaging", () => {
  assert.doesNotMatch(optionsSource, /innerHTML/);
  assert.doesNotMatch(optionsHtml, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(optionsHtml, /<script(?![^>]*\bsrc=)/i);
  assert.match(optionsHtml, /\.\.\/popup\/locales\.js/);
  assert.match(optionsHtml, /\.\.\/capture-rules\.js/);
  assert.match(optionsHtml, /options\.js/);
});

test("options page edits capture mode, size, extensions, domains, and disabled sites", async () => {
  const fixture = createOptionsFixture({
    initialStorage: {
      language: "fa",
      theme: "dracula",
      globalCapture: false,
      siteToggles: { "example.com": true }
    }
  });
  await fixture.ready;

  assert.equal(fixture.documentElement.dir, "rtl");
  assert.equal(fixture.documentElement.dataset.theme, "dracula");
  assert.equal(fixture.elements.get("global-capture-notice").hidden, false);
  assert.equal(fixture.elements.get("rules-section").hidden, true);

  // Switch to filtered mode
  const modeRules = fixture.elements.get("mode-rules");
  modeRules.checked = true;
  modeRules.listeners.change();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fixture.elements.get("rules-section").hidden, false);
  assert.equal(fixture.elements.get("empty-rules-warning").hidden, false);
  assert.equal(fixture.elements.get("save-status").textContent, popupI18n.catalogs.fa.saved);

  // Add extensions with one invalid entry
  fixture.elements.get("extensions-input").value = "*.DMG, tar.gz, bad/ext";
  fixture.elements.get("extensions-form").listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(fixture.storageState.captureRules.extensions, ["dmg", "tar.gz"]);
  assert.equal(fixture.elements.get("extensions-feedback").hidden, false);
  assert.equal(fixture.elements.get("empty-rules-warning").hidden, true);

  // Add domains from URL and wildcard
  fixture.elements.get("domains-input").value = "https://www.blender.org/download/, *.github.com";
  fixture.elements.get("domains-form").listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(fixture.storageState.captureRules.domains, ["www.blender.org", "github.com"]);

  // Enable minimum file size and change value
  const minSizeToggle = fixture.elements.get("min-size-toggle");
  minSizeToggle.checked = true;
  minSizeToggle.listeners.change();
  fixture.elements.get("min-size-value").value = "750";
  fixture.elements.get("min-size-value").listeners.change();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fixture.storageState.captureRules.minFileSizeEnabled, true);
  assert.equal(fixture.storageState.captureRules.minFileSizeValue, 750);

  // Remove disabled site chip
  const disabledChips = fixture.elements.get("disabled-sites-list").children;
  assert.equal(disabledChips.length, 1);
  disabledChips[0].children[1].listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.storageState.siteToggles)), {});

  // Reset to defaults
  fixture.elements.get("reset-rules-btn").listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.storageState.captureRules.mode, "all");
  assert.deepEqual(fixture.storageState.captureRules.extensions, []);
  assert.deepEqual(fixture.storageState.captureRules.domains, []);
});

test("options page rolls back optimistic edits when storage rejects", async () => {
  const fixture = createOptionsFixture({ rejectStorageSet: true });
  await fixture.ready;

  const modeRules = fixture.elements.get("mode-rules");
  modeRules.checked = true;
  modeRules.listeners.change();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fixture.elements.get("mode-all").checked, true);
  assert.equal(fixture.elements.get("rules-section").hidden, true);
  assert.equal(fixture.elements.get("save-status").dataset.state, "error");
});

test("options page debounces file size edits and skips redundant duplicate writes", async () => {
  const fixture = createOptionsFixture({
    initialStorage: {
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["dmg"],
        domains: []
      }
    }
  });
  await fixture.ready;

  // Submitting duplicate extension must not trigger a redundant storage write
  fixture.elements.get("extensions-input").value = "DMG";
  fixture.elements.get("extensions-form").listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.storageWrites.length, 0);

  // Typing a new size persists after debounce without requiring blur
  const sizeInput = fixture.elements.get("min-size-value");
  sizeInput.value = "250";
  sizeInput.listeners.input();
  const debounceTimer = fixture.timers.find((timer) => timer.active && timer.delay === 350);
  assert.ok(debounceTimer, "typing a valid file size should schedule debounced save");
  debounceTimer.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.storageState.captureRules.minFileSizeValue, 250);
  assert.equal(fixture.storageWrites.length, 1);
});

test("options page manages exclusions in Capture All mode and imports JSON backups", async () => {
  const fixture = createOptionsFixture();
  await fixture.ready;

  assert.equal(fixture.elements.get("exclusions-section").hidden, false);
  fixture.elements.get("excluded-extensions-input").value = "pdf, svg";
  fixture.elements.get("excluded-extensions-form").listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fixture.storageState.captureRules.excludedExtensions, ["pdf", "svg"]);

  const fileInput = fixture.elements.get("import-rules-file");
  fileInput.files = [{
    text: async () => JSON.stringify({
      version: 1,
      captureRules: {
        mode: "rules",
        extensions: ["iso", "nzb"],
        domains: ["releases.example"]
      },
      disabledSites: ["docs.example"]
    })
  }];
  fileInput.listeners.change();
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(fixture.storageState.captureRules.mode, "rules");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.storageState.captureRules.extensions)), ["iso", "nzb"]);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.storageState.siteToggles)), { "docs.example": true });
  assert.equal(fixture.elements.get("exclusions-section").hidden, true);
});

test("options page cancels pending size debounce on JSON import and surfaces siteToggles write errors", async () => {
  const fixture = createOptionsFixture({
    initialStorage: {
      captureRules: {
        mode: "all",
        excludeMinSizeEnabled: true,
        excludeMinSizeValue: 2,
        excludeMinSizeUnit: "MB"
      }
    }
  });
  await fixture.ready;

  // Start a debounced exclude-size edit, then immediately import JSON.
  fixture.elements.get("exclude-min-size-value").value = "99";
  fixture.elements.get("exclude-min-size-value").listeners.input();
  assert.equal(fixture.timers.some((timer) => timer.active && timer.delay === 350), true);

  const fileInput = fixture.elements.get("import-rules-file");
  fileInput.files = [{
    size: 160,
    text: async () => JSON.stringify({
      version: 1,
      captureRules: {
        mode: "all",
        excludeMinSizeEnabled: true,
        excludeMinSizeValue: 7,
        excludeMinSizeUnit: "MB"
      },
      disabledSites: ["bank.example"]
    })
  }];
  fileInput.listeners.change();
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Pending debounce timers must be cancelled by JSON import.
  assert.equal(fixture.timers.some((timer) => timer.active && timer.delay === 350), false);
  assert.equal(fixture.storageState.captureRules.excludeMinSizeValue, 7);

  // A storage failure writing disabledSites must show saveFailed, not importSuccess,
  // and must not partially overwrite persisted captureRules.
  const failFixture = createOptionsFixture({
    initialStorage: {
      captureRules: { mode: "all", excludedExtensions: ["txt"] }
    },
    rejectStorageSetKey: "siteToggles"
  });
  await failFixture.ready;
  const failInput = failFixture.elements.get("import-rules-file");
  failInput.files = [{
    size: 160,
    text: async () => JSON.stringify({
      version: 1,
      captureRules: { mode: "all", excludedExtensions: ["pdf"] },
      disabledSites: ["fail.example"]
    })
  }];
  failInput.listeners.change();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(failFixture.elements.get("import-export-feedback").textContent, /save|failed/i);
  assert.deepEqual(
    JSON.parse(JSON.stringify(failFixture.storageState.captureRules.excludedExtensions)),
    ["txt"]
  );
  assert.equal(
    fixture.elements.get("import-export-feedback").dataset.tone,
    "success"
  );
  assert.equal(
    failFixture.elements.get("excluded-extensions-list").children[0].children[0].dir,
    "ltr"
  );
});
