const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const backgroundSource = fs.readFileSync(
  path.join(__dirname, "..", "background.js"),
  "utf8"
);
const localesSource = fs.readFileSync(
  path.join(__dirname, "..", "popup", "locales.js"),
  "utf8"
);
const captureRulesSource = fs.readFileSync(
  path.join(__dirname, "..", "capture-rules.js"),
  "utf8"
);

function createBackgroundContext(signedFetch, options = {}) {
  const createdTabs = [];
  const createdNotifications = [];
  const cookieQueries = [];
  const downloadActions = [];
  const removedTabs = [];
  const updatedTabs = [];
  const storageWrites = [];
  const alarmsCreated = [];
  const contextMenuItems = [];
  const executedScripts = [];
  const mediaDiscoveryPorts = [];
  const sentMessages = [];
  const webRequestListeners = [];
  const webRequestRegistrations = [];
  const webRequestRegistrationHistory = [];
  const webRequestResponseListeners = [];
  const webRequestResponseRegistrations = [];
  let webRequestAddAttempts = 0;
  const listeners = {};
  const observedDownloads = new Map();
  const deferredStorageCallbacks = [];
  let deferredStorageGetCount = 0;
  let downloadSearchCount = 0;
  let sendMessageCallCount = 0;
  let persistedPendingCaptures = options.pendingCaptures || {};
  const selectionResponseForCall = () => {
    if (Array.isArray(options.selectionResponses)) {
      const index = Math.min(sendMessageCallCount - 1, options.selectionResponses.length - 1);
      return options.selectionResponses[index] || { links: [] };
    }
    return options.selectionResponse || { links: [] };
  };
  const sendMessageErrorForCall = () => {
    if (Array.isArray(options.sendMessageErrors)) {
      const index = Math.min(sendMessageCallCount - 1, options.sendMessageErrors.length - 1);
      return options.sendMessageErrors[index] || null;
    }
    return options.sendMessageError || null;
  };
  const responseForMessage = (tabId, message, sendOptions) => {
    if (message?.action === "collectMediaSnapshotV1") {
      if (typeof options.mediaSnapshotResponse === "function") {
        return options.mediaSnapshotResponse(tabId, message, sendOptions);
      }
      return options.mediaSnapshotByTab?.[tabId]
        || options.mediaSnapshotResponse
        || { urls: [] };
    }
    return selectionResponseForCall();
  };
  const connectMediaDocumentForMessage = (tabId, message, response, sendOptions) => {
    if (message?.action !== "collectMediaSnapshotV1"
      || typeof message.nonce !== "string") {
      return;
    }
    const frameId = sendOptions?.frameId ?? 0;
    const documentId = frameId === 0 ? options.mediaDocumentIdByTab?.[tabId] || response?.documentId : response?.documentId;
    const hasConfiguredSnapshot = Boolean(
      options.mediaSnapshotByTab
      && Object.prototype.hasOwnProperty.call(options.mediaSnapshotByTab, tabId)
    );
    if (!hasConfiguredSnapshot && (typeof documentId !== "string" || documentId.length === 0)) {
      return;
    }
    const currentTab = options.tabsById?.[tabId]
      || options.activeTabs?.find(tab => tab?.id === tabId)
      || {};
    const port = {
      name: "firelink-media-document-v1",
      sender: {
        tab: { id: tabId, windowId: currentTab.windowId },
        frameId,
        url: response?.pageURL,
        documentId
      },
      onMessage: {
        addListener(listener) { port.onMessageListener = listener; }
      },
      postMessage() {},
      disconnect() {}
    };
    listeners.runtimeConnect?.(port);
    port.onMessageListener?.({ type: "document-identity", nonce: message.nonce });
  };
  const chrome = {
    contextMenus: {
      onClicked: {
        addListener(listener) { listeners.contextMenu = listener; }
      },
      create(item, callback) {
        contextMenuItems.push(item);
        if (options.promiseOnly) return Promise.resolve();
        callback?.();
        return item?.id;
      },
      removeAll(callback) {
        contextMenuItems.length = 0;
        if (options.promiseOnly) return Promise.resolve();
        callback?.();
      }
    },
    webRequest: {
      onBeforeSendHeaders: {
        addListener(listener, filter, extraInfoSpec) {
          if (options.webRequestAddThrows
            || (options.webRequestAddThrowsOnce && webRequestAddAttempts++ === 0)) {
            throw new Error(options.webRequestAddThrows);
          }
          webRequestListeners.push(listener);
          const registration = { filter, extraInfoSpec };
          webRequestRegistrations.push(registration);
          webRequestRegistrationHistory.push(registration);
        },
        removeListener(listener) {
          const index = webRequestListeners.indexOf(listener);
          if (index >= 0) {
            webRequestListeners.splice(index, 1);
            webRequestRegistrations.splice(index, 1);
          }
        }
      },
      onHeadersReceived: {
        addListener(listener, filter, extraInfoSpec) {
          webRequestResponseListeners.push(listener);
          webRequestResponseRegistrations.push({ filter, extraInfoSpec });
        },
        removeListener(listener) {
          const index = webRequestResponseListeners.indexOf(listener);
          if (index >= 0) {
            webRequestResponseListeners.splice(index, 1);
            webRequestResponseRegistrations.splice(index, 1);
          }
        }
      }
    },
    cookies: {
      getAll(details, callback) {
        cookieQueries.push(details);
        if (options.promiseOnly) {
          return Promise.resolve(options.cookiesByUrl?.[details.url] || []);
        }
        callback(options.cookiesByUrl?.[details.url] || []);
      },
      getAllCookieStores(callback) {
        if (options.promiseOnly) {
          return Promise.resolve(options.cookieStores || []);
        }
        callback(options.cookieStores || []);
      }
    },
    downloads: {
      onCreated: {
        addListener(listener) {
          listeners.downloadCreated = downloadItem => {
            observedDownloads.set(downloadItem.id, {
              state: "in_progress",
              paused: true,
              ...downloadItem
            });
            return listener(downloadItem);
          };
        }
      },
      onChanged: {
        addListener(listener) { listeners.downloadChanged = listener; }
      },
      pause(id, callback) {
        downloadActions.push(["pause", id]);
        if (options.downloadActionThrows === "pause") throw new Error("pause failed");
        options.onDownloadAction?.("pause", id);
        if (options.promiseOnly) {
          return options.downloadActionErrors?.pause
            ? Promise.reject(new Error(options.downloadActionErrors.pause))
            : Promise.resolve();
        }
        if (options.downloadActionErrors?.pause) {
          chrome.runtime.lastError = { message: options.downloadActionErrors.pause };
        }
        callback();
        chrome.runtime.lastError = null;
      },
      resume(id, callback) {
        downloadActions.push(["resume", id]);
        if (options.downloadActionThrows === "resume") throw new Error("resume failed");
        if (options.promiseOnly) {
          return options.downloadActionErrors?.resume
            ? Promise.reject(new Error(options.downloadActionErrors.resume))
            : Promise.resolve();
        }
        if (options.downloadActionErrors?.resume) {
          chrome.runtime.lastError = { message: options.downloadActionErrors.resume };
        }
        callback();
        chrome.runtime.lastError = null;
      },
      cancel(id, callback) {
        downloadActions.push(["cancel", id]);
        if (options.downloadActionThrows === "cancel") throw new Error("cancel failed");
        options.onDownloadAction?.("cancel", id);
        if (options.promiseOnly) {
          return options.downloadActionErrors?.cancel
            ? Promise.reject(new Error(options.downloadActionErrors.cancel))
            : Promise.resolve();
        }
        if (options.downloadActionErrors?.cancel) {
          chrome.runtime.lastError = { message: options.downloadActionErrors.cancel };
        }
        callback();
        chrome.runtime.lastError = null;
      },
      erase(query, callback) {
        downloadActions.push(["erase", query]);
        if (options.downloadActionThrows === "erase") throw new Error("erase failed");
        if (options.promiseOnly) {
          return options.downloadActionErrors?.erase
            ? Promise.reject(new Error(options.downloadActionErrors.erase))
            : Promise.resolve();
        }
        if (options.downloadActionErrors?.erase) {
          chrome.runtime.lastError = { message: options.downloadActionErrors.erase };
        }
        callback();
        chrome.runtime.lastError = null;
      },
      search(query, callback) {
        if (options.downloadSearchThrows) throw new Error("download search failed");
        if (options.downloadSearchError) {
          if (options.promiseOnly) {
            return Promise.reject(new Error(options.downloadSearchError));
          }
          chrome.runtime.lastError = { message: options.downloadSearchError };
          callback([]);
          chrome.runtime.lastError = null;
          return;
        }
        const item = typeof options.onDownloadSearch === "function"
          ? options.onDownloadSearch(query.id, downloadSearchCount++)
          : options.downloadsById?.[query.id] || observedDownloads.get(query.id);
        if (item && item.paused === undefined) item.paused = true;
        if (item && item.state === undefined) item.state = "in_progress";
        if (options.promiseOnly) {
          return Promise.resolve(item ? [item] : []);
        }
        callback(item ? [item] : []);
      }
    },
    alarms: {
      onAlarm: {
        addListener(listener) { listeners.alarm = listener; }
      },
      create(name, alarmInfo) {
        alarmsCreated.push([name, alarmInfo]);
      },
      clear() {
        return Promise.resolve(true);
      }
    },
    notifications: {
      create(...args) { createdNotifications.push(args); }
    },
    action: {
      setBadgeText(details, callback) {
        listeners.badgeTexts ||= [];
        listeners.badgeTexts.push(details.text);
        callback?.();
      },
      setBadgeBackgroundColor(details, callback) {
        listeners.badgeColors ||= [];
        listeners.badgeColors.push(details.color);
        callback?.();
      }
    },
    commands: {
      onCommand: {
        addListener(listener) { listeners.command = listener; }
      }
    },
    runtime: {
      lastError: null,
      onInstalled: {
        addListener(listener) { listeners.installed = listener; }
      },
      onMessage: {
        addListener(listener) { listeners.message = listener; }
      },
      onConnect: {
        addListener(listener) { listeners.runtimeConnect = listener; }
      }
    },
    scripting: {
      executeScript(details, callback) {
        executedScripts.push(details);
        if (options.promiseOnly) {
          return options.scriptInjectionError
            ? Promise.reject(new Error(options.scriptInjectionError))
            : Promise.resolve([]);
        }
        chrome.runtime.lastError = options.scriptInjectionError
          ? { message: options.scriptInjectionError }
          : null;
        callback?.();
        chrome.runtime.lastError = null;
      }
    },
    storage: {
      local: {
        get(_keys, callback) {
          const result = {
            globalCapture: true,
            siteToggles: {},
            extensionToken: "pairing-token",
            pendingAutomaticCaptures: persistedPendingCaptures,
            ...options.settings
          };
          if (options.promiseOnly) {
            if (Object.prototype.hasOwnProperty.call(options, "storageGetResult")) {
              return Promise.resolve(options.storageGetResult);
            }
            if (options.storageGetErrorOnPending
              && Array.isArray(_keys)
              && _keys.includes("pendingAutomaticCaptures")) {
              return Promise.reject(new Error(options.storageGetErrorOnPending));
            }
            return Promise.resolve(result);
          }
          if (options.deferStorageGet && (
            !options.deferStorageGetOnce || deferredStorageGetCount++ === 0
          )) {
            deferredStorageCallbacks.push(() => callback(result));
            options.deferStorageGet(() => {
              const callbacks = deferredStorageCallbacks.splice(0);
              callbacks.forEach(release => release());
            });
          } else if (Object.prototype.hasOwnProperty.call(options, "storageGetResult")) {
            callback(options.storageGetResult);
          } else if (options.storageGetErrorOnPending
            && Array.isArray(_keys)
            && _keys.includes("pendingAutomaticCaptures")) {
            chrome.runtime.lastError = { message: options.storageGetErrorOnPending };
            callback({});
            chrome.runtime.lastError = null;
          } else {
            callback(result);
          }
        },
        set(value, callback) {
          storageWrites.push(value);
          options.beforeStorageSet?.(value);
          const storageSetFailed = options.storageSetError
            || (options.storageSetErrorAfter !== undefined
              && storageWrites.length > options.storageSetErrorAfter);
          if (options.promiseOnly) {
            if (storageSetFailed) {
              return Promise.reject(new Error(options.storageSetError || "storage unavailable"));
            }
            if (Object.prototype.hasOwnProperty.call(value, "pendingAutomaticCaptures")) {
              persistedPendingCaptures = value.pendingAutomaticCaptures;
            }
            return Promise.resolve();
          }
          if (storageSetFailed) {
            chrome.runtime.lastError = {
              message: options.storageSetError || "storage unavailable"
            };
          } else if (Object.prototype.hasOwnProperty.call(value, "pendingAutomaticCaptures")) {
            persistedPendingCaptures = value.pendingAutomaticCaptures;
          }
          callback?.();
          chrome.runtime.lastError = null;
        }
      },
      onChanged: {
        addListener(listener) { listeners.storageChanged = listener; }
      }
    },
    tabs: {
      onUpdated: {
        addListener(listener) { listeners.tabUpdated = listener; }
      },
      onActivated: {
        addListener(listener) { listeners.tabActivated = listener; }
      },
      onRemoved: {
        addListener(listener) { listeners.tabRemoved = listener; }
      },
      query(_queryInfo, callback) {
        if (options.promiseOnly) return Promise.resolve(options.activeTabs || []);
        callback(options.activeTabs || []);
      },
      connect(tabId, details) {
        const port = {
          tabId,
          name: details?.name,
          disconnected: false,
          disconnect() {
            if (this.disconnected) return;
            this.disconnected = true;
            this.onDisconnectListener?.();
          },
          onDisconnect: {
            addListener(listener) { port.onDisconnectListener = listener; }
          },
          onMessage: {
            addListener(listener) { port.onMessageListener = listener; }
          }
        };
        mediaDiscoveryPorts.push(port);
        return port;
      },
      create(details, callback) {
        createdTabs.push(details);
        if (options.activateCreatedTabBeforeCallback && details.active) {
          listeners.tabActivated?.({ tabId: createdTabs.length });
        }
        const complete = () => {
          chrome.runtime.lastError = options.protocolError
            ? { message: options.protocolError }
            : null;
          callback?.({ id: createdTabs.length });
          chrome.runtime.lastError = null;
        };
        if (options.promiseOnly) {
          return options.protocolError
            ? Promise.reject(new Error(options.protocolError))
            : Promise.resolve({ id: createdTabs.length });
        }
        if (options.tabCreationGate) {
          options.tabCreationGate.then(complete);
        } else if (options.deferTabCreate) {
          Promise.resolve().then(complete);
        } else {
          complete();
        }
      },
      remove(id, callback) {
        removedTabs.push(id);
        if (options.promiseOnly) return Promise.resolve();
        if (options.deferTabRemove) {
          options.deferTabRemove(() => callback?.());
        } else {
          callback?.();
        }
      },
      update(id, details, callback) {
        updatedTabs.push({ id, details });
        if (options.promiseOnly) {
          return Promise.resolve({ id, ...details });
        }
        callback?.({ id, ...details });
      },
      sendMessage(tabId, message, optionsOrCallback, callback) {
        const sendOptions = typeof optionsOrCallback === "function"
          ? undefined
          : optionsOrCallback;
        const responseCallback = typeof optionsOrCallback === "function"
          ? optionsOrCallback
          : callback;
        sendMessageCallCount += 1;
        sentMessages.push({ tabId, message, options: sendOptions });
        const sendMessageError = sendMessageErrorForCall();
        const response = responseForMessage(tabId, message, sendOptions);
        connectMediaDocumentForMessage(tabId, message, response, sendOptions);
        if (options.promiseOnly) {
          return sendMessageError
            ? Promise.reject(new Error(sendMessageError))
            : Promise.resolve(response);
        }
        chrome.runtime.lastError = sendMessageError
          ? { message: sendMessageError }
          : null;
        responseCallback?.(response);
        chrome.runtime.lastError = null;
      }
    }
  };
  if (options.provideTabsGet) {
    chrome.tabs.get = (tabId, callback) => {
      const currentTab = options.tabsById?.[tabId]
        || options.activeTabs?.find(tab => tab?.id === tabId)
        || null;
      if (options.promiseOnly) {
        return currentTab
          ? Promise.resolve(currentTab)
          : Promise.reject(new Error("tab not found"));
      }
      if (!currentTab) {
        chrome.runtime.lastError = { message: "tab not found" };
        callback?.();
        chrome.runtime.lastError = null;
        return;
      }
      callback?.(currentTab);
    };
  }
  if (options.omitCookiesApi) {
    delete chrome.cookies;
  }
  if (options.omitDownloadsApi) {
    delete chrome.downloads;
  }
  if (options.manifest) chrome.runtime.getManifest = () => options.manifest;
  const context = vm.createContext({
    AbortController,
    FirelinkProtocol: { signedFetch },
    URL,
    chrome,
    console,
    navigator: {
      userAgent: "Firefox Test",
      language: options.language || "en-US"
    },
    setTimeout: options.setTimeout || setTimeout,
    clearTimeout: options.clearTimeout || clearTimeout,
    Date: options.Date || Date
  });
  vm.runInContext(localesSource, context);
  vm.runInContext(captureRulesSource, context);
  vm.runInContext(backgroundSource, context);
  return {
    context,
    createdNotifications,
    createdTabs,
    removedTabs,
    updatedTabs,
    storageWrites,
    alarmsCreated,
    cookieQueries,
    downloadActions,
    contextMenuItems,
    executedScripts,
    mediaDiscoveryPorts,
    sentMessages,
    webRequestListeners,
    webRequestRegistrations,
    webRequestRegistrationHistory,
    webRequestResponseListeners,
    webRequestResponseRegistrations,
    listeners,
    getPendingCaptures: () => persistedPendingCaptures
  };
}

test("starts without unsupported Firefox notification button APIs", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  assert.equal(typeof fixture.listeners.contextMenu, "function");
  assert.equal(typeof fixture.listeners.downloadCreated, "function");
});

test("the Safari package offers only link handoff and works without the browser downloads API", async () => {
  const requests = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    requests.push({ path, payload: request.payload });
    return { ok: true };
  }, { omitDownloadsApi: true, omitCookiesApi: true, manifest: {} });

  assert.equal(typeof fixture.listeners.contextMenu, "function");
  assert.equal(fixture.listeners.downloadCreated, undefined);
  fixture.listeners.contextMenu({
    menuItemId: "download-with-firelink",
    linkUrl: "https://example.com/archive.zip"
  }, { url: "https://example.com/" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(
    Array.from(vm.runInContext("buildContextMenuItems().map(item => item.id)", fixture.context)),
    ["download-with-firelink"]
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "/download");
  assert.equal(requests[0].payload.urls[0], "https://example.com/archive.zip");
  assert.equal(requests[0].payload.silent, false);
});

test("the Safari preview manifest enables link, selection, and media handoff without downloads or webRequest APIs", async () => {
  const requests = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    requests.push({ path, payload: request.payload });
    return { ok: true };
  }, {
    omitDownloadsApi: true,
    omitCookiesApi: true,
    manifest: {
      permissions: ["contextMenus", "storage", "alarms", "activeTab", "scripting"],
      host_permissions: ["http://127.0.0.1/*"]
    }
  });

  assert.equal(fixture.listeners.downloadCreated, undefined);
  assert.deepEqual(
    Array.from(vm.runInContext("buildContextMenuItems().map(item => item.id)", fixture.context)),
    [
      "download-with-firelink",
      "download-selected-with-firelink",
      "fetch-media-with-firelink"
    ]
  );

  fixture.listeners.contextMenu({
    menuItemId: "download-with-firelink",
    linkUrl: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
  }, { id: 12, url: "https://example.com/torrents" });
  await new Promise(resolve => setImmediate(resolve));

  fixture.listeners.contextMenu({
    menuItemId: "fetch-media-with-firelink",
    pageUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw"
  }, { id: 12, url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", active: true });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(requests.length, 2);
  assert.equal(requests[0].payload.urls[0], "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567");
  assert.equal(requests[1].payload.urls[0], "https://www.youtube.com/watch?v=jNQXAC9IVRw");
  assert.equal(requests[1].payload.media, true);
});

test("supports Promise-based WebExtensions APIs for automatic capture", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, { promiseOnly: true });

  await fixture.listeners.downloadCreated({
    id: 66,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(payload?.urls?.[0], "https://example.com/file.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 66],
    ["cancel", 66],
    ["erase", { id: 66 }]
  ]);
});

test("localizes and refreshes IDM-style browser context menus", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    language: "fa-IR",
    settings: { language: "fa" }
  });
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(
    fixture.contextMenuItems.map(item => item.title),
    [
      "دانلود با Firelink",
      "دانلود پیوندهای انتخاب‌شده با Firelink",
      "دریافت رسانه با Firelink"
    ]
  );
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.contextMenuItems.map(item => item.contexts))), [
    ["link"],
    ["selection"],
    ["page", "link", "video", "audio"]
  ]);

  fixture.listeners.storageChanged({ language: { newValue: "ru" } }, "local");
  fixture.listeners.storageChanged({ language: { newValue: "uk" } }, "local");
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(
    fixture.contextMenuItems.map(item => item.title),
    [
      "Завантажити через Firelink",
      "Завантажити вибрані посилання через Firelink",
      "Отримати медіа через Firelink"
    ]
  );
});

test("localizes background notifications from the selected popup language", async () => {
  const fixture = createBackgroundContext(
    async () => {
      throw { serverReached: true, status: 403 };
    },
    { settings: { language: "he" } }
  );

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdNotifications[0][0].title, "החיבור ל-Firelink נדחה");
  assert.equal(
    fixture.createdNotifications[0][0].message,
    "אסימון הצימוד לא תקין. עדכן אותו בחלונית של תוסף Firelink."
  );
});

test("successful direct handoff does not open a protocol tab", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal(fixture.createdNotifications.length, 0);
});

