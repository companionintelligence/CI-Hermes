# shellcheck shell=bash
# Sourced by start-hermes.sh (terminal session) and tests/compose-gateway-namespace.test.sh.
#
# Hermes Agent 1.0's chat client (`hermes`, `hermes chat`, the dashboard's chat relay) reaches the
# gateway at the loopback address the gateway advertises, and only that: it refuses a name or a
# remote address. So the gateway has to run in the same network namespace as the container the
# client runs in (`network_mode: service:<web>` in the compose file). With the gateway in a
# container of its own, the client reads the gateway's identity fine over the shared control
# socket and then fails to dial it: "Gateway connection failed; no local fallback".
#
# GATEWAY_HEALTH_URL names where the dashboard reaches the gateway, so a host other than loopback
# in it means the gateway is still somewhere else. Prints nothing when it is on loopback or unset.
gateway_namespace_notice() {
  local url="${GATEWAY_HEALTH_URL:-}" host
  [[ -n "${url}" ]] || return 0

  host="${url#*://}"
  host="${host%%[/?#]*}"
  host="${host##*@}"
  if [[ "${host}" == \[* ]]; then
    host="${host%%]*}]"
  else
    host="${host%%:*}"
  fi

  case "${host}" in
    127.* | localhost | "[::1]") return 0 ;;
  esac

  printf '%s\n' \
    "The gateway is reached at ${host}, which is another container's address." \
    "Hermes Agent 1.0's chat dials the loopback address the gateway advertises, so the gateway has to share this" \
    "container's network namespace (network_mode: service:<this service>). Until it does, chat in this terminal" \
    "ends with \"Gateway connection failed; no local fallback\". See docs/operations/gateway-network.md."
}
