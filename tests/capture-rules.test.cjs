const assert = require("node:assert/strict");
const test = require("node:test");

const rulesApi = require("../capture-rules.js");

test("normalizes corrupt and partial captureRules payloads defensively", () => {
  assert.deepEqual(rulesApi.normalizeCaptureRules(null), {
    mode: "all",
    minFileSizeEnabled: false,
    minFileSizeValue: 500,
    minFileSizeUnit: "MB",
    extensions: [],
    domains: [],
    excludeMinSizeEnabled: false,
    excludeMinSizeValue: 1,
    excludeMinSizeUnit: "MB",
    excludedExtensions: [],
    excludedDomains: []
  });

  assert.deepEqual(rulesApi.normalizeCaptureRules({
    mode: "unknown",
    minFileSizeEnabled: "yes",
    minFileSizeValue: -5,
    minFileSizeUnit: "TB",
    extensions: ["*.DMG", ".tar.gz", "dmg", "bad/ext", ".."],
    domains: ["https://www.Blender.org/download/", "*.blender.org", "blender.org.", "user@evil.com", "bareword"],
    excludeMinSizeEnabled: true,
    excludeMinSizeValue: 2.5,
    excludeMinSizeUnit: "MB",
    excludedExtensions: [".PDF", "svg"],
    excludedDomains: ["*.docs.google.com"]
  }), {
    mode: "all",
    minFileSizeEnabled: false,
    minFileSizeValue: 500,
    minFileSizeUnit: "MB",
    extensions: ["dmg", "tar.gz"],
    domains: ["www.blender.org", "blender.org"],
    excludeMinSizeEnabled: true,
    excludeMinSizeValue: 2.5,
    excludeMinSizeUnit: "MB",
    excludedExtensions: ["pdf", "svg"],
    excludedDomains: ["docs.google.com"]
  });
});

test("parses extension tokens forgivingly and rejects unsafe syntax", () => {
  const result = rulesApi.parseExtensionTokens(" *.DMG, .iso; tar.gz\n7z  .c++  bad/path  foo..bar  . ");
  assert.deepEqual(result.valid, ["dmg", "iso", "tar.gz", "7z", "c++"]);
  assert.deepEqual(result.invalid, ["bad/path", "foo..bar", "."]);
});

test("parses domain tokens from domains, wildcards, and URLs", () => {
  const result = rulesApi.parseDomainTokens(
    "https://download.Blender.org:8443/release/file.dmg, *.github.com, localhost, 127.0.0.1, user@example.com, javascript://example.com, file://example.com/share, not a domain, a.*.com"
  );
  assert.deepEqual(result.valid, ["download.blender.org", "github.com", "localhost", "127.0.0.1"]);
  assert.ok(result.invalid.includes("user@example.com"));
  assert.ok(result.invalid.includes("javascript://example.com"));
  assert.ok(result.invalid.includes("file://example.com/share"));
  assert.ok(result.invalid.includes("a.*.com"));
});