test("offline manual handoff launches then delivers original payload", async () => {
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push({ path, request });
    if (calls.length === 1) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    return { ok: true };
  }, {
    cookiesByUrl: {
      "https://example.com/file.zip": [{ name: "session", value: "private" }]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"], "https://example.com/page", { filename: "file.zip" })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(fixture.createdTabs.length, 1);
  assert.equal(fixture.createdTabs[0].url, "firelink://launch");
  assert.equal(fixture.createdTabs[0].active, true);
  assert.deepEqual(fixture.removedTabs, [1]);
  assert.equal(calls[1].path, "/ping");
  assert.equal(calls[2].path, "/download");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[2].request.payload)), {
    urls: ["https://example.com/file.zip"],
    referer: "https://example.com/page",
    silent: false,
    filename: "file.zip",
    headers: "User-Agent: Firefox Test",
    media: false
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), []);
  assert.equal(fixture.createdNotifications.length, 0);
});

test("cold-start media handoff downgrades once when launch reaches a legacy desktop", async () => {
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push({ path, request });
    if (calls.length === 1) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path === "/download" && request.requiredProtocolVersion === 7) {
      throw {
        code: "protocol-version",
        serverReached: true,
        status: 426,
        requestMayHaveBeenSent: false
      };
    }
    return { ok: true };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/watch"], "https://example.com/watch", { media: true, mediaHandoffId: "m-cold-start", mediaPhase: "initial", notifyOnFailure: false })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.deepEqual(calls.map(call => [call.path, call.request?.requiredProtocolVersion]), [
    ["/download", 7],
    ["/ping", undefined],
    ["/download", 7],
    ["/download", 4]
  ]);
  assert.equal(calls[3].request.payload.media, true);
  assert.equal(calls[3].request.payload.media_handoff_id, undefined);
});

test("reports a missing Firelink protocol registration", async () => {
  const fixture = createBackgroundContext(
    async () => {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    },
    { protocolError: "Unknown protocol" }
  );

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdNotifications.length, 1);
  assert.equal(
    fixture.createdNotifications[0][0].title,
    "Firelink Was Not Opened"
  );
});

test("creating launch tab is not success when authenticated discovery times out", async () => {
  let now = 0;
  const fixture = createBackgroundContext(
    async () => {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    },
    {
      Date: { now: () => (now += 1000) },
      setTimeout: callback => {
        callback();
        return 1;
      }
    }
  );

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdTabs[0].url, "firelink://launch");
  assert.equal(fixture.createdTabs[0].active, true);
  assert.deepEqual(fixture.removedTabs, [1]);
  assert.equal(fixture.createdNotifications.at(-1)[0].title, "Firelink Was Not Opened");
});

test("launch fallback retries startup 503 until Firelink is ready", async () => {
  let initialDownload = true;
  let pingCalls = 0;
  let downloadCalls = 0;
  const fixture = createBackgroundContext(
    async path => {
      if (path === "/download" && initialDownload) {
        initialDownload = false;
        downloadCalls += 1;
        throw { serverReached: false, requestMayHaveBeenSent: false };
      }
      if (path === "/ping") {
        pingCalls += 1;
        if (pingCalls < 3) {
          throw { serverReached: true, status: 503 };
        }
        return { ok: true };
      }
      if (path === "/download") {
        downloadCalls += 1;
        return { ok: true };
      }
      throw new Error(`unexpected path: ${path}`);
    },
    {
      setTimeout: callback => {
        callback();
        return 1;
      }
    }
  );

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(pingCalls, 3);
  assert.equal(downloadCalls, 2);
  assert.deepEqual(fixture.removedTabs, [1]);
  assert.equal(
    fixture.createdNotifications.some(([notification]) =>
      notification.title === "Firelink Connection Rejected"
    ),
    false
  );
});

test("launch fallback reports an invalid pairing token instead of a startup timeout", async () => {
  let firstRequest = true;
  const fixture = createBackgroundContext(async path => {
    if (path === "/download" && firstRequest) {
      firstRequest = false;
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    throw { serverReached: true, status: 403 };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdNotifications.at(-1)[0].title, "Firelink Connection Rejected");
  assert.doesNotMatch(
    fixture.createdNotifications.at(-1)[0].message,
    /browser could not open Firelink/i
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(fixture.storageWrites.at(-1))),
    { launchTimeoutCount: 0, launchCooldownUntil: 0 }
  );
});

test("ambiguous POST failure never launches or resends", async () => {
  let calls = 0;
  const fixture = createBackgroundContext(async () => {
    calls += 1;
    throw {
      serverReached: false,
      requestMayHaveBeenSent: true
    };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(calls, 1);
  assert.equal(fixture.createdTabs.length, 0);
});

test("invalid pairing response never opens protocol tab", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 403 };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal(fixture.createdNotifications[0][0].title, "Firelink Connection Rejected");
});

test("server errors never trigger protocol fallback", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 500 };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(fixture.createdTabs.length, 0);
});

test("manual startup retries known non-delivery 503 without opening protocol", async () => {
  let calls = 0;
  const fixture = createBackgroundContext(async () => {
    calls += 1;
    if (calls < 3) {
      throw { serverReached: true, status: 503 };
    }
    return { ok: true };
  }, {
    setTimeout: callback => {
      callback();
      return 1;
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/file.zip"])',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(calls, 3);
  assert.equal(fixture.createdTabs.length, 0);
});

test("concurrent manual actions share one launch and deliver each payload once", async () => {
  const delivered = [];
  let initialFailures = 0;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    if (path === "/download" && initialFailures < 2) {
      initialFailures += 1;
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path === "/download") {
      delivered.push(request.payload.urls[0]);
    }
    return { ok: true };
  }, { deferTabCreate: true });

  const accepted = await vm.runInContext(
    'Promise.all([' +
      'sendToFirelink(["https://example.com/one.zip"]),' +
      'sendToFirelink(["https://example.com/two.zip"])' +
    '])',
    fixture.context
  );

  assert.deepEqual(Array.from(accepted), [true, true]);
  assert.equal(fixture.createdTabs.length, 1);
  assert.equal(fixture.createdTabs[0].active, true);
  assert.deepEqual(delivered.sort(), [
    "https://example.com/one.zip",
    "https://example.com/two.zip"
  ]);
  assert.deepEqual(fixture.removedTabs, [1]);
});

test("launch cleanup serializes a new handoff until the old tab is closed", async () => {
  let downloadCalls = 0;
  const tabCloseReleases = [];
  const fixture = createBackgroundContext(async path => {
    if (path === "/download") {
      downloadCalls += 1;
    }
    if (path === "/download" && (downloadCalls === 1 || downloadCalls === 3)) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    return { ok: true };
  }, {
    deferTabRemove(release) {
      tabCloseReleases.push(release);
    }
  });

  const firstPromise = vm.runInContext(
    'sendToFirelink(["https://example.com/one.zip"])',
    fixture.context
  );
  while (tabCloseReleases.length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }

  const secondPromise = vm.runInContext(
    'sendToFirelink(["https://example.com/two.zip"])',
    fixture.context
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.createdTabs.length, 1);

  tabCloseReleases.shift()();
  while (tabCloseReleases.length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  tabCloseReleases.shift()();
  assert.equal(await firstPromise, true);
  assert.equal(await secondPromise, true);
  assert.deepEqual(fixture.createdTabs.map(tab => tab.url), [
    "firelink://launch",
    "firelink://launch"
  ]);
  assert.deepEqual(fixture.removedTabs, [1, 2]);
});

test("queued launch deliveries keep their own startup deadline", async () => {
  let now = 0;
  let downloadCalls = 0;
  let secondPromise;
  const fixture = createBackgroundContext(async path => {
    if (path === "/ping") {
      return { ok: true };
    }

    downloadCalls += 1;
    if (downloadCalls === 1) {
      now = 14000;
      secondPromise = vm.runInContext(
        'enqueueLaunchDelivery("pairing-token", { urls: ["https://example.com/two.zip"] })',
        fixture.context
      );
      now = 16000;
    }
    return { ok: true };
  }, {
    Date: { now: () => now }
  });

  const firstPromise = vm.runInContext(
    'enqueueLaunchDelivery("pairing-token", { urls: ["https://example.com/one.zip"] })',
    fixture.context
  );
  const firstResult = await firstPromise;
  const secondResult = await secondPromise;

  assert.equal(firstResult, true);
  assert.equal(secondResult, true);
  assert.equal(downloadCalls, 2);
});

test("automatic capture launches Firelink when the desktop app is closed", async () => {
  let directDownloadAttempts = 0;
  let deliveredPayload = null;
  let deliveredProtocolVersion = null;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    if (path === "/download" && directDownloadAttempts === 0) {
      directDownloadAttempts += 1;
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }

    if (path === "/download") {
      deliveredPayload = request.payload;
      deliveredProtocolVersion = request.requiredProtocolVersion;
    }

    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 42,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 42],
    ["cancel", 42],
    ["erase", { id: 42 }]
  ]);
  assert.equal(fixture.createdTabs.length, 1);
  assert.equal(fixture.createdTabs[0].active, true);
  assert.deepEqual(fixture.removedTabs, [1]);
  assert.equal(deliveredPayload.silent, true);
  assert.equal(deliveredPayload.media, false);
  assert.equal(deliveredProtocolVersion, 3);
  assert.equal(fixture.createdNotifications.length, 1);
});

test("automatic capture marks the payload silent but still confirms success", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 7,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(payload.silent, true);
  assert.equal(payload.media, false);
  assert.equal(requiredProtocolVersion, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 7],
    ["cancel", 7],
    ["erase", { id: 7 }]
  ]);
  assert.equal(fixture.createdNotifications.length, 1);
});

test("automatic capture waits for the browser pause state to settle before handoff", async () => {
  let payload = null;
  const browserItem = {
    id: 82,
    url: "https://example.com/file.zip",
    filename: "/tmp/file.zip",
    paused: false
  };
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 82: browserItem },
    onDownloadAction(action) {
      if (action === "pause") {
        // Firefox may resolve downloads.pause before downloads.search exposes
        // the new paused state. The handoff must wait for that postcondition.
        setTimeout(() => { browserItem.paused = true; }, 0);
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 82,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(payload.silent, true);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 82],
    ["cancel", 82],
    ["erase", { id: 82 }]
  ]);
});

test("Firefox paused captures remain handoffable when interruption state is reported", async () => {
  let payload = null;
  let fixture;
  const browserItem = {
    id: 84,
    url: "https://example.com/file.zip",
    filename: "/tmp/file.zip",
    state: "in_progress",
    paused: false
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 84: browserItem },
    onDownloadAction(action, id) {
      if (action !== "pause") {
        return;
      }

      // Firefox exposes downloads.pause() as an interrupted, resumable item.
      browserItem.state = "interrupted";
      browserItem.paused = true;
      browserItem.error = "USER_CANCELED";
      browserItem.canResume = true;
      // Firefox can deliver the state change without a paused delta.
      fixture.listeners.downloadChanged({
        id,
        state: { current: "interrupted" }
      });
    }
  });

  await fixture.listeners.downloadCreated({
    id: 84,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(payload?.urls?.[0], "https://example.com/file.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 84],
    ["cancel", 84],
    ["erase", { id: 84 }]
  ]);
});

test("automatic capture uses browser metadata after filename settling", async () => {
  let payload = null;
  let fixture;
  const browserItem = {
    id: 83,
    url: "https://example.com/file.zip",
    filename: "/tmp/identifier",
    paused: false
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 83: browserItem },
    onDownloadAction(action) {
      if (action === "pause") {
        browserItem.paused = true;
        setTimeout(() => {
          browserItem.filename = "/tmp/final.zip";
          fixture.listeners.downloadChanged({
            id: 83,
            filename: { current: "/tmp/final.zip" }
          });
        }, 0);
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 83,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });

  assert.equal(payload.filename, "final.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 83],
    ["cancel", 83],
    ["erase", { id: 83 }]
  ]);
});

test("automatic capture waits for a stabilized filename after a weak initial name", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 8,
    url: "https://mail.google.com/mail/u/0/?view=att",
    referrer: "https://mail.google.com/mail/u/0/",
    filename: "/tmp/identifier"
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, [["pause", 8]]);
  fixture.listeners.downloadChanged({
    id: 8,
    filename: { current: "/Users/test/Downloads/report.zip" }
  });
  await capture;

  assert.equal(payload.filename, "report.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 8],
    ["cancel", 8],
    ["erase", { id: 8 }]
  ]);
});

test("duplicate download-created events do not orphan the original filename waiter", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  const firstCapture = fixture.listeners.downloadCreated({
    id: 80,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  for (let attempt = 0; attempt < 20 && fixture.downloadActions.length === 0; attempt += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }

  await fixture.listeners.downloadCreated({
    id: 80,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  fixture.listeners.downloadChanged({
    id: 80,
    filename: { current: "/Users/test/Downloads/file.zip" }
  });
  await firstCapture;

  assert.equal(handoffCalls, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 80],
    ["cancel", 80],
    ["erase", { id: 80 }]
  ]);
});

test("automatic capture does not cancel a browser download the user resumes during handoff", async () => {
  let releaseHandoff;
  let handoffStarted;
  const handoffStartedPromise = new Promise(resolve => { handoffStarted = resolve; });
  const handoffReleasePromise = new Promise(resolve => { releaseHandoff = resolve; });
  const fixture = createBackgroundContext(async path => {
    if (path === "/download") {
      handoffStarted();
      await handoffReleasePromise;
    }
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 29,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });
  await handoffStartedPromise;
  fixture.listeners.downloadChanged({ id: 29, paused: { current: false } });
  releaseHandoff();
  await capture;

  assert.deepEqual(fixture.downloadActions, [["pause", 29]]);
  assert.equal(fixture.getPendingCaptures()["29"]?.phase, "uncertain");
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("automatic capture abandons a download that completes before handoff", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 30,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  for (let attempt = 0; attempt < 20 && fixture.downloadActions.length === 0; attempt += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  fixture.listeners.downloadChanged({ id: 30, state: { current: "complete" } });
  await capture;

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, [["pause", 30]]);
  assert.equal(fixture.getPendingCaptures()["30"], undefined);
});

test("completed small torrents are handed off without browser cleanup", async () => {
  let fixture;
  let payload = null;
  const browserItem = {
    id: 35,
    url: "https://example.com/sample.torrent",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/sample.torrent"
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 35: browserItem },
    onDownloadAction(action, id) {
      if (action !== "pause") {
        return;
      }
      // The 23 KB response completes before the pause postcondition becomes
      // observable, which is the race the automatic path must handle.
      browserItem.state = "complete";
      browserItem.paused = false;
      fixture.listeners.downloadChanged({
        id,
        state: { current: "complete" },
        paused: { current: false }
      });
    }
  });

  await fixture.listeners.downloadCreated({
    id: 35,
    url: "https://example.com/sample.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/sample.torrent"
  });

  assert.equal(payload?.torrent, true);
  assert.equal(payload?.silent, true);
  assert.deepEqual(fixture.downloadActions, [["pause", 35]]);
  assert.equal(fixture.getPendingCaptures()["35"], undefined);
});

test("keeps a completed torrent handoff when the browser search is briefly stale", async () => {
  let payload = null;
  const browserItem = {
    id: 42,
    url: "https://example.com/stale-complete.torrent",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/stale-complete.torrent"
  };
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 42: browserItem },
    onDownloadAction(action, id) {
      if (action !== "pause") {
        return;
      }
      browserItem.state = "complete";
      browserItem.paused = false;
      fixture.listeners.downloadChanged({
        id,
        state: { current: "complete" },
        paused: { current: false }
      });
    },
    onDownloadSearch() {
      // Keep returning the pre-completion view to model a browser API read
      // racing the completion event.
      return {
        ...browserItem,
        state: "in_progress",
        paused: false
      };
    }
  });

  await fixture.listeners.downloadCreated({
    id: 42,
    url: "https://example.com/stale-complete.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/stale-complete.torrent"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, [["pause", 42]]);
  assert.equal(fixture.getPendingCaptures()["42"], undefined);
});

test("recomputes the torrent flag from metadata observed immediately before handoff", async () => {
  let fixture;
  let payload = null;
  const browserItem = {
    id: 44,
    url: "https://example.com/opaque?id=late-mime",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/archive.bin"
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 44: browserItem },
    onDownloadAction(action) {
      if (action === "pause") {
        browserItem.paused = true;
      }
    },
    beforeStorageSet(value) {
      const record = value.pendingAutomaticCaptures?.["44"];
      if (record?.phase !== "sending" || browserItem.mime) {
        return;
      }
      browserItem.mime = "application/x-bittorrent";
      fixture.listeners.downloadChanged({
        id: 44,
        mime: { current: "application/x-bittorrent" }
      });
    }
  });

  await fixture.listeners.downloadCreated({
    id: 44,
    url: "https://example.com/opaque?id=late-mime",
    referrer: "https://example.com/page",
    filename: "/Users/test/archive.bin"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 44],
    ["cancel", 44],
    ["erase", { id: 44 }]
  ]);
  assert.equal(fixture.getPendingCaptures()["44"], undefined);
});

test("uses a MIME completion delta when the browser snapshot omits the MIME", async () => {
  let fixture;
  let payload = null;
  const browserItem = {
    id: 40,
    url: "https://example.com/download?id=mime-only",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/archive.bin"
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 40: browserItem },
    onDownloadAction(action, id) {
      if (action !== "pause") {
        return;
      }
      browserItem.state = "complete";
      browserItem.paused = false;
      fixture.listeners.downloadChanged({
        id,
        state: { current: "complete" },
        paused: { current: false },
        mime: { current: "application/x-bittorrent; charset=binary" }
      });
    }
  });

  await fixture.listeners.downloadCreated({
    id: 40,
    url: "https://example.com/download?id=mime-only",
    referrer: "https://example.com/page",
    filename: "/Users/test/archive.bin"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, [["pause", 40]]);
  assert.equal(fixture.getPendingCaptures()["40"], undefined);
});

test("completion during ownership persistence still hands off a direct torrent", async () => {
  let fixture;
  let payload = null;
  let completed = false;
  const browserItem = {
    id: 41,
    url: "https://example.com/persisted-race.torrent",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/persisted-race.torrent"
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 41: browserItem },
    beforeStorageSet(value) {
      if (completed || !Object.prototype.hasOwnProperty.call(value, "pendingAutomaticCaptures")) {
        return;
      }
      completed = true;
      browserItem.state = "complete";
      browserItem.paused = false;
      fixture.listeners.downloadChanged({
        id: 41,
        state: { current: "complete" },
        paused: { current: false }
      });
    }
  });

  await fixture.listeners.downloadCreated({
    id: 41,
    url: "https://example.com/persisted-race.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/persisted-race.torrent"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["41"], undefined);
});

test("completion while settings are loading still hands off a direct torrent", async () => {
  let fixture;
  let releaseStorage;
  let payload = null;
  const browserItem = {
    id: 43,
    url: "https://example.com/settings-race.torrent",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/settings-race.torrent"
  };
  fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: { 43: browserItem },
    deferStorageGetOnce: true,
    deferStorageGet(release) {
      releaseStorage = release;
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 43,
    url: "https://example.com/settings-race.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/settings-race.torrent"
  });
  browserItem.state = "complete";
  browserItem.paused = false;
  fixture.listeners.downloadChanged({
    id: 43,
    state: { current: "complete" },
    paused: { current: false }
  });
  releaseStorage();
  await capture;

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["43"], undefined);
});

test("already-complete torrent downloads do not receive a pause action", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: {
      36: {
        id: 36,
        url: "https://example.com/already-complete.torrent",
        state: "complete",
        paused: false,
        filename: "/Users/test/already-complete.torrent"
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 36,
    url: "https://example.com/already-complete.torrent",
    referrer: "https://example.com/page",
    state: "complete",
    filename: "/Users/test/already-complete.torrent"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["36"], undefined);
});

test("already-complete ordinary downloads stay in the browser and are not handed off", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    downloadsById: {
      45: {
        id: 45,
        url: "https://example.com/already-complete.zip",
        state: "complete",
        paused: false,
        filename: "/Users/test/already-complete.zip",
        mime: "application/zip"
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 45,
    url: "https://example.com/already-complete.zip",
    referrer: "https://example.com/page",
    state: "complete",
    filename: "/Users/test/already-complete.zip",
    mime: "application/zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["45"], undefined);
});

test("already-complete opaque torrents wait for a settled filename before handoff", async () => {
  let payload = null;
  const browserItem = {
    id: 46,
    url: "https://example.com/download?id=opaque-complete",
    state: "complete",
    paused: false,
    filename: "/Users/test/identifier"
  };
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, { downloadsById: { 46: browserItem } });

  const capture = fixture.listeners.downloadCreated({
    id: 46,
    url: browserItem.url,
    referrer: "https://example.com/page",
    state: "complete",
    filename: browserItem.filename
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({
    id: 46,
    state: { current: "complete" },
    paused: { current: false }
  });
  await new Promise(resolve => setImmediate(resolve));
  browserItem.filename = "/Users/test/opaque-complete.torrent";
  fixture.listeners.downloadChanged({
    id: 46,
    filename: { current: browserItem.filename }
  });
  await capture;

  assert.equal(payload?.torrent, true);
  assert.equal(payload?.filename, "opaque-complete.torrent");
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["46"], undefined);
});

test("pause failure still hands off a torrent that completed before inspection", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadActionErrors: { pause: "download already complete" },
    downloadsById: {
      38: {
        id: 38,
        url: "https://example.com/fast.torrent",
        state: "complete",
        paused: false,
        filename: "/Users/test/fast.torrent"
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 38,
    url: "https://example.com/fast.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/fast.torrent"
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, [["pause", 38]]);
  assert.equal(fixture.getPendingCaptures()["38"], undefined);
});

test("completion during the Firelink request uses the non-destructive torrent path", async () => {
  let fixture;
  let releaseHandoff;
  let handoffStarted;
  let payload = null;
  const handoffRelease = new Promise(resolve => { releaseHandoff = resolve; });
  const handoffStartedPromise = new Promise(resolve => { handoffStarted = resolve; });
  const browserItem = {
    id: 39,
    url: "https://example.com/during-request.torrent",
    state: "in_progress",
    paused: false,
    filename: "/Users/test/during-request.torrent"
  };
  fixture = createBackgroundContext(async (path, _token, request) => {
    if (path === "/download") {
      payload = request.payload;
      handoffStarted();
      await handoffRelease;
    }
    return { ok: true };
  }, {
    downloadsById: { 39: browserItem },
    onDownloadAction(action) {
      if (action === "pause") {
        browserItem.paused = true;
      }
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 39,
    url: "https://example.com/during-request.torrent",
    referrer: "https://example.com/page",
    filename: "/Users/test/during-request.torrent"
  });
  await handoffStartedPromise;
  browserItem.state = "complete";
  browserItem.paused = false;
  fixture.listeners.downloadChanged({
    id: 39,
    state: { current: "complete" }
  });
  releaseHandoff();
  await capture;

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, [["pause", 39]]);
  assert.equal(fixture.getPendingCaptures()["39"], undefined);
});

test("automatic capture does not recapture a download the user resumes while waiting for its filename", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 31,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  for (let attempt = 0; attempt < 20 && fixture.downloadActions.length === 0; attempt += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  fixture.listeners.downloadChanged({ id: 31, paused: { current: false } });
  await capture;

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, [["pause", 31]]);
  assert.equal(fixture.getPendingCaptures()["31"], undefined);
});

