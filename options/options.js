document.addEventListener("DOMContentLoaded", () => {
  const {
    catalogs,
    resolveLocale,
    normalizeLanguagePreference,
    normalizeTheme
  } = globalThis.FirelinkPopupI18n;
  const {
    DEFAULT_CAPTURE_RULES,
    MAX_CAPTURE_RULE_ITEMS,
    MAX_MIN_FILE_SIZE_VALUE,
    cloneCaptureRules,
    normalizeCaptureRules,
    parseExtensionTokens,
    parseDomainTokens,
    hasActiveCaptureRules,
    exportRulesPayload,
    parseImportedRulesPayload
  } = globalThis.FirelinkCaptureRules;

  const callBrowserApi = (target, methodName, args = []) => {
    const method = target?.[methodName];
    if (typeof method !== "function") {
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
        if (chrome.runtime?.lastError) {
          finish(false, undefined);
          return;
        }
        finish(true, values.length <= 1 ? values[0] : values);
      };
      try {
        const result = method.call(target, ...args, callback);
        if (result && typeof result.then === "function") {
          result.then((value) => finish(true, value), () => finish(false, undefined));
        }
      } catch (error) {
        finish(false, undefined);
      }
    });
  };

  const optionsTitle = document.getElementById("options-title");
  const optionsSubtitle = document.getElementById("options-subtitle");
  const saveStatus = document.getElementById("save-status");
  const exportRulesBtn = document.getElementById("export-rules-btn");
  const importRulesBtn = document.getElementById("import-rules-btn");
  const importRulesFile = document.getElementById("import-rules-file");
  const importExportFeedback = document.getElementById("import-export-feedback");
  const resetRulesBtn = document.getElementById("reset-rules-btn");
  const globalCaptureNotice = document.getElementById("global-capture-notice");
  const globalCaptureNoticeText = document.getElementById("global-capture-notice-text");
  const modeHeading = document.getElementById("mode-heading");
  const modeAllOption = document.getElementById("mode-all-option");
  const modeRulesOption = document.getElementById("mode-rules-option");
  const modeAllInput = document.getElementById("mode-all");
  const modeRulesInput = document.getElementById("mode-rules");
  const modeAllTitle = document.getElementById("mode-all-title");
  const modeAllDesc = document.getElementById("mode-all-desc");
  const modeRulesTitle = document.getElementById("mode-rules-title");
  const modeRulesDesc = document.getElementById("mode-rules-desc");
  const rulesSection = document.getElementById("rules-section");
  const criteriaHeading = document.getElementById("criteria-heading");
  const criteriaDesc = document.getElementById("criteria-desc");
  const emptyRulesWarning = document.getElementById("empty-rules-warning");
  const emptyRulesWarningText = document.getElementById("empty-rules-warning-text");
  const minSizeLabel = document.getElementById("min-size-label");
  const minSizeHint = document.getElementById("min-size-hint");
  const minSizeToggle = document.getElementById("min-size-toggle");
  const minSizeControls = document.getElementById("min-size-controls");
  const minSizeValueInput = document.getElementById("min-size-value");
  const minSizeUnitSelect = document.getElementById("min-size-unit");
  const minSizeFeedback = document.getElementById("min-size-feedback");
  const extensionsLabel = document.getElementById("extensions-label");
  const extensionsHint = document.getElementById("extensions-hint");
  const extensionsForm = document.getElementById("extensions-form");
  const extensionsInput = document.getElementById("extensions-input");
  const addExtensionBtn = document.getElementById("add-extension-btn");
  const extensionsFeedback = document.getElementById("extensions-feedback");
  const extensionsList = document.getElementById("extensions-list");
  const domainsLabel = document.getElementById("domains-label");
  const domainsHint = document.getElementById("domains-hint");
  const domainsForm = document.getElementById("domains-form");
  const domainsInput = document.getElementById("domains-input");
  const addDomainBtn = document.getElementById("add-domain-btn");
  const domainsFeedback = document.getElementById("domains-feedback");
  const domainsList = document.getElementById("domains-list");
  const exclusionsSection = document.getElementById("exclusions-section");
  const exclusionsHeading = document.getElementById("exclusions-heading");
  const exclusionsDesc = document.getElementById("exclusions-desc");
  const excludeMinSizeLabel = document.getElementById("exclude-min-size-label");
  const excludeMinSizeHint = document.getElementById("exclude-min-size-hint");
  const excludeMinSizeToggle = document.getElementById("exclude-min-size-toggle");
  const excludeMinSizeControls = document.getElementById("exclude-min-size-controls");
  const excludeMinSizeValueInput = document.getElementById("exclude-min-size-value");
  const excludeMinSizeUnitSelect = document.getElementById("exclude-min-size-unit");
  const excludeMinSizeFeedback = document.getElementById("exclude-min-size-feedback");
  const excludedExtensionsLabel = document.getElementById("excluded-extensions-label");
  const excludedExtensionsHint = document.getElementById("excluded-extensions-hint");
  const excludedExtensionsForm = document.getElementById("excluded-extensions-form");
  const excludedExtensionsInput = document.getElementById("excluded-extensions-input");
  const addExcludedExtensionBtn = document.getElementById("add-excluded-extension-btn");
  const excludedExtensionsFeedback = document.getElementById("excluded-extensions-feedback");
  const excludedExtensionsList = document.getElementById("excluded-extensions-list");
  const excludedDomainsLabel = document.getElementById("excluded-domains-label");
  const excludedDomainsHint = document.getElementById("excluded-domains-hint");
  const excludedDomainsForm = document.getElementById("excluded-domains-form");
  const excludedDomainsInput = document.getElementById("excluded-domains-input");
  const addExcludedDomainBtn = document.getElementById("add-excluded-domain-btn");
  const excludedDomainsFeedback = document.getElementById("excluded-domains-feedback");
  const excludedDomainsList = document.getElementById("excluded-domains-list");
  const disabledSitesHeading = document.getElementById("disabled-sites-heading");
  const disabledSitesDesc = document.getElementById("disabled-sites-desc");
  const disabledSitesList = document.getElementById("disabled-sites-list");
  const manualNote = document.getElementById("manual-note");

  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const state = {
    languagePreference: "system",
    locale: resolveLocale(navigator.language),
    theme: "system",
    globalCapture: true,
    captureRules: cloneCaptureRules(DEFAULT_CAPTURE_RULES),
    siteToggles: {},
    saveState: "idle"
  };

  let persistedCaptureRules = cloneCaptureRules(DEFAULT_CAPTURE_RULES);
  let persistedSiteToggles = {};
  let captureRulesMutationQueue = Promise.resolve();
  let captureRulesMutationId = 0;
  let activeCaptureRulesWrites = 0;
  let siteTogglesMutationQueue = Promise.resolve();
  let saveStatusTimer = null;
  let minSizeInputTimer = null;
  let excludeMinSizeInputTimer = null;
  let storageLoading = true;
  let importingRules = false;
  const storageChangedDuringLoad = new Set();

  const normalizeSiteToggles = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }
    return { ...value };
  };

  const catalog = () => catalogs[state.locale];
  const copy = () => catalog().options;

  const setSaveStatus = (nextState) => {
    state.saveState = nextState;
    clearTimeout(saveStatusTimer);
    const current = catalog();
    saveStatus.dataset.state = nextState;
    if (nextState === "saved") {
      saveStatus.textContent = current.saved;
      saveStatusTimer = setTimeout(() => {
        if (state.saveState === "saved") {
          state.saveState = "idle";
          saveStatus.dataset.state = "idle";
          saveStatus.textContent = "";
        }
      }, 2000);
    } else if (nextState === "error") {
      saveStatus.textContent = current.saveFailed;
    } else {
      saveStatus.textContent = "";
    }
  };

  const setFieldFeedback = (element, message, tone = "error") => {
    if (!element) return;
    if (!message) {
      element.textContent = "";
      delete element.dataset.tone;
      element.hidden = true;
      return;
    }
    element.textContent = message;
    if (tone === "success") {
      element.dataset.tone = "success";
    } else {
      delete element.dataset.tone;
    }
    element.hidden = false;
  };

  const applyTheme = (themePreference) => {
    state.theme = normalizeTheme(themePreference);
    const resolvedTheme = state.theme === "system"
      ? (mediaQuery.matches ? "dark" : "light")
      : state.theme;
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.colorScheme = resolvedTheme === "light" ? "light" : "dark";
  };

  const setLanguagePreference = (preference) => {
    state.languagePreference = normalizeLanguagePreference(preference);
    state.locale = state.languagePreference === "system"
      ? resolveLocale(navigator.language)
      : state.languagePreference;
    renderAll();
  };

  const rulesEqual = (a, b) => (
    a.mode === b.mode
    && a.minFileSizeEnabled === b.minFileSizeEnabled
    && a.minFileSizeValue === b.minFileSizeValue
    && a.minFileSizeUnit === b.minFileSizeUnit
    && a.extensions.length === b.extensions.length
    && a.extensions.every((item, index) => item === b.extensions[index])
    && a.domains.length === b.domains.length
    && a.domains.every((item, index) => item === b.domains[index])
    && a.excludeMinSizeEnabled === b.excludeMinSizeEnabled
    && a.excludeMinSizeValue === b.excludeMinSizeValue
    && a.excludeMinSizeUnit === b.excludeMinSizeUnit
    && a.excludedExtensions.length === b.excludedExtensions.length
    && a.excludedExtensions.every((item, index) => item === b.excludedExtensions[index])
    && a.excludedDomains.length === b.excludedDomains.length
    && a.excludedDomains.every((item, index) => item === b.excludedDomains[index])
  );

  const persistCaptureRules = (nextRules) => {
    const normalized = normalizeCaptureRules(nextRules);
    if (rulesEqual(normalized, state.captureRules)
      && rulesEqual(normalized, persistedCaptureRules)) {
      return Promise.resolve({ ok: true });
    }
    state.captureRules = cloneCaptureRules(normalized);
    renderRulesState();

    const mutationId = ++captureRulesMutationId;
    activeCaptureRulesWrites += 1;
    const operation = captureRulesMutationQueue
      .catch(() => {})
      .then(() => callBrowserApi(chrome.storage.local, "set", [{ captureRules: normalized }]))
      .then((result) => {
        activeCaptureRulesWrites = Math.max(0, activeCaptureRulesWrites - 1);
        if (result.ok) {
          persistedCaptureRules = cloneCaptureRules(normalized);
          if (captureRulesMutationId === mutationId) {
            setSaveStatus("saved");
          }
        } else if (captureRulesMutationId === mutationId) {
          state.captureRules = cloneCaptureRules(persistedCaptureRules);
          renderRulesState();
          setSaveStatus("error");
        }
        return result;
      });
    captureRulesMutationQueue = operation.catch(() => {});
    return operation;
  };

  const removeDisabledSite = (hostname) => {
    siteTogglesMutationQueue = siteTogglesMutationQueue
      .catch(() => {})
      .then(async () => {
        const readResult = await callBrowserApi(chrome.storage.local, "get", [["siteToggles"]]);
        if (!readResult.ok) {
          setSaveStatus("error");
          return;
        }
        const nextSiteToggles = normalizeSiteToggles(readResult.value?.siteToggles);
        delete nextSiteToggles[hostname];
        const writeResult = await callBrowserApi(chrome.storage.local, "set", [{ siteToggles: nextSiteToggles }]);
        if (writeResult.ok) {
          persistedSiteToggles = { ...nextSiteToggles };
          state.siteToggles = { ...nextSiteToggles };
          renderDisabledSites();
          setSaveStatus("saved");
        } else {
          state.siteToggles = { ...persistedSiteToggles };
          renderDisabledSites();
          setSaveStatus("error");
        }
      })
      .catch(() => {});
  };

  const renderChipList = (container, items, emptyMessage, formatLabel, onRemove) => {
    if (items.length === 0) {
      const empty = document.createElement("span");
      empty.className = "empty-state";
      empty.textContent = emptyMessage;
      container.replaceChildren(empty);
      return;
    }

    const currentCopy = copy();
    const nodes = items.map((item) => {
      const chip = document.createElement("span");
      chip.className = "chip";

      const label = document.createElement("span");
      label.dir = "ltr";
      label.textContent = formatLabel(item);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "chip-remove";
      removeBtn.textContent = "×";
      removeBtn.setAttribute("aria-label", `${currentCopy.removeItem} ${formatLabel(item)}`);
      removeBtn.addEventListener("click", () => onRemove(item));

      chip.appendChild(label);
      chip.appendChild(removeBtn);
      return chip;
    });
    container.replaceChildren(...nodes);
  };

  const renderDisabledSites = () => {
    const disabledHosts = Object.keys(state.siteToggles)
      .filter((host) => state.siteToggles[host] === true)
      .sort((a, b) => a.localeCompare(b));
    renderChipList(
      disabledSitesList,
      disabledHosts,
      copy().noDisabledSites,
      (host) => host,
      (host) => removeDisabledSite(host)
    );
  };

  const renderRulesState = () => {
    const rules = state.captureRules;
    const isRulesMode = rules.mode === "rules";
    modeAllInput.checked = !isRulesMode;
    modeRulesInput.checked = isRulesMode;
    modeAllOption.dataset.selected = String(!isRulesMode);
    modeRulesOption.dataset.selected = String(isRulesMode);
    rulesSection.hidden = !isRulesMode;
    if (exclusionsSection) {
      exclusionsSection.hidden = isRulesMode;
    }
    emptyRulesWarning.hidden = !isRulesMode || hasActiveCaptureRules(rules);
    globalCaptureNotice.hidden = state.globalCapture === true;

    minSizeToggle.checked = rules.minFileSizeEnabled === true;
    minSizeControls.dataset.disabled = String(!rules.minFileSizeEnabled);
    minSizeValueInput.disabled = !rules.minFileSizeEnabled;
    minSizeUnitSelect.disabled = !rules.minFileSizeEnabled;
    if (document.activeElement !== minSizeValueInput) {
      minSizeValueInput.value = String(rules.minFileSizeValue);
    }
    minSizeUnitSelect.value = rules.minFileSizeUnit;

    if (excludeMinSizeToggle && excludeMinSizeControls && excludeMinSizeValueInput && excludeMinSizeUnitSelect) {
      excludeMinSizeToggle.checked = rules.excludeMinSizeEnabled === true;
      excludeMinSizeControls.dataset.disabled = String(!rules.excludeMinSizeEnabled);
      excludeMinSizeValueInput.disabled = !rules.excludeMinSizeEnabled;
      excludeMinSizeUnitSelect.disabled = !rules.excludeMinSizeEnabled;
      if (document.activeElement !== excludeMinSizeValueInput) {
        excludeMinSizeValueInput.value = String(rules.excludeMinSizeValue);
      }
      excludeMinSizeUnitSelect.value = rules.excludeMinSizeUnit;
    }

    const currentCopy = copy();
    renderChipList(
      extensionsList,
      rules.extensions,
      currentCopy.noExtensions,
      (ext) => `.${ext}`,
      (ext) => {
        setFieldFeedback(extensionsFeedback, "");
        void persistCaptureRules({
          ...state.captureRules,
          extensions: state.captureRules.extensions.filter((item) => item !== ext)
        });
      }
    );

    renderChipList(
      domainsList,
      rules.domains,
      currentCopy.noDomains,
      (domain) => domain,
      (domain) => {
        setFieldFeedback(domainsFeedback, "");
        void persistCaptureRules({
          ...state.captureRules,
          domains: state.captureRules.domains.filter((item) => item !== domain)
        });
      }
    );

    if (excludedExtensionsList) {
      renderChipList(
        excludedExtensionsList,
        rules.excludedExtensions,
        currentCopy.noExcludedExtensions,
        (ext) => `.${ext}`,
        (ext) => {
          setFieldFeedback(excludedExtensionsFeedback, "");
          void persistCaptureRules({
            ...state.captureRules,
            excludedExtensions: state.captureRules.excludedExtensions.filter((item) => item !== ext)
          });
        }
      );
    }

    if (excludedDomainsList) {
      renderChipList(
        excludedDomainsList,
        rules.excludedDomains,
        currentCopy.noExcludedDomains,
        (domain) => domain,
        (domain) => {
          setFieldFeedback(excludedDomainsFeedback, "");
          void persistCaptureRules({
            ...state.captureRules,
            excludedDomains: state.captureRules.excludedDomains.filter((item) => item !== domain)
          });
        }
      );
    }
  };

  const renderStaticCopy = () => {
    const current = catalog();
    const currentCopy = current.options;
    document.documentElement.lang = state.locale;
    document.documentElement.dir = current.direction;
    document.documentElement.dataset.locale = state.locale;
    document.title = `Firelink — ${currentCopy.title}`;

    optionsTitle.textContent = currentCopy.title;
    optionsSubtitle.textContent = currentCopy.subtitle;
    if (exportRulesBtn) exportRulesBtn.textContent = currentCopy.exportRules;
    if (importRulesBtn) importRulesBtn.textContent = currentCopy.importRules;
    resetRulesBtn.textContent = currentCopy.resetDefaults;
    globalCaptureNoticeText.textContent = currentCopy.globalCaptureOffNotice;
    modeHeading.textContent = currentCopy.modeHeading;
    modeAllTitle.textContent = currentCopy.modeAllTitle;
    modeAllDesc.textContent = currentCopy.modeAllDesc;
    modeRulesTitle.textContent = currentCopy.modeRulesTitle;
    modeRulesDesc.textContent = currentCopy.modeRulesDesc;
    criteriaHeading.textContent = currentCopy.criteriaHeading;
    criteriaDesc.textContent = currentCopy.criteriaDesc;
    emptyRulesWarningText.textContent = currentCopy.emptyRulesWarning;
    minSizeLabel.textContent = currentCopy.minFileSize;
    minSizeHint.textContent = currentCopy.minFileSizeHint;
    minSizeUnitSelect.setAttribute("aria-label", currentCopy.sizeUnit);
    extensionsLabel.textContent = currentCopy.extensions;
    extensionsHint.textContent = currentCopy.extensionsHint;
    extensionsInput.placeholder = currentCopy.extensionsPlaceholder;
    addExtensionBtn.textContent = currentCopy.add;
    domainsLabel.textContent = currentCopy.domains;
    domainsHint.textContent = currentCopy.domainsHint;
    domainsInput.placeholder = currentCopy.domainsPlaceholder;
    addDomainBtn.textContent = currentCopy.add;
    if (exclusionsHeading) exclusionsHeading.textContent = currentCopy.exclusionsHeading;
    if (exclusionsDesc) exclusionsDesc.textContent = currentCopy.exclusionsDesc;
    if (excludeMinSizeLabel) excludeMinSizeLabel.textContent = currentCopy.excludeMinSize;
    if (excludeMinSizeHint) excludeMinSizeHint.textContent = currentCopy.excludeMinSizeHint;
    if (excludeMinSizeUnitSelect) excludeMinSizeUnitSelect.setAttribute("aria-label", currentCopy.sizeUnit);
    if (excludedExtensionsLabel) excludedExtensionsLabel.textContent = currentCopy.excludedExtensions;
    if (excludedExtensionsHint) excludedExtensionsHint.textContent = currentCopy.excludedExtensionsHint;
    if (excludedExtensionsInput) excludedExtensionsInput.placeholder = currentCopy.excludedExtensionsPlaceholder;
    if (addExcludedExtensionBtn) addExcludedExtensionBtn.textContent = currentCopy.add;
    if (excludedDomainsLabel) excludedDomainsLabel.textContent = currentCopy.excludedDomains;
    if (excludedDomainsHint) excludedDomainsHint.textContent = currentCopy.excludedDomainsHint;
    if (excludedDomainsInput) excludedDomainsInput.placeholder = currentCopy.excludedDomainsPlaceholder;
    if (addExcludedDomainBtn) addExcludedDomainBtn.textContent = currentCopy.add;
    disabledSitesHeading.textContent = currentCopy.disabledSitesHeading;
    disabledSitesDesc.textContent = currentCopy.disabledSitesDesc;
    manualNote.textContent = currentCopy.manualNote;

    if (state.saveState === "saved") {
      saveStatus.textContent = current.saved;
    } else if (state.saveState === "error") {
      saveStatus.textContent = current.saveFailed;
    }
  };

  const renderAll = () => {
    renderStaticCopy();
    renderRulesState();
    renderDisabledSites();
  };

  const commitMinSizeValue = () => {
    clearTimeout(minSizeInputTimer);
    minSizeInputTimer = null;
    const raw = minSizeValueInput.value.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
      setFieldFeedback(minSizeFeedback, copy().invalidFileSize);
      minSizeValueInput.value = String(state.captureRules.minFileSizeValue);
      return;
    }
    setFieldFeedback(minSizeFeedback, "");
    const rounded = Math.round(parsed * 100) / 100;
    if (rounded === state.captureRules.minFileSizeValue) {
      minSizeValueInput.value = String(rounded);
      return;
    }
    void persistCaptureRules({
      ...state.captureRules,
      minFileSizeValue: rounded
    });
  };

  minSizeValueInput.addEventListener("input", () => {
    clearTimeout(minSizeInputTimer);
    const raw = minSizeValueInput.value.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
      return;
    }
    setFieldFeedback(minSizeFeedback, "");
    const rounded = Math.round(parsed * 100) / 100;
    if (rounded === state.captureRules.minFileSizeValue) {
      return;
    }
    minSizeInputTimer = setTimeout(() => {
      minSizeInputTimer = null;
      if (state.captureRules.minFileSizeEnabled !== true) {
        return;
      }
      void persistCaptureRules({
        ...state.captureRules,
        minFileSizeValue: rounded
      });
    }, 350);
  });

  modeAllInput.addEventListener("change", () => {
    if (!modeAllInput.checked) return;
    clearTimeout(minSizeInputTimer);
    minSizeInputTimer = null;
    clearTimeout(excludeMinSizeInputTimer);
    excludeMinSizeInputTimer = null;
    void persistCaptureRules({ ...state.captureRules, mode: "all" });
  });

  modeRulesInput.addEventListener("change", () => {
    if (!modeRulesInput.checked) return;
    clearTimeout(minSizeInputTimer);
    minSizeInputTimer = null;
    clearTimeout(excludeMinSizeInputTimer);
    excludeMinSizeInputTimer = null;
    void persistCaptureRules({ ...state.captureRules, mode: "rules" });
  });

  minSizeToggle.addEventListener("change", () => {
    setFieldFeedback(minSizeFeedback, "");
    void persistCaptureRules({
      ...state.captureRules,
      minFileSizeEnabled: minSizeToggle.checked === true
    });
  });

  minSizeValueInput.addEventListener("change", commitMinSizeValue);
  minSizeValueInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      commitMinSizeValue();
    }
  });

  minSizeUnitSelect.addEventListener("change", () => {
    void persistCaptureRules({
      ...state.captureRules,
      minFileSizeUnit: minSizeUnitSelect.value
    });
  });

  extensionsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const { valid, invalid } = parseExtensionTokens(extensionsInput.value);
    if (valid.length === 0) {
      setFieldFeedback(
        extensionsFeedback,
        invalid.length > 0 ? copy().invalidExtensions : ""
      );
      return;
    }
    const merged = Array.from(new Set([...state.captureRules.extensions, ...valid]))
      .slice(0, MAX_CAPTURE_RULE_ITEMS);
    extensionsInput.value = "";
    setFieldFeedback(
      extensionsFeedback,
      invalid.length > 0 ? copy().someInvalidExtensions : ""
    );
    void persistCaptureRules({
      ...state.captureRules,
      extensions: merged
    });
  });

  domainsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const { valid, invalid } = parseDomainTokens(domainsInput.value);
    if (valid.length === 0) {
      setFieldFeedback(
        domainsFeedback,
        invalid.length > 0 ? copy().invalidDomains : ""
      );
      return;
    }
    const merged = Array.from(new Set([...state.captureRules.domains, ...valid]))
      .slice(0, MAX_CAPTURE_RULE_ITEMS);
    domainsInput.value = "";
    setFieldFeedback(
      domainsFeedback,
      invalid.length > 0 ? copy().someInvalidDomains : ""
    );
    void persistCaptureRules({
      ...state.captureRules,
      domains: merged
    });
  });

  resetRulesBtn.addEventListener("click", () => {
    clearTimeout(minSizeInputTimer);
    minSizeInputTimer = null;
    clearTimeout(excludeMinSizeInputTimer);
    excludeMinSizeInputTimer = null;
    setFieldFeedback(minSizeFeedback, "");
    setFieldFeedback(extensionsFeedback, "");
    setFieldFeedback(domainsFeedback, "");
    setFieldFeedback(excludeMinSizeFeedback, "");
    setFieldFeedback(excludedExtensionsFeedback, "");
    setFieldFeedback(excludedDomainsFeedback, "");
    setFieldFeedback(importExportFeedback, "");
    extensionsInput.value = "";
    domainsInput.value = "";
    if (excludedExtensionsInput) excludedExtensionsInput.value = "";
    if (excludedDomainsInput) excludedDomainsInput.value = "";
    void persistCaptureRules(DEFAULT_CAPTURE_RULES);
  });

  const commitExcludeMinSizeValue = () => {
    if (!excludeMinSizeValueInput) return;
    clearTimeout(excludeMinSizeInputTimer);
    excludeMinSizeInputTimer = null;
    const raw = excludeMinSizeValueInput.value.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
      setFieldFeedback(excludeMinSizeFeedback, copy().invalidFileSize);
      excludeMinSizeValueInput.value = String(state.captureRules.excludeMinSizeValue);
      return;
    }
    setFieldFeedback(excludeMinSizeFeedback, "");
    const rounded = Math.round(parsed * 100) / 100;
    if (rounded === state.captureRules.excludeMinSizeValue) {
      excludeMinSizeValueInput.value = String(rounded);
      return;
    }
    void persistCaptureRules({
      ...state.captureRules,
      excludeMinSizeValue: rounded
    });
  };

  if (excludeMinSizeToggle) {
    excludeMinSizeToggle.addEventListener("change", () => {
      setFieldFeedback(excludeMinSizeFeedback, "");
      void persistCaptureRules({
        ...state.captureRules,
        excludeMinSizeEnabled: excludeMinSizeToggle.checked === true
      });
    });
  }

  if (excludeMinSizeValueInput) {
    excludeMinSizeValueInput.addEventListener("input", () => {
      clearTimeout(excludeMinSizeInputTimer);
      const raw = excludeMinSizeValueInput.value.trim();
      const parsed = Number(raw);
      if (!raw || !Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_MIN_FILE_SIZE_VALUE) {
        return;
      }
      setFieldFeedback(excludeMinSizeFeedback, "");
      const rounded = Math.round(parsed * 100) / 100;
      if (rounded === state.captureRules.excludeMinSizeValue) return;
      excludeMinSizeInputTimer = setTimeout(() => {
        excludeMinSizeInputTimer = null;
        if (state.captureRules.excludeMinSizeEnabled !== true) return;
        void persistCaptureRules({
          ...state.captureRules,
          excludeMinSizeValue: rounded
        });
      }, 350);
    });
    excludeMinSizeValueInput.addEventListener("change", commitExcludeMinSizeValue);
    excludeMinSizeValueInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") commitExcludeMinSizeValue();
    });
  }

  if (excludeMinSizeUnitSelect) {
    excludeMinSizeUnitSelect.addEventListener("change", () => {
      void persistCaptureRules({
        ...state.captureRules,
        excludeMinSizeUnit: excludeMinSizeUnitSelect.value
      });
    });
  }

  if (excludedExtensionsForm && excludedExtensionsInput) {
    excludedExtensionsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const { valid, invalid } = parseExtensionTokens(excludedExtensionsInput.value);
      if (valid.length === 0) {
        setFieldFeedback(
          excludedExtensionsFeedback,
          invalid.length > 0 ? copy().invalidExtensions : ""
        );
        return;
      }
      const merged = Array.from(new Set([...state.captureRules.excludedExtensions, ...valid]))
        .slice(0, MAX_CAPTURE_RULE_ITEMS);
      excludedExtensionsInput.value = "";
      setFieldFeedback(
        excludedExtensionsFeedback,
        invalid.length > 0 ? copy().someInvalidExtensions : ""
      );
      void persistCaptureRules({
        ...state.captureRules,
        excludedExtensions: merged
      });
    });
  }

  if (excludedDomainsForm && excludedDomainsInput) {
    excludedDomainsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const { valid, invalid } = parseDomainTokens(excludedDomainsInput.value);
      if (valid.length === 0) {
        setFieldFeedback(
          excludedDomainsFeedback,
          invalid.length > 0 ? copy().invalidDomains : ""
        );
        return;
      }
      const merged = Array.from(new Set([...state.captureRules.excludedDomains, ...valid]))
        .slice(0, MAX_CAPTURE_RULE_ITEMS);
      excludedDomainsInput.value = "";
      setFieldFeedback(
        excludedDomainsFeedback,
        invalid.length > 0 ? copy().someInvalidDomains : ""
      );
      void persistCaptureRules({
        ...state.captureRules,
        excludedDomains: merged
      });
    });
  }

  if (exportRulesBtn && typeof exportRulesPayload === "function") {
    exportRulesBtn.addEventListener("click", () => {
      if (storageLoading) return;
      const payload = exportRulesPayload(state.captureRules, state.siteToggles);
      const serialized = `${JSON.stringify(payload, null, 2)}\n`;
      if (typeof Blob === "function" && typeof URL?.createObjectURL === "function") {
        const blob = new Blob([serialized], { type: "application/json" });
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = "firelink-capture-rules.json";
        link.style.display = "none";
        document.body?.appendChild?.(link);
        link.click?.();
        link.remove?.();
        setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
      }
      setFieldFeedback(importExportFeedback, copy().exportSuccess, "success");
    });
  }

  if (importRulesBtn && importRulesFile && typeof parseImportedRulesPayload === "function") {
    importRulesBtn.addEventListener("click", () => {
      if (storageLoading || importingRules) return;
      importRulesFile.value = "";
      importRulesFile.click?.();
    });
    importRulesFile.addEventListener("change", () => {
      if (importingRules) return;
      const file = importRulesFile.files?.[0];
      if (!file || typeof file.text !== "function") return;
      if (typeof file.size === "number" && file.size > 1_048_576) {
        setFieldFeedback(importExportFeedback, copy().importInvalid);
        return;
      }
      importingRules = true;
      clearTimeout(minSizeInputTimer);
      minSizeInputTimer = null;
      clearTimeout(excludeMinSizeInputTimer);
      excludeMinSizeInputTimer = null;
      void file.text().then(async (rawText) => {
        const parsed = parseImportedRulesPayload(rawText);
        if (!parsed.ok) {
          setFieldFeedback(importExportFeedback, copy().importInvalid);
          return;
        }
        const normalizedRules = normalizeCaptureRules(parsed.captureRules);
        if (Array.isArray(parsed.disabledSites)) {
          const nextSiteToggles = {};
          for (const host of parsed.disabledSites) {
            nextSiteToggles[host] = true;
          }
          const mutationId = ++captureRulesMutationId;
          activeCaptureRulesWrites += 1;
          let combinedOk = false;
          const combinedOp = Promise.all([
            captureRulesMutationQueue.catch(() => {}),
            siteTogglesMutationQueue.catch(() => {})
          ]).then(async () => {
            const writeResult = await callBrowserApi(
              chrome.storage.local,
              "set",
              [{ captureRules: normalizedRules, siteToggles: nextSiteToggles }]
            );
            activeCaptureRulesWrites = Math.max(0, activeCaptureRulesWrites - 1);
            combinedOk = writeResult.ok;
            if (writeResult.ok) {
              persistedCaptureRules = cloneCaptureRules(normalizedRules);
              state.captureRules = cloneCaptureRules(normalizedRules);
              persistedSiteToggles = { ...nextSiteToggles };
              state.siteToggles = { ...nextSiteToggles };
              renderRulesState();
              renderDisabledSites();
              if (captureRulesMutationId === mutationId) {
                setSaveStatus("saved");
              }
            } else if (captureRulesMutationId === mutationId) {
              state.captureRules = cloneCaptureRules(persistedCaptureRules);
              state.siteToggles = { ...persistedSiteToggles };
              renderRulesState();
              renderDisabledSites();
              setSaveStatus("error");
            }
          });
          captureRulesMutationQueue = combinedOp.catch(() => {});
          siteTogglesMutationQueue = combinedOp.catch(() => {});
          await combinedOp;
          if (!combinedOk) {
            setFieldFeedback(importExportFeedback, catalog().saveFailed);
            return;
          }
        } else {
          const rulesResult = await persistCaptureRules(normalizedRules);
          if (!rulesResult.ok) {
            setFieldFeedback(importExportFeedback, catalog().saveFailed);
            return;
          }
        }
        setFieldFeedback(importExportFeedback, copy().importSuccess, "success");
      }).catch(() => {
        setFieldFeedback(importExportFeedback, copy().importInvalid);
      }).finally(() => {
        importingRules = false;
      });
    });
  }

  const onSystemThemeChange = () => {
    if (state.theme === "system") {
      applyTheme("system");
    }
  };
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", onSystemThemeChange);
  } else if (typeof mediaQuery.addListener === "function") {
    mediaQuery.addListener(onSystemThemeChange);
  }

  const applyStorageChange = (changes) => {
    if (!changes || typeof changes !== "object") return;

    if (changes.language && typeof changes.language === "object") {
      setLanguagePreference(changes.language.newValue);
    }
    if (changes.theme && typeof changes.theme === "object") {
      applyTheme(changes.theme.newValue);
    }
    if (changes.globalCapture && typeof changes.globalCapture === "object") {
      state.globalCapture = changes.globalCapture.newValue !== false;
      renderRulesState();
    }
    if (changes.captureRules && typeof changes.captureRules === "object") {
      persistedCaptureRules = normalizeCaptureRules(changes.captureRules.newValue);
      if (activeCaptureRulesWrites === 0) {
        clearTimeout(minSizeInputTimer);
        minSizeInputTimer = null;
        clearTimeout(excludeMinSizeInputTimer);
        excludeMinSizeInputTimer = null;
        captureRulesMutationId += 1;
        state.captureRules = cloneCaptureRules(persistedCaptureRules);
        renderRulesState();
      }
    }
    if (changes.siteToggles && typeof changes.siteToggles === "object") {
      persistedSiteToggles = normalizeSiteToggles(changes.siteToggles.newValue);
      state.siteToggles = { ...persistedSiteToggles };
      renderDisabledSites();
    }
  };

  if (chrome.storage?.onChanged?.addListener) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const key of ["language", "theme", "globalCapture", "captureRules", "siteToggles"]) {
        if (changes?.[key] && typeof changes[key] === "object" && storageLoading) {
          storageChangedDuringLoad.add(key);
        }
      }
      applyStorageChange(changes);
    });
  }

  void callBrowserApi(chrome.storage?.local, "get", [
    ["language", "theme", "globalCapture", "captureRules", "siteToggles"]
  ]).then((storageResult) => {
    const result = storageResult.ok && storageResult.value && typeof storageResult.value === "object"
      ? storageResult.value
      : {};
    if (!storageChangedDuringLoad.has("language")) {
      state.languagePreference = normalizeLanguagePreference(result.language);
      state.locale = state.languagePreference === "system"
        ? resolveLocale(navigator.language)
        : state.languagePreference;
    }
    if (!storageChangedDuringLoad.has("theme")) {
      applyTheme(result.theme);
    }
    if (!storageChangedDuringLoad.has("globalCapture")) {
      state.globalCapture = result.globalCapture !== false;
    }
    if (!storageChangedDuringLoad.has("captureRules")) {
      persistedCaptureRules = normalizeCaptureRules(result.captureRules);
      state.captureRules = cloneCaptureRules(persistedCaptureRules);
    }
    if (!storageChangedDuringLoad.has("siteToggles")) {
      persistedSiteToggles = normalizeSiteToggles(result.siteToggles);
      state.siteToggles = { ...persistedSiteToggles };
    }
    storageLoading = false;
    renderAll();
  });
});
