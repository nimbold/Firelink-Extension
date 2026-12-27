(function (root) {
  const CAPTURE_RULE_MODES = Object.freeze(["all", "rules"]);
  const FILE_SIZE_UNITS = Object.freeze(["KB", "MB", "GB"]);
  const FILE_SIZE_UNIT_BYTES = Object.freeze({
    KB: 1024,
    MB: 1024 * 1024,
    GB: 1024 * 1024 * 1024
  });
  const MAX_CAPTURE_RULE_ITEMS = 200;
  const MAX_MIN_FILE_SIZE_VALUE = 1024 * 1024;
  const DEFAULT_MIN_FILE_SIZE_VALUE = 500;
  const DEFAULT_EXCLUDE_MIN_SIZE_VALUE = 1;
  const EXTENSION_TOKEN_PATTERN = /^[a-z0-9][a-z0-9+_-]{0,15}(?:\.[a-z0-9][a-z0-9+_-]{0,15}){0,2}$/;
  const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  const TORRENT_MIME_TYPES = new Set([
    "application/bittorrent",
    "application/x-bittorrent",
    "application/x-torrent"
  ]);
  const NZB_MIME_TYPES = new Set([
    "application/x-nzb",
    "application/nzb"
  ]);

  const DEFAULT_CAPTURE_RULES = Object.freeze({
    mode: "all",
    minFileSizeEnabled: false,
    minFileSizeValue: DEFAULT_MIN_FILE_SIZE_VALUE,
    minFileSizeUnit: "MB",
    extensions: Object.freeze([]),
    domains: Object.freeze([]),
    excludeMinSizeEnabled: false,
    excludeMinSizeValue: DEFAULT_EXCLUDE_MIN_SIZE_VALUE,
    excludeMinSizeUnit: "MB",
    excludedExtensions: Object.freeze([]),
    excludedDomains: Object.freeze([])
  });

  function cloneCaptureRules(rules) {
    return {
      mode: rules.mode,
      minFileSizeEnabled: rules.minFileSizeEnabled,
      minFileSizeValue: rules.minFileSizeValue,
      minFileSizeUnit: rules.minFileSizeUnit,
      extensions: [...rules.extensions],
      domains: [...rules.domains],
      excludeMinSizeEnabled: rules.excludeMinSizeEnabled,
      excludeMinSizeValue: rules.excludeMinSizeValue,
      excludeMinSizeUnit: rules.excludeMinSizeUnit,
      excludedExtensions: [...rules.excludedExtensions],
      excludedDomains: [...rules.excludedDomains]
    };
  }

  function normalizeCaptureMode(value) {
    return value === "rules" ? "rules" : "all";
  }

  function normalizeFileSizeUnit(value) {
    if (typeof value !== "string") {
      return "MB";
    }
    const upper = value.trim().toUpperCase();
    return FILE_SIZE_UNITS.includes(upper) ? upper : "MB";
  }

  function normalizeMinFileSizeValue(value, fallback = DEFAULT_MIN_FILE_SIZE_VALUE) {
    const parsed = typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
      ? Number(value.trim())
      : NaN;
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
      return fallback;
    }
    const rounded = Math.round(parsed * 100) / 100;
    return rounded > 0 ? rounded : fallback;
  }

  function normalizeExtensionToken(raw) {
    if (typeof raw !== "string") {
      return "";
    }
    let token = raw.trim().toLowerCase();
    if (!token) {
      return "";
    }
    token = token.replace(/^(?:\*+|\.+)+/, "");
    if (!token || !EXTENSION_TOKEN_PATTERN.test(token)) {
      return "";
    }
    return token;
  }

  function normalizeDomainToken(raw) {
    if (typeof raw !== "string") {
      return "";
    }
    let token = raw.trim().toLowerCase();
    if (!token || /\s/.test(token) || token.includes("@")) {
      return "";
    }

    let candidateURL = "";
    const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(token);
    if (hasExplicitScheme) {
      candidateURL = token;
    } else {
      token = token.replace(/^\*+\./, "").replace(/^\.+/, "");
      if (!token || token.includes("*")) {
        return "";
      }
      candidateURL = `https://${token}`;
    }

    let hostname = "";
    try {
      const parsed = new URL(candidateURL);
      if (hasExplicitScheme && !["http:", "https:", "ftp:", "sftp:"].includes(parsed.protocol)) {
        return "";
      }
      if (parsed.username || parsed.password) {
        return "";
      }
      hostname = parsed.hostname.toLowerCase();
    } catch (error) {
      return "";
    }

    hostname = hostname.replace(/\.+$/, "");
    if (!hostname || hostname.length > 253 || hostname.startsWith(".") || hostname.includes("..")) {
      return "";
    }
    if (hostname.includes("*")) {
      return "";
    }
    const isIPv6 = hostname.startsWith("[") && hostname.endsWith("]");
    if (!isIPv6 && hostname !== "localhost" && !hostname.includes(".")) {
      return "";
    }
    return hostname;
  }

  function parseTokenList(input, normalizer) {
    const rawItems = Array.isArray(input)
      ? input
      : typeof input === "string"
      ? input.split(/[\s,;]+/)
      : [];
    const valid = [];
    const invalid = [];
    const seen = new Set();

    for (const item of rawItems) {
      if (typeof item !== "string") {
        continue;
      }
      const trimmed = item.trim();
      if (!trimmed) {
        continue;
      }
      const normalized = normalizer(trimmed);
      if (!normalized) {
        invalid.push(trimmed);
        continue;
      }
      if (!seen.has(normalized)) {
        seen.add(normalized);
        if (valid.length < MAX_CAPTURE_RULE_ITEMS) {
          valid.push(normalized);
        }
      }
    }

    return { valid, invalid };
  }

  function parseExtensionTokens(input) {
    return parseTokenList(input, normalizeExtensionToken);
  }

  function parseDomainTokens(input) {
    return parseTokenList(input, normalizeDomainToken);
  }

  function normalizeCaptureRules(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return cloneCaptureRules(DEFAULT_CAPTURE_RULES);
    }
    return {
      mode: normalizeCaptureMode(raw.mode),
      minFileSizeEnabled: raw.minFileSizeEnabled === true,
      minFileSizeValue: normalizeMinFileSizeValue(raw.minFileSizeValue, DEFAULT_MIN_FILE_SIZE_VALUE),
      minFileSizeUnit: normalizeFileSizeUnit(raw.minFileSizeUnit),
      extensions: parseExtensionTokens(raw.extensions).valid,
      domains: parseDomainTokens(raw.domains).valid,
      excludeMinSizeEnabled: raw.excludeMinSizeEnabled === true,
      excludeMinSizeValue: normalizeMinFileSizeValue(raw.excludeMinSizeValue, DEFAULT_EXCLUDE_MIN_SIZE_VALUE),
      excludeMinSizeUnit: normalizeFileSizeUnit(raw.excludeMinSizeUnit),
      excludedExtensions: parseExtensionTokens(raw.excludedExtensions).valid,
      excludedDomains: parseDomainTokens(raw.excludedDomains).valid
    };
  }

  function getMinFileSizeBytes(rawRules) {
    const rules = normalizeCaptureRules(rawRules);
    if (!rules.minFileSizeEnabled) {
      return null;
    }
    const multiplier = FILE_SIZE_UNIT_BYTES[rules.minFileSizeUnit] || FILE_SIZE_UNIT_BYTES.MB;
    return Math.round(rules.minFileSizeValue * multiplier);
  }

  function getExcludeMinSizeBytes(rawRules) {
    const rules = normalizeCaptureRules(rawRules);
    if (!rules.excludeMinSizeEnabled) {
      return null;
    }
    const multiplier = FILE_SIZE_UNIT_BYTES[rules.excludeMinSizeUnit] || FILE_SIZE_UNIT_BYTES.MB;
    return Math.round(rules.excludeMinSizeValue * multiplier);
  }

  function countActiveCriteria(rawRules) {
    const rules = normalizeCaptureRules(rawRules);
    let count = 0;
    if (rules.minFileSizeEnabled) {
      count += 1;
    }
    if (rules.extensions.length > 0) {
      count += 1;
    }
    if (rules.domains.length > 0) {
      count += 1;
    }
    return count;
  }

  function countActiveExclusions(rawRules) {
    const rules = normalizeCaptureRules(rawRules);
    let count = 0;
    if (rules.excludeMinSizeEnabled) {
      count += 1;
    }
    if (rules.excludedExtensions.length > 0) {
      count += 1;
    }
    if (rules.excludedDomains.length > 0) {
      count += 1;
    }
    return count;
  }

  function hasActiveCaptureRules(rawRules) {
    return countActiveCriteria(rawRules) > 0;
  }

  function hasActiveExclusions(rawRules) {
    return countActiveExclusions(rawRules) > 0;
  }

  function normalizePositiveBytes(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? value
      : null;
  }

  function extractDownloadSizeBytes(downloadItem, observedFields = null) {
    const candidates = [
      downloadItem?.totalBytes,
      observedFields?.totalBytes,
      downloadItem?.fileSize,
      observedFields?.fileSize
    ];
    for (const value of candidates) {
      const normalized = normalizePositiveBytes(value);
      if (normalized !== null) {
        return normalized;
      }
    }
    return null;
  }

  function extractHostFromURL(rawURL) {
    if (typeof rawURL !== "string" || !rawURL.trim()) {
      return "";
    }
    try {
      const parsed = new URL(rawURL);
      if (!["http:", "https:", "ftp:", "sftp:"].includes(parsed.protocol)) {
        return "";
      }
      return parsed.hostname.toLowerCase().replace(/\.+$/, "");
    } catch (error) {
      return "";
    }
  }

  function isIPHostname(hostname) {
    return IPV4_PATTERN.test(hostname)
      || (hostname.startsWith("[") && hostname.endsWith("]"));
  }

  function domainMatchesHost(ruleDomain, hostname) {
    if (!ruleDomain || !hostname) {
      return false;
    }
    const normalizedRule = ruleDomain.toLowerCase().replace(/\.+$/, "");
    const normalizedHost = hostname.toLowerCase().replace(/\.+$/, "");
    if (normalizedHost === normalizedRule) {
      return true;
    }
    if (isIPHostname(normalizedRule) || isIPHostname(normalizedHost)) {
      return false;
    }
    return normalizedHost.endsWith(`.${normalizedRule}`);
  }

  function basenameFromPath(value) {
    if (typeof value !== "string") {
      return "";
    }
    return value.replace(/^.*[\\/]/, "").trim();
  }

  function basenameFromURL(rawURL) {
    if (typeof rawURL !== "string" || !rawURL.trim()) {
      return "";
    }
    try {
      const parsed = new URL(rawURL);
      if (!["http:", "https:", "ftp:", "sftp:"].includes(parsed.protocol)) {
        return "";
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments.length === 0) {
        return "";
      }
      const last = segments[segments.length - 1];
      try {
        return basenameFromPath(decodeURIComponent(last));
      } catch (error) {
        return basenameFromPath(last);
      }
    } catch (error) {
      return "";
    }
  }

  function filenameHasExtension(filename) {
    const trimmed = basenameFromPath(filename).replace(/\.+$/, "");
    const dotIndex = trimmed.lastIndexOf(".");
    return dotIndex > 0 && dotIndex < trimmed.length - 1;
  }

  function filenameMatchesExtension(filename, extension) {
    if (!filename || !extension) {
      return false;
    }
    const lower = basenameFromPath(filename).toLowerCase().replace(/\.+$/, "");
    const suffix = `.${extension.toLowerCase()}`;
    return lower.length > suffix.length && lower.endsWith(suffix);
  }

  function isTorrentMimeType(mime) {
    if (typeof mime !== "string") {
      return false;
    }
    return TORRENT_MIME_TYPES.has(mime.split(";", 1)[0].trim().toLowerCase());
  }

  function isNzbMimeType(mime) {
    if (typeof mime !== "string") {
      return false;
    }
    return NZB_MIME_TYPES.has(mime.split(";", 1)[0].trim().toLowerCase());
  }

  function isMagnetCandidate(candidate) {
    if (candidate?.isMagnet === true) {
      return true;
    }
    if (typeof candidate?.url !== "string") {
      return false;
    }
    try {
      return new URL(candidate.url).protocol === "magnet:";
    } catch (error) {
      return false;
    }
  }

  function extractCandidateFilenames(candidate) {
    const filenames = [];
    const directFilename = basenameFromPath(candidate?.filename);
    if (directFilename && filenameHasExtension(directFilename)) {
      return [directFilename];
    }
    if (directFilename) {
      filenames.push(directFilename);
    }
    const finalURLName = basenameFromURL(candidate?.finalUrl);
    if (finalURLName && !filenames.includes(finalURLName)) {
      filenames.push(finalURLName);
    }
    const initialURLName = basenameFromURL(candidate?.url);
    if (initialURLName && !filenames.includes(initialURLName)) {
      filenames.push(initialURLName);
    }
    return filenames;
  }

  function matchesExtensionList(candidate, extensionList) {
    if (extensionList.length === 0) {
      return false;
    }
    if (isMagnetCandidate(candidate) && extensionList.includes("magnet")) {
      return true;
    }
    if ((candidate.isTorrent === true || isTorrentMimeType(candidate.mime))
      && extensionList.includes("torrent")) {
      return true;
    }
    if ((candidate.isNzb === true || isNzbMimeType(candidate.mime))
      && extensionList.includes("nzb")) {
      return true;
    }
    const filenames = extractCandidateFilenames(candidate);
    for (const filename of filenames) {
      if (extensionList.some(ext => filenameMatchesExtension(filename, ext))) {
        return true;
      }
    }
    return false;
  }

  function matchesDomainList(candidate, domainList) {
    if (domainList.length === 0) {
      return false;
    }
    const hosts = [
      extractHostFromURL(candidate.referrer),
      extractHostFromURL(candidate.url),
      extractHostFromURL(candidate.finalUrl)
    ].filter(Boolean);
    for (const host of hosts) {
      if (domainList.some(domain => domainMatchesHost(domain, host))) {
        return true;
      }
    }
    return false;
  }

  function matchesCaptureRules(rawRules, candidate = {}) {
    const rules = normalizeCaptureRules(rawRules);
    if (rules.mode !== "rules") {
      const excludeMinSizeBytes = getExcludeMinSizeBytes(rules);
      const hasExcludeSize = excludeMinSizeBytes !== null;
      const hasExcludeExt = rules.excludedExtensions.length > 0;
      const hasExcludeDomain = rules.excludedDomains.length > 0;

      if (!hasExcludeSize && !hasExcludeExt && !hasExcludeDomain) {
        return { matched: true, definitive: true, reason: "mode-all" };
      }

      if (hasExcludeDomain && matchesDomainList(candidate, rules.excludedDomains)) {
        return { matched: false, definitive: true, reason: "excluded-domain" };
      }
      if (hasExcludeExt && matchesExtensionList(candidate, rules.excludedExtensions)) {
        return { matched: false, definitive: true, reason: "excluded-extension" };
      }
      const sizeBytes = extractDownloadSizeBytes(candidate, candidate.observedFields);
      if (hasExcludeSize && sizeBytes !== null && sizeBytes < excludeMinSizeBytes) {
        return { matched: false, definitive: true, reason: "excluded-size" };
      }

      if (candidate.settled !== true) {
        const domainPending = hasExcludeDomain
          && !extractHostFromURL(candidate.finalUrl)
          && candidate.hasUsableFilename !== true;
        const extensionPending = hasExcludeExt && candidate.hasUsableFilename !== true;
        const sizePending = hasExcludeSize && sizeBytes === null;
        if (domainPending || extensionPending || sizePending) {
          return { matched: false, definitive: false, reason: "pending-metadata" };
        }
      }

      return { matched: true, definitive: true, reason: "mode-all" };
    }

    const minSizeBytes = getMinFileSizeBytes(rules);
    const hasSizeRule = minSizeBytes !== null;
    const hasExtensionRule = rules.extensions.length > 0;
    const hasDomainRule = rules.domains.length > 0;

    if (!hasSizeRule && !hasExtensionRule && !hasDomainRule) {
      return { matched: false, definitive: true, reason: "no-active-rules" };
    }

    if (hasDomainRule && matchesDomainList(candidate, rules.domains)) {
      return { matched: true, definitive: true, reason: "domain" };
    }

    if (hasExtensionRule && matchesExtensionList(candidate, rules.extensions)) {
      return { matched: true, definitive: true, reason: "extension" };
    }

    const sizeBytes = extractDownloadSizeBytes(candidate, candidate.observedFields);
    if (hasSizeRule && sizeBytes !== null && sizeBytes >= minSizeBytes) {
      return { matched: true, definitive: true, reason: "size" };
    }

    if (candidate.settled === true) {
      return { matched: false, definitive: true, reason: "no-match" };
    }

    const domainPending = hasDomainRule
      && !extractHostFromURL(candidate.finalUrl)
      && candidate.hasUsableFilename !== true;
    const extensionPending = hasExtensionRule && candidate.hasUsableFilename !== true;
    const sizePending = hasSizeRule && sizeBytes === null;

    return {
      matched: false,
      definitive: !domainPending && !extensionPending && !sizePending,
      reason: domainPending || extensionPending || sizePending ? "pending-metadata" : "no-match"
    };
  }

  function exportRulesPayload(rawRules, siteToggles = {}) {
    const normalized = normalizeCaptureRules(rawRules);
    const disabledSites = siteToggles && typeof siteToggles === "object" && !Array.isArray(siteToggles)
      ? parseDomainTokens(
          Object.keys(siteToggles).filter(host => siteToggles[host] === true)
        ).valid.sort((a, b) => a.localeCompare(b))
      : [];
    return {
      version: 1,
      captureRules: normalized,
      disabledSites
    };
  }

  const CAPTURE_RULE_FIELDS = Object.freeze([
    "mode",
    "minFileSizeEnabled",
    "minFileSizeValue",
    "minFileSizeUnit",
    "extensions",
    "domains",
    "excludeMinSizeEnabled",
    "excludeMinSizeValue",
    "excludeMinSizeUnit",
    "excludedExtensions",
    "excludedDomains"
  ]);

  function hasRecognizedRuleField(candidate) {
    return Boolean(
      candidate
      && typeof candidate === "object"
      && !Array.isArray(candidate)
      && CAPTURE_RULE_FIELDS.some(field => Object.prototype.hasOwnProperty.call(candidate, field))
    );
  }

  function parseImportedRulesPayload(input) {
    let parsed = input;
    if (typeof input === "string") {
      try {
        parsed = JSON.parse(input);
      } catch (error) {
        return { ok: false, error: "invalid-json" };
      }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "invalid-format" };
    }
    if (parsed.version !== undefined && parsed.version !== 1) {
      return { ok: false, error: "unsupported-version" };
    }
    const rawRules = parsed.captureRules && typeof parsed.captureRules === "object" && !Array.isArray(parsed.captureRules)
      ? (hasRecognizedRuleField(parsed.captureRules) ? parsed.captureRules : null)
      : (hasRecognizedRuleField(parsed) ? parsed : null);
    if (!rawRules) {
      return { ok: false, error: "missing-rules" };
    }
    if (Object.prototype.hasOwnProperty.call(rawRules, "mode")
      && rawRules.mode !== "all"
      && rawRules.mode !== "rules") {
      return { ok: false, error: "invalid-mode" };
    }
    const captureRules = normalizeCaptureRules(rawRules);
    let disabledSites = null;
    if (Array.isArray(parsed.disabledSites)) {
      disabledSites = parseDomainTokens(parsed.disabledSites).valid;
    } else if (parsed.siteToggles && typeof parsed.siteToggles === "object" && !Array.isArray(parsed.siteToggles)) {
      disabledSites = parseDomainTokens(
        Object.keys(parsed.siteToggles).filter(
          host => Object.prototype.hasOwnProperty.call(parsed.siteToggles, host)
            && parsed.siteToggles[host] === true
        )
      ).valid;
    }
    return {
      ok: true,
      captureRules,
      disabledSites
    };
  }

  const api = Object.freeze({
    CAPTURE_RULE_MODES,
    FILE_SIZE_UNITS,
    FILE_SIZE_UNIT_BYTES,
    MAX_CAPTURE_RULE_ITEMS,
    MAX_MIN_FILE_SIZE_VALUE,
    DEFAULT_MIN_FILE_SIZE_VALUE,
    DEFAULT_EXCLUDE_MIN_SIZE_VALUE,
    DEFAULT_CAPTURE_RULES,
    cloneCaptureRules,
    normalizeCaptureMode,
    normalizeFileSizeUnit,
    normalizeMinFileSizeValue,
    normalizeExtensionToken,
    normalizeDomainToken,
    parseExtensionTokens,
    parseDomainTokens,
    normalizeCaptureRules,
    getMinFileSizeBytes,
    getExcludeMinSizeBytes,
    countActiveCriteria,
    countActiveExclusions,
    hasActiveCaptureRules,
    hasActiveExclusions,
    extractDownloadSizeBytes,
    extractHostFromURL,
    domainMatchesHost,
    filenameMatchesExtension,
    extractCandidateFilenames,
    isNzbMimeType,
    matchesCaptureRules,
    exportRulesPayload,
    parseImportedRulesPayload
  });

  root.FirelinkCaptureRules = api;
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
