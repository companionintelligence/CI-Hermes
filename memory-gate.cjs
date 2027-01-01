/**
 * Pure helpers for the Companion Memory connect interstitial.
 *
 * Split out of server.cjs into a sidecar module so the decisions that decide
 * whether a user is shown a blocking gate — and which Hub launcher that gate
 * points at — are unit-testable without standing up the server.
 *
 * The rule these encode, from CI-Engineering#75: never render a gate whose only
 * escape is a URL we cannot verify. The Hub tells us which launchers are usable
 * for THIS browser; if none are, the gate must stand down and let the user into
 * the app rather than trapping them behind a dead button.
 */

/**
 * Return `url` only if it is an http(s) URL; otherwise null.
 *
 * The value arrives from the Hub over the internal network, but it is
 * interpolated straight into an anchor `href`, so a `javascript:` or `data:`
 * scheme must never survive this.
 */
function safeHttpUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    // This value is rendered into an <a href> as defense-in-depth against Hub bugs
    // or compromised internal traffic, so require a real host and reject embedded
    // credentials: `http://trusted.com@evil.com/` reads as trusted.com but points
    // at evil.com, exactly the confusion an href must not carry.
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Choose the launcher to put behind the gate's primary action.
 *
 * Public route first; the LAN launcher is a FALLBACK the Hub only supplies when
 * its public origin is unusable and this browser is on the local network. The
 * Hub has already decided which of the two (if either) this caller can reach —
 * this only encodes the preference order and re-validates the scheme.
 *
 * Returns null when neither is usable, which is the caller's signal to suppress
 * the gate entirely.
 */
function selectLauncher(state) {
  if (!state) return null;
  return safeHttpUrl(state.connectUrl) || safeHttpUrl(state.connectUrlLocal);
}

/**
 * Whether the gate should prompt for this connection state.
 *
 * Only `unconfigured` — the user has not decided yet. `connected`, `skipped` and
 * `manual` all mean the question is settled and re-asking would be nagging.
 *
 * Note there is no `deferred` state: the wrappers used to accept one, but the
 * Hub's MemoryConnectionState union never had it, so that branch was dead. The
 * short-lived defer choice is a local cookie, checked separately.
 */
function shouldPromptForState(state) {
  return state === "unconfigured";
}

/** Query parameters that carry dashboard auth: the gateway token or the root redirect's tag. */
const DASHBOARD_AUTH_PARAMS = ["token", "ci_auth"];

/**
 * The absolute URL the browser used to reach this app, or null when it cannot be
 * determined.
 *
 * Handed to the Hub as the connect flow's `next` so the user returns to the page
 * they started on. This matters most for a LAN visitor: without a `next` the Hub
 * falls back to the app's public URL and silently moves them off the origin they
 * deliberately chose (CI-Engineering#75, Problems 5 and 6).
 *
 * Reads `X-Forwarded-Proto` for the scheme since the app always sits behind the
 * appliance gateway, and falls back to http for a direct LAN hit. Only `https` is
 * honoured; every other value (empty, `ftp`, `javascript`, …) collapses to `http`
 * so a spoofed header can never make `next` a non-http(s) URL handed to the Hub.
 */
