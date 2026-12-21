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
  const EXTENSION_TOKEN_PATTERN = /^[a-z0-9][a-z0-9+_-]{0,15}(?:\.[a-z0-9][a-z0-9+_-]{0,15}){0,2}$/;
  const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  const TORRENT_MIME_TYPES = new Set([
    "application/bittorrent",
    "application/x-bittorrent",
    "application/x-torrent"
  ]);

  const DEFAULT_CAPTURE_RULES = Object.freeze({
    mode: "all",
    minFileSizeEnabled: false,
    minFileSizeValue: DEFAULT_MIN_FILE_SIZE_VALUE,
    minFileSizeUnit: "MB",
    extensions: Object.freeze([]),
    domains: Object.freeze([])
  });

  function cloneCaptureRules(rules) {
    return {
      mode: rules.mode,
      minFileSizeEnabled: rules.minFileSizeEnabled,
      minFileSizeValue: rules.minFileSizeValue,
      minFileSizeUnit: rules.minFileSizeUnit,
      extensions: [...rules.extensions],
      domains: [...rules.domains]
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

  function normalizeMinFileSizeValue(value) {
    const parsed = typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
      ? Number(value.trim())
      : NaN;
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
      return DEFAULT_MIN_FILE_SIZE_VALUE;
    }
    const rounded = Math.round(parsed * 100) / 100;
    return rounded > 0 ? rounded : DEFAULT_MIN_FILE_SIZE_VALUE;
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
      minFileSizeValue: normalizeMinFileSizeValue(raw.minFileSizeValue),
      minFileSizeUnit: normalizeFileSizeUnit(raw.minFileSizeUnit),
      extensions: parseExtensionTokens(raw.extensions).valid,
      domains: parseDomainTokens(raw.domains).valid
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

  function hasActiveCaptureRules(rawRules) {
    return countActiveCriteria(rawRules) > 0;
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

  function matchesCaptureRules(rawRules, candidate = {}) {
    const rules = normalizeCaptureRules(rawRules);
    if (rules.mode !== "rules") {
      return { matched: true, definitive: true, reason: "mode-all" };
    }

    const minSizeBytes = getMinFileSizeBytes(rules);
    const hasSizeRule = minSizeBytes !== null;
    const hasExtensionRule = rules.extensions.length > 0;
    const hasDomainRule = rules.domains.length > 0;

    if (!hasSizeRule && !hasExtensionRule && !hasDomainRule) {
      return { matched: false, definitive: true, reason: "no-active-rules" };
    }

    if (hasDomainRule) {
      const hosts = [
        extractHostFromURL(candidate.referrer),
        extractHostFromURL(candidate.url),
        extractHostFromURL(candidate.finalUrl)
      ].filter(Boolean);
      for (const host of hosts) {
        if (rules.domains.some(domain => domainMatchesHost(domain, host))) {
          return { matched: true, definitive: true, reason: "domain" };
        }
      }
    }

    if (hasExtensionRule) {
      if (isMagnetCandidate(candidate) && rules.extensions.includes("magnet")) {
        return { matched: true, definitive: true, reason: "extension" };
      }
      if ((candidate.isTorrent === true || isTorrentMimeType(candidate.mime))
        && rules.extensions.includes("torrent")) {
        return { matched: true, definitive: true, reason: "extension" };
      }
      const filenames = extractCandidateFilenames(candidate);
      for (const filename of filenames) {
        if (rules.extensions.some(ext => filenameMatchesExtension(filename, ext))) {
          return { matched: true, definitive: true, reason: "extension" };
        }
      }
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

  const api = Object.freeze({
    CAPTURE_RULE_MODES,
    FILE_SIZE_UNITS,
    FILE_SIZE_UNIT_BYTES,
    MAX_CAPTURE_RULE_ITEMS,
    MAX_MIN_FILE_SIZE_VALUE,
    DEFAULT_MIN_FILE_SIZE_VALUE,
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
    countActiveCriteria,
    hasActiveCaptureRules,
    extractDownloadSizeBytes,
    extractHostFromURL,
    domainMatchesHost,
    filenameMatchesExtension,
    extractCandidateFilenames,
    matchesCaptureRules
  });

  root.FirelinkCaptureRules = api;
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