test("evaluates OR matching across size, extension, and domain criteria", () => {
  const rules = {
    mode: "rules",
    minFileSizeEnabled: true,
    minFileSizeValue: 500,
    minFileSizeUnit: "MB",
    extensions: ["dmg", "tar.gz"],
    domains: ["blender.org"]
  };

  // Matches size only (600 MiB .iso from unrelated domain)
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://mirror.example.net/ubuntu.iso",
      finalUrl: "https://mirror.example.net/ubuntu.iso",
      referrer: "https://ubuntu.com/",
      filename: "ubuntu.iso",
      hasUsableFilename: true,
      totalBytes: 600 * 1024 * 1024,
      settled: true
    }),
    { matched: true, definitive: true, reason: "size" }
  );

  // Matches extension only (15 MB .dmg from unrelated domain)
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://releases.example.com/App.DMG",
      finalUrl: "https://releases.example.com/App.DMG",
      referrer: "https://releases.example.com/",
      filename: "App.DMG",
      hasUsableFilename: true,
      totalBytes: 15 * 1024 * 1024,
      settled: true
    }),
    { matched: true, definitive: true, reason: "extension" }
  );

  // Matches compound extension (.tar.gz)
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://files.example.com/archive.tar.gz",
      filename: "archive.tar.gz",
      hasUsableFilename: true,
      totalBytes: 1024,
      settled: true
    }),
    { matched: true, definitive: true, reason: "extension" }
  );

  // Matches domain via referrer even when download redirects to third-party CDN
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://mirrors.ocf.berkeley.edu/blender/blender-4.2.zip",
      finalUrl: "https://mirrors.ocf.berkeley.edu/blender/blender-4.2.zip",
      referrer: "https://www.blender.org/download/",
      filename: "blender-4.2.zip",
      hasUsableFilename: true,
      totalBytes: 20 * 1024 * 1024,
      settled: true
    }),
    { matched: true, definitive: true, reason: "domain" }
  );

  // Rejects lookalike domains (notblender.org, blender.org.evil.com)
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://notblender.org/file.zip",
      finalUrl: "https://blender.org.evil.com/file.zip",
      referrer: "https://notblender.org/",
      filename: "file.zip",
      hasUsableFilename: true,
      totalBytes: 1024,
      settled: true
    }),
    { matched: false, definitive: true, reason: "no-match" }
  );
});

test("handles unknown file size, empty rules, and pre-settle definitive decisions", () => {
  const sizeOnly = {
    mode: "rules",
    minFileSizeEnabled: true,
    minFileSizeValue: 500,
    minFileSizeUnit: "MB",
    extensions: [],
    domains: []
  };

  // Pre-settle with unknown size is NOT definitive yet
  assert.deepEqual(
    rulesApi.matchesCaptureRules(sizeOnly, {
      url: "https://example.com/stream.bin",
      finalUrl: "https://example.com/stream.bin",
      filename: "stream.bin",
      hasUsableFilename: true,
      totalBytes: -1,
      fileSize: -1,
      settled: false
    }),
    { matched: false, definitive: false, reason: "pending-metadata" }
  );

  // Post-settle with unknown size does NOT match size rule
  assert.deepEqual(
    rulesApi.matchesCaptureRules(sizeOnly, {
      url: "https://example.com/stream.bin",
      finalUrl: "https://example.com/stream.bin",
      filename: "stream.bin",
      hasUsableFilename: true,
      totalBytes: -1,
      fileSize: -1,
      settled: true
    }),
    { matched: false, definitive: true, reason: "no-match" }
  );

  // Pre-settle with known small size IS definitive (skip pausing!)
  assert.deepEqual(
    rulesApi.matchesCaptureRules(sizeOnly, {
      url: "https://example.com/small.txt",
      finalUrl: "https://example.com/small.txt",
      filename: "small.txt",
      hasUsableFilename: true,
      totalBytes: 2048,
      settled: false
    }),
    { matched: false, definitive: true, reason: "no-match" }
  );

  // Empty active rules in filtered mode is immediately definitive non-match
  assert.deepEqual(
    rulesApi.matchesCaptureRules({ mode: "rules" }, {
      url: "https://example.com/anything.dmg",
      settled: false
    }),
    { matched: false, definitive: true, reason: "no-active-rules" }
  );

  // Firefox omits finalUrl; non-matching download with usable filename is still definitive
  assert.deepEqual(
    rulesApi.matchesCaptureRules({ mode: "rules", domains: ["blender.org"] }, {
      url: "https://example.com/notes.txt",
      referrer: "https://example.com/",
      filename: "notes.txt",
      hasUsableFilename: true,
      settled: false
    }),
    { matched: false, definitive: true, reason: "no-match" }
  );

  // Opaque redirect without finalUrl OR usable filename stays pending-metadata
  assert.deepEqual(
    rulesApi.matchesCaptureRules({ mode: "rules", domains: ["blender.org"] }, {
      url: "https://short.link/abc",
      referrer: "https://example.com/",
      filename: "",
      hasUsableFilename: false,
      settled: false
    }),
    { matched: false, definitive: false, reason: "pending-metadata" }
  );
});