test("automatic capture leaves the browser download paused when handoff delivery is ambiguous", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 504 };
  });

  await fixture.listeners.downloadCreated({
    id: 10,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [["pause", 10]]);
  assert.match(fixture.createdNotifications[0][0].title, /Handoff Needs Attention/);
});

test("automatic capture retains an accepted record when browser cancellation fails", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    downloadActionErrors: { cancel: "download changed" }
  });

  await fixture.listeners.downloadCreated({
    id: 32,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(fixture.downloadActions, [["pause", 32], ["cancel", 32]]);
  assert.equal(fixture.getPendingCaptures()["32"]?.phase, "uncertain");
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("automatic capture does not erase a download resumed during cleanup", async () => {
  let fixture;
  const browserItem = {
    id: 33,
    url: "https://example.com/file.zip",
    state: "in_progress",
    paused: false,
    filename: "/tmp/file.zip"
  };
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    downloadsById: { 33: browserItem },
    onDownloadAction(action, id) {
      if (action === "pause") {
        browserItem.state = "in_progress";
        browserItem.paused = true;
      } else if (action === "cancel") {
        browserItem.paused = false;
        browserItem.state = "in_progress";
        fixture.listeners.downloadChanged({ id, paused: { current: false } });
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 33,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(fixture.downloadActions, [["pause", 33], ["cancel", 33]]);
  assert.equal(fixture.getPendingCaptures()["33"]?.phase, "uncertain");
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("automatic capture does not mistake Firefox cancellation for a user resume", async () => {
  let fixture;
  const browserItem = {
    id: 85,
    url: "https://example.com/file.zip",
    state: "in_progress",
    paused: false,
    filename: "/tmp/file.zip"
  };
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    downloadsById: { 85: browserItem },
    onDownloadAction(action, id) {
      if (action === "pause") {
        browserItem.state = "interrupted";
        browserItem.paused = true;
      } else if (action === "cancel") {
        browserItem.state = "interrupted";
        browserItem.paused = false;
        fixture.listeners.downloadChanged({ id, paused: { current: false } });
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 85,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 85],
    ["cancel", 85],
    ["erase", { id: 85 }]
  ]);
  assert.equal(fixture.getPendingCaptures()["85"], undefined);
});

test("ignores the terminal event caused by its own automatic cancellation", async () => {
  let fixture;
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    onDownloadAction(action, id) {
      if (action === "cancel") {
        fixture.listeners.downloadChanged({ id, state: { current: "interrupted" } });
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 35,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 35],
    ["cancel", 35],
    ["erase", { id: 35 }]
  ]);
  assert.equal(fixture.getPendingCaptures()["35"], undefined);
});

test("manual ambiguous handoffs do not claim that no download was added", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 504 };
  });

  const accepted = await fixture.context.sendToFirelink(
    ["https://example.com/file.zip"],
    "https://example.com/page"
  );

  assert.equal(accepted, false);
  assert.match(fixture.createdNotifications[0][0].message, /may have received/i);
  assert.doesNotMatch(fixture.createdNotifications[0][0].message, /No download was added/i);
});

test("automatic capture keeps the original paused when a launched handoff is ambiguous", async () => {
  let directAttempt = true;
  const fixture = createBackgroundContext(async path => {
    if (path === "/download") {
      if (directAttempt) {
        directAttempt = false;
        throw { serverReached: false, requestMayHaveBeenSent: false };
      }
      throw { serverReached: true, status: 504 };
    }
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 11,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [["pause", 11]]);
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("automatic capture keeps the original paused when capture settings change during handoff", async () => {
  let fixture;
  let handoffCalls = 0;
  const signedFetch = async path => {
    if (path === "/download") {
      handoffCalls += 1;
      fixture.listeners.storageChanged({
        globalCapture: { newValue: false }
      }, "local");
    }
    return { ok: true };
  };
  fixture = createBackgroundContext(signedFetch);

  await fixture.listeners.downloadCreated({
    id: 28,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 1);
  assert.deepEqual(fixture.downloadActions, [["pause", 28]]);
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("automatic capture waits for settings before pausing and keeps filename changes", async () => {
  let payload = null;
  let releaseStorage;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    deferStorageGetOnce: true,
    deferStorageGet(release) {
      releaseStorage = release;
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 9,
    url: "https://mail.google.com/mail/u/0/?view=att",
    referrer: "https://mail.google.com/mail/u/0/",
    filename: "/tmp/identifier"
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  fixture.listeners.downloadChanged({
    id: 9,
    filename: { current: "/Users/test/Downloads/startup-report.zip" }
  });
  releaseStorage();
  await capture;

  assert.equal(payload.filename, "startup-report.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 9],
    ["cancel", 9],
    ["erase", { id: 9 }]
  ]);
});

test("automatic capture without the cookies API remains recoverable", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, { omitCookiesApi: true });

  await fixture.listeners.downloadCreated({
    id: 12,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip",
    incognito: true
  });

  assert.equal(payload.cookies, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 12],
    ["cancel", 12],
    ["erase", { id: 12 }]
  ]);
});

test("disabled site capture leaves a new Firefox download untouched", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: {
      siteToggles: { "example.com": true }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 16,
    url: "https://downloads.example.com/file.zip",
    referrer: "https://example.com/downloads",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("disabled global capture leaves a new Firefox download untouched", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: { globalCapture: false }
  });

  await fixture.listeners.downloadCreated({
    id: 17,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("unpaired capture leaves a new Firefox download untouched", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: { extensionToken: "" }
  });

  await fixture.listeners.downloadCreated({
    id: 18,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("malformed download URLs do not enter automatic capture", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 20,
    url: "not a URL",
    referrer: "",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("malformed referrers fall back to a valid download URL", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 21,
    url: "https://example.com/file.zip",
    referrer: "not a URL",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 21],
    ["cancel", 21],
    ["erase", { id: 21 }]
  ]);
});

test("a malformed target URL remains untouched even with a valid referrer", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 22,
    url: "not a URL",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("storage startup errors do not leave a new download paused", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    storageGetResult: undefined
  });

  await fixture.listeners.downloadCreated({
    id: 13,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(fixture.downloadActions, []);
});

test("pending-state read errors do not erase or mutate a persisted capture", async () => {
  const pending = {
    "62": {
      id: 62,
      url: "https://example.com/file.zip",
      referrer: "https://example.com/page",
      filename: "file.zip",
      phase: "ready"
    }
  };
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: pending,
    storageGetErrorOnPending: "storage unavailable",
    downloadsById: {
      62: {
        id: 62,
        url: "https://example.com/file.zip",
        state: "in_progress",
        paused: true,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["62"]?.phase, "ready");
});

test("download inspection errors retain a paused capture for recovery", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    downloadSearchError: "downloads unavailable"
  });

  await fixture.listeners.downloadCreated({
    id: 63,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(fixture.downloadActions, [["pause", 63]]);
  assert.equal(fixture.getPendingCaptures()["63"]?.phase, "ready");
  assert.ok(fixture.alarmsCreated.length > 0);
});

test("a setting changed during startup is not overwritten by stale storage data", async () => {
  let releaseStorage;
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    deferStorageGetOnce: true,
    deferStorageGet(release) {
      releaseStorage = release;
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 23,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.storageChanged({
    siteToggles: { newValue: { "example.com": true } }
  }, "local");
  releaseStorage();
  await capture;

  assert.deepEqual(fixture.downloadActions, []);
});

test("automatic capture tracks a resume while settings are still loading", async () => {
  let releaseStorage;
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    deferStorageGetOnce: true,
    deferStorageGet(release) {
      releaseStorage = release;
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 22,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({ id: 22, paused: { current: false } });
  releaseStorage();
  await capture;

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.getPendingCaptures())), {});
});

test("automatic capture does not pause when initial pending-state persistence fails", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    storageSetError: "storage unavailable"
  });

  await fixture.listeners.downloadCreated({
    id: 24,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), []);
});

test("automatic capture does not re-pause a download resumed during ownership persistence", async () => {
  let fixture;
  let resumed = false;
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    beforeStorageSet(value) {
      if (!resumed && Object.prototype.hasOwnProperty.call(value, "pendingAutomaticCaptures")) {
        resumed = true;
        fixture.listeners.downloadChanged({ id: 25, paused: { current: false } });
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 25,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.getPendingCaptures())), {});
});

test("automatic capture restores a resume that races with the pause action", async () => {
  let fixture;
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    onDownloadAction(action, id) {
      if (action === "pause") {
        fixture.listeners.downloadChanged({ id, paused: { current: false } });
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 34,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(fixture.downloadActions, [["pause", 34], ["resume", 34]]);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.getPendingCaptures())), {});
});

test("automatic capture does not pause after capture is disabled during ownership persistence", async () => {
  let fixture;
  let changed = false;
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    beforeStorageSet(value) {
      if (!changed && Object.prototype.hasOwnProperty.call(value, "pendingAutomaticCaptures")) {
        changed = true;
        fixture.listeners.storageChanged({ globalCapture: { newValue: false } }, "local");
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 20,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.getPendingCaptures())), {});
});

test("automatic capture resumes when a phase update cannot be persisted", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    storageSetErrorAfter: 1
  });

  await fixture.listeners.downloadCreated({
    id: 26,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 26],
    ["resume", 26]
  ]);
});

test("disabling a site while waiting for its filename resumes the original download", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 25,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.storageChanged({
    siteToggles: { newValue: { "example.com": true } }
  }, "local");
  fixture.listeners.downloadChanged({
    id: 25,
    filename: { current: "/Users/test/Downloads/file.zip" }
  });
  await capture;

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, [
    ["pause", 25],
    ["resume", 25]
  ]);
});

test("worker restart resumes a paused capture when its site is disabled", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    settings: {
      siteToggles: { "example.com": true }
    },
    pendingCaptures: {
      "19": {
        id: 19,
        url: "https://downloads.example.com/file.zip",
        referrer: "https://example.com/downloads",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      19: {
        id: 19,
        url: "https://downloads.example.com/file.zip",
        state: "in_progress",
        paused: true
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, [["resume", 19]]);
});

test("worker restart never acts on a reused download ID with a different source", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "60": {
        id: 60,
        url: "https://example.com/old-file.zip",
        referrer: "https://example.com/page",
        filename: "old-file.zip",
        phase: "accepted"
      }
    },
    downloadsById: {
      60: {
        id: 60,
        url: "https://example.com/new-file.zip",
        state: "in_progress",
        paused: true,
        filename: "/tmp/new-file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["60"], undefined);
});

test("worker restart does not re-pause a capture that was released before recovery", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "64": {
        id: 64,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      64: {
        id: 64,
        url: "https://example.com/file.zip",
        state: "in_progress",
        paused: false,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["64"], undefined);
});

test("worker restart rejects a matching URL with a different download creation identity", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "65": {
        id: 65,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        startTime: "2026-08-26T08:00:00.000Z",
        phase: "accepted"
      }
    },
    downloadsById: {
      65: {
        id: 65,
        url: "https://example.com/file.zip",
        startTime: "2026-08-26T08:01:00.000Z",
        state: "in_progress",
        paused: true,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["65"], undefined);
});

test("worker restart canonicalizes zero-padded pending download IDs before cleanup", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "000": {
        id: 0,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      0: {
        id: 0,
        url: "https://example.com/file.zip",
        state: "complete",
        paused: true,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.getPendingCaptures())), {});
});

test("malformed persisted pairing values do not pause browser downloads", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: { extensionToken: { value: "not-a-token" } }
  });

  await fixture.listeners.downloadCreated({
    id: 61,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "/tmp/file.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("worker restart resumes a disabled capture even when cleanup persistence fails", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    settings: {
      siteToggles: { "example.com": true }
    },
    storageSetError: "storage unavailable",
    pendingCaptures: {
      "27": {
        id: 27,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      27: {
        id: 27,
        url: "https://example.com/file.zip",
        state: "in_progress",
        paused: true
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, [["resume", 27]]);
});

test("worker restart treats an in-flight automatic handoff as ambiguous", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "14": {
        id: 14,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "sending"
      }
    },
    downloadsById: {
      14: {
        id: 14,
        url: "https://example.com/file.zip",
        state: "paused"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.ok(fixture.createdNotifications.some(args => /Handoff Needs Attention/.test(args[0].title)));
});

test("worker restart safely retries a capture that never started sending", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    pendingCaptures: {
      "15": {
        id: 15,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      15: {
        id: 15,
        url: "https://example.com/file.zip",
        state: "paused"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(payload.filename, "file.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["cancel", 15],
    ["erase", { id: 15 }]
  ]);
});

test("worker restart never erases an accepted capture resumed during cleanup", async () => {
  let fixture;
  const browserItem = {
    id: 16,
    url: "https://example.com/file.zip",
    state: "in_progress",
    paused: true,
    filename: "/tmp/file.zip"
  };
  fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "16": {
        id: 16,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "accepted"
      }
    },
    downloadsById: { 16: browserItem },
    onDownloadAction(action, id) {
      if (action === "cancel") {
        browserItem.paused = false;
        browserItem.state = "in_progress";
        fixture.listeners.downloadChanged({ id, paused: { current: false } });
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["cancel", 16]
  ]);
  assert.equal(fixture.getPendingCaptures()["16"]?.phase, "uncertain");
});

test("worker restart does not resume a terminal capture when capture is disabled", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    settings: {
      siteToggles: { "example.com": true }
    },
    pendingCaptures: {
      "17": {
        id: 17,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      17: {
        id: 17,
        url: "https://example.com/file.zip",
        state: "interrupted",
        paused: false,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["17"], undefined);
});

test("worker recovery hands off a completed torrent without pausing or deleting it", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    pendingCaptures: {
      "37": {
        id: 37,
        url: "https://example.com/download?id=opaque-torrent",
        referrer: "https://example.com/page",
        filename: "archive.bin",
        phase: "ready"
      }
    },
    downloadsById: {
      37: {
        id: 37,
        url: "https://example.com/download?id=opaque-torrent",
        finalUrl: "https://cdn.example.com/download?id=opaque-torrent",
        state: "complete",
        paused: false,
        filename: "/Users/test/archive.bin",
        mime: "application/x-bittorrent; charset=binary"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload?.torrent, true);
  assert.equal(payload?.silent, true);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["37"], undefined);
});

test("worker recovery waits for a late terminal torrent filename", async () => {
  let payload = null;
  const browserItem = {
    id: 60,
    url: "https://example.com/download?id=late-terminal-name",
    state: "complete",
    paused: false,
    filename: "/Users/test/identifier"
  };
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    pendingCaptures: {
      "60": {
        id: 60,
        url: browserItem.url,
        referrer: "https://example.com/page",
        filename: "identifier",
        phase: "ready"
      }
    },
    downloadsById: { 60: browserItem }
  });

  await new Promise(resolve => setImmediate(resolve));
  browserItem.filename = "/Users/test/late-terminal-name.torrent";
  fixture.listeners.downloadChanged({
    id: 60,
    filename: { current: browserItem.filename },
    state: { current: "complete" }
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload?.torrent, true);
  assert.equal(payload?.filename, "late-terminal-name.torrent");
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["60"], undefined);
});

test("worker restart retries a Firefox paused interruption as an automatic capture", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    pendingCaptures: {
      "18": {
        id: 18,
        url: "https://example.com/file.zip",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "ready"
      }
    },
    downloadsById: {
      18: {
        id: 18,
        url: "https://example.com/file.zip",
        state: "interrupted",
        paused: true,
        error: "USER_CANCELED",
        canResume: true,
        filename: "/tmp/file.zip"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload?.filename, "file.zip");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["cancel", 18],
    ["erase", { id: 18 }]
  ]);
});

test("pending Firefox interruption events do not delete a still-paused capture", async () => {
  const browserItem = {
    id: 86,
    url: "https://example.com/file.zip",
    state: "interrupted",
    paused: true,
    error: "USER_CANCELED",
    canResume: true,
    filename: "/tmp/file.zip"
  };
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    downloadsById: { 86: browserItem }
  });

  await new Promise(resolve => setImmediate(resolve));
  fixture.getPendingCaptures()["86"] = {
    id: 86,
    url: "https://example.com/file.zip",
    referrer: "https://example.com/page",
    filename: "file.zip",
    phase: "ready"
  };

  // The paused=false delta can be delivered separately from Firefox's
  // interruption state. The current snapshot is still paused and resumable.
  fixture.listeners.downloadChanged({ id: 86, paused: { current: false } });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(fixture.getPendingCaptures()["86"]?.phase, "ready");
});

test("automatic Google captures carry host-scoped cookies for redirected auth", async () => {
  let payload = null;
  const gmailUrl = "https://mail.google.com/mail/u/0/?view=att";
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      cookiesByUrl: {
        [gmailUrl]: [{ name: "SID", value: "mail-session" }],
        "https://mail.google.com/": [{ name: "SID", value: "mail-session" }],
        "https://accounts.google.com/": [{ name: "LSID", value: "account-session" }]
      }
    }
  );

  await vm.runInContext(
    `sendToFirelink([${JSON.stringify(gmailUrl)}], "https://mail.google.com/mail/u/0/", { captureMode: "automatic" })`,
    fixture.context
  );

  assert.equal(payload.cookies, "SID=mail-session");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.cookie_scopes)), [
    { url: gmailUrl, cookies: "SID=mail-session" },
    { url: "https://mail.google.com/", cookies: "SID=mail-session" },
    { url: "https://accounts.google.com/", cookies: "LSID=account-session" }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), [
    { url: gmailUrl },
    { url: "https://mail.google.com/" },
    { url: "https://accounts.google.com/" },
    { url: "https://googleusercontent.com/" }
  ]);
});

test("automatic Drive captures request cookies for the source and known Drive redirect origins", async () => {
  let payload = null;
  const driveUrl = "https://drive.google.com/uc?id=download";
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookiesByUrl: {
      [driveUrl]: [{ name: "SID", value: "drive-session" }],
      "https://drive.usercontent.google.com/": [{ name: "DL", value: "download-session" }],
      "https://mail.google.com/": [{ name: "SID", value: "mail-session" }]
    }
  });

  assert.equal(await vm.runInContext(
    `sendToFirelink([${JSON.stringify(driveUrl)}], "", { captureMode: "automatic" })`,
    fixture.context
  ), true);
  assert.equal(payload.cookies, "SID=drive-session");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.cookie_scopes)), [
    { url: driveUrl, cookies: "SID=drive-session" },
    { url: "https://drive.usercontent.google.com/", cookies: "DL=download-session" }
  ]);
  assert.ok(!fixture.cookieQueries.some(({ url }) => /(?:mail|accounts)\.google\.com/.test(url)));
});

test("Drive captures never expand cookies from non-provider origins", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  for (const url of ["http://drive.google.com/file", "https://drive.google.com:444/file", "https://drive.google.com.example/file"]) {
    const scopes = vm.runInContext(`captureCookieScopeUrls(${JSON.stringify(url)})`, fixture.context);
    assert.deepEqual(Array.from(scopes), [url]);
  }
});

test("automatic Google captures keep a single non-source cookie scope", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookiesByUrl: {
      "https://accounts.google.com/": [
        { name: "SID", value: "account-session" }
      ]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://mail.google.com/mail/u/0/?view=att"], "", { captureMode: "automatic" })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(payload.cookies, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.cookie_scopes)), [
    { url: "https://accounts.google.com/", cookies: "SID=account-session" }
  ]);
});

test("automatic Chrome incognito captures use the incognito cookie store", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookieStores: [
      { id: "normal", incognito: false },
      { id: "incognito", incognito: true }
    ],
    cookiesByUrl: {
      "https://example.com/private.zip": [
        { name: "session", value: "incognito-session" }
      ]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/private.zip"], "", { captureMode: "automatic", incognito: true })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(payload.cookies, "session=incognito-session");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), [{
    url: "https://example.com/private.zip",
    storeId: "incognito"
  }]);
});

test("never falls back to normal-profile cookies when incognito storage is unavailable", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookieStores: [],
    cookiesByUrl: {
      "https://example.com/private.zip": [
        { name: "session", value: "normal-session" }
      ]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/private.zip"], "", { captureMode: "automatic", incognito: true })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(payload.cookies, undefined);
  assert.deepEqual(fixture.cookieQueries, []);
});

test("does not guess between multiple incognito cookie stores", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookieStores: [
      { id: "incognito-a", incognito: true },
      { id: "incognito-b", incognito: true }
    ],
    cookiesByUrl: {
      "https://example.com/private.zip": [
        { name: "session", value: "wrong-container" }
      ]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/private.zip"], "", { captureMode: "automatic", incognito: true })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(payload.cookies, undefined);
  assert.deepEqual(fixture.cookieQueries, []);
});

test("never shares first-party cookies across a multi-host batch", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      cookiesByUrl: {
        "https://one.example/a.zip": [
          { name: "session", value: "private" }
        ]
      }
    }
  );

  await vm.runInContext(
    'sendToFirelink(["https://one.example/a.zip", "https://two.example/b.zip"])',
    fixture.context
  );

  assert.equal(payload.headers, "User-Agent: Firefox Test");
  assert.equal(payload.cookies, undefined);
});

