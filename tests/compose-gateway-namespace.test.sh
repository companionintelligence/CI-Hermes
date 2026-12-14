#!/bin/bash
# Tests for how docker-compose.yml places the gateway: Hermes Agent 1.0's chat client (the web
# terminal's `hermes`, `hermes chat`, the dashboard's chat relay) reaches the gateway at the
# loopback address the gateway advertises, so the gateway has to run in the web container's
# network namespace. In its own container that address belongs to another namespace and every
# chat ends with "Gateway connection failed; no local fallback".
#
# Also covers what that layout needs and what Docker refuses with it, and the terminal's notice
# when the gateway is still elsewhere (gateway_namespace_notice in gateway-namespace.sh).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE="${HERE}/../docker-compose.yml"

PASS=0
FAIL=0

assert_eq() {
  local label="$1" want="$2" got="$3"
  if [[ "${want}" == "${got}" ]]; then
    echo "  ✓ ${label}"
    PASS=$((PASS + 1))
  else
    echo "  ✗ ${label}"
    echo "    expected: ${want}"
    echo "    got:      ${got}"
    FAIL=$((FAIL + 1))
  fi
}

assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if echo "${haystack}" | grep -qF -- "${needle}"; then
    echo "  ✓ ${label}"
    PASS=$((PASS + 1))
  else
    echo "  ✗ ${label}"
    echo "    expected to contain: ${needle}"
    echo "    in:                  ${haystack}"
    FAIL=$((FAIL + 1))
  fi
}

# Prints what the compose file says about one thing, read with PyYAML.
compose() {
  python3 - "${COMPOSE}" "$1" <<'PY'
import sys, yaml

with open(sys.argv[1]) as handle:
    doc = yaml.safe_load(handle)
services = doc["services"]
web, gateway = services["web"], services["gateway"]
init = services.get("fix-data-permissions", {})

def depends(service):
    value = service.get("depends_on") or {}
    return value if isinstance(value, dict) else {name: {} for name in value}

def volumes(service):
    return sorted(service.get("volumes") or [])

answers = {
    "gateway-network-mode": gateway.get("network_mode", ""),
    "gateway-networks": "networks" in gateway,
    "gateway-ports": "ports" in gateway,
    "gateway-extra-hosts": "extra_hosts" in gateway,
    "web-depends-on-gateway": "gateway" in depends(web),
    "gateway-depends-on-web": "web" in depends(gateway),
    "web-health-url": (web.get("environment") or {}).get("GATEWAY_HEALTH_URL", ""),
    "web-publishes": ",".join(web.get("ports") or []),
    "same-data": volumes(web) == volumes(gateway) and any(v.endswith(":/opt/data") for v in volumes(web)),
    "init-user": init.get("user", ""),
    "init-chown": " ".join(init.get("command") or []),
    "init-volume": ",".join(init.get("volumes") or []),
    "web-waits-for-init": depends(web).get("fix-data-permissions", {}).get("condition", ""),
    "gateway-waits-for-init": depends(gateway).get("fix-data-permissions", {}).get("condition", ""),
}
value = answers[sys.argv[2]]
print(str(value).lower() if isinstance(value, bool) else value)
PY
}

echo "gateway placement"
assert_eq "the gateway joins the web container's network namespace" "service:web" "$(compose gateway-network-mode)"
assert_eq "the gateway has no networks of its own (Compose refuses both)" "false" "$(compose gateway-networks)"
assert_eq "the gateway publishes no ports (they belong to the namespace's owner)" "false" "$(compose gateway-ports)"
assert_eq "the gateway sets no extra_hosts (Docker refuses them with a shared namespace)" "false" "$(compose gateway-extra-hosts)"
assert_eq "the gateway starts after the web container" "true" "$(compose gateway-depends-on-web)"
assert_eq "the web container does not wait for the gateway (that would be a cycle)" "false" "$(compose web-depends-on-gateway)"
assert_eq "the web container still publishes the app port" "18790:18789" "$(compose web-publishes)"

echo "health probe"
assert_eq "the web container reaches the gateway on loopback" "http://127.0.0.1:8642" "$(compose web-health-url)"

echo "data folder"
assert_eq "both containers use the same data folder" "true" "$(compose same-data)"
assert_eq "an init step runs as root" "root" "$(compose init-user)"
assert_contains "it hands /opt/data to the Hermes user" "chown 1000:1000 /opt/data" "$(compose init-chown)"
assert_contains "it mounts the data folder" ":/opt/data" "$(compose init-volume)"
assert_eq "the web container waits for it" "service_completed_successfully" "$(compose web-waits-for-init)"
assert_eq "the gateway waits for it" "service_completed_successfully" "$(compose gateway-waits-for-init)"

echo "notice when the gateway is in another container"
# shellcheck source=../gateway-namespace.sh
source "${HERE}/../gateway-namespace.sh"
for url in "http://127.0.0.1:8642" "http://localhost:8642/health" "http://[::1]:8642" "http://127.0.0.1" ""; do
  assert_eq "no notice for '${url}'" "" "$(GATEWAY_HEALTH_URL="${url}" gateway_namespace_notice)"
done
for url in "http://ci-hermes-gateway:8642" "http://hermes-gateway:8642/health" "http://10.128.13.4:8642" "https://gateway.internal"; do
  out="$(GATEWAY_HEALTH_URL="${url}" gateway_namespace_notice)"
  assert_contains "a notice for '${url}' names the cause" "network namespace" "${out}"
  assert_contains "a notice for '${url}' names the message it explains" "Gateway connection failed" "${out}"
done
out="$(unset GATEWAY_HEALTH_URL; gateway_namespace_notice)"
assert_eq "no notice when no health URL is set" "" "${out}"

echo ""
echo "  ${PASS} passed, ${FAIL} failed"
[[ "${FAIL}" -eq 0 ]]
