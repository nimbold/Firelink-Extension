document.addEventListener('DOMContentLoaded', () => {
  const { catalogs, localeCodes, themes, resolveLocale, normalizeLanguagePreference, normalizeTheme } = globalThis.FirelinkPopupI18n;
  const captureRulesApi = globalThis.FirelinkCaptureRules || {
    DEFAULT_CAPTURE_RULES: {
      mode: 'all',
      minFileSizeEnabled: false,
      minFileSizeValue: 500,
      minFileSizeUnit: 'MB',
      extensions: [],
      domains: []
    },
    normalizeCaptureRules: (value) => (
      value && typeof value === 'object'
        ? {
          mode: value.mode === 'rules' ? 'rules' : 'all',
          minFileSizeEnabled: value.minFileSizeEnabled === true,
          minFileSizeValue: typeof value.minFileSizeValue === 'number' && value.minFileSizeValue > 0
            ? value.minFileSizeValue
            : 500,
          minFileSizeUnit: ['KB', 'MB', 'GB'].includes(value.minFileSizeUnit)
            ? value.minFileSizeUnit
            : 'MB',
          extensions: Array.isArray(value.extensions) ? value.extensions : [],
          domains: Array.isArray(value.domains) ? value.domains : []
        }
        : {
          mode: 'all',
          minFileSizeEnabled: false,
          minFileSizeValue: 500,
          minFileSizeUnit: 'MB',
          extensions: [],
          domains: []
        }
    )
  };
  const callBrowserApi = (target, methodName, args = []) => {
    const method = target?.[methodName];
    if (typeof method !== 'function') {
      return Promise.resolve({ ok: false, value: undefined });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok, value) => {
        if (settled) return;
        settled = true;
        resolve({ ok, value });
      };
      const callback = (...values) => {
        if (chrome.runtime.lastError) {
          finish(false, undefined);
          return;
        }
        finish(true, values.length <= 1 ? values[0] : values);
      };

      try {
        const result = method.call(target, ...args, callback);
        if (result && typeof result.then === 'function') {
          result.then((value) => finish(true, value), () => finish(false, undefined));
        }
      } catch (error) {
        finish(false, undefined);
      }
    });
  };
  const globalToggle = document.getElementById('global-toggle');
  const siteToggle = document.getElementById('site-toggle');
  const siteSettingRow = document.getElementById('site-setting-row');
  const hostnameSpan = document.getElementById('current-hostname');
  const captureRulesBtn = document.getElementById('capture-rules-btn');
  const captureRulesLabel = document.getElementById('capture-rules-label');
  const captureRulesSummary = document.getElementById('capture-rules-summary');
  const settingsToggle = document.getElementById('settings-toggle');
  const settingsPanel = document.getElementById('settings-panel');
  const languageLabel = document.getElementById('language-label');
  const themeLabel = document.getElementById('theme-label');
  const languageSelect = document.getElementById('language-select');
  const themeSelect = document.getElementById('theme-select');
  const statusIndicator = document.getElementById('connection-status');
  const statusText = statusIndicator.querySelector('.status-text');
  const tokenInput = document.getElementById('extension-token');
  const saveTokenBtn = document.getElementById('save-token-btn');
  const pairingSection = document.getElementById('pairing-section');
  const pairingContent = document.getElementById('pairing-content');
  const pairingToggleBtn = document.getElementById('pairing-toggle-btn');
  const pairingDesc = document.getElementById('pairing-desc');
  const fetchMediaBtn = document.getElementById('fetch-media-btn');
  const mediaStatus = document.getElementById('media-status');
  const detectedStreamsSection = document.getElementById('detected-streams-section');
  const detectedStreamsHeading = document.getElementById('detected-streams-heading');
  const detectedStreamsList = document.getElementById('detected-streams-list');
  const transfersCard = document.getElementById('transfers-card');
  const transfersHeading = document.getElementById('transfers-heading');
  const transfersSpeed = document.getElementById('transfers-speed');
  const speedLimitPill = document.getElementById('speed-limit-pill');
  const transfersList = document.getElementById('transfers-list');
  const pauseAllBtn = document.getElementById('pause-all-btn');
  const resumeAllBtn = document.getElementById('resume-all-btn');
  const openAppBtn = document.getElementById('open-app-btn');
  const manifest = chrome.runtime.getManifest?.();
  const permissions = Array.isArray(manifest?.permissions) ? manifest.permissions : [];
  const hasDownloadCapture = !manifest || permissions.includes('downloads');
  const hasMediaFetch = !manifest
    || Boolean(manifest.content_scripts?.length)
    || permissions.includes('activeTab');
  if (!hasDownloadCapture) {
    document.getElementById('capture-downloads-row').hidden = true;
    siteSettingRow.hidden = true;
    if (captureRulesBtn) {
      captureRulesBtn.hidden = true;
    }
  }
  if (!hasMediaFetch) {
    fetchMediaBtn.hidden = true;
  }
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const state = {
    languagePreference: 'system',
    locale: resolveLocale(navigator.language),
    theme: 'system',
    connection: 'checking',
    media: 'currentTab',
    activeTab: null,
    pairingExpanded: false,
    saveState: 'idle',
    captureRules: captureRulesApi.normalizeCaptureRules(),
    savedToken: '',
    desktopStatus: null,
    observedStreams: [],
    sentStreamUrls: new Set(),
    sendingStreamUrls: new Set(),
    ambiguousStreamUrls: new Set()
  };
  let saveResetTimer = null;
  let statusPollTimer = null;
  let statusRequestId = 0;
  let connectionRequestId = 0;
  let tokenSaveRequestId = 0;
  let tokenSaveMutation = Promise.resolve();
  const controlInFlight = new Set();
  const streamRefreshTimers = new Set();
  let siteToggleMutation = Promise.resolve();
  const settingMutationQueues = new Map();
  const settingMutationIds = new Map();
  const persistedSettings = {
    globalCapture: false,
    language: 'system',
    theme: 'system',
    siteToggles: {}
  };
  let storageLoading = true;
  const storageChangedDuringLoad = new Set();

  const normalizeSiteToggles = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return { ...value };
  };

  const cloneSettingValue = (value) => (
    value && typeof value === 'object' ? { ...value } : value
  );

  const nextSettingMutationId = (key) => {
    const mutationId = (settingMutationIds.get(key) || 0) + 1;
    settingMutationIds.set(key, mutationId);
    return mutationId;
  };

  const invalidateSettingMutation = (key) => {
    nextSettingMutationId(key);
  };

  const persistSetting = (key, value, onFailure) => {
    const mutationId = nextSettingMutationId(key);
    const previousMutation = settingMutationQueues.get(key) || Promise.resolve();
    const operation = previousMutation
      .catch(() => {})
      .then(() => callBrowserApi(chrome.storage.local, 'set', [{ [key]: value }]))
      .then((result) => {
        if (result.ok) {
          persistedSettings[key] = cloneSettingValue(value);
        } else if (settingMutationIds.get(key) === mutationId) {
          onFailure?.(cloneSettingValue(persistedSettings[key]));
        }
        return result;
      });
    settingMutationQueues.set(key, operation.catch(() => {}));
    return operation;
  };

  const catalog = () => catalogs[state.locale];

  const isMediaFetchableTab = (tab) => {
    try {
      const url = new URL(tab?.url || '');
      return (url.protocol === 'http:' || url.protocol === 'https:')
        && !url.username
        && !url.password;
    } catch (error) {
      return false;
    }
  };

  const currentHostname = () => {
    try {
      return new URL(state.activeTab?.url || '').hostname;
    } catch (error) {
      return '';
    }
  };

  const setSelectOptions = (select, options) => {
    select.replaceChildren(...options.map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
  };

  const renderSettingsOptions = () => {
    const current = catalog();
    setSelectOptions(languageSelect, [
      { value: 'system', label: current.systemDefault },
      ...localeCodes.map((locale) => ({ value: locale, label: current.languageNames[locale] }))
    ]);
    languageSelect.value = state.languagePreference;

    setSelectOptions(themeSelect, themes.map((theme) => ({
      value: theme,
      label: current.themes[theme]
    })));
    themeSelect.value = state.theme;
  };

  const renderStaticCopy = () => {
    const current = catalog();
    document.documentElement.lang = state.locale;
    document.documentElement.dir = current.direction;
    document.documentElement.dataset.locale = state.locale;
    languageLabel.textContent = current.language;
    themeLabel.textContent = current.theme;
    document.getElementById('fetch-media-label').textContent = current.fetchMedia;
    document.getElementById('capture-downloads-label').textContent = current.captureDownloads;
    document.getElementById('disable-on-site-label').textContent = current.disableOnSite;
    if (captureRulesLabel) {
      captureRulesLabel.textContent = current.captureRules;
    }
    document.getElementById('pairing-label').textContent = current.pairingToken;
    tokenInput.placeholder = current.pasteTokenPlaceholder;
    saveTokenBtn.textContent = state.saveState === 'saved'
      ? current.saved
      : state.saveState === 'error'
      ? current.saveFailed
      : current.save;
    settingsToggle.setAttribute('aria-label', current.settings);
    settingsToggle.title = current.settings;
    renderSettingsOptions();
    renderConnection();
    renderMediaStatus();
    renderCaptureRulesSummary();
    renderPairing();
    renderDesktopStatus();
    renderObservedStreams();
  };

  const formatTransferSpeed = (bps) => {
    if (!Number.isFinite(bps) || bps <= 0) return '';
    if (bps >= 1024 * 1024 * 1024) return `↓ ${(bps / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
    if (bps >= 1024 * 1024) return `↓ ${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
    if (bps >= 1024) return `↓ ${Math.round(bps / 1024)} KB/s`;
    return `↓ ${Math.round(bps)} B/s`;
  };

  const formatStreamLabel = (stream) => {
    if (stream && typeof stream === 'object' && typeof stream.pathHint === 'string' && stream.pathHint.trim()) {
      return stream.pathHint.trim();
    }
    const rawUrl = typeof stream === 'string' ? stream : stream?.url || '';
    try {
      const parsed = new URL(rawUrl);
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length === 0) return parsed.hostname;
      const last = decodeURIComponent(segments[segments.length - 1]);
      if (/^(?:master|manifest|playlist|index|stream|live)(?:\.[a-z0-9]{2,5})?$/i.test(last) && segments.length >= 2) {
        return `${decodeURIComponent(segments[segments.length - 2])}/${last}`;
      }
      return last;
    } catch (error) {
      return rawUrl;
    }
  };

  const renderObservedStreams = () => {
    if (!detectedStreamsSection || !detectedStreamsList) return;
    const current = catalog();
    if (detectedStreamsHeading) {
      detectedStreamsHeading.textContent = current.detectedStreams || 'Detected streams';
    }
    if (!Array.isArray(state.observedStreams) || state.observedStreams.length === 0) {
      detectedStreamsSection.hidden = true;
      detectedStreamsList.replaceChildren();
      return;
    }
    detectedStreamsSection.hidden = false;
    const rows = state.observedStreams.slice(0, 5).map((stream) => {
      const row = document.createElement('div');
      row.className = 'stream-row';

      const badge = document.createElement('span');
      badge.className = 'stream-badge';
      const kindLabel = (stream.kind || 'media').toUpperCase();
      badge.textContent = stream.master ? `${kindLabel} · MASTER` : kindLabel;

      const label = document.createElement('span');
      label.className = 'stream-label';
      label.dir = 'ltr';
      label.textContent = formatStreamLabel(stream);
      label.title = stream.url;

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'stream-send-btn';
      const alreadySent = state.sentStreamUrls.has(stream.url);
      const isSending = state.sendingStreamUrls.has(stream.url);
      const isAmbiguous = state.ambiguousStreamUrls.has(stream.url);
      sendBtn.disabled = alreadySent || isSending || isAmbiguous;
      sendBtn.textContent = alreadySent
        ? (current.streamSent || 'Sent')
        : isSending
        ? (current.sending || 'Sending…')
        : isAmbiguous
        ? (current.mediaAmbiguous || 'Check Firelink')
        : (current.sendStream || 'Send');
      sendBtn.addEventListener('click', () => {
        if (state.sentStreamUrls.has(stream.url)
          || state.sendingStreamUrls.has(stream.url)
          || state.ambiguousStreamUrls.has(stream.url)) {
          return;
        }
        const clickedTab = state.activeTab;
        state.sendingStreamUrls.add(stream.url);
        renderObservedStreams();
        void callBrowserApi(chrome.runtime, 'sendMessage', [{
          action: 'sendObservedMediaStream',
          tabId: clickedTab?.id,
          windowId: clickedTab?.windowId,
          pageUrl: clickedTab?.url,
          url: stream.url
        }]).then((result) => {
          state.sendingStreamUrls.delete(stream.url);
          if (state.activeTab?.url !== clickedTab?.url) {
            renderObservedStreams();
            return;
          }
          if (result.ok && result.value?.ok) {
            state.sentStreamUrls.add(stream.url);
          } else if (!result.ok || result.value?.ambiguous === true) {
            state.ambiguousStreamUrls.add(stream.url);
          }
          renderObservedStreams();
        });
      });

      row.appendChild(badge);
      row.appendChild(label);
      row.appendChild(sendBtn);
      return row;
    });
    detectedStreamsList.replaceChildren(...rows);
  };

  const loadObservedStreams = (tab) => {
    if (!detectedStreamsSection || !detectedStreamsList || !isMediaFetchableTab(tab)) {
      state.observedStreams = [];
      renderObservedStreams();
      return;
    }
    void callBrowserApi(chrome.runtime, 'sendMessage', [{
      action: 'getObservedMediaStreams',
      tabId: tab.id,
      pageUrl: tab.url
    }]).then((result) => {
      if (state.activeTab !== tab) return;
      const streams = result.ok && Array.isArray(result.value?.streams)
        ? result.value.streams
        : [];
      state.observedStreams = streams;
      renderObservedStreams();
    });
  };

  const renderDesktopStatus = () => {
    if (!transfersCard || !transfersList) return;
    const current = catalog();
    const status = state.desktopStatus;
    if (state.connection !== 'connected' || !status) {
      transfersCard.hidden = true;
      return;
    }

    transfersCard.hidden = false;
    const activeCount = Number(status.activeCount) || 0;
    const queuedCount = Number(status.queuedCount) || 0;
    const totalDownBps = Number(status.totalDownloadSpeedBps) || 0;
    const speedLimitRaw = typeof status.speedLimit === 'string' ? status.speedLimit.trim() : '';
    const items = Array.isArray(status.activeTransfers) ? status.activeTransfers.slice(0, 4) : [];

    if (transfersHeading) {
      const base = current.activeTransfers || 'Active transfers';
      const suffix = queuedCount > 0
        ? ` · ${(current.queuedCount || '{count} queued').replace('{count}', String(queuedCount))}`
        : '';
      transfersHeading.textContent = `${base}${suffix}`;
    }
    if (transfersSpeed) {
      transfersSpeed.dir = 'ltr';
      transfersSpeed.textContent = formatTransferSpeed(totalDownBps);
    }
    if (speedLimitPill) {
      speedLimitPill.dataset.limited = String(Boolean(speedLimitRaw));
      speedLimitPill.disabled = controlInFlight.has('toggle-speed-limit');
      speedLimitPill.textContent = speedLimitRaw
        ? (current.speedLimitOn || 'Limit: {limit}').replace('{limit}', speedLimitRaw)
        : (current.speedLimitOff || 'Unlimited');
    }
    if (pauseAllBtn) {
      pauseAllBtn.textContent = current.pauseAll || 'Pause all';
      pauseAllBtn.disabled = activeCount === 0 || controlInFlight.has('pause-all');
    }
    if (resumeAllBtn) {
      resumeAllBtn.textContent = current.resumeAll || 'Resume all';
      resumeAllBtn.disabled = controlInFlight.has('resume-all');
    }
    if (openAppBtn) {
      openAppBtn.textContent = current.openApp || 'Open app';
      openAppBtn.disabled = controlInFlight.has('open-app');
    }

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'transfers-empty';
      empty.textContent = current.noActiveTransfers || 'No active transfers';
      transfersList.replaceChildren(empty);
      return;
    }

    const rows = items.map((item) => {
      const row = document.createElement('div');
      row.className = 'transfer-row';

      const top = document.createElement('div');
      top.className = 'transfer-row-top';

      const name = document.createElement('span');
      name.className = 'transfer-name';
      name.dir = 'auto';
      name.textContent = item.fileName || item.id || '';
      name.title = name.textContent;

      const stat = document.createElement('span');
      stat.className = 'transfer-stat';
      stat.dir = 'ltr';
      const fraction = Number(item.fraction);
      const pct = Number.isFinite(fraction)
        ? Math.max(0, Math.min(100, Math.round(fraction * 100)))
        : 0;
      const speed = typeof item.speed === 'string' && item.speed.trim() ? ` · ${item.speed.trim()}` : '';
      stat.textContent = `${pct}%${speed}`;

      top.appendChild(name);
      top.appendChild(stat);

      const bar = document.createElement('div');
      bar.className = 'transfer-bar';
      const fill = document.createElement('div');
      fill.className = 'transfer-bar-fill';
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      row.appendChild(top);
      row.appendChild(bar);
      return row;
    });
    transfersList.replaceChildren(...rows);
  };

  let statusPollActive = false;
  let badgeSyncedActive = false;
  let controlRefreshTimer = null;
  let connectionGeneration = 0;
  const clearStreamRefreshTimers = () => {
    for (const timer of streamRefreshTimers) {
      clearTimeout(timer);
    }
    streamRefreshTimers.clear();
  };
  const syncActionBadgeCount = (activeCount, { force = false } = {}) => {
    if (!transfersCard) return;
    const normalized = Number.isFinite(activeCount) && activeCount > 0 ? Math.trunc(activeCount) : 0;
    if (!force && normalized === 0 && !badgeSyncedActive) {
      return;
    }
    badgeSyncedActive = normalized > 0;
    void callBrowserApi(chrome.runtime, 'sendMessage', [{
      action: 'syncActionBadge',
      activeCount: normalized
    }]);
  };
  const stopDesktopStatusPolling = () => {
    statusPollActive = false;
    if (statusPollTimer !== null) {
      clearTimeout(statusPollTimer);
      statusPollTimer = null;
    }
    if (controlRefreshTimer !== null) {
      clearTimeout(controlRefreshTimer);
      controlRefreshTimer = null;
    }
  };

  const cleanupPopupTimers = () => {
    stopDesktopStatusPolling();
    clearStreamRefreshTimers();
  };

  const scheduleNextDesktopStatusPoll = () => {
    if (!statusPollActive || state.connection !== 'connected') return;
    if (statusPollTimer !== null) {
      clearTimeout(statusPollTimer);
    }
    statusPollTimer = setTimeout(() => {
      statusPollTimer = null;
      if (statusPollActive && state.connection === 'connected') {
        void refreshDesktopStatus();
      }
    }, 2500);
  };

  const applyDesktopStatusFailure = (error) => {
    connectionGeneration += 1;
    state.desktopStatus = null;
    stopDesktopStatusPolling();
    syncActionBadgeCount(0, { force: true });
    if (error?.serverReached && error.status === 403) {
      state.connection = 'invalid';
      setPairingExpanded(true);
    } else if (error?.serverReached && error.status === 426) {
      state.connection = 'updateRequired';
    } else if (error?.serverReached && error.status === 503) {
      state.connection = 'starting';
    } else {
      state.connection = 'offline';
    }
    renderConnection();
    renderPairing();
    renderDesktopStatus();
  };

  const refreshDesktopStatus = async () => {
    if (!transfersCard || typeof FirelinkProtocol?.fetchDesktopStatus !== 'function') {
      return;
    }
    const token = state.savedToken;
    if (!token || state.connection !== 'connected') {
      state.desktopStatus = null;
      renderDesktopStatus();
      return;
    }
    const reqId = ++statusRequestId;
    const gen = connectionGeneration;
    try {
      const status = await FirelinkProtocol.fetchDesktopStatus(token);
      if (reqId !== statusRequestId || gen !== connectionGeneration || state.connection !== 'connected') return;
      state.desktopStatus = status;
      renderDesktopStatus();
      if (status) {
        syncActionBadgeCount(Number(status.activeCount) || 0, { force: true });
        scheduleNextDesktopStatusPoll();
      } else {
        // Older desktop (< protocol v8): hide card without re-polling.
        stopDesktopStatusPolling();
      }
    } catch (error) {
      if (reqId !== statusRequestId || gen !== connectionGeneration) return;
      applyDesktopStatusFailure(error);
    }
  };

  const startDesktopStatusPolling = () => {
    stopDesktopStatusPolling();
    if (!transfersCard || typeof FirelinkProtocol?.fetchDesktopStatus !== 'function') {
      return;
    }
    statusPollActive = true;
    void refreshDesktopStatus();
  };

  const controlButtonForAction = (action) => {
    if (action === 'pause-all') return pauseAllBtn;
    if (action === 'resume-all') return resumeAllBtn;
    if (action === 'open-app') return openAppBtn;
    if (action === 'toggle-speed-limit') return speedLimitPill;
    return null;
  };

  const runDesktopControl = async (action) => {
    const token = state.savedToken;
    if (!token || typeof FirelinkProtocol?.sendDesktopControl !== 'function') return;
    if (controlInFlight.has(action)) return;
    const gen = connectionGeneration;
    controlInFlight.add(action);
    const btn = controlButtonForAction(action);
    if (btn) btn.disabled = true;
    try {
      await FirelinkProtocol.sendDesktopControl(token, action);
      if (gen === connectionGeneration && statusPollActive) {
        if (controlRefreshTimer !== null) clearTimeout(controlRefreshTimer);
        controlRefreshTimer = setTimeout(() => {
          controlRefreshTimer = null;
          if (gen === connectionGeneration && statusPollActive) void refreshDesktopStatus();
        }, 350);
      }
    } catch (error) {
      if (gen === connectionGeneration) {
        applyDesktopStatusFailure(error);
      }
    } finally {
      controlInFlight.delete(action);
      if (btn) {
        if (action === 'pause-all') {
          btn.disabled = (Number(state.desktopStatus?.activeCount) || 0) === 0;
        } else {
          btn.disabled = false;
        }
      }
    }
  };

  const renderCaptureRulesSummary = () => {
    if (!captureRulesSummary) return;
    const current = catalog();
    const rules = state.captureRules;
    if (rules.mode !== 'rules') {
      const exclusionCount = typeof captureRulesApi.countActiveExclusions === 'function'
        ? captureRulesApi.countActiveExclusions(rules)
        : 0;
      if (exclusionCount > 0) {
        const exclusionTag = (exclusionCount === 1
          ? (current.captureRulesExclusionsOne || '1 exclusion')
          : (current.captureRulesExclusions || '{count} exclusions')
        ).replace('{count}', String(exclusionCount));
        captureRulesSummary.textContent = `${current.captureRulesAll} · ${exclusionTag}`;
      } else {
        captureRulesSummary.textContent = current.captureRulesAll;
      }
      return;
    }
    const parts = [];
    if (rules.minFileSizeEnabled) {
      parts.push(
        current.captureRulesSizeTag
          .replace('{value}', String(rules.minFileSizeValue))
          .replace('{unit}', rules.minFileSizeUnit)
      );
    }
    if (rules.extensions.length > 0) {
      const extTemplate = rules.extensions.length === 1
        ? current.captureRulesExtTagOne
        : current.captureRulesExtTag;
      parts.push(extTemplate.replace('{count}', String(rules.extensions.length)));
    }
    if (rules.domains.length > 0) {
      const domainTemplate = rules.domains.length === 1
        ? current.captureRulesDomainTagOne
        : current.captureRulesDomainTag;
      parts.push(domainTemplate.replace('{count}', String(rules.domains.length)));
    }
    captureRulesSummary.textContent = parts.length > 0
      ? parts.join(' · ')
      : current.captureRulesNone;
  };

  const renderConnection = () => {
    const current = catalog();
    statusIndicator.classList.remove('connected', 'disconnected');
    if (state.connection === 'connected') {
      statusIndicator.classList.add('connected');
      statusText.textContent = current.appConnected;
    } else if (state.connection === 'checking') {
      statusText.textContent = current.checkingConnection;
    } else if (state.connection === 'setup') {
      statusIndicator.classList.add('disconnected');
      statusText.textContent = current.setupRequired;
    } else if (state.connection === 'invalid') {
      statusIndicator.classList.add('disconnected');
      statusText.textContent = current.invalidToken;
    } else if (state.connection === 'updateRequired') {
      statusIndicator.classList.add('disconnected');
      statusText.textContent = current.notifications?.updateTitle || 'Firelink Update Required';
    } else if (state.connection === 'starting') {
      statusText.textContent = current.notifications?.startingTitle || 'Firelink Is Starting';
    } else {
      statusIndicator.classList.add('disconnected');
      statusText.textContent = current.appClosed;
    }
  };

  const renderMediaStatus = () => {
    const current = catalog();
    if (state.media === 'currentTab') {
      mediaStatus.textContent = currentHostname() || current.currentTab;
    } else if (state.media === 'openWebPage') {
      mediaStatus.textContent = current.openWebPage;
    } else if (state.media === 'discovering') {
      mediaStatus.textContent = current.discovering;
    } else if (state.media === 'sending') {
      mediaStatus.textContent = current.sending;
    } else if (state.media === 'couldNotSend') {
      mediaStatus.textContent = current.couldNotSend;
    } else if (state.media === 'ambiguous') {
      mediaStatus.textContent = current.mediaAmbiguous;
    } else {
      mediaStatus.textContent = current.opened;
    }
  };

  const renderPairing = () => {
    const current = catalog();
    pairingContent.hidden = !state.pairingExpanded;
    pairingSection.dataset.expanded = String(state.pairingExpanded);
    pairingToggleBtn.setAttribute('aria-expanded', String(state.pairingExpanded));
    pairingToggleBtn.setAttribute('aria-label', state.pairingExpanded ? current.hidePairing : current.showPairing);

    if (state.connection === 'setup') {
      pairingDesc.textContent = current.pasteToken;
    } else if (state.connection === 'connected') {
      pairingDesc.textContent = current.connectedSecurely;
    } else if (state.connection === 'invalid') {
      pairingDesc.textContent = current.invalidTokenUpdate;
    } else if (state.connection === 'updateRequired') {
      pairingDesc.textContent = current.notifications?.updateMessage || current.tokenSavedOffline;
    } else if (state.connection === 'starting') {
      pairingDesc.textContent = current.notifications?.startingMessage || current.checkingConnection;
    } else if (state.connection === 'checking') {
      pairingDesc.textContent = current.checkingConnection;
    } else {
      pairingDesc.textContent = current.tokenSavedOffline;
    }
  };

  const setPairingExpanded = (expanded) => {
    state.pairingExpanded = expanded;
    renderPairing();
  };

  const setMediaStatusForTab = (tab) => {
    state.activeTab = tab;
    if (!isMediaFetchableTab(tab)) {
      state.media = 'openWebPage';
      fetchMediaBtn.disabled = true;
      renderMediaStatus();
      return;
    }

    state.media = 'currentTab';
    fetchMediaBtn.disabled = false;
    renderMediaStatus();
  };

  const applyTheme = (themePreference) => {
    state.theme = normalizeTheme(themePreference);
    const resolvedTheme = state.theme === 'system'
      ? (mediaQuery.matches ? 'dark' : 'light')
      : state.theme;
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.colorScheme = resolvedTheme === 'light' ? 'light' : 'dark';
  };

  const setLanguagePreference = (preference) => {
    state.languagePreference = normalizeLanguagePreference(preference);
    state.locale = state.languagePreference === 'system'
      ? resolveLocale(navigator.language)
      : state.languagePreference;
    renderStaticCopy();
  };

  const checkConnection = async () => {
    const requestId = ++connectionRequestId;
    const gen = ++connectionGeneration;
    const token = state.savedToken;
    const isCurrentRequest = () => requestId === connectionRequestId
      && gen === connectionGeneration
      && token === state.savedToken;
    state.connection = 'checking';
    renderConnection();
    renderPairing();

    if (!token) {
      stopDesktopStatusPolling();
      state.desktopStatus = null;
      syncActionBadgeCount(0, { force: true });
      state.connection = 'setup';
      setPairingExpanded(true);
      renderConnection();
      renderPairing();
      renderDesktopStatus();
      return;
    }

    try {
      await FirelinkProtocol.signedFetch("/ping", token);
      if (!isCurrentRequest()) return;
      state.connection = 'connected';
      setPairingExpanded(false);
      startDesktopStatusPolling();
    } catch (error) {
      if (!isCurrentRequest()) return;
      stopDesktopStatusPolling();
      state.desktopStatus = null;
      syncActionBadgeCount(0, { force: true });
      renderDesktopStatus();
      if (error?.serverReached && error.status === 403) {
        state.connection = 'invalid';
        setPairingExpanded(true);
        renderConnection();
        return;
      }
      if (error?.serverReached && error.status === 426) {
        state.connection = 'updateRequired';
        renderConnection();
        renderPairing();
        return;
      }
      if (error?.serverReached && error.status === 503) {
        state.connection = 'starting';
        renderConnection();
        renderPairing();
        return;
      }

      state.connection = 'offline';
    }

    renderConnection();
    renderPairing();
  };

  tokenInput.addEventListener('input', () => {
    tokenSaveRequestId += 1;
  });

  const loadActiveTab = () => {
    if (!hasDownloadCapture && !hasMediaFetch) return;
    void callBrowserApi(chrome.tabs, 'query', [{ active: true, currentWindow: true }]).then((result) => {
      const tabs = result.ok ? result.value : null;
      if (!Array.isArray(tabs)) {
        setMediaStatusForTab(null);
        siteSettingRow.hidden = true;
        return;
      }
      const tab = tabs.length > 0 && tabs[0]?.url ? tabs[0] : null;
      if (state.activeTab?.url !== tab?.url) {
        state.sentStreamUrls.clear();
        state.sendingStreamUrls.clear();
        state.ambiguousStreamUrls.clear();
        clearStreamRefreshTimers();
      }
      setMediaStatusForTab(tab);
      loadObservedStreams(tab);
      if (!hasDownloadCapture || !isMediaFetchableTab(tab)) {
        siteSettingRow.hidden = true;
        return;
      }

      siteSettingRow.hidden = false;
      const hostname = currentHostname();
      hostnameSpan.textContent = hostname;
      void callBrowserApi(chrome.storage.local, 'get', [['siteToggles']]).then((result) => {
        if (state.activeTab !== tab) return;
        const values = result.ok ? result.value : null;
        if (!values || typeof values.siteToggles !== 'object'
          || Array.isArray(values.siteToggles)) {
          persistedSettings.siteToggles = {};
          siteToggle.checked = false;
          return;
        }
        persistedSettings.siteToggles = normalizeSiteToggles(values.siteToggles);
        siteToggle.checked = persistedSettings.siteToggles[hostname] === true;
      });
    });
  };

  const saveToken = () => {
    const token = tokenInput.value.trim();
    const requestId = ++tokenSaveRequestId;
    let settled = false;
    const finish = (success) => {
      if (settled || requestId !== tokenSaveRequestId || token !== tokenInput.value.trim()) {
        return;
      }
      settled = true;
      state.saveState = success ? 'saved' : 'error';
      if (success) {
        state.savedToken = token;
      }
      renderStaticCopy();
      if (success) {
        void checkConnection();
      }
      clearTimeout(saveResetTimer);
      saveResetTimer = setTimeout(() => {
        if (requestId !== tokenSaveRequestId) return;
        state.saveState = 'idle';
        renderStaticCopy();
      }, 2000);
    };

    const saveOperation = tokenSaveMutation
      .catch(() => {})
      .then(() => callBrowserApi(chrome.storage.local, 'set', [{ extensionToken: token }]));
    tokenSaveMutation = saveOperation.catch(() => {});
    void saveOperation.then(result => finish(result.ok));
  };

  settingsToggle.addEventListener('click', () => {
    const expanded = settingsPanel.hidden;
    settingsPanel.hidden = !expanded;
    settingsToggle.setAttribute('aria-expanded', String(expanded));
  });

  languageSelect.addEventListener('change', () => {
    const preference = normalizeLanguagePreference(languageSelect.value);
    setLanguagePreference(preference);
    void persistSetting('language', preference, (persistedPreference) => {
      if (state.languagePreference === preference) {
        setLanguagePreference(persistedPreference);
      }
    });
  });

  themeSelect.addEventListener('change', () => {
    const theme = normalizeTheme(themeSelect.value);
    applyTheme(theme);
    renderSettingsOptions();
    void persistSetting('theme', theme, (persistedTheme) => {
      if (state.theme === theme) {
        applyTheme(persistedTheme);
        renderSettingsOptions();
      }
    });
  });

  pairingSection.addEventListener('click', (event) => {
    if (event.target.closest('.pairing-content')) return;
    setPairingExpanded(!state.pairingExpanded);
  });

  globalToggle.addEventListener('change', (event) => {
    const checked = event.target.checked === true;
    void persistSetting('globalCapture', checked, (persistedGlobalCapture) => {
      if (globalToggle.checked === checked) {
        globalToggle.checked = persistedGlobalCapture === true;
      }
    });
  });

  saveTokenBtn.addEventListener('click', saveToken);

  if (captureRulesBtn) {
    captureRulesBtn.addEventListener('click', () => {
      void callBrowserApi(chrome.runtime, 'openOptionsPage').then((result) => {
        if (!result.ok && chrome.tabs?.create && chrome.runtime?.getURL) {
          void callBrowserApi(chrome.tabs, 'create', [{
            url: chrome.runtime.getURL('options/options.html')
          }]);
        }
      });
    });
  }

  fetchMediaBtn.addEventListener('click', () => {
    if (!isMediaFetchableTab(state.activeTab)) {
      setMediaStatusForTab(state.activeTab);
      return;
    }

    fetchMediaBtn.disabled = true;
    state.media = 'discovering';
    renderMediaStatus();
    void callBrowserApi(chrome.runtime, 'sendMessage', [{
      action: 'fetchMediaForActiveTab',
      tabId: state.activeTab.id,
      windowId: state.activeTab.windowId,
      pageUrl: state.activeTab.url
    }]).then((result) => {
      const response = result.ok ? result.value : null;
      if (response?.staleTab === true) {
        loadActiveTab();
        return;
      }
      if (!response?.ok) {
        // A missing/error reply from the background does not prove that the
        // Firelink POST was never accepted. Keep the action fenced until the
        // user checks Firelink instead of inviting an immediate duplicate.
        const ambiguous = !result.ok || response?.ambiguous === true;
        state.media = ambiguous ? 'ambiguous' : 'couldNotSend';
        fetchMediaBtn.disabled = ambiguous;
        renderMediaStatus();
        return;
      }

      const clickedTab = state.activeTab;
      state.media = 'opened';
      renderMediaStatus();
      clearStreamRefreshTimers();
      for (const delay of [900, 2500, 4500]) {
        const timer = setTimeout(() => {
          streamRefreshTimers.delete(timer);
          if (state.activeTab === clickedTab) loadObservedStreams(clickedTab);
        }, delay);
        streamRefreshTimers.add(timer);
      }
      setTimeout(() => setMediaStatusForTab(state.activeTab), 8000);
    });
  });

  if (pauseAllBtn) {
    pauseAllBtn.addEventListener('click', () => {
      void runDesktopControl('pause-all');
    });
  }
  if (resumeAllBtn) {
    resumeAllBtn.addEventListener('click', () => {
      void runDesktopControl('resume-all');
    });
  }
  if (openAppBtn) {
    openAppBtn.addEventListener('click', () => {
      void runDesktopControl('open-app');
    });
  }
  if (speedLimitPill) {
    speedLimitPill.addEventListener('click', () => {
      void runDesktopControl('toggle-speed-limit');
    });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', cleanupPopupTimers);
    window.addEventListener('unload', cleanupPopupTimers);
  }

  siteToggle.addEventListener('change', (event) => {
    const hostname = currentHostname();
    if (!hostname) return;
    const checked = event.target.checked;

    siteToggleMutation = siteToggleMutation
      .catch(() => {})
      .then(async () => {
        const result = await callBrowserApi(chrome.storage.local, 'get', [['siteToggles']]);
        if (!result.ok) {
          if (currentHostname() === hostname && siteToggle.checked === checked) {
            siteToggle.checked = persistedSettings.siteToggles[hostname] === true;
          }
          return;
        }
        const values = result.value && typeof result.value === 'object' ? result.value : {};
        const storedSiteToggles = values.siteToggles;
        const siteToggles = storedSiteToggles
          && typeof storedSiteToggles === 'object'
          && !Array.isArray(storedSiteToggles)
          ? { ...storedSiteToggles }
          : {};
        siteToggles[hostname] = checked;
        const writeResult = await callBrowserApi(chrome.storage.local, 'set', [{ siteToggles }]);
        if (writeResult.ok) {
          persistedSettings.siteToggles = { ...siteToggles };
        } else if (currentHostname() === hostname && siteToggle.checked === checked) {
          siteToggle.checked = persistedSettings.siteToggles[hostname] === true;
        }
      })
      .catch(() => {});
  });

  const onSystemThemeChange = () => {
    if (state.theme === 'system') applyTheme('system');
  };
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onSystemThemeChange);
  } else if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(onSystemThemeChange);
  }

  const applyStorageChange = (changes) => {
    if (!changes || typeof changes !== 'object') return;

    const globalChange = changes.globalCapture;
    if (globalChange && typeof globalChange === 'object') {
      invalidateSettingMutation('globalCapture');
      persistedSettings.globalCapture = globalChange.newValue === true;
      globalToggle.checked = persistedSettings.globalCapture;
    }

    const languageChange = changes.language;
    if (languageChange && typeof languageChange === 'object') {
      invalidateSettingMutation('language');
      persistedSettings.language = normalizeLanguagePreference(languageChange.newValue);
      setLanguagePreference(persistedSettings.language);
    }

    const themeChange = changes.theme;
    if (themeChange && typeof themeChange === 'object') {
      invalidateSettingMutation('theme');
      persistedSettings.theme = normalizeTheme(themeChange.newValue);
      applyTheme(persistedSettings.theme);
      renderSettingsOptions();
    }

    const siteTogglesChange = changes.siteToggles;
    if (siteTogglesChange && typeof siteTogglesChange === 'object') {
      persistedSettings.siteToggles = normalizeSiteToggles(siteTogglesChange.newValue);
    }
    if (siteTogglesChange && typeof siteTogglesChange === 'object' && state.activeTab) {
      const hostname = currentHostname();
      siteToggle.checked = persistedSettings.siteToggles[hostname] === true;
    }

    const captureRulesChange = changes.captureRules;
    if (captureRulesChange && typeof captureRulesChange === 'object') {
      state.captureRules = captureRulesApi.normalizeCaptureRules(captureRulesChange.newValue);
      renderCaptureRulesSummary();
    }

    const extensionTokenChange = changes.extensionToken;
    if (extensionTokenChange && typeof extensionTokenChange === 'object') {
      const nextToken = typeof extensionTokenChange.newValue === 'string'
        ? extensionTokenChange.newValue.trim()
        : '';
      state.savedToken = nextToken;
      if (document.activeElement !== tokenInput) {
        tokenInput.value = nextToken;
        void checkConnection();
      }
    }
  };

  if (chrome.storage.onChanged?.addListener) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const key of ['globalCapture', 'siteToggles', 'captureRules', 'theme', 'language', 'extensionToken']) {
        if (changes?.[key] && typeof changes[key] === 'object' && storageLoading) {
          storageChangedDuringLoad.add(key);
        }
      }
      applyStorageChange(changes);
    });
  }

  void callBrowserApi(chrome.storage.local, 'get', [
    ['globalCapture', 'siteToggles', 'captureRules', 'theme', 'language', 'extensionToken']
  ]).then((storageResult) => {
    let result = storageResult.ok ? storageResult.value : null;
    result = result && typeof result === 'object' ? result : {};
    if (!storageChangedDuringLoad.has('globalCapture')) {
      persistedSettings.globalCapture = result.globalCapture === true;
      globalToggle.checked = persistedSettings.globalCapture;
    }
    if (!storageChangedDuringLoad.has('extensionToken')) {
      tokenInput.value = typeof result.extensionToken === 'string'
        ? result.extensionToken
        : '';
      state.savedToken = tokenInput.value.trim();
    }
    if (!storageChangedDuringLoad.has('language')) {
      persistedSettings.language = normalizeLanguagePreference(result.language);
      state.languagePreference = persistedSettings.language;
      state.locale = state.languagePreference === 'system'
        ? resolveLocale(navigator.language)
        : state.languagePreference;
    }
    if (!storageChangedDuringLoad.has('theme')) {
      persistedSettings.theme = normalizeTheme(result.theme);
      applyTheme(persistedSettings.theme);
    }
    if (!storageChangedDuringLoad.has('siteToggles')) {
      persistedSettings.siteToggles = normalizeSiteToggles(result.siteToggles);
    }
    if (!storageChangedDuringLoad.has('captureRules')) {
      state.captureRules = captureRulesApi.normalizeCaptureRules(result.captureRules);
    }
    storageLoading = false;
    state.pairingExpanded = !tokenInput.value;
    renderStaticCopy();
    loadActiveTab();
    void checkConnection();
  });
});
