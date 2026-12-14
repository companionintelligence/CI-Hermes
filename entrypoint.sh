#!/bin/bash
# Start the web container: enable managed CI context, then serve the terminal and
# the proxied Hermes Webapp. The Webapp is served by the gateway container, on this
# container's loopback (the two share a network namespace); this container runs no
# dashboard of its own.
set -e

# CI_HERMES_APP_DIR / CI_HERMES_VENV exist so tests can run this entrypoint against a
# checkout and a fake hermes; the image never sets them.
APP_DIR="${CI_HERMES_APP_DIR:-/app}"
source "${CI_HERMES_VENV:-/opt/hermes/.venv}/bin/activate"

# Pull inference config from the Hub first: it writes .env.hub-bootstrap and makes
# config.yaml follow the handout (generating it on first boot) before the MCP
# configurators run.
"${APP_DIR}/bootstrap-from-hub.sh" --retry-in-background || true

"${APP_DIR}/bootstrap-ci-context.sh"

# Export the Hub-derived env before the Node server starts. The gateway container
# loads the same file through the same loader, so both run the model and endpoint
# config.yaml names — nothing in env outranks it (hub-env.sh).
# shellcheck source=hub-env.sh
source "${APP_DIR}/hub-env.sh"
load_hub_env_file "${HERMES_HOME:-/opt/data}/.env.hub-bootstrap"

# No `hermes dashboard` here: upstream deprecated it in favour of the gateway's
# Webapp, which bootstrap-ci-context.sh turns on in config.yaml (127.0.0.1:9119, the
# address this container's dashboard used). The Node server proxies that address and
# hands the browser the Webapp's session token (webapp-session.cjs). If the gateway is
# down the terminal still works — restart the app from CI marketplace.
exec node "${APP_DIR}/server.cjs"