test("does not attach browser cookies to manual single-link handoffs", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      cookiesByUrl: {
        "https://one.example/a.zip": [
          { name: "session", value: "private" },
          { name: "locale", value: "en" }
        ]
      }
    }
  );

  await vm.runInContext(
    'sendToFirelink(["https://one.example/a.zip"], "", { cookieStoreId: "firefox-container-2" })',
    fixture.context
  );

  assert.equal(payload.cookies, undefined);
  assert.doesNotMatch(payload.headers, /Cookie:/);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), []);
});

test("passes automatic-capture cookies through the dedicated cookie field", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      cookiesByUrl: {
        "https://one.example/a.zip": [
          { name: "session", value: "private" },
          { name: "locale", value: "en" }
        ]
      }
    }
  );

  await vm.runInContext(
    'sendToFirelink(["https://one.example/a.zip"], "", { captureMode: "automatic", cookieStoreId: "firefox-container-2" })',
    fixture.context
  );

  assert.equal(payload.cookies, "session=private; locale=en");
  assert.doesNotMatch(payload.headers, /Cookie:/);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), [{
    url: "https://one.example/a.zip",
    storeId: "firefox-container-2"
  }]);
});

test("link context menu sends the clicked link with page referer", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-with-firelink",
      linkUrl: "https://cdn.example/file.zip"
    },
    {
      url: "https://example.com/page",
      cookieStoreId: "firefox-container-2"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    urls: ["https://cdn.example/file.zip"],
    referer: "https://example.com/page",
    silent: false,
    headers: "User-Agent: Firefox Test",
    media: false
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), [
    { url: "https://cdn.example/file.zip", storeId: "firefox-container-2" }
  ]);
});

test("selected-link context menu prefers extracted anchor links", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      selectionResponse: {
        links: ["https://example.com/one.zip", "https://example.com/two.zip"]
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "https://fallback.example/ignored.zip",
      frameId: 0
    },
    {
      id: 0,
      url: "https://example.com/page",
      title: "Example Gallery / Chapter: 1",
      cookieStoreId: "firefox-container-2"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(fixture.executedScripts, []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.sentMessages[0])), {
    tabId: 0,
    message: { action: "extractSelectionLinksV2" },
    options: { frameId: 0 }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    urls: ["https://example.com/one.zip", "https://example.com/two.zip"],
    referer: "https://example.com/page",
    silent: false,
    headers: "User-Agent: Firefox Test",
    media: false,
    batch: true,
    batch_name: "Example Gallery / Chapter: 1"
  });
});

test("selected-link context menu rejects malformed injected responses", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      selectionResponse: { links: "not-an-array" }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "(https://fallback.example/file.zip),",
      frameId: 0
    },
    {
      id: 0,
      url: "https://example.com/page"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.executedScripts[0])), {
    target: { tabId: 0, frameIds: [0] },
    files: ["content.js"]
  });
  assert.equal(fixture.sentMessages.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://fallback.example/file.zip"
  ]);
});

test("selected-link context menu targets the originating child frame", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      selectionResponse: {
        links: ["https://example.com/frame-one.zip", "https://example.com/frame-two.zip"],
        selectionText: "Frame links",
        captureSource: "snapshot"
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "Frame links",
      frameId: 7
    },
    {
      id: 12,
      url: "https://example.com/page",
      title: "Embedded downloads"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(fixture.executedScripts, []);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.sentMessages[0])), {
    tabId: 12,
    message: { action: "extractSelectionLinksV2" },
    options: { frameId: 7 }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/frame-one.zip",
    "https://example.com/frame-two.zip"
  ]);
});

test("selected-link context menu injects and retries in the originating frame", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      sendMessageErrors: ["content script unavailable", null],
      selectionResponse: {
        links: ["https://example.com/injected.zip"],
        selectionText: "Injected link",
        captureSource: "live"
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "Injected link",
      frameId: 7
    },
    { id: 12, url: "https://example.com/page" }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.executedScripts)), [{
    target: { tabId: 12, frameIds: [7] },
    files: ["content.js"]
  }]);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.sentMessages)), [
    {
      tabId: 12,
      message: { action: "extractSelectionLinksV2" },
      options: { frameId: 7 }
    },
    {
      tabId: 12,
      message: { action: "extractSelectionLinksV2" },
      options: { frameId: 7 }
    }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/injected.zip"
  ]);
});

test("selected-link context menu falls back to text captured by the content script", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      selectionResponse: {
        links: [],
        selectionText: "(https://example.com/snapshot-text.zip),",
        captureSource: "snapshot"
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "selection label only",
      frameId: 3
    },
    { id: 12, url: "https://example.com/page" }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/snapshot-text.zip"
  ]);
});

test("selected-link context menu explains when no downloadable links are found", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(
    async () => {
      handoffCalls += 1;
      return { ok: true };
    },
    {
      selectionResponse: {
        links: [],
        selectionText: "Download the report"
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "Download the report",
      frameId: 0
    },
    { id: 12, url: "https://example.com/page" }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(fixture.createdNotifications.at(-1)[0].title, "No Downloadable Links Found");
  assert.match(
    fixture.createdNotifications.at(-1)[0].message,
    /actual download URLs/i
  );
  assert.equal(handoffCalls, 0);
});

test("hands magnet links to Firelink through the existing link menu", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-with-firelink",
      linkUrl: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
    },
    { url: "https://example.com/page" }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload.urls[0], "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567");
  assert.equal(payload.torrent, true);
  assert.equal(requiredProtocolVersion, 5);
});

test("automatically hands a clicked magnet to Firelink when the app is running", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    const keepAlive = fixture.listeners.message(
      {
        action: "captureAutomaticMagnet",
        url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
    assert.equal(keepAlive, true);
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), { intercepted: true, ambiguous: false });
  assert.equal(payload.torrent, true);
  assert.equal(payload.silent, true);
  assert.equal(requiredProtocolVersion, 5);
  assert.deepEqual(fixture.cookieQueries, []);
});

test("definitely declined automatic magnets use the privileged browser fallback", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    promiseOnly: true,
    settings: { extensionToken: "" }
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticMagnet",
        url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
      },
      { tab: { id: 12, url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    fallback: true,
    ambiguous: false
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.updatedTabs)), [{
    id: 12,
    details: {
      url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
    }
  }]);
});

test("automatically hands a clicked magnet through launch fallback when the app is stopped", async () => {
  let payload = null;
  const calls = [];
  let downloadAttempts = 0;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    if (path === "/download" && downloadAttempts++ === 0) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path === "/download") {
      payload = request.payload;
    }
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticMagnet",
        url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), { intercepted: true, ambiguous: false });
  assert.equal(payload.torrent, true);
  assert.equal(fixture.createdTabs.length, 1);
  assert.ok(calls.includes("/ping"));
  assert.equal(calls.filter(path => path === "/download").length, 2);
});

test("automatically hands a direct torrent link to Firelink when the app is running", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    const keepAlive = fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://example.com/releases/Release.TORRENT?mirror=1"
      },
      { tab: { url: "https://example.com/releases" } },
      resolve
    );
    assert.equal(keepAlive, true);
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: false
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/releases/Release.TORRENT?mirror=1"
  ]);
  assert.equal(payload.torrent, true);
  assert.equal(payload.silent, true);
  assert.equal(requiredProtocolVersion, 5);
});

test("automatically hands an opaque HTTP download with a torrent filename to Firelink", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://example.com/download?id=attachment",
        filename: "TerraScape.torrent"
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: false
  });
  assert.equal(payload.torrent, true);
  assert.equal(payload.filename, "TerraScape.torrent");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/download?id=attachment"
  ]);
});

test("hands a browser-local torrent attachment to Firelink as a binary torrent request", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const torrentBytesBase64 = Buffer.from("d4:infod6:lengthi5e4:name4:testee").toString("base64");
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    const keepAlive = fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        browserLocalTorrent: true,
        url: "blob:https://example.com/attachment-id",
        sourceURL: "https://example.com/page",
        filename: "sample.torrent",
        torrentBytesBase64
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
    assert.equal(keepAlive, true);
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: false
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    urls: ["https://example.com/page"],
    referer: "https://example.com/page",
    silent: true,
    filename: "sample.torrent",
    headers: "User-Agent: Firefox Test",
    media: false,
    torrent_bytes_base64: torrentBytesBase64,
    torrent: true
  });
  assert.equal(requiredProtocolVersion, 6);
});

test("does not hand off browser-local torrent bytes when automatic capture is disabled", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, { settings: { globalCapture: false } });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        browserLocalTorrent: true,
        sourceURL: "https://example.com/page",
        filename: "sample.torrent",
        torrentBytesBase64: Buffer.from("torrent").toString("base64")
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: false,
    ambiguous: false
  });
  assert.equal(handoffCalls, 0);
});

test("applies the source page site exclusion when a local attachment tab is opaque", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: { siteToggles: { "example.com": true } }
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        browserLocalTorrent: true,
        sourceURL: "https://example.com/page",
        filename: "sample.torrent",
        torrentBytesBase64: Buffer.from("torrent").toString("base64")
      },
      { tab: { url: "blob:https://example.com/attachment" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: false,
    ambiguous: false
  });
  assert.equal(handoffCalls, 0);
});

test("keeps a browser-local torrent click suppressed when binary delivery is ambiguous", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 504 };
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        browserLocalTorrent: true,
        sourceURL: "https://example.com/page",
        filename: "sample.torrent",
        torrentBytesBase64: Buffer.from("torrent").toString("base64")
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: true
  });
});

test("delivers a browser-local torrent through the launch fallback", async () => {
  let downloadAttempts = 0;
  let payload = null;
  const calls = [];
  const torrentBytesBase64 = Buffer.from("d4:infod6:lengthi5e4:name4:testee").toString("base64");
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    if (path === "/download" && downloadAttempts++ === 0) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path === "/download") payload = request.payload;
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        browserLocalTorrent: true,
        sourceURL: "https://example.com/page",
        filename: "sample.torrent",
        torrentBytesBase64
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: false
  });
  assert.equal(payload.torrent, true);
  assert.equal(payload.torrent_bytes_base64, torrentBytesBase64);
  assert.equal(fixture.createdTabs.length, 1);
  assert.ok(calls.includes("/ping"));
  assert.equal(calls.filter(path => path === "/download").length, 2);
});

test("definitely declined direct torrent links remain browser downloads", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  }, {
    settings: { extensionToken: "" }
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://example.com/sample.torrent"
      },
      { tab: { id: 12, url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: false,
    ambiguous: false
  });
  assert.equal(handoffCalls, 0);
  assert.deepEqual(fixture.updatedTabs, []);
});

test("automatically hands a direct torrent link through launch fallback", async () => {
  let payload = null;
  let downloadAttempts = 0;
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    if (path === "/download" && downloadAttempts++ === 0) {
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path === "/download") {
      payload = request.payload;
    }
    return { ok: true };
  });

  const response = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://example.com/sample.torrent"
      },
      { tab: { url: "https://example.com/page" } },
      resolve
    );
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), {
    intercepted: true,
    ambiguous: false
  });
  assert.equal(payload.torrent, true);
  assert.equal(payload.silent, true);
  assert.equal(fixture.createdTabs.length, 1);
  assert.ok(calls.includes("/ping"));
  assert.equal(calls.filter(path => path === "/download").length, 2);
});

test("keeps a mixed magnet selection as a batch while requiring magnet support", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  await fixture.context.sendToFirelink(
    [
      "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
      "https://example.com/file.zip"
    ],
    "https://example.com/page",
    { batch: true, batchName: "Mixed selection" }
  );

  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
    "https://example.com/file.zip"
  ]);
  assert.equal(payload.torrent, undefined);
  assert.equal(payload.batch, true);
  assert.equal(requiredProtocolVersion, 5);
});

test("hands an opaque torrent download with its settled filename", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  const capture = fixture.listeners.downloadCreated({
    id: 51,
    url: "https://example.com/download?id=opaque",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  fixture.listeners.downloadChanged({
    id: 51,
    filename: { current: "/Users/test/Downloads/example.torrent" }
  });

  // The onCreated listener waits for the filename event before entering the
  // automatic capture path.
  await capture;
  assert.equal(payload.torrent, true);
  assert.equal(payload.filename, "example.torrent");
  assert.equal(requiredProtocolVersion, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.downloadActions)), [
    ["pause", 51],
    ["cancel", 51],
    ["erase", { id: 51 }]
  ]);
});

test("classifies an opaque torrent from its browser MIME type", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  }, {
    downloadsById: {
      59: {
        id: 59,
        url: "https://example.com/download?id=opaque-torrent",
        finalUrl: "https://cdn.example.com/download?id=opaque-torrent",
        mime: "application/x-bittorrent; charset=binary",
        referrer: "https://example.com/page",
        filename: "/tmp/archive.bin"
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 59,
    url: "https://example.com/download?id=opaque-torrent",
    referrer: "https://example.com/page",
    filename: "/tmp/archive.bin",
    mime: "application/x-bittorrent; charset=binary"
  });

  assert.equal(payload.torrent, true);
  assert.equal(requiredProtocolVersion, 5);
});

test("refreshes the current filename after the filename waiter expires", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    setTimeout: callback => {
      Promise.resolve().then(callback);
      return 1;
    },
    downloadsById: {
      68: {
        id: 68,
        url: "https://example.com/download?id=opaque-late-name",
        state: "in_progress",
        paused: true,
        filename: "/Users/test/final.torrent"
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 68,
    url: "https://example.com/download?id=opaque-late-name",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });

  assert.equal(payload.torrent, true);
  assert.equal(payload.filename, "final.torrent");
});

test("classifies a torrent reached through a redirected final URL", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: {
      53: {
        id: 53,
        url: "https://example.com/download?id=redirected",
        finalUrl: "https://cdn.example.com/assets/final.torrent",
        referrer: "https://example.com/page",
        filename: "/tmp/identifier"
      }
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 53,
    url: "https://example.com/download?id=redirected",
    referrer: "https://example.com/page",
    filename: "/tmp/identifier"
  });
  fixture.listeners.downloadChanged({
    id: 53,
    filename: { current: "/Users/test/Downloads/final.torrent" }
  });

  await capture;
  assert.equal(payload.torrent, true);
  assert.equal(payload.urls[0], "https://example.com/download?id=redirected");
});

test("keeps a stored redirected final URL when an unrelated URL delta arrives", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      54: {
        id: 54,
        url: "https://example.com/download?id=redirected",
        finalUrl: "https://cdn.example.com/assets/final.torrent",
        referrer: "https://example.com/page",
        filename: "final.torrent",
        state: "in_progress",
        paused: true,
        phase: "paused"
      }
    },
    downloadsById: {
      54: {
        id: 54,
        url: "https://example.com/download?id=redirected",
        finalUrl: "https://cdn.example.com/assets/final.torrent",
        filename: "/Users/test/Downloads/final.torrent",
        state: "in_progress",
        paused: true
      }
    }
  });

  fixture.listeners.downloadChanged({
    id: 54,
    finalUrl: { current: "https://cdn.example.com/assets/final.torrent" }
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({
    id: 54,
    url: { current: "https://example.com/download?id=redirected-again" }
  });
  await new Promise(resolve => setImmediate(resolve));

  const saved = fixture.storageWrites
    .map(write => write.pendingAutomaticCaptures?.["54"])
    .find(record => record?.finalUrl === "https://cdn.example.com/assets/final.torrent");
  assert.ok(saved);
  assert.equal(saved.finalUrl, "https://cdn.example.com/assets/final.torrent");
});

test("classifies a magnet reported by the browser download API", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: {
      55: {
        id: 55,
        url: "https://example.com/redirect",
        finalUrl: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
        referrer: "https://example.com/page",
        filename: "/tmp/download"
      }
    }
  });

  const capture = fixture.listeners.downloadCreated({
    id: 55,
    url: "https://example.com/redirect",
    referrer: "https://example.com/page",
    filename: "/tmp/download"
  });
  fixture.listeners.downloadChanged({
    id: 55,
    filename: { current: "/Users/test/download.bin" }
  });

  await capture;
  assert.equal(payload.torrent, true);
});

test("resumes a torrent download when the desktop protocol is too old", async () => {
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    if (request.requiredProtocolVersion > 4) {
      throw { serverReached: true, status: 426 };
    }
    return { ok: true };
  }, {
    settings: { protocolVersion: 4 }
  });

  await fixture.listeners.downloadCreated({
    id: 52,
    url: "https://example.com/sample.torrent",
    referrer: "https://example.com/page",
    filename: "/tmp/sample.torrent"
  });

  assert.deepEqual(fixture.downloadActions, [
    ["pause", 52],
    ["resume", 52]
  ]);
});

test("keeps a torrent capture paused when a protocol rejection may follow delivery", async () => {
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    if (request.requiredProtocolVersion > 4) {
      throw { serverReached: true, status: 426, requestMayHaveBeenSent: true };
    }
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 81,
    url: "https://example.com/sample.torrent",
    referrer: "https://example.com/page",
    filename: "/tmp/sample.torrent"
  });

  assert.deepEqual(fixture.downloadActions, [["pause", 81]]);
  assert.equal(fixture.getPendingCaptures()["81"]?.phase, "uncertain");
});

test("truncates selected-link batch titles without splitting Unicode characters", async () => {
  let payload = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      return { ok: true };
    },
    {
      selectionResponse: {
        links: ["https://example.com/one.zip", "https://example.com/two.zip"]
      }
    }
  );

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-selected-with-firelink",
      selectionText: "https://fallback.example/ignored.zip"
    },
    {
      id: 12,
      url: "https://example.com/page",
      title: `${"😀".repeat(512)}x`
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload.batch_name, "😀".repeat(512));
  assert.equal(Array.from(payload.batch_name).length, 512);
});

test("selected-link context menu falls back to selected text when tab is unavailable", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });

  assert.doesNotThrow(() => {
    fixture.listeners.contextMenu(
      {
        menuItemId: "download-selected-with-firelink",
        selectionText: "(https://example.com/file.zip),"
      },
      undefined
    );
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(fixture.executedScripts.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    urls: ["https://example.com/file.zip"],
    referer: "",
    silent: false,
    headers: "User-Agent: Firefox Test",
    media: false
  });
});

test("preserves significant punctuation in browser-provided download URLs", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });

  await vm.runInContext(
    'sendToFirelink(["https://example.com/path:"])',
    fixture.context
  );

  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [
    "https://example.com/path:"
  ]);
});

test("context menu recovers a browser-local torrent after the frame listener is missing", async () => {
  const payloads = [];
  const sourceURL = "https://example.com/embed";
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    sendMessageErrors: ["content script unavailable", null],
    selectionResponse: {
      ok: true,
      sourceURL,
      filename: "fixture.torrent",
      torrentBytesBase64: "ZGF0YQ=="
    }
  });

  fixture.listeners.contextMenu({
    menuItemId: "download-with-firelink",
    linkUrl: "blob:https://example.com/torrent",
    frameId: 3,
    frameUrl: sourceURL
  }, { id: 42, url: "https://example.com/watch" });
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(fixture.executedScripts)), [
    { target: { tabId: 42, frameIds: [3] }, files: ["content.js"] }
  ]);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].torrent, true);
  assert.equal(payloads[0].torrent_bytes_base64, "ZGF0YQ==");
});

test("popup media fetch rejects a tab that navigated after the popup opened", async () => {
  const fixture = createBackgroundContext(async () => {
    assert.fail("unexpected desktop handoff");
  }, {
    activeTabs: [{ id: 42, windowId: 4, url: "https://example.com/another-video" }]
  });
  const response = await new Promise(resolve => {
    fixture.listeners.message({
      action: "fetchMediaForActiveTab",
      tabId: 42,
      windowId: 4,
      pageUrl: "https://example.com/original-video"
    }, {}, resolve);
  });
  assert.equal(response.ok, false);
  assert.equal(response.staleTab, true);
  assert.equal(fixture.mediaDiscoveryPorts.length, 0);
});

test("popup media fetch sends the active page without a full cookie header", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(
    async (_path, _token, request) => {
      payload = request.payload;
      requiredProtocolVersion = request.requiredProtocolVersion;
      return { ok: true };
    },
    {
      Date: clock.Date,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      activeTabs: [{
        id: 42,
        url: "https://youtube.com/watch?v=abc",
        cookieStoreId: "firefox-container-2"
      }],
      cookiesByUrl: {
        "https://youtube.com/watch?v=abc": [
          { name: "oversized", value: "x".repeat(64 * 1024) }
        ]
      }
    }
  );

  const response = await new Promise(resolve => {
    const keepAlive = fixture.listeners.message(
      { action: "fetchMediaForActiveTab" },
      {},
      resolve
    );
    assert.equal(keepAlive, true);
  });

  assert.deepEqual(JSON.parse(JSON.stringify(response)), { ok: true, ambiguous: false });
  assert.deepEqual(JSON.parse(JSON.stringify({
    urls: payload.urls,
    referer: payload.referer,
    silent: payload.silent,
    media: payload.media,
    media_phase: payload.media_phase
  })), {
    urls: ["https://youtube.com/watch?v=abc"],
    referer: "https://youtube.com/watch?v=abc",
    silent: false,
    media: true,
    media_phase: "initial"
  });
  assert.equal(payload.cookies, undefined);
  assert.equal(payload.headers, undefined);
  assert.match(payload.media_handoff_id, /^m-[a-z0-9_-]{1,128}$/);
  assert.equal(requiredProtocolVersion, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), []);
  assert.equal(fixture.mediaDiscoveryPorts.length, 1);
  assert.equal(fixture.mediaDiscoveryPorts[0].name, "firelink-media-discovery-v1");
  await clock.advance(8000);
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, true);
});

test("media context menu sends the tab page instead of transient media src", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      srcUrl: "blob:https://youtube.com/transient"
    },
    {
      url: "https://youtube.com/watch?v=abc",
      cookieStoreId: "firefox-default"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload.urls[0], "https://youtube.com/watch?v=abc");
  assert.equal(payload.referer, "https://youtube.com/watch?v=abc");
  assert.equal(payload.media, true);
  assert.equal(requiredProtocolVersion, 7);
  assert.equal(payload.media_phase, "initial");
  assert.match(payload.media_handoff_id, /^m-[a-z0-9_-]{1,128}$/);
});

