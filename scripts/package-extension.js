const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const rootDir = path.resolve(__dirname, "..");

const sharedEntries = [
  "background.js",
  "capture-rules.js",
  "content.js",
  "icons",
  "_locales",
  "options",
  "popup",
  "protocol.js"
];

function copyEntry(sourceRoot, destinationRoot, entry) {
  const source = path.join(sourceRoot, entry);
  const destination = path.join(destinationRoot, entry);
  fs.cpSync(source, destination, { recursive: true });
}

function readManifest() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
}

function writeManifest(destinationRoot, manifest) {
  fs.writeFileSync(
    path.join(destinationRoot, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`
  );
}

function buildFirefoxPackage(outputRoot) {
  const destination = path.join(outputRoot, "firefox");
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of sharedEntries) {
    copyEntry(rootDir, destination, entry);
  }
  writeManifest(destination, readManifest());
}

function chromiumManifest() {
  const manifest = readManifest();
  delete manifest.browser_specific_settings;
  manifest.background = {
    service_worker: "chromium-service-worker.js"
  };
  return manifest;
}

function buildChromiumPackage(outputRoot) {
  const destination = path.join(outputRoot, "chromium");
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of sharedEntries) {
    copyEntry(rootDir, destination, entry);
  }
  copyEntry(rootDir, destination, "chromium-service-worker.js");
  writeManifest(destination, chromiumManifest());
}

function buildSafariPrototype(outputRoot = path.join(rootDir, "dist")) {
  const destination = path.join(outputRoot, "safari");
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of sharedEntries) {
    copyEntry(rootDir, destination, entry);
  }
  const manifest = readManifest();
  delete manifest.browser_specific_settings;
  delete manifest.content_scripts;
  delete manifest.options_ui;
  delete manifest.commands;
  manifest.background = {
    ...(manifest.background || {}),
    persistent: false
  };
  manifest.permissions = ["contextMenus", "storage", "alarms", "activeTab", "scripting"];
  manifest.host_permissions = ["http://127.0.0.1/*"];
  writeManifest(destination, manifest);
  return destination;
}

function buildSafariPreview(outputRoot = path.join(rootDir, "dist")) {
  fs.mkdirSync(outputRoot, { recursive: true });
  const archive = path.resolve(outputRoot, "firelink-safari-preview.zip");
  const staging = fs.mkdtempSync(path.join(path.resolve(outputRoot), ".safari-preview-"));
  const temporaryArchive = path.join(staging, path.basename(archive));
  try {
    const safari = buildSafariPrototype(staging);
    execFileSync("zip", ["-q", "-X", "-r", temporaryArchive, "manifest.json",
      ...sharedEntries], { cwd: safari });
    fs.renameSync(temporaryArchive, archive);
    return archive;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function buildPackages(outputRoot = path.join(rootDir, "dist")) {
  fs.mkdirSync(outputRoot, { recursive: true });
  buildFirefoxPackage(outputRoot);
  buildChromiumPackage(outputRoot);
  return outputRoot;
}

if (require.main === module) {
  const outputRoot = process.argv.includes("--safari-preview") ? buildSafariPreview()
    : process.argv.includes("--safari-prototype") ? buildSafariPrototype() : buildPackages();
  console.log(`Packaged extension builds in ${path.relative(rootDir, outputRoot)}`);
}

module.exports = {
  buildPackages,
  buildSafariPreview,
  buildSafariPrototype,
  chromiumManifest
};