test("prefers authoritative filename extension over URL path and recognizes torrent MIME", () => {
  const rules = {
    mode: "rules",
    extensions: ["dmg", "torrent"]
  };

  // Authoritative filename readme.txt overrides misleading URL path /download.dmg
  assert.equal(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/download.dmg",
      filename: "readme.txt",
      hasUsableFilename: true,
      settled: true
    }).matched,
    false
  );

  // Empty filename falls back to URL pathname
  assert.equal(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/releases/App.dmg?token=123",
      filename: "",
      hasUsableFilename: false,
      settled: true
    }).matched,
    true
  );

  // Torrent MIME matches torrent extension even without .torrent filename
  assert.equal(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://tracker.example/download?id=5",
      filename: "download",
      mime: "application/x-bittorrent; charset=utf-8",
      settled: true
    }).matched,
    true
  );

  // NZB MIME matches nzb extension even without .nzb filename
  assert.equal(
    rulesApi.matchesCaptureRules({ mode: "rules", extensions: ["nzb"] }, {
      url: "https://indexer.example/get?id=99",
      filename: "download",
      mime: "application/x-nzb",
      settled: true
    }).matched,
    true
  );
});

test("applies exclusion rules in Capture All mode and supports JSON export/import", () => {
  const rules = {
    mode: "all",
    excludeMinSizeEnabled: true,
    excludeMinSizeValue: 5,
    excludeMinSizeUnit: "MB",
    excludedExtensions: ["pdf", "svg"],
    excludedDomains: ["docs.google.com"]
  };

  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://docs.google.com/export/report.zip",
      filename: "report.zip",
      hasUsableFilename: true,
      totalBytes: 20 * 1024 * 1024,
      settled: true
    }),
    { matched: false, definitive: true, reason: "excluded-domain" }
  );

  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/manual.pdf",
      filename: "manual.pdf",
      hasUsableFilename: true,
      totalBytes: 20 * 1024 * 1024,
      settled: true
    }),
    { matched: false, definitive: true, reason: "excluded-extension" }
  );

  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/tiny.zip",
      filename: "tiny.zip",
      hasUsableFilename: true,
      totalBytes: 1024 * 1024,
      settled: true
    }),
    { matched: false, definitive: true, reason: "excluded-size" }
  );

  // Unsettled download with unknown size waits before deciding
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/archive.zip",
      finalUrl: "https://example.com/archive.zip",
      filename: "archive.zip",
      hasUsableFilename: true,
      totalBytes: -1,
      settled: false
    }),
    { matched: false, definitive: false, reason: "pending-metadata" }
  );

  // Non-excluded large archive captures normally
  assert.deepEqual(
    rulesApi.matchesCaptureRules(rules, {
      url: "https://example.com/archive.zip",
      filename: "archive.zip",
      hasUsableFilename: true,
      totalBytes: 25 * 1024 * 1024,
      settled: true
    }),
    { matched: true, definitive: true, reason: "mode-all" }
  );

  // JSON export & import round-trip
  const exported = rulesApi.exportRulesPayload(rules, { "bank.example": true, "other.example": false });
  assert.equal(exported.version, 1);
  assert.deepEqual(exported.disabledSites, ["bank.example"]);
  const imported = rulesApi.parseImportedRulesPayload(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.captureRules.excludedExtensions, ["pdf", "svg"]);
  assert.deepEqual(imported.disabledSites, ["bank.example"]);
  assert.equal(rulesApi.parseImportedRulesPayload("{invalid").ok, false);
  assert.equal(rulesApi.parseImportedRulesPayload("{}").ok, false);
  assert.equal(rulesApi.parseImportedRulesPayload(JSON.stringify({ version: 2, captureRules: rules })).ok, false);
  assert.equal(rulesApi.parseImportedRulesPayload(JSON.stringify({ mode: "production" })).ok, false);
  assert.equal(rulesApi.parseImportedRulesPayload(JSON.stringify({ captureRules: {} })).ok, false);
});