test("media context menu sends a direct HTTP video or audio source", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });
  const sourceURL = "https://cdn.example/video/episode-1.mp4?token=temporary";
  const pageURL = "https://example.com/watch/episode-1";

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      srcUrl: sourceURL
    },
    { url: pageURL }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify({
    urls: payload.urls,
    referer: payload.referer,
    media: payload.media,
    media_phase: payload.media_phase
  })), {
    urls: [sourceURL],
    referer: pageURL,
    media: true,
    media_phase: "initial"
  });
  assert.equal(payload.cookies, undefined);
  assert.equal(payload.headers, undefined);
});

test("media context menu prefers the video element source over its enclosing link", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  });
  const sourceURL = "https://cdn.example/video/selected-element.mp4";
  const linkURL = "https://example.com/download/full-episode.mp4";

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      mediaType: "video",
      linkUrl: linkURL,
      srcUrl: sourceURL
    },
    { url: "https://example.com/watch/episode-1" }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify(payload.urls)), [sourceURL]);
  assert.equal(payload.media, true);
  assert.equal(payload.referer, "https://example.com/watch/episode-1");
});

test("context-menu media discovery keeps the originating tab port open until handoff", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      srcUrl: "blob:https://example.com/player"
    },
    {
      id: 14,
      url: "https://example.com/watch"
    }
  );

  assert.equal(fixture.mediaDiscoveryPorts.length, 1);
  assert.equal(fixture.mediaDiscoveryPorts[0].name, "firelink-media-discovery-v1");
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, false);

  await clock.advance(8000);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payload.urls[0], "https://example.com/watch");
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, true);
});

test("media fetch delivers the page immediately and updates the same handoff once", async () => {
  const clock = createFakeDiscoveryClock();
  const calls = [];
  const payloads = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 30: "document-30" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 30, windowId: 2, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;

  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.deepEqual(calls, ["/download"]);
  assert.equal(payloads[0].urls[0], "https://example.com/watch");
  assert.equal(payloads[0].media_phase, "initial");
  assert.equal(payloads[0].media_protocol_version, 7);
  assert.match(payloads[0].media_handoff_id, /^m-[a-z0-9_-]{1,128}$/);
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, false);

  emitMediaRequest(fixture, {
    tabId: 30,
    windowId: 2,
    frameId: 0,
    documentId: "document-30",
    url: "https://cdn.example/master.m3u8",
    requestHeaders: [{ name: "Origin", value: "https://example.com" }]
  });

  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(payloads.length, 2);
  assert.deepEqual(calls, ["/download", "/media-discovery"]);
  assert.equal(payloads[1].urls[0], "https://cdn.example/master.m3u8");
  assert.equal(payloads[1].phase, "discovered");
  assert.equal(payloads[1].handoff_id, payloads[0].media_handoff_id);
  assert.equal(payloads[1].media_protocol_version, 7);
  assert.equal(payloads[1].media, undefined);
  assert.equal(payloads[1].cookies, undefined);
  assert.equal(payloads[1].cookie_scopes, undefined);
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, true);
});

test("media discovery replays one native ACK timeout against the admission fence", async () => {
  const clock = createFakeDiscoveryClock();
  const calls = [];
  let discoveryAttempts = 0;
  const fixture = createBackgroundContext(async path => {
    calls.push(path);
    if (path === "/media-discovery" && discoveryAttempts++ === 0) {
      throw { serverReached: true, status: 504, requestMayHaveBeenSent: true };
    }
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 30: "document-30" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 30, windowId: 2, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  emitMediaRequest(fixture, {
    tabId: 30,
    windowId: 2,
    frameId: 0,
    documentId: "document-30",
    url: "https://cdn.example/master.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.deepEqual(calls, ["/download", "/media-discovery", "/media-discovery"]);
});

test("media discovery sends no update when there is no candidate", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 31, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].media_phase, "initial");
  assert.equal(vm.runInContext("activeMediaDiscoverySessions.size", fixture.context), 0);
});

test("media discovery ignores duplicate and late candidates after one update", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 32: "document-32" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 32, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  emitMediaRequest(fixture, {
    tabId: 32,
    frameId: 0,
    documentId: "document-32",
    url: "https://cdn.example/first.mpd",
    requestHeaders: []
  });
  await clock.advance(8000);
  await result.discoveryDone;

  emitMediaRequest(fixture, {
    tabId: 32,
    frameId: 0,
    documentId: "document-32",
    url: "https://cdn.example/late.m3u8",
    requestHeaders: []
  });
  assert.equal(payloads.length, 2);
  assert.equal(payloads[1].urls[0], "https://cdn.example/first.mpd");
});

test("media context menu sends a clicked media page link with explicit media intent", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      linkUrl: "https://www.youtube.com/watch?v=abc"
    },
    {
      url: "https://www.youtube.com/playlist?list=xyz",
      id: 12,
      cookieStoreId: "firefox-default"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(JSON.parse(JSON.stringify({
    urls: payload.urls,
    referer: payload.referer,
    silent: payload.silent,
    media: payload.media,
    media_phase: payload.media_phase
  })), {
    urls: ["https://www.youtube.com/watch?v=abc"],
    referer: "https://www.youtube.com/playlist?list=xyz",
    silent: false,
    media: true,
    media_phase: "initial"
  });
  assert.match(payload.media_handoff_id, /^m-[a-z0-9_-]{1,128}$/);
  assert.equal(requiredProtocolVersion, 7);
});

test("media intent wins over a torrent-looking page URL", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  });

  const result = await vm.runInContext(
    'fetchMediaForTab({ url: "https://example.com/file.torrent" }, { notifyOnSuccess: false })',
    fixture.context
  );

  assert.equal(result.accepted, true);
  assert.equal(result.ambiguous, false);
  assert.equal(payload.media, true);
  assert.equal(payload.torrent, undefined);
  assert.equal(requiredProtocolVersion, 7);
});

test("reports an ambiguous media handoff so the popup cannot blindly retry", async () => {
  const fixture = createBackgroundContext(async () => {
    throw { serverReached: true, status: 504 };
  });

  const result = await vm.runInContext(
    'fetchMediaForTab({ url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    accepted: false,
    ambiguous: true
  });
});

test("media discovery session fallback is synchronous and exposes settled promises", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const session = vm.runInContext(
    'startMediaDiscoverySession({ fallbackURL: "https://example.com/watch" })',
    fixture.context
  );

  assert.equal(typeof session.then, "undefined");
  assert.equal(session.closed, true);
  assert.deepEqual(JSON.parse(JSON.stringify(await session.promise)), {
    url: "https://example.com/watch",
    referer: "https://example.com/watch",
    headers: []
  });
  await session.donePromise;
});

test("media discovery never sends a manifest update without a bound document identity", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 41, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  vm.runInContext(`mergeMediaDiscoveryCandidate(
    activeMediaDiscoverySessions.get(41),
    createMediaDiscoveryCandidate("https://cdn.example/unbound.m3u8", {
      frameId: 0,
      fallbackReferer: "https://example.com/watch"
    })
  )`, fixture.context);

  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].media_phase, "initial");
});

test("versioned initial media handoff falls back once to legacy media before any request is sent", async () => {
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push({ path, request });
    if (request.requiredProtocolVersion === 7) {
      throw {
        code: "protocol-version",
        serverReached: true,
        status: 426,
        requestMayHaveBeenSent: false
      };
    }
    return { ok: true };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/watch"], "https://example.com/watch", { media: true, mediaHandoffId: "m-legacy", mediaPhase: "initial", notifyOnFailure: false })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, "/download");
  assert.equal(calls[0].request.requiredProtocolVersion, 7);
  assert.equal(calls[0].request.payload.media_handoff_id, "m-legacy");
  assert.equal(calls[1].path, "/download");
  assert.equal(calls[1].request.requiredProtocolVersion, 4);
  assert.equal(calls[1].request.payload.media, true);
  assert.equal(calls[1].request.payload.media_handoff_id, undefined);
  assert.equal(calls[1].request.payload.media_phase, undefined);
  assert.equal(calls[1].request.payload.media_protocol_version, undefined);
});

test("media handoff never retries a versioned request after an ambiguous protocol rejection", async () => {
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push({ path, request });
    throw {
      code: "protocol-version",
      serverReached: true,
      status: 426,
      requestMayHaveBeenSent: true
    };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/watch"], "https://example.com/watch", { media: true, mediaHandoffId: "m-ambiguous", mediaPhase: "initial", notifyOnFailure: false })',
    fixture.context
  );

  assert.equal(accepted, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].request.requiredProtocolVersion, 7);
});

test("legacy media fallback does not attempt a discovered update on an older desktop", async () => {
  const clock = createFakeDiscoveryClock();
  const calls = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push({ path, request });
    if (request.requiredProtocolVersion === 7) {
      throw {
        code: "protocol-version",
        serverReached: true,
        status: 426,
        requestMayHaveBeenSent: false
      };
    }
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 42: "document-42" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 42, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  emitMediaRequest(fixture, {
    tabId: 42,
    frameId: 0,
    documentId: "document-42",
    url: "https://cdn.example/master.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.deepEqual(calls.map(call => [call.path, call.request.requiredProtocolVersion]), [
    ["/download", 7],
    ["/download", 4]
  ]);
});

function createFakeDiscoveryClock() {
  let now = 0;
  const timers = [];
  const setTimeout = (callback, delay) => {
    const timer = { callback, due: now + delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  const clearTimeout = timer => {
    if (timer) {
      timer.cleared = true;
    }
  };
  const advance = async milliseconds => {
    now += milliseconds;
    for (const timer of timers.filter(item => !item.cleared && item.due <= now)) {
      timer.cleared = true;
      timer.callback();
    }
    await new Promise(resolve => setImmediate(resolve));
  };
  return {
    Date: { now: () => now },
    setTimeout,
    clearTimeout,
    advance,
    now: value => { now = value; }
  };
}

function emitMediaRequest(fixture, details) {
  for (const listener of fixture.webRequestListeners) {
    listener(details);
  }
}

test("media discovery recognizes direct manifest URLs and rejects opaque or ordinary resources", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const result = vm.runInContext(`[
    mediaManifestKind("https://cdn.example/master.M3U8?token=one#part"),
    mediaManifestKind("https://cdn.example/live.MPD"),
    mediaManifestKind("https://cdn.example/channel.ism"),
    mediaManifestKind("https://cdn.example/channel.ism/manifest?token=two"),
    mediaManifestKind("https://cdn.example/asset.ism/manifest(format=m3u8-aapl,filter=public)"),
    mediaManifestKind("https://cdn.example/segment.ts"),
    mediaManifestKind("blob:https://example.com/player"),
    mediaManifestKind("data:application/vnd.apple.mpegurl,https://cdn.example/a.m3u8"),
    mediaManifestKind("file:///tmp/local.m3u8"),
    mediaManifestKind("https://user:secret@cdn.example/private.m3u8")
  ]`, fixture.context);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), [
    "m3u8",
    "mpd",
    "ism",
    "ism/manifest",
    "ism/manifest",
    null,
    null,
    null,
    null,
    null
  ]);
  assert.equal(
    vm.runInContext(
      'normalizeMediaManifestURL("https://user:secret@cdn.example/private.m3u8")',
      fixture.context
    ),
    null
  );
  assert.equal(
    vm.runInContext(
      'normalizeMediaManifestURL("https://cdn.example/private.m3u8?sig=short#player")',
      fixture.context
    ),
    "https://cdn.example/private.m3u8?sig=short"
  );
});

test("media discovery combines the content snapshot and requests using deterministic ranking", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      7: { urls: ["https://cdn.example/snapshot.mpd"], documentId: "doc-7" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 7, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  await new Promise(resolve => setImmediate(resolve));

  clock.now(100);
  emitMediaRequest(fixture, {
    tabId: 7,
    frameId: 4,
    documentId: "child-7",
    parentDocumentId: "doc-7",
    url: "https://cdn.example/subframe.m3u8",
    requestHeaders: []
  });
  emitMediaRequest(fixture, {
    tabId: 7,
    frameId: 0,
    documentId: "doc-7",
    url: "https://cdn.example/top.mpd",
    requestHeaders: []
  });
  clock.now(200);
  emitMediaRequest(fixture, {
    tabId: 7,
    frameId: 0,
    documentId: "doc-7",
    url: "https://cdn.example/older.m3u8",
    requestHeaders: []
  });
  clock.now(300);
  emitMediaRequest(fixture, {
    tabId: 7,
    frameId: 0,
    documentId: "doc-7",
    url: "https://cdn.example/latest.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  const result = await handoff;
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.equal(payload.urls[0], "https://cdn.example/latest.m3u8");
  assert.equal(payload.referer, "https://example.com/watch");
  assert.equal(payload.phase, "discovered");
  assert.equal(payload.media_protocol_version, 7);
  assert.equal(fixture.sentMessages[0].message.action, "collectMediaSnapshotV1");
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.sentMessages[0].options)), { frameId: 0 });
});

test("media discovery prefers the embedded player stream over a top-frame teaser", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      18: { urls: [], documentId: "watch-page-document" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 18, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  await new Promise(resolve => setImmediate(resolve));

  clock.now(100);
  emitMediaRequest(fixture, {
    tabId: 18,
    frameId: 0,
    documentId: "watch-page-document",
    url: "https://cdn.example/previews/teaser.m3u8",
    requestHeaders: [{ name: "Referer", value: "https://example.com/watch" }]
  });
  clock.now(100);
  emitMediaRequest(fixture, {
    tabId: 18,
    frameId: 4,
    documentId: "embedded-player-document",
    parentDocumentId: "watch-page-document",
    url: "https://media.example/player/main.mpd",
    requestHeaders: [{ name: "Referer", value: "https://player.example/embed/42" }]
  });

  await clock.advance(8000);
  const result = await handoff;
  await result.discoveryDone;

  assert.equal(payload.urls[0], "https://media.example/player/main.mpd");
  assert.equal(payload.referer, "https://player.example/embed/42");
});

test("media discovery falls back after eight seconds and cleans up late events", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 8, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].urls[0], "https://example.com/watch");
  assert.equal(payloads[0].media_phase, "initial");
  await clock.advance(8000);
  await result.discoveryDone;
  assert.equal(payloads.length, 1);
  assert.equal(vm.runInContext("activeMediaDiscoverySessions.size", fixture.context), 0);

  emitMediaRequest(fixture, {
    tabId: 8,
    frameId: 0,
    url: "https://cdn.example/late.m3u8",
    requestHeaders: []
  });
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].urls[0], "https://example.com/watch");
});

test("media discovery uses the page fallback when document identity is unavailable", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      21: { urls: ["https://cdn.example/unbound.m3u8"] }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 21, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 21,
    frameId: 0,
    url: "https://cdn.example/unbound-request.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  const result = await handoff;

  assert.equal(result.accepted, true);
  assert.equal(payload.urls[0], "https://cdn.example/unbound-request.m3u8");
});

test("media discovery rejects unbound requests once document identity is supported", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 22, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 22,
    frameId: 0,
    documentId: "doc-22",
    url: "https://cdn.example/bound-request.m3u8",
    requestHeaders: []
  });
  emitMediaRequest(fixture, {
    tabId: 22,
    frameId: 0,
    url: "https://cdn.example/unbound-request.m3u8",
    requestHeaders: []
  });

  assert.equal(
    vm.runInContext('activeMediaDiscoverySessions.get(22).candidates.has("https://cdn.example/bound-request.m3u8")', fixture.context),
    true
  );
  assert.equal(
    vm.runInContext('activeMediaDiscoverySessions.get(22).candidates.has("https://cdn.example/unbound-request.m3u8")', fixture.context),
    false
  );

  await clock.advance(8000);
  const result = await handoff;

  assert.equal(result.accepted, true);
  assert.equal(
    vm.runInContext('activeMediaDiscoverySessions.size', fixture.context),
    0
  );
});

test("fetch-media context menu on blob video inside iframe still runs media discovery", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 77: "doc-top-77" },
    mediaSnapshotResponse: (_tabId, message) => message.includePageURL
      ? { pageURL: "https://player.example/embed", documentId: "doc-frame-3", documentToken: "a".repeat(32), urls: [] }
      : { urls: [] }
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      mediaType: "video",
      srcUrl: "blob:https://player.example/1234",
      frameId: 3,
      frameUrl: "https://player.example/embed"
    },
    {
      id: 77,
      url: "https://example.com/watch",
      active: true
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  // The top frame anchors document identity but can contain its own player.
  emitMediaRequest(fixture, {
    tabId: 77,
    frameId: 0,
    documentId: "doc-top-77",
    url: "https://cdn.example/unrelated.m3u8",
    requestHeaders: []
  });
  emitMediaRequest(fixture, {
    tabId: 77,
    frameId: 3,
    documentId: "doc-frame-3",
    parentDocumentId: "doc-top-77",
    url: "https://cdn.example/selected.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(payloads.map(payload => [payload.media_phase || payload.phase, ...payload.urls]), [
    ["initial", "https://player.example/embed"],
    ["discovered", "https://cdn.example/selected.m3u8"]
  ]);
});

test("an iframe media snapshot is used when playback made its requests before the click", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotResponse: () => ({
      pageURL: "https://player.example/embed",
      documentToken: "a".repeat(32),
      urls: ["https://cdn.example/already-loaded.m3u8"]
    }),
    mediaDocumentIdByTab: { 77: "doc-top-77" }
  });

  fixture.listeners.contextMenu({
    menuItemId: "fetch-media-with-firelink",
    mediaType: "video",
    srcUrl: "blob:https://player.example/1234",
    frameId: 3,
    frameUrl: "https://player.example/embed"
  }, { id: 77, url: "https://example.com/watch", active: true });
  await new Promise(resolve => setImmediate(resolve));
  await clock.advance(8000);

  const frameRequest = fixture.sentMessages.find(message => message.options?.frameId === 3);
  assert.equal(frameRequest?.message.includePageURL, true);
  assert.equal(payloads[1]?.phase, "discovered");
  assert.equal(payloads[1]?.urls[0], "https://cdn.example/already-loaded.m3u8");
});

test("a same-URL iframe replacement cannot upgrade the original handoff", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  let frameDocumentToken = "a".repeat(32);
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotResponse: () => ({
      pageURL: "https://player.example/embed",
      documentToken: frameDocumentToken,
      urls: ["https://cdn.example/already-loaded.m3u8"]
    }),
    mediaDocumentIdByTab: { 77: "doc-top-77" }
  });

  fixture.listeners.contextMenu({
    menuItemId: "fetch-media-with-firelink",
    mediaType: "video",
    srcUrl: "blob:https://player.example/1234",
    frameId: 3,
    frameUrl: "https://player.example/embed"
  }, { id: 77, url: "https://example.com/watch", active: true });
  await new Promise(resolve => setImmediate(resolve));
  frameDocumentToken = "b".repeat(32);
  await clock.advance(8000);

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].media_phase, "initial");
});

test("top-frame targetFrameId=0 discovery binds document identity once and upgrades", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  let snapshotRequests = 0;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotResponse: (_tabId, message) => {
      if (message?.nonce && message?.includePageURL === true) {
        snapshotRequests += 1;
      }
      return {
        pageURL: "https://example.com/watch",
        documentToken: "c".repeat(32),
        urls: ["https://cdn.example/top-frame-stream.m3u8"]
      };
    },
    mediaDocumentIdByTab: { 88: "doc-top-88" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 88, url: "https://example.com/watch", active: true }, { targetFrameId: 0, notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  await clock.advance(8000);
  await result.discoveryDone;

  const mediaPayloads = payloads.filter(p => p && Array.isArray(p.urls));
  assert.equal(snapshotRequests, 1);
  assert.equal(mediaPayloads.length, 2);
  assert.equal(mediaPayloads[0].media_phase, "initial");
  assert.equal(mediaPayloads[1].phase, "discovered");
  assert.equal(mediaPayloads[1].urls.length, 1);
  assert.equal(mediaPayloads[1].urls[0], "https://cdn.example/top-frame-stream.m3u8");
});

test("media discovery rejects a same-URL replacement document at handoff", async () => {
  const clock = createFakeDiscoveryClock();
  let snapshotCalls = 0;
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotResponse: () => ({
      urls: [],
      documentId: snapshotCalls++ === 0 ? "old-document" : "new-document"
    }),
    mediaDocumentIdByTab: { 22: "new-document" }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 22, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 22,
    frameId: 0,
    documentId: "old-document",
    url: "https://cdn.example/old-document.m3u8",
    requestHeaders: []
  });

  const result = await handoff;
  await clock.advance(8000);
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].media_phase, "initial");
});

test("media discovery does not fetch or hand off encryption key and license URLs", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 19, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 19,
    frameId: 0,
    url: "https://cdn.example/license",
    requestHeaders: [{ name: "Authorization", value: "Bearer secret" }]
  });
  emitMediaRequest(fixture, {
    tabId: 19,
    frameId: 0,
    url: "https://cdn.example/content.key",
    requestHeaders: [{ name: "Cookie", value: "session=secret" }]
  });

  await clock.advance(8000);
  const result = await handoff;

  assert.equal(result.accepted, true);
  assert.equal(payload.urls[0], "https://example.com/watch");
  assert.equal(payload.headers, undefined);
  assert.equal(payload.media, true);
});

test("media discovery invalidates old-document candidates when the tab navigates", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 12, url: "https://example.com/old" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  emitMediaRequest(fixture, {
    tabId: 12,
    frameId: 0,
    documentId: "old-document",
    url: "https://cdn.example/old-document.m3u8",
    requestHeaders: []
  });

  fixture.listeners.tabUpdated(12, {
    status: "loading",
    url: "https://example.com/new"
  });

  assert.equal(result.accepted, true);
  await result.discoveryDone;
  assert.equal(payloads.length, 1);
  assert.equal(vm.runInContext("activeMediaDiscoverySessions.size", fixture.context), 0);
  assert.equal(fixture.webRequestListeners.length, 0);

  emitMediaRequest(fixture, {
    tabId: 12,
    frameId: 0,
    documentId: "new-document",
    url: "https://cdn.example/new-document.m3u8",
    requestHeaders: []
  });
  assert.equal(payloads.length, 1);
});