function requestAbsoluteUrl(req) {
  const forwardedProto = String((req && req.headers && req.headers["x-forwarded-proto"]) || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const scheme = forwardedProto === "https" ? "https" : "http";
  // Trim the Host: a stray leading/trailing space from an odd proxy would make
  // the base URL unparseable and silently drop the whole `next` deep-link.
  const rawHost = req && req.headers && req.headers.host;
  const host = typeof rawHost === "string" ? rawHost.trim() : "";
  if (!host) return null;
  // Only accept an origin-form request target (a single-leading-slash path).
  // Absolute-form (`http://evil/`), scheme-relative (`//evil/`) and non-path
  // targets (`javascript:...`) would otherwise override the ${scheme}://${host}
  // base inside new URL() and become an off-origin `next` handed to the Hub.
  const rawTarget = req && req.url;
  const path = typeof rawTarget === "string" && rawTarget.startsWith("/") && !rawTarget.startsWith("//") ? rawTarget : "/";
  try {
    const url = new URL(path, `${scheme}://${host}`);
    // The Hub must never see dashboard auth parameters (e.g. a `?token=`
    // bookmark or `?ci_auth=` redirect tag) in `next=`.
    // Only touch the query when one is there: delete() re-encodes the whole query.
    for (const param of DASHBOARD_AUTH_PARAMS) if (url.searchParams.has(param)) url.searchParams.delete(param);
    return url.toString();
  } catch {
    return null;
  }
}

/** Append `next` to a Hub launcher URL, preserving whatever query it already carries. */
function launcherWithNext(launcher, nextUrl) {
  if (!nextUrl) return launcher;
  // Insert `next` BEFORE any fragment: a query placed after `#` is part of the
  // fragment and never sent to the server, which would silently drop the return
  // path. Splitting on `#` keeps the existing encoding and separator logic.
  const hashIndex = launcher.indexOf("#");
  const base = hashIndex === -1 ? launcher : launcher.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? "" : launcher.slice(hashIndex);
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}next=${encodeURIComponent(nextUrl)}${fragment}`;
}

/**
 * Traefik's signed Hub identity from the browser's request, to copy onto the
 * wrapper's own calls to the Hub's memory-connect `/state` and `/skip`.
 *
 * Those calls are server to server, authenticated with this app's key, so
 * without these headers the Hub cannot tell which person opened the app. It then
 * filed "Don't ask again" on the install-wide row and answered `/state` from
 * whichever row changed last, so one person's disconnect brought the prompt back
 * for everyone. The Hub checks the signature against this app's forward-auth key
 * before it trusts the name. When the headers are absent or don't verify, the Hub
 * answers from the app's newest row, whoever it belongs to, as it did before. A
 * "Don't ask again" filed install-wide before this change is not read for a
 * person the Hub can name, so each of them is asked once more.
 */
function forwardAuthHeaders(req) {
  const headers = req && req.headers ? req.headers : {};
  const out = {};
  for (const name of ["x-ci-hub-user", "x-ci-hub-user-timestamp", "x-ci-hub-user-signature"]) {
    const value = headers[name];
    if (typeof value === "string" && value.trim()) out[name] = value.trim();
  }
  return out;
}

/**
 * Build the Hub `/state` URL for this app, carrying the browser's own Host.
 *
 * `clientHost` is load-bearing: the wrapper calls the Hub server-to-server over
 * the internal docker network, so without it the Hub sees its own container
 * hostname and can never tell a LAN visitor from a remote one — and would
 * therefore never offer the LAN launcher to the callers who need it.
 */
function buildStateUrl(hubBase, appUrn, clientHost) {
  const url = new URL(`${hubBase}/api/memory-connect/apps/${encodeURIComponent(appUrn)}/state`);
  // Trim before forwarding: a whitespace-padded Host would otherwise reach the
  // Hub and skew its launcher selection.
  const trimmedHost = typeof clientHost === "string" ? clientHost.trim() : "";
  if (trimmedHost) url.searchParams.set("clientHost", trimmedHost);
  return url;
}

/**
 * Explicit retry even after a dismissal or a stale key. The Hub still authenticates
 * the browser and obtains consent. Never forward user-supplied next links or
 * display the server's credentials, address or error body in the failure page.
 */
async function reconnectMemory(res, { hubBase, appUrn, clientHost, headers, fetchState = fetch }) {
  const common = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const unavailable = (status, text) => {
    res.writeHead(status, { ...common, "Content-Type": "text/plain; charset=utf-8" });
    res.end(text);
  };
  const retry = () => unavailable(503, "Open this app in Companion Hub. Check that Companion Memory is running and reachable, then try Connect Memory.");
  if (!hubBase || !appUrn) return retry();

  try {
    const response = await fetchState(buildStateUrl(hubBase, appUrn, clientHost), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return retry();
    const state = await response.json();
    if (state.connectedByOther || state.state === "manual") {
      return unavailable(409, "This app already has a separate connection. Review it in Companion Hub before changing it.");
    }
    const launcher = selectLauncher(state);
    if (!launcher || !["unconfigured", "skipped", "connected"].includes(state.state)) return retry();
    const target = new URL(launcher);
    if (target.pathname !== "/api/memory-connect/start" || target.searchParams.get("app") !== appUrn) return retry();
    res.writeHead(303, { ...common, Location: launcher });
    res.end();
  } catch {
    retry();
  }
}

module.exports = {
  reconnectMemory,
  buildStateUrl,
  forwardAuthHeaders,
  launcherWithNext,
  requestAbsoluteUrl,
  safeHttpUrl,
  selectLauncher,
  shouldPromptForState,
};
