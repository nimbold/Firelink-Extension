const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadProtocol() {
  delete require.cache[require.resolve("../protocol.js")];
  return require("../protocol.js");
}

function makePrng(seed = 0x13579bdf2468ace0n) {
  let state = seed;
  return () => {
    state ^= state << 13n;
    state ^= state >> 7n;
    state ^= state << 17n;
    return Number(state & 0xffffffffn);
  };
}

function loadBackgroundHelpers() {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "background.js"),
    "utf8"
  );
  const noop = () => {};
  const eventTarget = { addListener: noop, removeListener: noop, hasListener: () => false };
  const context = {
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Set,
    Map,
    Promise,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    crypto: globalThis.crypto,
    self: {},
    importScripts: noop,
    FirelinkProtocol: loadProtocol(),
    browser: undefined,
    chrome: {
      runtime: {
        id: "test-ext",
        getManifest: () => ({ version: "2.2.5" }),
        onMessage: eventTarget,
        onInstalled: eventTarget,
        onStartup: eventTarget,
        onConnect: eventTarget
      },
      storage: {
        local: { get: (_k, cb) => cb?.({}), set: (_v, cb) => cb?.() },
        onChanged: eventTarget
      },
      downloads: {
        onCreated: eventTarget,
        onChanged: eventTarget,
        onDeterminingFilename: eventTarget,
        search: (_q, cb) => cb?.([])
      },
      tabs: {
        onUpdated: eventTarget,
        onRemoved: eventTarget,
        onActivated: eventTarget,
        query: (_q, cb) => cb?.([])
      },
      webRequest: {
        onBeforeRequest: eventTarget,
        onSendHeaders: eventTarget,
        onHeadersReceived: eventTarget,
        onCompleted: eventTarget,
        onErrorOccurred: eventTarget
      },
      contextMenus: {
        create: (_item, cb) => cb?.(),
        removeAll: cb => cb?.(),
        onClicked: eventTarget
      },
      notifications: { create: noop },
      alarms: { create: noop, onAlarm: eventTarget }
    }
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return context;
}

test("prop: generateHMAC is deterministic, 64-hex, and binds every input field", async () => {
  const { generateHMAC } = loadProtocol();
  const nextRand = makePrng(0x2468ace013579bdfn);
  for (let i = 0; i < 100; i++) {
    const token = `tok_${nextRand()}`;
    const ts = String(1700000000000 + (nextRand() % 100000));
    const body = JSON.stringify({ n: i, r: nextRand() });
    const session = nextRand().toString(16).padStart(32, "0");
    const nonce = nextRand().toString(16).padStart(32, "a");

    const sig1 = await generateHMAC(token, ts, body, session, nonce);
    const sig2 = await generateHMAC(token, ts, body, session, nonce);
    assert.equal(sig1, sig2);
    assert.match(sig1, /^[a-f0-9]{64}$/);

    const diffToken = await generateHMAC(`${token}_x`, ts, body, session, nonce);
    const diffTs = await generateHMAC(token, String(Number(ts) + 1), body, session, nonce);
    const diffBody = await generateHMAC(token, ts, `${body} `, session, nonce);
    const lastSessionChar = session.endsWith("f") ? "0" : "f";
    const diffSession = await generateHMAC(token, ts, body, `${session.slice(0, 31)}${lastSessionChar}`, nonce);
    const lastNonceChar = nonce.endsWith("b") ? "a" : "b";
    const diffNonce = await generateHMAC(token, ts, body, session, `${nonce.slice(0, 31)}${lastNonceChar}`);
    assert.notEqual(sig1, diffToken);
    assert.notEqual(sig1, diffTs);
    assert.notEqual(sig1, diffBody);
    assert.notEqual(sig1, diffSession);
    assert.notEqual(sig1, diffNonce);
  }
});

