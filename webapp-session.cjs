"use strict";

// The Hermes Webapp's browser credential, handed over by the wrapper (server.cjs).
//
// The gateway serves the Webapp (webapp.enabled in config.yaml) and keeps the session token its
// browsers hold in a user-only file in its home. Hermes' own way to give a browser that token is a
// one-use launch link, minted for a local user; the browser keeps what it redeems in the tab's
// sessionStorage. A browser that arrives through this wrapper has already been authenticated
// upstream (Traefik forward-auth), so the wrapper puts the same token in the same place itself,
// the way the old dashboard embedded its token in the page it served.
//
// The Webapp's CSP allows scripts from its own origin but not inline ones, so the token goes in a
// script the wrapper serves, and the Webapp's HTML gets a <script src> for it.

const fs = require("fs");

const WEBAPP_SESSION_SCRIPT_PATH = "/ci-webapp-session.js";
const WEBAPP_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const WEBAPP_SURFACE_PATTERN = /__HERMES_UI_SURFACE__\s*=\s*["']webapp["']/;

/** The gateway's Webapp session token, or "" when it has not written a well-formed one yet. */
function readWebappSessionToken(tokenFile) {
  try {
    const token = fs.readFileSync(tokenFile, "utf8").trim();
    return WEBAPP_TOKEN_PATTERN.test(token) ? token : "";
  } catch (e) {
    return "";
  }
}

/**
 * The script that stores *token* where the Webapp looks for it: sessionStorage, under a key made of
 * the page's origin and its base path (none behind this wrapper). The token is validated before it
 * gets here; JSON.stringify keeps it a string literal regardless.
 */
function webappSessionScript(token) {
  return (
    "(function(){try{" +
    'var k="hermes.webapp.session.v1:"+JSON.stringify([location.origin,""]);' +
    "sessionStorage.setItem(k," +
    JSON.stringify(token) +
    ");}catch(e){}})();\n"
  );
}

/** Whether *html* is the Webapp's page (the old dashboard's page carries a different surface). */
function isWebappHtml(html) {
  return typeof html === "string" && WEBAPP_SURFACE_PATTERN.test(html);
}

/** *html* with a <script src> for the session script first in <head>, so it runs before the
 * Webapp's own deferred module scripts. Anything that is not the Webapp's page comes back as is. */
function injectWebappSession(html) {
  if (!isWebappHtml(html) || html.includes(WEBAPP_SESSION_SCRIPT_PATH)) {
    return html;
  }
  const tag = `<script src="${WEBAPP_SESSION_SCRIPT_PATH}"></script>`;
  return /<head[^>]*>/i.test(html)
    ? html.replace(/<head[^>]*>/i, (match) => `${match}${tag}`)
    : tag + html;
}

/**
 * Answer a request for the session script. 503 until the gateway has written its token (it is
 * still starting, or the Webapp is off); the page's script tag then fails to load and the Webapp
 * shows its own sign-in prompt instead of a broken page.
 */
function handleWebappSession(res, tokenFile) {
  const token = readWebappSessionToken(tokenFile);
  if (!token) {
    res.writeHead(503, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end("The Hermes Webapp is not ready yet.");
    return;
  }
  res.writeHead(200, {
    "Content-Type": "application/javascript; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(webappSessionScript(token));
}

module.exports = {
  WEBAPP_SESSION_SCRIPT_PATH,
  readWebappSessionToken,
  webappSessionScript,
  isWebappHtml,
  injectWebappSession,
  handleWebappSession,
};
