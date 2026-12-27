(function initializeFirelinkProtocol(root) {
  const START_PORT = 6412;
  const END_PORT = 6422;
  const ENDPOINT = `http://127.0.0.1:${START_PORT}`;
  const SERVER_HEADER = "X-Firelink-Server";
  const SERVER_HEADER_VALUE = "1";
  const PROTOCOL_VERSION_HEADER = "X-Firelink-Protocol-Version";
  const CLIENT_NONCE_HEADER = "X-Firelink-Client-Nonce";
  const NONCE_SIGNED_HEADER = "X-Firelink-Nonce-Signed";
  const SERVER_PROOF_HEADER = "X-Firelink-Server-Proof";
  const SERVER_PORT_HEADER = "X-Firelink-Server-Port";
  const SERVER_SESSION_HEADER = "X-Firelink-Server-Session";
  const SESSION_BINDING_HEADER = "X-Firelink-Session-Binding";
  const ROUTE_SIGNED_HEADER = "X-Firelink-Route-Signed";
  const SERVER_PROOF_PREFIX = "firelink-server-proof";
  // Version 4 remains the baseline discovery contract for ordinary downloads.
  // Version 7 adds the explicit two-phase media handoff contract; the
  // background worker requests it only for media payloads carrying a bounded
  // handoff id and phase.
  // Remote torrent and magnet payloads opt into version 5, while browser-local
  // torrent bytes require version 6 at the signed request boundary.
  const PROTOCOL_VERSION = 4;
  const STATUS_PROTOCOL_VERSION = 8;
  const DISCOVERY_TIMEOUT_MS = 750;
  const REQUEST_TIMEOUT_MS = 5000;

  let preferredPort = null;
  let lastRequestTimestamp = 0;

  class FirelinkRequestError extends Error {
    constructor(
      message,
      status = null,
      serverReached = false,
      requestMayHaveBeenSent = false,
      code = null
    ) {
      super(message);
      this.name = "FirelinkRequestError";
      this.status = status;
      this.serverReached = serverReached;
      this.requestMayHaveBeenSent = requestMayHaveBeenSent;
      this.code = code;
    }
  }

  async function generateHMACMessage(token, message) {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(token),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(message)
    );
    return Array.from(new Uint8Array(signature))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  async function generateHMAC(
    token,
    timestamp,
    body,
    serverSession = "",
    clientNonce = "",
    route = ""
  ) {
    const nonceBinding = clientNonce ? `\n${clientNonce}` : "";
    const sessionBinding = serverSession ? `\n${serverSession}` : "";
    const routeBinding = route ? `\n${route}` : "";
    const separator = (nonceBinding || sessionBinding || routeBinding) ? "\n" : "";
    return generateHMACMessage(
      token,
      timestamp + nonceBinding + sessionBinding + routeBinding + separator + body
    );
  }

  async function generateServerProof(token, timestamp, nonce, port) {
    return generateHMACMessage(
      token,
      `${SERVER_PROOF_PREFIX}\n${timestamp}\n${nonce}\n${port}`
    );
  }

  function generateNonce() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  function nextRequestTimestamp() {
    const now = Date.now();
    lastRequestTimestamp = Math.max(
      Number.isFinite(now) ? Math.trunc(now) : 0,
      lastRequestTimestamp + 1
    );
    return lastRequestTimestamp.toString();
  }

  function isFirelinkResponse(response) {
    return response.headers.get(SERVER_HEADER) === SERVER_HEADER_VALUE;
  }

  function protocolVersion(response) {
    const value = Number(response.headers.get(PROTOCOL_VERSION_HEADER) || "0");
    return Number.isFinite(value) ? value : 0;
  }

  function requireProtocolVersion(response, minimumVersion) {
    if (!minimumVersion || protocolVersion(response) >= minimumVersion) {
      return;
    }
    throw new FirelinkRequestError(
      "Firelink desktop app must be updated for automatic capture",
      426,
      true,
      false,
      "protocol-version"
    );
  }

  async function verifyServerProof(response, token, timestamp, nonce, port) {
    if (!isFirelinkResponse(response)) {
      throw new Error("Not a Firelink server");
    }

    requireProtocolVersion(response, PROTOCOL_VERSION);

    if (response.status === 503) {
      throw new FirelinkRequestError(
        "Firelink is still starting",
        503,
        true
      );
    }

    if (response.status === 403) {
      throw new FirelinkRequestError(
        "Firelink rejected the pairing token",
        403,
        true
      );
    }

    const reportedPort = Number(response.headers.get(SERVER_PORT_HEADER));
    const actualProof = response.headers.get(SERVER_PROOF_HEADER) || "";
    const expectedProof = await generateServerProof(token, timestamp, nonce, port);
    if (
      reportedPort !== port ||
      !/^[a-f0-9]{64}$/i.test(actualProof) ||
      actualProof.toLowerCase() !== expectedProof
    ) {
      throw new FirelinkRequestError(
        "Firelink desktop app identity could not be verified",
        426,
        true
      );
    }
  }

  async function requestAtPort(port, path, token, options = {}) {
    const method = options.method || "GET";
    const body = options.payload === undefined
      ? ""
      : JSON.stringify(options.payload);
    const timestamp = options.timestamp || nextRequestTimestamp();
    const serverSession = typeof options.serverSession === "string"
      ? options.serverSession
      : "";
    const clientNonce = typeof options.clientNonce === "string"
      ? options.clientNonce
      : "";
    const useSignedNonce = Boolean(clientNonce) && options.nonceSigned === true;
    const useSignedRoute = options.routeSigned === true;
    const signedRoute = useSignedRoute ? `${method.toUpperCase()} ${path}` : "";
    const signature = await generateHMAC(
      token,
      timestamp,
      body,
      serverSession,
      useSignedNonce ? clientNonce : "",
      signedRoute
    );
    const controller = options.controller || new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs || REQUEST_TIMEOUT_MS
    );

    const headers = {
      "X-Firelink-Signature": signature,
      "X-Firelink-Timestamp": timestamp
    };
    if (clientNonce) {
      headers[CLIENT_NONCE_HEADER] = clientNonce;
    }
    if (useSignedNonce) {
      headers[NONCE_SIGNED_HEADER] = "1";
    }
    if (useSignedRoute) {
      headers[ROUTE_SIGNED_HEADER] = "1";
    }
    if (serverSession) {
      headers[SERVER_SESSION_HEADER] = serverSession;
      headers[SESSION_BINDING_HEADER] = "1";
    }
    if (body) {
      headers["Content-Type"] = "application/json";
    }

    try {
      controller.signal.throwIfAborted();
      return await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers,
        body: body || undefined,
        cache: "no-store",
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async function probePort(port, token, controller) {
    let timestamp = nextRequestTimestamp();
    const nonce = generateNonce();
    let response = await requestAtPort(port, "/ping", token, {
      controller,
      timestamp,
      clientNonce: nonce,
      nonceSigned: true,
      timeoutMs: DISCOVERY_TIMEOUT_MS
    });
    if (response.status === 403 && isFirelinkResponse(response)) {
      timestamp = nextRequestTimestamp();
      response = await requestAtPort(port, "/ping", token, {
        controller,
        timestamp,
        clientNonce: nonce,
        nonceSigned: false,
        timeoutMs: DISCOVERY_TIMEOUT_MS
      });
    }
    await verifyServerProof(response, token, timestamp, nonce, port);
    const serverSession = response.headers.get(SERVER_SESSION_HEADER) || "";
    if (serverSession && !/^[a-f0-9]{32}$/i.test(serverSession)) {
      throw new FirelinkRequestError(
        "Firelink desktop app session could not be verified",
        426,
        true
      );
    }
    return { port, response, controller, serverSession };
  }

  async function discoverServer(token) {
    if (preferredPort !== null) {
      try {
        return await probePort(preferredPort, token, new AbortController());
      } catch (error) {
        preferredPort = null;
      }
    }

    const controllers = [];
    const probes = [];
    for (let port = START_PORT; port <= END_PORT; port += 1) {
      const controller = new AbortController();
      controllers.push(controller);
      probes.push(probePort(port, token, controller));
    }

    try {
      const server = await Promise.any(probes);
      controllers.forEach(controller => {
        if (controller !== server.controller) {
          controller.abort();
        }
      });
      preferredPort = server.port;
      return server;
    } catch (error) {
      controllers.forEach(controller => controller.abort());
      const authError = error.errors?.find(
        candidate => candidate instanceof FirelinkRequestError
          && candidate.status === 403
          && candidate.serverReached
      );
      if (authError) {
        throw authError;
      }
      const protocolError = error.errors?.find(
        candidate => candidate instanceof FirelinkRequestError
          && candidate.status === 426
          && candidate.serverReached
      );
      if (protocolError) {
        throw protocolError;
      }
      const startupError = error.errors?.find(
        candidate => candidate instanceof FirelinkRequestError
          && candidate.status === 503
          && candidate.serverReached
      );
      if (startupError) {
        throw startupError;
      }
      throw new FirelinkRequestError("Firelink is unavailable");
    }
  }

  function rejectedResponse(response) {
    return new FirelinkRequestError(
      `Firelink rejected request with HTTP ${response.status}`,
      response.status,
      true,
      response.status === 504
    );
  }

  async function signedFetch(path, token, options = {}) {
    const server = await discoverServer(token);
    if (server.response.status === 403) {
      throw rejectedResponse(server.response);
    }
    if (!server.response.ok) {
      throw rejectedResponse(server.response);
    }
    requireProtocolVersion(server.response, options.requiredProtocolVersion);
    if (path === "/ping") {
      return server.response;
    }
    if (options.requireSessionBinding === true && !server.serverSession) {
      throw new FirelinkRequestError(
        "Firelink desktop app session could not be verified",
        426,
        true
      );
    }
    const timestamp = nextRequestTimestamp();
    const nonce = generateNonce();
    let response;
    try {
      response = await requestAtPort(server.port, path, token, {
        ...options,
        timestamp,
        clientNonce: nonce,
        serverSession: server.serverSession || undefined
      });
    } catch (error) {
      preferredPort = null;
      throw new FirelinkRequestError(
        error && error.name === "AbortError"
          ? "Firelink request timed out"
          : "Firelink is unavailable",
        null,
        false,
        true
      );
    }

    let identifiedFirelinkResponse = false;
    try {
      identifiedFirelinkResponse = isFirelinkResponse(response);
      if (!identifiedFirelinkResponse) {
        preferredPort = null;
        throw new FirelinkRequestError("Firelink connection identity changed", null, true);
      }
      requireProtocolVersion(response, options.requiredProtocolVersion);
      if (!response.ok) {
        throw rejectedResponse(response);
      }
      await verifyServerProof(response, token, timestamp, nonce, server.port);
      return response;
    } catch (error) {
      // Once an otherwise successful /download response has arrived, the
      // request may already have been admitted before response authentication
      // failed. Automatic callers must preserve their original rather than
      // retrying or resuming into a possible duplicate.
      if ((path === "/download" || path === "/media-discovery")
        && identifiedFirelinkResponse
        && response?.ok === true
        && error
        && typeof error === "object") {
        error.requestMayHaveBeenSent = true;
      }
      throw error;
    }
  }

  async function fetchDesktopStatus(token) {
    try {
      const response = await signedFetch("/status", token, {
        method: "GET",
        requiredProtocolVersion: STATUS_PROTOCOL_VERSION,
        nonceSigned: true,
        routeSigned: true,
        requireSessionBinding: true,
        timeoutMs: 2500
      });
      const data = await response.json();
      return data && typeof data === "object" ? data : null;
    } catch (error) {
      if (error instanceof FirelinkRequestError
        && error.status === 426
        && error.code === "protocol-version") {
        return null;
      }
      throw error;
    }
  }

  async function sendDesktopControl(token, action) {
    const response = await signedFetch("/control", token, {
      method: "POST",
      payload: { action },
      requiredProtocolVersion: STATUS_PROTOCOL_VERSION,
      nonceSigned: true,
      routeSigned: true,
      requireSessionBinding: true,
      timeoutMs: 4000
    });
    return response;
  }

  const api = {
    START_PORT,
    END_PORT,
    ENDPOINT,
    SERVER_HEADER,
    PROTOCOL_VERSION_HEADER,
    CLIENT_NONCE_HEADER,
    SERVER_PROOF_HEADER,
    SERVER_PORT_HEADER,
    ROUTE_SIGNED_HEADER,
    SERVER_SESSION_HEADER,
    SESSION_BINDING_HEADER,
    PROTOCOL_VERSION,
    STATUS_PROTOCOL_VERSION,
    FirelinkRequestError,
    generateHMAC,
    generateServerProof,
    protocolVersion,
    signedFetch,
    fetchDesktopStatus,
    sendDesktopControl
  };

  root.FirelinkProtocol = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
