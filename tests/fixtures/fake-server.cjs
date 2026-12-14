"use strict";

// A stand-in for server.cjs in tests/hub-handout-restart.test.sh. The real server
// spawns each terminal session with hubEnv.applyHubBootstrapEnv(process.env, …); this
// does the same with the real hub-env.cjs and records what that session resolves.
// (The entrypoint no longer starts a dashboard; the Webapp runs in the gateway.)

const path = require("path");
const { spawnSync } = require("child_process");

const appDir = process.env.CI_HERMES_APP_DIR;
const { applyHubBootstrapEnv } = require(path.join(appDir, "hub-env.cjs"));

const home = process.env.HERMES_HOME;
const env = applyHubBootstrapEnv(process.env, path.join(home, ".env.hub-bootstrap"));
const session = spawnSync("hermes", ["terminal"], { env, stdio: "inherit" });
if (session.status !== 0) process.exit(session.status || 1);