test("media discovery rejects a new top-frame document before navigation events arrive", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 15, windowId: 3, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const result = await handoff;
  emitMediaRequest(fixture, {
    tabId: 15,
    windowId: 3,
    frameId: 0,
    documentId: "old-document",
    url: "https://cdn.example/old.m3u8",
    requestHeaders: []
  });
  emitMediaRequest(fixture, {
    tabId: 15,
    windowId: 3,
    frameId: 0,
    documentId: "new-document",
    url: "https://cdn.example/new.m3u8",
    requestHeaders: []
  });

  await result.discoveryDone;
  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.equal(vm.runInContext("activeMediaDiscoverySessions.size", fixture.context), 0);
  assert.equal(fixture.webRequestListeners.length, 0);
});

test("media discovery does not reuse a pending session for a changed page URL", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const first = vm.runInContext(
    'fetchMediaForTab({ id: 22, windowId: 7, url: "https://example.com/old" }, { notifyOnFailure: false })',
    fixture.context
  );
  const second = vm.runInContext(
    'fetchMediaForTab({ id: 22, windowId: 7, url: "https://example.com/new" }, { notifyOnFailure: false })',
    fixture.context
  );

  const results = await Promise.all([first, second]);
  await clock.advance(8000);
  await Promise.all(results.map(result => result.discoveryDone));

  assert.deepEqual(JSON.parse(JSON.stringify(results)), [
    { accepted: true, ambiguous: false },
    { accepted: true, ambiguous: false }
  ]);
  assert.deepEqual(payloads.map(payload => payload.urls[0]), [
    "https://example.com/old",
    "https://example.com/new"
  ]);
});

test("media discovery cancels when another tab is activated in the same window", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 17, windowId: 4, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  fixture.listeners.tabActivated({ tabId: 18, windowId: 4 });

  const result = await handoff;
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.equal(fixture.webRequestListeners.length, 0);
});

test("media discovery cancels when focus moves to another window", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 19, windowId: 4, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  fixture.listeners.tabActivated({ tabId: 20, windowId: 5 });

  const result = await handoff;
  await result.discoveryDone;

  assert.equal(result.accepted, true);
  assert.equal(payloads.length, 1);
  assert.equal(fixture.webRequestListeners.length, 0);
});

test("media handoff revalidates the initiating tab URL after discovery", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    provideTabsGet: true,
    tabsById: {
      16: {
        id: 16,
        windowId: 5,
        url: "https://example.com/new"
      }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 16, windowId: 5, url: "https://example.com/old" }, { notifyOnFailure: false })',
    fixture.context
  );
  await clock.advance(8000);
  const result = await handoff;

  assert.equal(result.accepted, false);
  assert.equal(payload, null);
});

test("media handoff rejects a tab that is no longer active", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    provideTabsGet: true,
    tabsById: {
      23: {
        id: 23,
        windowId: 6,
        url: "https://example.com/watch",
        active: false
      }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 23, windowId: 6, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  await clock.advance(8000);
  const result = await handoff;

  assert.equal(result.accepted, false);
  assert.equal(payload, null);
});

test("concurrent media actions for one tab share one complete handoff", async () => {
  const clock = createFakeDiscoveryClock();
  let handoffCount = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCount += 1;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const first = vm.runInContext(
    'fetchMediaForTab({ id: 13, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const second = vm.runInContext(
    'fetchMediaForTab({ id: 13, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );

  await clock.advance(8000);
  const results = await Promise.all([first, second]);

  assert.equal(handoffCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(results)), [
    { accepted: true, ambiguous: false },
    { accepted: true, ambiguous: false }
  ]);
  assert.equal(vm.runInContext("activeMediaFetchHandoffs.size", fixture.context), 0);
});

test("concurrent media pipeline calls do not replace the session keepalive or initial handoff", async () => {
  const clock = createFakeDiscoveryClock();
  let handoffCount = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCount += 1;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const first = vm.runInContext(
    'fetchMediaForTabInternal({ id: 13, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const second = vm.runInContext(
    'fetchMediaForTabInternal({ id: 13, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  const results = await Promise.all([first, second]);

  assert.equal(handoffCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(results)), [
    { accepted: true, ambiguous: false },
    { accepted: true, ambiguous: false }
  ]);
  assert.equal(fixture.mediaDiscoveryPorts.length, 2);
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, false);
  assert.equal(fixture.mediaDiscoveryPorts[1].disconnected, true);

  await clock.advance(8000);
  await Promise.all(results.map(result => result.discoveryDone));
  assert.equal(fixture.mediaDiscoveryPorts[0].disconnected, true);
});

test("media discovery ignores requests from other tabs and bounds candidates", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      9: { urls: [], documentId: "doc-9" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 9, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  for (let index = 0; index < 100; index += 1) {
    clock.now(index + 1);
    emitMediaRequest(fixture, {
      tabId: index === 0 ? 99 : 9,
      frameId: 0,
      documentId: index === 0 ? "other-doc" : "doc-9",
      url: `https://cdn.example/segment-${index}.mpd`,
      requestHeaders: []
    });
  }

  assert.equal(
    vm.runInContext("activeMediaDiscoverySessions.get(9).candidates.size", fixture.context),
    64
  );
  await clock.advance(8000);
  const result = await handoff;
  await result.discoveryDone;

  assert.match(payload.urls[0], /segment-99\.mpd$/);
});

test("media discovery bounds accepted frame identities", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      13: { urls: [], documentId: "top-document" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 13, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  for (let index = 0; index < 100; index += 1) {
    emitMediaRequest(fixture, {
      tabId: 13,
      frameId: index + 1,
      documentId: `child-${index}`,
      parentDocumentId: "top-document",
      url: `https://cdn.example/frame-${index}.mpd`,
      requestHeaders: []
    });
  }

  assert.equal(
    vm.runInContext("activeMediaDiscoverySessions.get(13).documentIds.size", fixture.context),
    64
  );
  await clock.advance(8000);
  const result = await handoff;
  await result.discoveryDone;
  assert.equal(payload.phase, "discovered");
  assert.equal(payload.media_protocol_version, 7);
});

test("media discovery keeps the latest observation context attached to a duplicate URL", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      14: { urls: [], documentId: "top-document" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 14, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 14,
    frameId: 0,
    documentId: "top-document",
    url: "https://cdn.example/shared.m3u8",
    requestHeaders: [{ name: "Origin", value: "https://top.example" }]
  });
  clock.now(500);
  emitMediaRequest(fixture, {
    tabId: 14,
    frameId: 2,
    documentId: "child-document",
    parentDocumentId: "top-document",
    url: "https://cdn.example/shared.m3u8",
    requestHeaders: [{ name: "Origin", value: "https://child.example" }]
  });

  await clock.advance(8000);
  await handoff;
  assert.equal(payload.headers, "Origin: https://child.example");
});

test("media discovery forwards only safe bounded headers and uses a validated referer", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      10: { urls: [], documentId: "doc-10" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 10, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 10,
    frameId: 0,
    documentId: "doc-10",
    url: "https://cdn.example/master.m3u8",
    requestHeaders: [
      { name: "Cookie", value: "session=secret" },
      { name: "Cookie2", value: "session=secret" },
      { name: "Authorization", value: "Bearer secret" },
      { name: "Proxy-Authorization", value: "Bearer secret" },
      { name: "Set-Cookie", value: "session=secret" },
      { name: "Referer", value: "https://example.com/player?token=secret#fragment" },
      { name: "Accept", value: "application/vnd.apple.mpegurl" },
      { name: "Origin", value: "https://example.com" },
      { name: "User-Agent", value: "Browser Test" },
      { name: "X-Playback-Token", value: "secret" },
      { name: "Range", value: "bytes=0-" },
      { name: "Host", value: "cdn.example" },
      { name: "Connection", value: "keep-alive" },
      { name: "Accept-Language", value: "en-US" },
      { name: "X-Too-Many", value: "discarded" }
    ]
  });

  await clock.advance(8000);
  await handoff;

  assert.equal(payload.referer, "https://example.com/player?token=secret");
  assert.equal(payload.headers, [
    "Accept: application/vnd.apple.mpegurl",
    "Accept-Language: en-US",
    "Origin: https://example.com",
    "User-Agent: Browser Test"
  ].join("\n"));
  assert.doesNotMatch(payload.headers, /Cookie|Authorization|Playback-Token|Range|Host|secret/i);
  assert.equal(fixture.webRequestRegistrationHistory[0].filter.urls.join(","), "http://*/*,https://*/*");
  assert.equal(fixture.webRequestRegistrationHistory[0].filter.tabId, 10);
  assert.deepEqual(
    JSON.parse(JSON.stringify(fixture.webRequestRegistrationHistory[0].extraInfoSpec)),
    ["requestHeaders", "extraHeaders"]
  );
  assert.equal(fixture.webRequestRegistrations.length, 0);
});

test("media handoffs never resolve or send browser cookies", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    cookiesByUrl: {
      "https://cdn.example/master.m3u8": [
        { name: "session", value: "secret", domain: "cdn.example", path: "/" }
      ]
    }
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://cdn.example/master.m3u8"], "https://example.com/watch", { media: true, forwardCookies: true, cookieStoreId: "firefox-default", notifyOnFailure: false })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.equal(payload.cookies, undefined);
  assert.equal(payload.cookie_scopes, undefined);
  assert.deepEqual(fixture.cookieQueries, []);
});

test("media discovery falls back to the portable request-header observer", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    webRequestAddThrowsOnce: true
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 20, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  await clock.advance(8000);
  await handoff;

  assert.equal(payload.urls[0], "https://example.com/watch");
  assert.deepEqual(
    JSON.parse(JSON.stringify(fixture.webRequestRegistrationHistory[0].extraInfoSpec)),
    ["requestHeaders"]
  );
});

test("media discovery falls back to the canonical page for an invalid observed referer", async () => {
  const clock = createFakeDiscoveryClock();
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotByTab: {
      11: { urls: [], documentId: "doc-11" }
    }
  });

  const handoff = vm.runInContext(
    'fetchMediaForTab({ id: 11, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  emitMediaRequest(fixture, {
    tabId: 11,
    frameId: 0,
    documentId: "doc-11",
    url: "https://cdn.example/master.m3u8",
    requestHeaders: [{ name: "Referer", value: "javascript:alert(1)" }]
  });

  await clock.advance(8000);
  await handoff;

  assert.equal(payload.referer, "https://example.com/watch");
});

test("persists a filename update after a worker restart without an in-memory waiter", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "56": {
        id: 56,
        url: "https://example.com/download?id=opaque",
        referrer: "https://example.com/page",
        filename: "identifier",
        phase: "uncertain"
      }
    },
    downloadsById: {
      56: {
        id: 56,
        url: "https://example.com/download?id=opaque",
        state: "paused",
        paused: true,
        filename: "/tmp/identifier"
      }
    }
  });

  fixture.listeners.downloadChanged({
    id: 56,
    filename: { current: "/Users/test/Downloads/restarted.torrent" }
  });
  await new Promise(resolve => setImmediate(resolve));

  const saved = fixture.storageWrites
    .map(write => write.pendingAutomaticCaptures?.["56"])
    .find(record => record?.filename === "restarted.torrent");
  assert.ok(saved);
});

test("worker restart refreshes a weak filename before retrying a paused capture", async () => {
  let payload = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    pendingCaptures: {
      "57": {
        id: 57,
        url: "https://example.com/download?id=opaque",
        referrer: "https://example.com/page",
        filename: "identifier",
        phase: "paused"
      }
    },
    downloadsById: {
      57: {
        id: 57,
        url: "https://example.com/download?id=opaque",
        state: "in_progress",
        paused: true,
        filename: "/tmp/identifier"
      }
    }
  });

  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({
    id: 57,
    filename: { current: "/Users/test/Downloads/restarted.torrent" }
  });
  for (let attempt = 0; attempt < 20 && !payload; attempt += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }

  assert.equal(payload?.filename, "restarted.torrent");
  assert.equal(payload?.torrent, true);
});

test("keeps a paused recovery record when the browser reports in-progress state", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    pendingCaptures: {
      "58": {
        id: 58,
        url: "https://example.com/download?id=paused",
        referrer: "https://example.com/page",
        filename: "file.zip",
        phase: "uncertain"
      }
    },
    downloadsById: {
      58: {
        id: 58,
        url: "https://example.com/download?id=paused",
        state: "in_progress",
        paused: true,
        filename: "/tmp/file.zip"
      }
    }
  });

  fixture.listeners.downloadChanged({
    id: 58,
    state: { current: "in_progress" },
    paused: { current: true }
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(fixture.getPendingCaptures()["58"]?.phase, "uncertain");
});

test("media context menu ignores non-HTTP linkUrl and still runs page media discovery", async () => {
  const clock = createFakeDiscoveryClock();
  const calls = [];
  const payloads = [];
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 31: "document-31" }
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      linkUrl: "javascript:void(0)"
    },
    {
      id: 31,
      windowId: 2,
      url: "https://example.com/watch"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(calls, ["/download"]);
  assert.equal(payloads[0].urls[0], "https://example.com/watch");
  assert.equal(payloads[0].media, true);
  assert.equal(payloads[0].media_phase, "initial");

  emitMediaRequest(fixture, {
    tabId: 31,
    windowId: 2,
    frameId: 0,
    documentId: "document-31",
    url: "https://cdn.example/stream.m3u8"
  });

  await clock.advance(8000);
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(calls, ["/download", "/media-discovery"]);
  assert.equal(payloads[1].urls[0], "https://cdn.example/stream.m3u8");
  assert.equal(payloads[1].phase, "discovered");
});

test("cold-start media fetch does not cancel discovery when firelink://launch tab activates", async () => {
  const clock = createFakeDiscoveryClock();
  const calls = [];
  const payloads = [];
  let initialDownload = true;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push(path);
    if (path === "/download" && initialDownload) {
      initialDownload = false;
      throw { serverReached: false, requestMayHaveBeenSent: false };
    }
    if (path !== "/ping") {
      payloads.push(request.payload);
    }
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    activateCreatedTabBeforeCallback: true,
    mediaDocumentIdByTab: { 32: "document-32" }
  });

  const handoffPromise = vm.runInContext(
    'fetchMediaForTab({ id: 32, windowId: 2, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.createdTabs.length, 1);
  assert.equal(fixture.createdTabs[0].url, "firelink://launch");

  // The launch session yields once to let concurrent handoffs join before it
  // closes its tab and resolves the accepted handoff.
  await clock.advance(0);
  const result = await handoffPromise;
  assert.equal(result.accepted, true);

  emitMediaRequest(fixture, {
    tabId: 32,
    windowId: 2,
    frameId: 0,
    documentId: "document-32",
    url: "https://cdn.example/cold-start.m3u8"
  });

  await clock.advance(8000);
  await result.discoveryDone;

  assert.deepEqual(calls, ["/download", "/ping", "/download", "/media-discovery"]);
  assert.equal(payloads[1].urls[0], "https://cdn.example/cold-start.m3u8");
  assert.equal(payloads[1].phase, "discovered");
});

test("launch-tab creation only replays real activations against discovery sessions present at the time", async () => {
  const clock = createFakeDiscoveryClock();
  let finishCreatingTab;
  const tabCreationGate = new Promise(resolve => { finishCreatingTab = resolve; });
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    tabCreationGate,
    activateCreatedTabBeforeCallback: true
  });
  const previous = vm.runInContext(
    'startMediaDiscoverySession({ tabId: 32, fallbackURL: "https://example.com/previous" })',
    fixture.context
  );
  const launch = vm.runInContext('createLaunchTab()', fixture.context);
  fixture.listeners.tabActivated({ tabId: 33 });
  const current = vm.runInContext(
    'startMediaDiscoverySession({ tabId: 34, fallbackURL: "https://example.com/current" })',
    fixture.context
  );
  finishCreatingTab();

  assert.equal(await launch, 1);
  assert.equal(previous.invalidated, true);
  assert.equal(current.invalidated, false);
  await clock.advance(8000);
});

test("startup 503 media handoff falls back once to legacy media when desktop reports protocol 4", async () => {
  const calls = [];
  let firstAttempt = true;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    calls.push([path, request?.requiredProtocolVersion, request?.payload]);
    if (firstAttempt) {
      firstAttempt = false;
      throw { serverReached: true, status: 503, requestMayHaveBeenSent: false };
    }
    if (path === "/download" && request?.requiredProtocolVersion === 7) {
      throw {
        code: "protocol-version",
        serverReached: true,
        status: 426,
        requestMayHaveBeenSent: false
      };
    }
    return { ok: true };
  });

  const accepted = await vm.runInContext(
    'sendToFirelink(["https://example.com/watch"], "https://example.com/watch", { media: true, mediaHandoffId: "m-503-legacy", mediaPhase: "initial", notifyOnFailure: false })',
    fixture.context
  );

  assert.equal(accepted, true);
  assert.deepEqual(calls.map(([path, version]) => [path, version]), [
    ["/download", 7],
    ["/download", 7],
    ["/download", 4]
  ]);
  assert.equal(calls[2][2].media, true);
  assert.equal(calls[2][2].media_handoff_id, undefined);
});

test("download-with-firelink context menu sends magnet link to Add window without cookies", async () => {
  let payload = null;
  let requiredProtocolVersion = null;
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    requiredProtocolVersion = request.requiredProtocolVersion;
    return { ok: true };
  }, {
    cookiesByUrl: {
      "https://example.com/torrents": [{ name: "session", value: "secret" }]
    }
  });

  const magnetURL = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Example";
  fixture.listeners.contextMenu(
    {
      menuItemId: "download-with-firelink",
      linkUrl: magnetURL
    },
    {
      url: "https://example.com/torrents",
      cookieStoreId: "firefox-default"
    }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(requiredProtocolVersion, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    urls: [magnetURL],
    silent: false,
    media: false,
    torrent: true
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cookieQueries)), []);
});

test("historical completed torrent replayed on startup does not open launch tab", async () => {
  let handoffCalls = 0;
  const oldTime = new Date(Date.now() - 60_000).toISOString();
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    throw { code: "unreachable", serverReached: false, requestMayHaveBeenSent: false };
  }, {
    downloadsById: {
      701: {
        id: 701,
        url: "https://example.com/old-release.torrent",
        state: "complete",
        paused: false,
        filename: "C:\\Users\\test\\Downloads\\old-release.torrent",
        startTime: oldTime,
        endTime: oldTime
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 701,
    url: "https://example.com/old-release.torrent",
    referrer: "https://example.com/downloads",
    state: "complete",
    paused: false,
    filename: "C:\\Users\\test\\Downloads\\old-release.torrent",
    startTime: oldTime,
    endTime: oldTime
  });

  assert.equal(handoffCalls, 0);
  assert.equal(fixture.createdTabs.length, 0);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["701"], undefined);
});

test("historical paused download replayed on startup does not open launch tab or pause", async () => {
  let handoffCalls = 0;
  const oldTime = new Date(Date.now() - 60_000).toISOString();
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    throw { code: "unreachable", serverReached: false, requestMayHaveBeenSent: false };
  }, {
    downloadsById: {
      702: {
        id: 702,
        url: "https://example.com/old-archive.zip",
        state: "in_progress",
        paused: true,
        filename: "C:\\Users\\test\\Downloads\\old-archive.zip",
        startTime: oldTime
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 702,
    url: "https://example.com/old-archive.zip",
    referrer: "https://example.com/downloads",
    state: "in_progress",
    paused: true,
    filename: "C:\\Users\\test\\Downloads\\old-archive.zip",
    startTime: oldTime
  });

  assert.equal(handoffCalls, 0);
  assert.equal(fixture.createdTabs.length, 0);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["702"], undefined);
});

test("already-interrupted non-paused download onCreated is ignored immediately", async () => {
  let handoffCalls = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 703,
    url: "https://example.com/cancelled.zip",
    referrer: "https://example.com/downloads",
    state: "interrupted",
    paused: false,
    filename: "C:\\Users\\test\\Downloads\\cancelled.zip"
  });

  assert.equal(handoffCalls, 0);
  assert.equal(fixture.createdTabs.length, 0);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["703"], undefined);
});

test("freshly completed torrent within startup window is still handed off", async () => {
  let payload = null;
  const recentTime = new Date(Date.now() - 1000).toISOString();
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payload = request.payload;
    return { ok: true };
  }, {
    downloadsById: {
      704: {
        id: 704,
        url: "https://example.com/fresh-release.torrent",
        state: "complete",
        paused: false,
        filename: "C:\\Users\\test\\Downloads\\fresh-release.torrent",
        startTime: recentTime,
        endTime: recentTime
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 704,
    url: "https://example.com/fresh-release.torrent",
    referrer: "https://example.com/downloads",
    state: "complete",
    paused: false,
    filename: "C:\\Users\\test\\Downloads\\fresh-release.torrent",
    startTime: recentTime,
    endTime: recentTime
  });

  assert.equal(payload?.torrent, true);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["704"], undefined);
});

test("future-skewed completed torrent replayed on startup does not open launch tab", async () => {
  let handoffCalls = 0;
  const futureTime = new Date(Date.now() + 60_000).toISOString();
  const fixture = createBackgroundContext(async () => {
    handoffCalls += 1;
    throw { code: "unreachable", serverReached: false, requestMayHaveBeenSent: false };
  }, {
    downloadsById: {
      705: {
        id: 705,
        url: "https://example.com/skewed-release.torrent",
        state: "complete",
        paused: false,
        filename: "C:\\Users\\test\\Downloads\\skewed-release.torrent",
        startTime: futureTime,
        endTime: futureTime
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 705,
    url: "https://example.com/skewed-release.torrent",
    referrer: "https://example.com/downloads",
    state: "complete",
    paused: false,
    filename: "C:\\Users\\test\\Downloads\\skewed-release.torrent",
    startTime: futureTime,
    endTime: futureTime
  });

  assert.equal(handoffCalls, 0);
  assert.equal(fixture.createdTabs.length, 0);
  assert.deepEqual(fixture.downloadActions, []);
  assert.equal(fixture.getPendingCaptures()["705"], undefined);
});

test("normalizeURL rejects malformed, non-empty-path, conflicting, and v2-only magnets while accepting valid v1 and hybrid magnets", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  assert.equal(vm.runInContext('normalizeURL("magnet:")', fixture.context), null);
  assert.equal(vm.runInContext('normalizeURL("magnet:?dn=test")', fixture.context), null);
  assert.equal(vm.runInContext('normalizeURL("sftp://")', fixture.context), null);
  assert.equal(vm.runInContext('normalizeURL("sftp:foo")', fixture.context), null);
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567")', fixture.context),
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
  );
  // Hybrid v1 + v2 magnets are accepted.
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&xt=urn:btmh:1220" + "a".repeat(64))', fixture.context),
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&xt=urn:btmh:1220" + "a".repeat(64)
  );
  // BitTorrent v2-only (no v1 btih), conflicting btih, and non-empty path magnets are rejected.
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btmh:1220" + "a".repeat(64))', fixture.context),
    null
  );
  assert.equal(
    vm.runInContext('normalizeURL("magnet:foo?xt=urn:btih:0123456789abcdef0123456789abcdef01234567")', fixture.context),
    null
  );
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&xt=urn:btih:fedcba9876543210fedcba9876543210fedcba98")', fixture.context),
    null
  );
});

