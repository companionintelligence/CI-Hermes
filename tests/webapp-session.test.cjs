"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const {
  WEBAPP_SESSION_SCRIPT_PATH,
  readWebappSessionToken,
  webappSessionScript,
  isWebappHtml,
  injectWebappSession,
  handleWebappSession,
} = require("../webapp-session.cjs");

// secrets.token_urlsafe(32): 43 characters of [A-Za-z0-9_-].
const TOKEN = "Zk3_-aB9xQ0mT7uVwXyZ1234567890abcdefghijklm".slice(0, 43);
const WEBAPP_HTML =
  '<!doctype html><html><head><meta charset="UTF-8" />' +
  '<script>window.__HERMES_UI_SURFACE__="webapp"</script></head><body><div id="root"></div></body></html>';
const DASHBOARD_HTML =
  '<!doctype html><html><head><script>window.__HERMES_SESSION_TOKEN__="x"</script></head><body></body></html>';

function tokenFile(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webapp-session-"));
  const file = path.join(dir, "session-token");
  if (contents !== undefined) fs.writeFileSync(file, contents);
  return file;
}

function fakeResponse() {
  const res = { status: null, headers: null, body: "" };
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers;
  };
  res.end = (body) => {
    res.body = String(body ?? "");
  };
  return res;
}

test("the fixture token has the shape the gateway writes", () => {
  assert.equal(TOKEN.length, 43);
  assert.match(TOKEN, /^[A-Za-z0-9_-]{43}$/);
});

test("reads a well-formed token, with or without the trailing newline the gateway writes", () => {
  assert.equal(readWebappSessionToken(tokenFile(TOKEN + "\n")), TOKEN);
  assert.equal(readWebappSessionToken(tokenFile(TOKEN)), TOKEN);
});

test("reads nothing when the file is missing, empty, short, long or not in the token alphabet", () => {
  assert.equal(readWebappSessionToken(path.join(os.tmpdir(), "no-such-dir", "session-token")), "");
  assert.equal(readWebappSessionToken(tokenFile("")), "");
  assert.equal(readWebappSessionToken(tokenFile(TOKEN.slice(0, 42))), "");
  assert.equal(readWebappSessionToken(tokenFile(TOKEN + "a")), "");
  // A value that could break out of a string literal never reaches the script.
  assert.equal(readWebappSessionToken(tokenFile('";alert(1);//' + "a".repeat(30))), "");
  assert.equal(readWebappSessionToken(tokenFile(TOKEN + "\nsecond line")), "");
});

test("the script stores the token under the Webapp's key: origin and an empty base path", () => {
  const store = {};
  const sandbox = {
    location: { origin: "https://hermes.example.test:18790" },
    sessionStorage: { setItem: (k, v) => (store[k] = v) },
    JSON,
  };
  vm.runInNewContext(webappSessionScript(TOKEN), sandbox);
  assert.deepEqual(store, {
    'hermes.webapp.session.v1:["https://hermes.example.test:18790",""]': TOKEN,
  });
});

test("the script survives a browser that will not let the tab keep data", () => {
  const sandbox = {
    location: { origin: "http://127.0.0.1:1" },
    sessionStorage: {
      setItem: () => {
        throw new Error("blocked");
      },
    },
    JSON,
  };
  assert.doesNotThrow(() => vm.runInNewContext(webappSessionScript(TOKEN), sandbox));
});

test("recognises the Webapp's page and not the old dashboard's", () => {
  assert.equal(isWebappHtml(WEBAPP_HTML), true);
  assert.equal(isWebappHtml("<script>window.__HERMES_UI_SURFACE__ = 'webapp'</script>"), true);
  assert.equal(isWebappHtml(DASHBOARD_HTML), false);
  assert.equal(isWebappHtml('window.__HERMES_UI_SURFACE__="dashboard"'), false);
  assert.equal(isWebappHtml(undefined), false);
  assert.equal(isWebappHtml(null), false);
});

test("injects the script tag first in <head>, ahead of the Webapp's own scripts", () => {
  const out = injectWebappSession(WEBAPP_HTML);
  const tag = `<script src="${WEBAPP_SESSION_SCRIPT_PATH}"></script>`;
  assert.ok(out.includes(`<head>${tag}`), "the tag follows the opening <head>");
  assert.ok(out.indexOf(tag) < out.indexOf("__HERMES_UI_SURFACE__"));
  assert.equal(out.replace(tag, ""), WEBAPP_HTML, "nothing else changes");
});

test("injects only once", () => {
  const once = injectWebappSession(WEBAPP_HTML);
  assert.equal(injectWebappSession(once), once);
});

test("handles a <head> with attributes, and a page with no <head>", () => {
  const withAttrs = injectWebappSession(
    '<html><head lang="en"><script>window.__HERMES_UI_SURFACE__="webapp"</script></head></html>',
  );
  assert.match(withAttrs, /<head lang="en"><script src="\/ci-webapp-session\.js"><\/script>/);
  const noHead = injectWebappSession('<script>window.__HERMES_UI_SURFACE__="webapp"</script>');
  assert.ok(noHead.startsWith(`<script src="${WEBAPP_SESSION_SCRIPT_PATH}"></script>`));
});

test("leaves any other HTML alone", () => {
  assert.equal(injectWebappSession(DASHBOARD_HTML), DASHBOARD_HTML);
  assert.equal(injectWebappSession(""), "");
  assert.equal(injectWebappSession(undefined), undefined);
});

test("serves the script, uncached, once the gateway has written its token", () => {
  const res = fakeResponse();
  handleWebappSession(res, tokenFile(TOKEN + "\n"));
  assert.equal(res.status, 200);
  assert.match(res.headers["Content-Type"], /^application\/javascript/);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.ok(res.body.includes(JSON.stringify(TOKEN)));
});

test("answers 503, uncached and without a token, until the gateway has written one", () => {
  for (const file of [path.join(os.tmpdir(), "no-such-dir", "session-token"), tokenFile("not a token")]) {
    const res = fakeResponse();
    handleWebappSession(res, file);
    assert.equal(res.status, 503);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.ok(!res.body.includes("sessionStorage"));
  }
});