test("prop: signedFetch request timestamps are strictly monotonic even when Date.now freezes or steps backward", async () => {
  const originalNow = Date.now;
  const originalFetch = global.fetch;
  const crypto = require("node:crypto");
  const nextRand = makePrng(0x9988776655443322n);
  let fakeNow = 1710000000000;
  Date.now = () => fakeNow;
  const timestamps = [];
  const desktopPort = 6412;

  global.fetch = async (url, options = {}) => {
    const ts = options.headers["X-Firelink-Timestamp"];
    const nonce = options.headers["X-Firelink-Client-Nonce"];
    const port = Number(new URL(url).port);
    // Discovery signs probes in parallel. Observe arrival order at the one port
    // hosting Firelink, where the probe completes before its download request.
    if (port === desktopPort && (url.endsWith("/ping") || url.endsWith("/download"))) {
      timestamps.push(BigInt(ts));
      const proof = crypto
        .createHmac("sha256", "secret")
        .update(`firelink-server-proof\n${ts}\n${nonce}\n${port}`)
        .digest("hex");
      return new Response(null, {
        status: 200,
        headers: {
          "X-Firelink-Server": "1",
          "X-Firelink-Protocol-Version": "5",
          "X-Firelink-Server-Port": String(port),
          "X-Firelink-Server-Proof": proof,
          "X-Firelink-Server-Session": "0123456789abcdef0123456789abcdef"
        }
      });
    }
    throw new TypeError("Connection refused");
  };

  try {
    const { signedFetch } = loadProtocol();
    for (let i = 0; i < 60; i++) {
      fakeNow += (nextRand() % 20) - 10;
      await signedFetch("/download", "secret", {
        method: "POST",
        payload: { urls: [`https://example.com/${i}.bin`] }
      });
    }
    assert.equal(timestamps.length, 120);
    for (let i = 1; i < timestamps.length; i++) {
      assert.ok(
        timestamps[i] > timestamps[i - 1],
        `timestamp ${timestamps[i]} must be strictly > ${timestamps[i - 1]}`
      );
    }
  } finally {
    Date.now = originalNow;
    global.fetch = originalFetch;
  }
});

test("prop: normalizeSafeMediaHeaders strips all sensitive/non-allowlisted headers and CRLF injections", () => {
  const bg = loadBackgroundHelpers();
  const nextRand = makePrng(0xaabbccddeeff0011n);
  const unsafeNames = [
    "Cookie",
    "Set-Cookie",
    "Authorization",
    "Proxy-Authorization",
    "Referer",
    "X-Custom-Token",
    "X-Forwarded-For"
  ];
  const safeNames = ["Accept", "Accept-Language", "Origin", "User-Agent"];

  for (let i = 0; i < 300; i++) {
    const raw = [];
    for (let j = 0; j < 4; j++) {
      if (nextRand() % 2 === 0) {
        raw.push({
          name: unsafeNames[nextRand() % unsafeNames.length],
          value: `secret_${i}_${j}`
        });
      } else {
        const inject = nextRand() % 3 === 0 ? "\r\nEvil: 1" : "";
        raw.push({
          name: safeNames[nextRand() % safeNames.length],
          value: `SafeValue_${i}_${j}${inject}`
        });
      }
    }
    const payload = bg.mediaHeadersPayload(raw) || "";
    const lower = payload.toLowerCase();
    for (const unsafe of unsafeNames) {
      assert.ok(
        !lower.includes(`${unsafe.toLowerCase()}:`),
        `unsafe header ${unsafe} leaked in ${payload}`
      );
    }
    assert.ok(!lower.includes("evil:"), `CRLF injection leaked in ${payload}`);
  }
});

test("prop: mediaManifestKind recognizes parameterized manifests and rejects embedded credentials or dangerous schemes", () => {
  const bg = loadBackgroundHelpers();
  const nextRand = makePrng(0x55aa55aa11223344n);
  const exts = [".m3u8", ".M3U8", ".mpd", ".MPD", ".ism/manifest", ".ism/Manifest(format=mpd-time-csf)"];
  const badSchemes = ["javascript:alert(1)//a.m3u8", "data:text/plain,a.m3u8", "file:///tmp/a.m3u8", "blob:https://a/b.m3u8"];

  for (let i = 0; i < 300; i++) {
    const ext = exts[nextRand() % exts.length];
    const valid = `https://cdn.example/live/stream_${i}${ext}?token=${nextRand()}&hd=1#frag`;
    assert.ok(bg.mediaManifestKind(valid) !== null, `must recognize ${valid}`);
    assert.ok(bg.normalizeMediaManifestURL(valid) !== null);

    const withCreds = `https://user:pass@cdn.example/live/stream_${i}${ext}`;
    assert.equal(bg.mediaManifestKind(withCreds), null, `must reject credentials in ${withCreds}`);

    const bad = badSchemes[nextRand() % badSchemes.length];
    assert.equal(bg.mediaManifestKind(bad), null, `must reject dangerous scheme ${bad}`);
  }
});