test("re-clicking Fetch media after initial handoff settles starts a new handoff", async () => {
  const clock = createFakeDiscoveryClock();
  let handoffCount = 0;
  const fixture = createBackgroundContext(async () => {
    handoffCount += 1;
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  });

  const first = await vm.runInContext(
    'fetchMediaForTab({ id: 91, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  assert.equal(first.accepted, true);
  assert.equal(handoffCount, 1);

  const second = await vm.runInContext(
    'fetchMediaForTab({ id: 91, url: "https://example.com/watch" }, { notifyOnFailure: false })',
    fixture.context
  );
  assert.equal(second.accepted, true);
  assert.equal(handoffCount, 2);

  await clock.advance(8000);
  await second.discoveryDone;
});

test("download-with-firelink notifies on unsupported schemes and prefers frameUrl as referer", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    { menuItemId: "download-with-firelink", linkUrl: "javascript:void(0)" },
    { id: 1, url: "https://example.com/page" }
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(payloads.length, 0);
  assert.equal(fixture.createdNotifications.length, 1);

  fixture.listeners.contextMenu(
    {
      menuItemId: "download-with-firelink",
      linkUrl: "https://cdn.example/file.zip",
      frameUrl: "https://player.example/embed",
      pageUrl: "https://example.com/page"
    },
    { id: 1, url: "https://example.com/page" }
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].referer, "https://player.example/embed");
});

test("extractURLsFromText preserves balanced trailing parentheses and brackets", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const text = [
    "(https://example.com/archive(1))",
    "https://en.wikipedia.org/wiki/File_(computing).",
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Release_[1080p]"
  ].join(" ");
  const urls = fixture.context.extractURLsFromText(text);
  assert.deepEqual(Array.from(urls), [
    "https://example.com/archive(1)",
    "https://en.wikipedia.org/wiki/File_(computing)",
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Release_[1080p]"
  ]);
});

test("resolveCookieStoreId matches Chromium incognito cookie store by tabId", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.cookies.getAllCookieStores = callback => {
    const stores = [
      { id: "0", tabIds: [1, 2] },
      { id: "1", tabIds: [42] }
    ];
    if (typeof callback === "function") {
      callback(stores);
      return;
    }
    return Promise.resolve(stores);
  };
  const storeId = await fixture.context.resolveCookieStoreId({ incognito: true, tabId: 42 });
  assert.equal(storeId, "1");
});

test("media discovery demotes subtitle playlists below master playlists and ignores hash updates", async () => {
  const clock = createFakeDiscoveryClock();
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    mediaSnapshotResponse: () => ({
      urls: [
        "https://cdn.example/master.m3u8",
        "https://cdn.example/variant_720p.m3u8",
        "https://cdn.example/subtitles_en.m3u8"
      ]
    }),
    mediaDocumentIdByTab: { 91: "doc-91" }
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      mediaType: "video",
      srcUrl: "blob:https://example.com/player"
    },
    { id: 91, url: "https://example.com/watch", active: true }
  );
  await new Promise(resolve => setImmediate(resolve));

  // Hash-only URL update must not cancel the active media discovery session.
  fixture.listeners.tabUpdated(91, { url: "https://example.com/watch#t=30" });
  emitMediaRequest(fixture, {
    tabId: 91,
    frameId: 0,
    documentId: "doc-91",
    url: "https://cdn.example/subtitles_en.m3u8",
    requestHeaders: []
  });

  await clock.advance(8000);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payloads[1]?.urls?.[0], "https://cdn.example/master.m3u8");
});

test("media context menu falls back to enclosing linkUrl when video srcUrl is blob:", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      mediaType: "video",
      srcUrl: "blob:https://youtube.com/preview-123",
      linkUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    },
    { id: 12, url: "https://www.youtube.com/", active: true }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].urls[0], "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(payloads[0].referer, "https://www.youtube.com/");
});

test("media context menu on embedded iframe uses parent page as Referer", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  });

  fixture.listeners.contextMenu(
    {
      menuItemId: "fetch-media-with-firelink",
      mediaType: "video",
      srcUrl: "blob:https://player.vimeo.com/1234",
      frameId: 5,
      frameUrl: "https://player.vimeo.com/video/1234"
    },
    { id: 19, url: "https://courses.example.com/lesson-1", active: true }
  );
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].urls[0], "https://player.vimeo.com/video/1234");
  assert.equal(payloads[0].referer, "https://courses.example.com/lesson-1");
});

test("nested discovery drains children after a late non-media parent without retaining secrets", async () => {
  const clock = createFakeDiscoveryClock();
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    mediaDocumentIdByTab: { 91: "top" }
  });
  const session = fixture.context.startMediaDiscoverySession({
    tabId: 91, fallbackURL: "https://example.com/watch", canonicalURL: "https://example.com/watch"
  });
  await new Promise(resolve => setImmediate(resolve));
  emitMediaRequest(fixture, {
    tabId: 91, frameId: 3, documentId: "child", parentDocumentId: "middle",
    url: "https://cdn.example/live.m3u8", requestHeaders: [{ name: "Cookie", value: "secret" }]
  });
  assert.doesNotMatch(JSON.stringify(session.pendingDocumentRequests), /secret/);
  emitMediaRequest(fixture, {
    tabId: 91, frameId: 2, documentId: "middle", parentDocumentId: "top",
    url: "https://player.example/script.js"
  });
  assert.equal(session.candidates.has("https://cdn.example/live.m3u8"), true);
  await clock.advance(8000);
});

test("media links on local pages still require the original active tab", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  });
  const tab = { id: 91, url: "file:///tmp/one.html", active: true };
  fixture.context.chrome.tabs.get = (_id, done) => done({ ...tab, url: "file:///tmp/two.html" });
  const options = { srcUrl: "https://example.com/movie.mp4", preferSrcUrl: true };
  await fixture.context.fetchMediaForTab(tab, options);
  assert.equal(payloads.length, 0);
  fixture.context.chrome.tabs.get = (_id, done) => done(tab);
  await fixture.context.fetchMediaForTab(tab, options);
  assert.equal(payloads.length, 1);
});

test("a missing private tab cannot fall back to a different cookie store", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.cookies.getAllCookieStores = done => done([{ id: "private", incognito: true, tabIds: [12] }]);
  assert.equal(await fixture.context.resolveCookieStoreId({ incognito: true, tabId: 99 }), null);
});

test("script-only snapshots revalidate the top document across same-URL reloads", async () => {
  for (const [initialId, currentId, expectedCount] of [["doc", "doc", 2], ["doc", "new", 1], [undefined, undefined, 2]]) {
    const clock = createFakeDiscoveryClock();
    const payloads = [];
    const fixture = createBackgroundContext(async (_path, _token, request) => {
      payloads.push(request.payload);
      return { ok: true };
    }, { Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
    const url = "https://example.com/watch";
    delete fixture.context.chrome.webRequest;
    fixture.context.chrome.tabs.sendMessage = (...args) => args.at(-1)(undefined);
    fixture.context.chrome.scripting.executeScript = (options, done) => done(options.target.allFrames
      ? [{ frameId: 0, documentId: initialId, result: { frameURL: url, urls: ["https://cdn.example/movie.mpd"] } }]
      : [{ frameId: 0, documentId: currentId, result: url }]);
    const result = await fixture.context.fetchMediaForTab({ id: 12, url, active: true });
    await clock.advance(8000);
    await result.discoveryDone;
    assert.equal(payloads.length, expectedCount);
  }
});

test("selective capture rules skip non-matching downloads without pausing when metadata is known", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    settings: {
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["dmg"],
        domains: ["blender.org"]
      }
    }
  });

  await fixture.listeners.downloadCreated({
    id: 501,
    url: "https://example.com/notes.txt",
    finalUrl: "https://example.com/notes.txt",
    referrer: "https://example.com/",
    filename: "notes.txt",
    totalBytes: 4096,
    state: "in_progress"
  });

  assert.equal(payloads.length, 0);
  assert.deepEqual(fixture.downloadActions, []);
});

test("selective capture rules settle filename and totalBytes, capturing matches and resuming non-matches", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    settings: {
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["dmg"],
        domains: ["blender.org"]
      }
    }
  });

  // Case 1: Late Content-Disposition filename resolves to .txt and small size -> resume in browser
  const nonMatchPromise = fixture.listeners.downloadCreated({
    id: 502,
    url: "https://cdn.example/download?id=1",
    referrer: "https://example.com/",
    filename: "",
    totalBytes: -1,
    state: "in_progress"
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({
    id: 502,
    filename: { current: "/tmp/readme.txt" },
    finalUrl: { current: "https://cdn.example/readme.txt" },
    totalBytes: { current: 2048 }
  });
  await nonMatchPromise;

  assert.equal(payloads.length, 0);
  assert.ok(fixture.downloadActions.some(([action, id]) => action === "pause" && id === 502));
  assert.ok(fixture.downloadActions.some(([action, id]) => action === "resume" && id === 502));

  // Case 2: Late Content-Disposition filename resolves to .dmg -> captured by Firelink
  const matchExtPromise = fixture.listeners.downloadCreated({
    id: 503,
    url: "https://cdn.example/download?id=2",
    referrer: "https://example.com/",
    filename: "",
    totalBytes: 20 * 1024 * 1024,
    state: "in_progress"
  });
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.downloadChanged({
    id: 503,
    filename: { current: "/tmp/Firelink.dmg" }
  });
  await matchExtPromise;

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].filename, "Firelink.dmg");

  // Case 3: Referrer matches blender.org even when file is served from a mirror CDN
  await fixture.listeners.downloadCreated({
    id: 504,
    url: "https://mirrors.ocf.berkeley.edu/blender/blender.zip",
    finalUrl: "https://mirrors.ocf.berkeley.edu/blender/blender.zip",
    referrer: "https://www.blender.org/download/",
    filename: "blender.zip",
    totalBytes: 10 * 1024 * 1024,
    state: "in_progress"
  });
  assert.equal(payloads.length, 2);

  // Case 4: Large file >= 500 MB arrives via totalBytes
  await fixture.listeners.downloadCreated({
    id: 505,
    url: "https://mirror.example/big.iso",
    finalUrl: "https://mirror.example/big.iso",
    referrer: "https://mirror.example/",
    filename: "big.iso",
    totalBytes: 600 * 1024 * 1024,
    state: "in_progress"
  });
  assert.equal(payloads.length, 3);
});

test("disable-on-site overrides matching capture rules while manual context menu bypasses rules", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    settings: {
      siteToggles: { "www.blender.org": true },
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["dmg"],
        domains: ["blender.org"]
      }
    }
  });

  // Disabled site must NOT capture even though domain, extension, and size all match
  await fixture.listeners.downloadCreated({
    id: 506,
    url: "https://download.blender.org/blender.dmg",
    finalUrl: "https://download.blender.org/blender.dmg",
    referrer: "https://www.blender.org/download/",
    filename: "blender.dmg",
    totalBytes: 700 * 1024 * 1024,
    state: "in_progress"
  });
  assert.equal(payloads.length, 0);
  assert.deepEqual(fixture.downloadActions, []);

  // Manual context menu bypasses rules even for small unmatched file
  fixture.listeners.contextMenu({
    menuItemId: "download-with-firelink",
    linkUrl: "https://example.com/small.txt",
    pageUrl: "https://example.com/"
  }, { id: 7, url: "https://example.com/" });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(payloads.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(payloads[0].urls)), ["https://example.com/small.txt"]);
});

test("unknown file size stays in browser under size-only rule and torrent/magnet clicks follow rules", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    settings: {
      captureRules: {
        mode: "rules",
        minFileSizeEnabled: true,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: [],
        domains: ["blender.org"]
      }
    }
  });

  // Unknown totalBytes (-1) with usable filename does not match size-only rule -> resumed in browser
  await fixture.listeners.downloadCreated({
    id: 507,
    url: "https://example.com/chunked.bin",
    finalUrl: "https://example.com/chunked.bin",
    referrer: "https://example.com/",
    filename: "chunked.bin",
    totalBytes: -1,
    fileSize: -1,
    state: "in_progress"
  });
  assert.equal(payloads.length, 0);
  assert.ok(fixture.downloadActions.some(([action, id]) => action === "resume" && id === 507));

  // Unmatched .torrent click is not intercepted
  const unmatchedTorrent = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://tracker.example/ubuntu.torrent",
        filename: "ubuntu.torrent"
      },
      { tab: { id: 10, url: "https://tracker.example/" } },
      resolve
    );
  });
  assert.equal(unmatchedTorrent.intercepted, false);

  // Matching domain .torrent click IS intercepted
  const matchedTorrent = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticTorrent",
        url: "https://download.blender.org/blender.torrent",
        filename: "blender.torrent"
      },
      { tab: { id: 10, url: "https://www.blender.org/download/" } },
      resolve
    );
  });
  assert.equal(matchedTorrent.intercepted, true);
  assert.equal(payloads.length, 1);

  // Unmatched magnet click falls back to browser tab handler instead of Firelink
  const unmatchedMagnet = await new Promise(resolve => {
    fixture.listeners.message(
      {
        action: "captureAutomaticMagnet",
        url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"
      },
      { tab: { id: 10, url: "https://tracker.example/" } },
      resolve
    );
  });
  assert.equal(unmatchedMagnet.fallback, true);
  assert.equal(payloads.length, 1);
});

test("changing captureRules mid-capture updates policy and resumes instead of handing off", async () => {
  const payloads = [];
  const fixture = createBackgroundContext(async (_path, _token, request) => {
    payloads.push(request.payload);
    return { ok: true };
  }, {
    settings: {
      captureRules: {
        mode: "rules",
        extensions: ["dmg"],
        domains: []
      }
    }
  });

  const capturePromise = fixture.listeners.downloadCreated({
    id: 508,
    url: "https://cdn.example/download?id=9",
    referrer: "https://example.com/",
    filename: "",
    totalBytes: 10 * 1024 * 1024,
    state: "in_progress"
  });
  await new Promise(resolve => setImmediate(resolve));

  // User removes .dmg rule while filename is still settling
  fixture.listeners.storageChanged({
    captureRules: {
      newValue: {
        mode: "rules",
        minFileSizeEnabled: false,
        minFileSizeValue: 500,
        minFileSizeUnit: "MB",
        extensions: ["iso"],
        domains: []
      }
    }
  }, "local");

  fixture.listeners.downloadChanged({
    id: 508,
    filename: { current: "/tmp/app.dmg" }
  });
  await capturePromise;

  assert.equal(payloads.length, 0);
  assert.ok(fixture.downloadActions.some(([action, id]) => action === "resume" && id === 508));
});

test("resolveCookieStoreId infers Chromium incognito store via tabs.query when CookieStore.incognito is absent", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }), {
    cookieStores: [
      { id: "0", tabIds: [10, 11] },
      { id: "1", tabIds: [20] }
    ]
  });
  fixture.context.chrome.tabs.query = (_query, callback) => {
    callback([
      { id: 10, incognito: false, url: "https://example.com/" },
      { id: 11, incognito: false, url: "https://example.com/2" },
      { id: 20, incognito: true, url: "https://private.example/file" }
    ]);
  };

  const storeId = await vm.runInContext(
    'resolveCookieStoreId({ incognito: true })',
    fixture.context
  );
  assert.equal(storeId, "1");
});

test("captureAutomaticTorrent refuses Firelink interception on Safari MV3 while preserving magnet fallback", async () => {
  let sentRequests = 0;
  const fixture = createBackgroundContext(async () => {
    sentRequests += 1;
    return { ok: true };
  }, {
    omitDownloadsApi: true,
    omitCookiesApi: true
  });

  const magnetResult = await vm.runInContext(
    'captureAutomaticTorrent({ url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" }, { tab: { id: 1, url: "https://example.com" } })',
    fixture.context
  );
  assert.equal(sentRequests, 0);
  assert.equal(magnetResult.fallback, true);
  assert.equal(magnetResult.intercepted, true);
  assert.equal(magnetResult.ambiguous, false);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.updatedTabs)), [
    { id: 1, details: { url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" } }
  ]);

  const torrentResult = await vm.runInContext(
    'captureAutomaticTorrent({ url: "https://example.com/archive.torrent" }, { tab: { id: 1, url: "https://example.com" } })',
    fixture.context
  );
  assert.equal(sentRequests, 0);
  assert.equal(torrentResult.intercepted, false);
  assert.equal(torrentResult.ambiguous, false);
});

test("isValidMagnetURL rejects trailing empty hash fragments and accepts trimmed btih values", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567#")', fixture.context),
    null
  );
  assert.equal(
    vm.runInContext('normalizeURL("magnet:?xt=urn:btih:%200123456789abcdef0123456789abcdef01234567%20") !== null', fixture.context),
    true
  );
});

test("automatic capture sends nzb: true with protocol v8 for .nzb downloads", async () => {
  let captured = null;
  const fixture = createBackgroundContext(async (path, _token, request) => {
    captured = { path, request };
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 901,
    url: "https://indexer.example/releases/linux-distro.nzb",
    referrer: "https://indexer.example/",
    filename: "/tmp/linux-distro.nzb",
    mime: "application/x-nzb"
  });

  assert.equal(captured?.path, "/download");
  assert.equal(captured?.request.requiredProtocolVersion, 8);
  assert.equal(captured?.request.payload.nzb, true);
  assert.equal(captured?.request.payload.torrent, undefined);
});

test("keyboard shortcut toggle-capture serializes rapid toggles and blocks content-script callers on popup actions", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  await new Promise(resolve => setImmediate(resolve));

  fixture.listeners.command("toggle-capture");
  fixture.listeners.command("toggle-capture");
  await new Promise(resolve => setTimeout(resolve, 20));
  const captureWrites = fixture.storageWrites
    .filter(write => Object.prototype.hasOwnProperty.call(write, "globalCapture"))
    .map(write => write.globalCapture);
  assert.deepEqual(captureWrites, [false, true]);

  // Content-script senders (with sender.tab) must be rejected on popup-only actions.
  let blockedReply = null;
  fixture.listeners.message(
    { action: "syncActionBadge", activeCount: 9 },
    { tab: { id: 1, url: "https://evil.example/" } },
    response => { blockedReply = response; }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(blockedReply)), { ok: false });
  assert.equal(fixture.listeners.badgeTexts, undefined);

  // Un-observed stream URLs must be rejected by sendObservedMediaStream.
  let unObservedReply = null;
  fixture.listeners.message(
    {
      action: "sendObservedMediaStream",
      tabId: 1,
      pageUrl: "https://video.example/watch",
      url: "https://cdn.example/unobserved.m3u8"
    },
    {},
    response => { unObservedReply = response; }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(unObservedReply)), { ok: false });

  let reply = null;
  fixture.listeners.message({ action: "syncActionBadge", activeCount: 3 }, {}, response => {
    reply = response;
  });
  assert.deepEqual(JSON.parse(JSON.stringify(reply)), { ok: true });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.listeners.badgeTexts)), ["3"]);

  fixture.listeners.message({ action: "syncActionBadge", activeCount: 0 }, {}, response => {
    reply = response;
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.listeners.badgeTexts)), ["3", ""]);
});

test("exclusion min-size rule waits for totalBytes after immediate filename and excludes small files", async () => {
  let handoffs = 0;
  const fixture = createBackgroundContext(async () => {
    handoffs += 1;
    return { ok: true };
  }, {
    settings: {
      captureRules: {
        mode: "all",
        excludeMinSizeEnabled: true,
        excludeMinSizeValue: 5,
        excludeMinSizeUnit: "MB"
      }
    }
  });

  const capturePromise = fixture.listeners.downloadCreated({
    id: 951,
    url: "https://files.example/small-archive.zip",
    finalUrl: "https://files.example/small-archive.zip",
    referrer: "https://files.example/",
    filename: "/tmp/small-archive.zip",
    totalBytes: -1,
    fileSize: -1
  });

  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(handoffs, 0);

  fixture.listeners.downloadChanged({
    id: 951,
    totalBytes: { current: 512 * 1024 }
  });

  await capturePromise;
  assert.equal(handoffs, 0);
  assert.ok(
    fixture.downloadActions.some(([action, id]) => action === "resume" && id === 951),
    "excluded small download must be resumed in the browser"
  );
});

test("popup background handlers reject non-extension URLs and missing pageUrl on stream messages", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.runtime.id = "firelink-ext-id";
  fixture.context.chrome.runtime.getURL = (suffix = "") => `chrome-extension://firelink-ext-id/${suffix}`;

  vm.runInContext(
    `recordObservedMediaCandidate(
      { tabId: 42, pageURL: "https://video.example/watch?v=1", canonicalURL: "https://video.example/watch?v=1" },
      { url: "https://cdn.example/master.m3u8", kind: "hls", referer: "https://video.example/watch?v=1", headers: [], sequence: 1 }
    )`,
    fixture.context
  );

  // Non-extension sender URL without sender.tab must still be rejected.
  let foreignUrlReply = null;
  fixture.listeners.message(
    { action: "syncActionBadge", activeCount: 4 },
    { id: "firelink-ext-id", url: "https://untrusted.example/frame" },
    response => { foreignUrlReply = response; }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(foreignUrlReply)), { ok: false });

  // Omitting pageUrl must not return or send observed streams.
  let missingPageStreams = null;
  fixture.listeners.message(
    { action: "getObservedMediaStreams", tabId: 42 },
    { id: "firelink-ext-id", url: "chrome-extension://firelink-ext-id/popup/popup.html" },
    response => { missingPageStreams = response; }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(missingPageStreams)), { ok: true, streams: [] });

  let missingPageSend = null;
  fixture.listeners.message(
    { action: "sendObservedMediaStream", tabId: 42, url: "https://cdn.example/master.m3u8" },
    { id: "firelink-ext-id", url: "chrome-extension://firelink-ext-id/popup/popup.html" },
    response => { missingPageSend = response; }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(missingPageSend)), { ok: false });
});

