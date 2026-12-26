const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  buildPackages,
  buildSafariPreview,
  buildSafariPrototype,
  chromiumManifest
} = require("../scripts/package-extension.js");

const rootDir = path.resolve(__dirname, "..");
const localeDirectories = ["en", "zh_CN", "he", "fa", "uk", "ru"];

test("rebuilds only the selected browser packages and removes stale Safari files", () => {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firelink-extension-"));
  try {
    const safari = buildSafariPrototype(outputRoot);
    fs.writeFileSync(path.join(safari, "stale-content.js"), "");
    buildPackages(outputRoot);
    assert.ok(fs.existsSync(path.join(safari, "manifest.json")));
    buildSafariPrototype(outputRoot);
    assert.ok(fs.existsSync(path.join(outputRoot, "chromium", "manifest.json")));
    assert.equal(fs.existsSync(path.join(safari, "stale-content.js")), false);
    const manifest = readJson(path.join(safari, "manifest.json"));
    assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*"]);
    assert.equal(manifest.content_scripts, undefined);
    assert.equal(manifest.background.persistent, false);
    assert.equal(manifest.options_ui, undefined);
    assert.equal(manifest.commands, undefined);
    assert.deepEqual(manifest.permissions, ["contextMenus", "storage", "alarms", "activeTab", "scripting"]);
    assert.equal(fs.existsSync(path.join(safari, "content.js")), true);
  } finally {
    fs.rmSync(outputRoot, { recursive: true, force: true });
  }
});

test("builds an installable Safari ZIP with the manifest at the archive root", {
  skip: process.platform === "win32",
}, () => {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firelink-safari-zip-"));
  try {
    const zip = buildSafariPreview(outputRoot);
    const entries = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n");
    assert.ok(entries.includes("manifest.json"));
    assert.ok(entries.includes("background.js"));
    assert.ok(entries.includes("content.js"));
    const manifest = JSON.parse(execFileSync("unzip", ["-p", zip, "manifest.json"], { encoding: "utf8" }));
    assert.equal(manifest.background.persistent, false);
    assert.equal(manifest.options_ui, undefined);
    assert.equal(manifest.commands, undefined);
    assert.deepEqual(manifest.permissions, ["contextMenus", "storage", "alarms", "activeTab", "scripting"]);
    assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*"]);
  } finally {
    fs.rmSync(outputRoot, { recursive: true, force: true });
  }
});

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

test("uses Chromium localization metadata for all supported languages", () => {
  const manifest = readJson(path.join(rootDir, "manifest.json"));

  assert.equal(manifest.name, "__MSG_extensionName__");
  assert.equal(manifest.description, "__MSG_extensionDescription__");
  assert.equal(manifest.default_locale, "en");

  for (const locale of localeDirectories) {
    const messages = readJson(path.join(rootDir, "_locales", locale, "messages.json"));

    assert.equal(messages.extensionName.message, "Firelink Companion");
    assert.ok(messages.extensionDescription.message.length <= 132);
    assert.ok(messages.extensionDescription.message.length >= 20);
    assert.ok(messages.commandFetchMedia.message.length >= 8);
    assert.ok(messages.commandToggleCapture.message.length >= 8);
  }
});

test("generates a Chromium Manifest V3 service worker manifest", () => {
  const manifest = chromiumManifest();

  assert.deepEqual(manifest.background, {
    service_worker: "chromium-service-worker.js"
  });
  assert.equal(manifest.browser_specific_settings, undefined);
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("downloads"));
  assert.ok(manifest.permissions.includes("cookies"));
  assert.ok(manifest.permissions.includes("webRequest"));
  assert.equal(readJson(path.join(rootDir, "manifest.json")).browser_specific_settings.gecko_android.strict_min_version, "142.0");
  assert.deepEqual(manifest.host_permissions, ["<all_urls>"]);
  assert.equal(manifest.content_scripts[0].match_origin_as_fallback, true);
});

test("packages Firefox and Chromium load-unpacked directories", () => {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firelink-extension-"));

  try {
    buildPackages(outputRoot);

    const firefoxManifest = JSON.parse(
      fs.readFileSync(path.join(outputRoot, "firefox", "manifest.json"), "utf8")
    );
    const chromiumManifest = JSON.parse(
      fs.readFileSync(path.join(outputRoot, "chromium", "manifest.json"), "utf8")
    );

    assert.deepEqual(firefoxManifest.background, {
      scripts: ["protocol.js", "popup/locales.js", "capture-rules.js", "background.js"]
    });
    assert.deepEqual(firefoxManifest.options_ui, {
      page: "options/options.html",
      open_in_tab: true
    });
    assert.equal(firefoxManifest.browser_specific_settings.gecko.id, "firelink@nimbold.github.io");
    assert.deepEqual(chromiumManifest.background, {
      service_worker: "chromium-service-worker.js"
    });
    assert.deepEqual(chromiumManifest.options_ui, {
      page: "options/options.html",
      open_in_tab: true
    });
    assert.ok(firefoxManifest.permissions.includes("webRequest"));
    assert.ok(chromiumManifest.permissions.includes("webRequest"));
    assert.ok(firefoxManifest.commands["fetch-media"]);
    assert.ok(firefoxManifest.commands["toggle-capture"]);
    assert.ok(chromiumManifest.commands["fetch-media"]);
    assert.ok(chromiumManifest.commands["toggle-capture"]);
    assert.equal(firefoxManifest.content_scripts[0].match_origin_as_fallback, true);
    assert.equal(chromiumManifest.content_scripts[0].match_origin_as_fallback, true);
    assert.equal(chromiumManifest.default_locale, "en");
    assert.equal(chromiumManifest.name, "__MSG_extensionName__");
    assert.equal(chromiumManifest.description, "__MSG_extensionDescription__");
    assert.equal(
      fs.readFileSync(path.join(outputRoot, "chromium", "chromium-service-worker.js"), "utf8").trim(),
      'importScripts("protocol.js", "popup/locales.js", "capture-rules.js", "background.js");'
    );
    assert.ok(fs.existsSync(path.join(outputRoot, "firefox", "capture-rules.js")));
    assert.ok(fs.existsSync(path.join(outputRoot, "chromium", "capture-rules.js")));
    assert.ok(fs.existsSync(path.join(outputRoot, "firefox", "options", "options.html")));
    assert.ok(fs.existsSync(path.join(outputRoot, "chromium", "options", "options.html")));
    assert.ok(fs.existsSync(path.join(outputRoot, "firefox", "popup", "locales.js")));
    assert.ok(fs.existsSync(path.join(outputRoot, "chromium", "popup", "locales.js")));

    for (const packageName of ["firefox", "chromium"]) {
      for (const locale of localeDirectories) {
        const messagesPath = path.join(outputRoot, packageName, "_locales", locale, "messages.json");
        assert.ok(fs.existsSync(messagesPath), `${packageName} package is missing ${locale} messages`);
        assert.equal(readJson(messagesPath).extensionName.message, "Firelink Companion");
      }
    }
  } finally {
    fs.rmSync(outputRoot, { recursive: true, force: true });
  }
});