test("media candidate ranking prefers master playlists over newer child variants and sorts normal streams above subtitles/ads", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));

  const ranked = vm.runInContext(
    `(() => {
      const master = createMediaDiscoveryCandidate("https://cdn.example/hls/master.m3u8", {
        observedAt: 1000,
        fromSnapshot: true
      });
      const variant = createMediaDiscoveryCandidate("https://cdn.example/hls/variant_720p.m3u8", {
        observedAt: 3000,
        fromSnapshot: false
      });
      const newerMaster = createMediaDiscoveryCandidate("https://cdn.example/hls/episode2/master.m3u8", {
        observedAt: 4000,
        fromSnapshot: false
      });
      const subtitle = createMediaDiscoveryCandidate("https://cdn.example/hls/subtitles_en.m3u8", {
        observedAt: 5000,
        fromSnapshot: false
      });
      return {
        masterVsVariant: compareMediaDiscoveryCandidates(master, variant) < 0,
        newerMasterVsMaster: compareMediaDiscoveryCandidates(newerMaster, master) < 0,
        variantVsSubtitle: compareMediaDiscoveryCandidates(variant, subtitle) < 0
      };
    })()`,
    fixture.context
  );
  assert.equal(ranked.masterVsVariant, true);
  assert.equal(ranked.newerMasterVsMaster, true);
  assert.equal(ranked.variantVsSubtitle, true);

  // Record 12 subtitle/ad playlists plus 2 real video manifests (master + variant)
  // and verify real video manifests stay at the top and are never evicted by subtitles.
  const observed = vm.runInContext(
    `(() => {
      const session = {
        tabId: 77,
        pageURL: "https://video.example/show",
        canonicalURL: "https://video.example/show"
      };
      recordObservedMediaCandidate(session, {
        url: "https://cdn.example/show/master.m3u8",
        kind: "hls",
        referer: "https://video.example/show",
        headers: [],
        sequence: 1
      });
      recordObservedMediaCandidate(session, {
        url: "https://cdn.example/show/video_1080p.m3u8",
        kind: "hls",
        referer: "https://video.example/show",
        headers: [],
        sequence: 2
      });
      for (let i = 1; i <= 12; i += 1) {
        recordObservedMediaCandidate(session, {
          url: "https://cdn.example/show/subtitles_" + i + ".m3u8",
          kind: "hls",
          referer: "https://video.example/show",
          headers: [],
          sequence: 2 + i
        });
      }
      return getObservedMediaStreamsForTab(77, "https://video.example/show");
    })()`,
    fixture.context
  );
  assert.equal(observed.length, 12);
  assert.equal(observed[0].url, "https://cdn.example/show/master.m3u8");
  assert.equal(observed[1].url, "https://cdn.example/show/video_1080p.m3u8");
});

test("embedded iframe media discovery falls back to executeScript without content.js and buffers early frame requests", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.tabs.sendMessage = (_tabId, _msg, _opts, done) => {
    fixture.context.chrome.runtime.lastError = { message: "Receiving end does not exist" };
    done?.();
    delete fixture.context.chrome.runtime.lastError;
  };
  let executeScriptCalls = 0;
  fixture.context.chrome.scripting.executeScript = (injection, done) => {
    executeScriptCalls += 1;
    assert.deepEqual(Array.from(injection.target.frameIds), [0, 7]);
    done([
      { frameId: 0, documentId: "doc-top-7", result: { frameURL: "https://parent.example/watch", urls: [] } },
      {
        frameId: 7,
        documentId: "doc-iframe-7",
        result: {
          frameURL: "https://embed.example/player",
          urls: ["https://cdn.example/embed/master.m3u8"]
        }
      }
    ]);
  };
  // Simulate Safari MV3 / restricted environment without webRequest.
  fixture.context.chrome.webRequest = undefined;

  const sessionResult = await vm.runInContext(
    `startMediaDiscoverySession({
      tabId: 55,
      windowId: 1,
      tab: { id: 55, windowId: 1, url: "https://parent.example/watch", active: true },
      canonicalURL: "https://parent.example/watch",
      fallbackURL: "https://embed.example/player",
      fallbackReferer: "https://parent.example/watch",
      targetFrameId: 7
    }).promise`,
    fixture.context
  );
  assert.equal(executeScriptCalls, 1);
  assert.equal(sessionResult.url, "https://cdn.example/embed/master.m3u8");
});

test("grandchild iframe documentIds are seeded from executeScript and rapid duplicate context-menu clicks are deduplicated", async () => {
  const sendCalls = [];
  let resolveHandoff;
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.sendToFirelink = (urls, referer, options) => {
    sendCalls.push({ urls: [...urls], referer, options });
    return new Promise(resolve => {
      resolveHandoff = resolve;
    });
  };

  vm.runInContext(
    `sendContextMenuHandoff(["https://example.com/archive.zip"], "https://example.com/", { tabId: 9 });
     sendContextMenuHandoff(["https://example.com/archive.zip"], "https://example.com/", { tabId: 9 });`,
    fixture.context
  );
  assert.equal(sendCalls.length, 1);
  resolveHandoff(true);
  await new Promise(resolve => setTimeout(resolve, 0));

  // After completion, a subsequent explicit click is permitted again.
  vm.runInContext(
    `sendContextMenuHandoff(["https://example.com/archive.zip"], "https://example.com/", { tabId: 9 });`,
    fixture.context
  );
  assert.equal(sendCalls.length, 2);
  resolveHandoff(true);
});

test("closeLaunchTab does not reactivate opener tab while another tab has an active media discovery session", async () => {
  const updatedTabs = [];
  const removedTabs = [];
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.tabs.get = async id => ({ id, active: true });
  fixture.context.chrome.tabs.update = async (id, props) => {
    updatedTabs.push({ id, props });
    return { id, ...props };
  };
  fixture.context.chrome.tabs.remove = async id => {
    removedTabs.push(id);
  };

  await vm.runInContext(
    `(async () => {
      launchOriginTabByLaunchTabId.set(900, 10);
      activeLaunchTabIds.add(900);
      activeMediaDiscoverySessions.set(20, { tabId: 20, closed: false });
      await closeLaunchTab(900);
      activeMediaDiscoverySessions.delete(20);
    })()`,
    fixture.context
  );
  assert.equal(updatedTabs.length, 0);
  assert.deepEqual(removedTabs, [900]);
});

test("isExtensionPageSender fails closed and media ranking separates master vs variant/audio/teaser", () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.runtime.id = "firelink-ext-id";
  fixture.context.chrome.runtime.getURL = (suffix = "") => `chrome-extension://firelink-ext-id/${suffix}`;

  const senderChecks = vm.runInContext(
    `({
      missingSender: isExtensionPageSender(undefined),
      emptySender: isExtensionPageSender({}),
      missingUrl: isExtensionPageSender({ id: "firelink-ext-id" }),
      wrongOrigin: isExtensionPageSender({
        id: "firelink-ext-id",
        url: "chrome-extension://firelink-ext-id/popup/popup.html",
        origin: "https://evil.example"
      }),
      validPopup: isExtensionPageSender({
        id: "firelink-ext-id",
        url: "chrome-extension://firelink-ext-id/popup/popup.html",
        origin: "chrome-extension://firelink-ext-id"
      })
    })`,
    fixture.context
  );
  assert.deepEqual(JSON.parse(JSON.stringify(senderChecks)), {
    missingSender: false,
    emptySender: false,
    missingUrl: false,
    wrongOrigin: false,
    validPopup: true
  });

  const ranking = vm.runInContext(
    `(() => {
      const master = createMediaDiscoveryCandidate("https://cdn.example/hls/master.m3u8", {
        observedAt: 1000,
        fromSnapshot: true
      });
      const childIndex = createMediaDiscoveryCandidate("https://cdn.example/hls/720p/index.m3u8", {
        observedAt: 3000,
        fromSnapshot: false
      });
      const audioIndex = createMediaDiscoveryCandidate("https://cdn.example/hls/audio_en/index.m3u8", {
        observedAt: 4000,
        fromSnapshot: false
      });
      const teaserSnapshot = createMediaDiscoveryCandidate("https://cdn.example/teaser/master.m3u8", {
        observedAt: 1000,
        fromSnapshot: true
      });
      const liveMain = createMediaDiscoveryCandidate("https://cdn.example/video/8f3a2c1d.m3u8", {
        observedAt: 5000,
        fromSnapshot: false
      });
      return {
        masterBeatsChildIndex: compareMediaDiscoveryCandidates(master, childIndex) < 0,
        childIndexBeatsAudio: compareMediaDiscoveryCandidates(childIndex, audioIndex) < 0,
        liveMainBeatsStaleTeaser: compareMediaDiscoveryCandidates(liveMain, teaserSnapshot) < 0
      };
    })()`,
    fixture.context
  );
  assert.deepEqual(JSON.parse(JSON.stringify(ranking)), {
    masterBeatsChildIndex: true,
    childIndexBeatsAudio: true,
    liveMainBeatsStaleTeaser: true
  });
});

test("out-of-order identity ports preserve buffered iframe requests and grandchild executeScript documentIds", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  let resolveTopSnapshot;
  let capturedNonce = null;
  fixture.context.chrome.tabs.sendMessage = (_tabId, message, _opts, done) => {
    if (message?.action === "collectMediaSnapshotV1") {
      capturedNonce = message.nonce;
      resolveTopSnapshot = () => done({ urls: [], pageURL: "https://parent.example/watch" });
    } else {
      done({});
    }
  };
  fixture.context.chrome.scripting.executeScript = (_injection, done) => {
    done([
      { frameId: 0, documentId: "doc-top", result: { frameURL: "https://parent.example/watch", urls: [] } },
      { frameId: 5, documentId: "doc-grandchild", result: { frameURL: "https://player.example/inner", urls: [] } }
    ]);
  };

  const session = vm.runInContext(
    `startMediaDiscoverySession({
      tabId: 88,
      windowId: 1,
      tab: { id: 88, windowId: 1, url: "https://parent.example/watch", active: true },
      canonicalURL: "https://parent.example/watch",
      fallbackURL: "https://parent.example/watch",
      fallbackReferer: "https://parent.example/watch"
    })`,
    fixture.context
  );
  // Snapshot resolves BEFORE top-frame identity port binds.
  resolveTopSnapshot();
  await new Promise(resolve => setImmediate(resolve));

  // Grandchild request arrives before top-frame identity port binds.
  emitMediaRequest(fixture, {
    tabId: 88,
    windowId: 1,
    frameId: 5,
    documentId: "doc-grandchild",
    parentDocumentId: "doc-mid",
    url: "https://cdn.example/grandchild/master.m3u8",
    requestHeaders: []
  });

  // Top-frame identity port arrives later and must seed doc-grandchild + drain its manifest.
  const port = {
    name: "firelink-media-document-v1",
    sender: {
      tab: { id: 88, windowId: 1 },
      frameId: 0,
      url: "https://parent.example/watch",
      documentId: "doc-top"
    },
    onMessage: { addListener(fn) { port.onMessageListener = fn; } },
    postMessage() {},
    disconnect() {}
  };
  fixture.listeners.runtimeConnect(port);
  port.onMessageListener({ type: "document-identity", nonce: capturedNonce });

  const hasGrandchild = vm.runInContext(
    `activeMediaDiscoverySessions.get(88)?.candidates.has("https://cdn.example/grandchild/master.m3u8")`,
    fixture.context
  );
  assert.equal(hasGrandchild, true);
  vm.runInContext(`finishMediaDiscoverySession(activeMediaDiscoverySessions.get(88))`, fixture.context);
  await session.promise;
});

test("already-complete .nzb downloads are handed off non-destructively and ftp .nzb omits nzb flag", async () => {
  const sentPayloads = [];
  const fixture = createBackgroundContext(async (_path, _token, req) => {
    sentPayloads.push(req.payload);
    return { ok: true };
  });

  await fixture.listeners.downloadCreated({
    id: 980,
    url: "https://indexer.example/releases/distro.nzb",
    finalUrl: "https://indexer.example/releases/distro.nzb",
    referrer: "https://indexer.example/",
    filename: "/tmp/distro.nzb",
    mime: "application/x-nzb",
    state: "complete",
    paused: false
  });

  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].nzb, true);
  assert.equal(
    fixture.downloadActions.some(([action, id]) => id === 980 && ["pause", "cancel", "erase"].includes(action)),
    false,
    "completed .nzb must not be paused, cancelled, or erased"
  );

  // FTP .nzb link must not set nzb: true (server rejects non-HTTP(S) nzb payloads with 400).
  await vm.runInContext(
    `sendToFirelink(["ftp://files.example/archive.nzb"], "", { filename: "archive.nzb", nzb: true })`,
    fixture.context
  );
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[1].nzb, undefined);
});

test("sendObservedMediaStream reports ambiguous delivery and deduplicates concurrent sends", async () => {
  let resolveSend;
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  fixture.context.chrome.runtime.id = "firelink-ext-id";
  fixture.context.chrome.runtime.getURL = (suffix = "") => `chrome-extension://firelink-ext-id/${suffix}`;
  fixture.context.sendToFirelink = (_urls, _ref, opts) => new Promise(resolve => {
    opts.onRequestMayHaveBeenSent?.();
    resolveSend = resolve;
  });

  vm.runInContext(
    `recordObservedMediaCandidate(
      { tabId: 42, pageURL: "https://video.example/watch", canonicalURL: "https://video.example/watch" },
      { url: "https://cdn.example/master.m3u8", kind: "hls", referer: "https://video.example/watch", headers: [], sequence: 1 }
    )`,
    fixture.context
  );

  const validSender = {
    id: "firelink-ext-id",
    url: "chrome-extension://firelink-ext-id/popup/popup.html"
  };
  let firstReply = null;
  let dupReply = null;
  fixture.listeners.message(
    {
      action: "sendObservedMediaStream",
      tabId: 42,
      pageUrl: "https://video.example/watch",
      url: "https://cdn.example/master.m3u8"
    },
    validSender,
    response => { firstReply = response; }
  );
  fixture.listeners.message(
    {
      action: "sendObservedMediaStream",
      tabId: 42,
      pageUrl: "https://video.example/watch",
      url: "https://cdn.example/master.m3u8"
    },
    validSender,
    response => { dupReply = response; }
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(dupReply)), { ok: false, ambiguous: true });

  resolveSend(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(firstReply)), { ok: false, ambiguous: true });
});

test("media discovery detects extensionless HLS/DASH/ISM manifests via onHeadersReceived Content-Type and strips credentials", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const session = vm.runInContext(
    `startMediaDiscoverySession({ tabId: 42, windowId: 1, fallbackURL: "https://video.example/watch" })`,
    fixture.context
  );
  assert.equal(fixture.webRequestListeners.length, 1);
  assert.equal(fixture.webRequestResponseListeners.length, 1);
  assert.deepEqual(
    Array.from(fixture.webRequestResponseRegistrations[0].extraInfoSpec),
    ["responseHeaders"]
  );

  // Bind the top-frame document identity first.
  vm.runInContext(
    `bindMediaDiscoveryDocument(activeMediaDiscoverySessions.get(42), "doc-top-1", 0, 1)`,
    fixture.context
  );

  // Fire onBeforeSendHeaders for an extensionless stream URL with sensitive headers.
  fixture.webRequestListeners[0]({
    requestId: "req-hls-1",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    documentUrl: "https://video.example/watch",
    url: "https://cdn.example/api/v2/stream?token=abc",
    requestHeaders: [
      { name: "Referer", value: "https://video.example/watch" },
      { name: "Origin", value: "https://video.example" },
      { name: "Cookie", value: "session=top-secret" },
      { name: "Authorization", value: "Bearer top-secret" }
    ]
  });

  // Not yet classified before response Content-Type arrives.
  assert.equal(session.candidates.size, 0);

  // Non-2xx response or non-manifest MIME must be ignored.
  fixture.webRequestResponseListeners[0]({
    requestId: "req-err-403",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 403,
    url: "https://cdn.example/api/v2/blocked",
    responseHeaders: [{ name: "Content-Type", value: "application/vnd.apple.mpegurl" }]
  });
  fixture.webRequestResponseListeners[0]({
    requestId: "req-mp4",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 200,
    url: "https://cdn.example/api/v2/segment",
    responseHeaders: [{ name: "Content-Type", value: "video/mp4" }]
  });
  assert.equal(session.candidates.size, 0);

  // 200 HLS Content-Type promotes the extensionless URL with safe headers only.
  fixture.webRequestResponseListeners[0]({
    requestId: "req-hls-1",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 200,
    url: "https://cdn.example/api/v2/stream?token=abc",
    responseHeaders: [{ name: "Content-Type", value: "application/vnd.apple.mpegurl; charset=utf-8" }]
  });

  // Also test DASH and Smooth Streaming MIME types.
  fixture.webRequestResponseListeners[0]({
    requestId: "req-dash-2",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 200,
    url: "https://cdn.example/live/feed?fmt=dash",
    responseHeaders: [{ name: "Content-Type", value: "application/dash+xml" }]
  });
  fixture.webRequestResponseListeners[0]({
    requestId: "req-ism-3",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 200,
    url: "https://cdn.example/smooth/channel",
    responseHeaders: [{ name: "Content-Type", value: "application/vnd.ms-sstr+xml" }]
  });

  const hlsCandidate = session.candidates.get("https://cdn.example/api/v2/stream?token=abc");
  assert.ok(hlsCandidate);
  assert.equal(hlsCandidate.kind, "m3u8");
  assert.equal(hlsCandidate.referer, "https://video.example/watch");
  assert.deepEqual(
    JSON.parse(JSON.stringify(hlsCandidate.headers)),
    [{ name: "Origin", value: "https://video.example" }]
  );
  assert.equal(session.candidates.get("https://cdn.example/live/feed?fmt=dash")?.kind, "mpd");
  assert.equal(session.candidates.get("https://cdn.example/smooth/channel")?.kind, "ism/manifest");

  const observed = JSON.parse(JSON.stringify(
    vm.runInContext(`getObservedMediaStreamsForTab(42, "https://video.example/watch")`, fixture.context)
  ));
  const hlsObserved = observed.find(item => item.url === "https://cdn.example/api/v2/stream?token=abc");
  assert.ok(hlsObserved);
  assert.equal(hlsObserved.kind, "m3u8");
  assert.equal(hlsObserved.originHost, "cdn.example");
  assert.equal(hlsObserved.pathHint, "v2/stream");

  // Closing the session removes BOTH webRequest listeners and clears pendingMimeRequests.
  vm.runInContext(`finishMediaDiscoverySession(activeMediaDiscoverySessions.get(42))`, fixture.context);
  await session.promise;
  assert.equal(fixture.webRequestListeners.length, 0);
  assert.equal(fixture.webRequestResponseListeners.length, 0);
  assert.equal(session.pendingMimeRequests.size, 0);
});

test("onHeadersReceived MIME detection enforces document-identity fencing against foreign documents", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const session = vm.runInContext(
    `startMediaDiscoverySession({ tabId: 42, windowId: 1, fallbackURL: "https://video.example/watch" })`,
    fixture.context
  );
  vm.runInContext(
    `bindMediaDiscoveryDocument(activeMediaDiscoverySessions.get(42), "doc-top-1", 0, 1)`,
    fixture.context
  );

  // Unbound / foreign iframe documentId must NOT be promoted into the active session.
  fixture.webRequestResponseListeners[0]({
    requestId: "req-foreign",
    tabId: 42,
    windowId: 1,
    frameId: 5,
    documentId: "doc-foreign-99",
    parentDocumentId: "doc-other-root",
    statusCode: 200,
    url: "https://evil.example/api/stream",
    responseHeaders: [{ name: "Content-Type", value: "application/vnd.apple.mpegurl" }]
  });
  // Unbound service-worker request (no documentId after documentIdSupported=true) must be ignored.
  fixture.webRequestResponseListeners[0]({
    requestId: "req-sw",
    tabId: 42,
    windowId: 1,
    frameId: -1,
    statusCode: 200,
    url: "https://sw.example/api/manifest",
    responseHeaders: [{ name: "Content-Type", value: "application/dash+xml" }]
  });

  assert.equal(session.candidates.size, 0);
  vm.runInContext(`cancelMediaDiscoverySession(activeMediaDiscoverySessions.get(42))`, fixture.context);
  await session.promise;
});

test("onHeadersReceived does not leak pre-redirect Origin or Referer when requestId is reused across URLs", async () => {
  const fixture = createBackgroundContext(async () => ({ ok: true }));
  const session = vm.runInContext(
    `startMediaDiscoverySession({ tabId: 42, windowId: 1, fallbackURL: "https://video.example/watch" })`,
    fixture.context
  );
  vm.runInContext(
    `bindMediaDiscoveryDocument(activeMediaDiscoverySessions.get(42), "doc-top-1", 0, 1)`,
    fixture.context
  );

  // Original request on origin A stores headers under requestId "req-redir".
  fixture.webRequestListeners[0]({
    requestId: "req-redir",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    documentUrl: "https://video.example/watch",
    url: "https://site-a.example/redirect",
    requestHeaders: [
      { name: "Origin", value: "https://site-a.example" },
      { name: "Referer", value: "https://site-a.example/private" }
    ]
  });

  // Response arrives for a different URL on origin B reusing "req-redir".
  fixture.webRequestResponseListeners[0]({
    requestId: "req-redir",
    tabId: 42,
    windowId: 1,
    frameId: 0,
    documentId: "doc-top-1",
    statusCode: 200,
    url: "https://cdn-b.example/api/live",
    responseHeaders: [{ name: "Content-Type", value: "application/vnd.apple.mpegurl" }]
  });

  const candidate = session.candidates.get("https://cdn-b.example/api/live");
  assert.ok(candidate);
  assert.deepEqual(JSON.parse(JSON.stringify(candidate.headers)), []);
  assert.equal(candidate.referer, "https://video.example/watch");

  vm.runInContext(`finishMediaDiscoverySession(activeMediaDiscoverySessions.get(42))`, fixture.context);
  await session.promise;
});
