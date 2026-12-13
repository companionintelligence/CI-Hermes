# The gateway shares the web container's network

Hermes Agent 1.0's chat client reaches the gateway at the loopback address the gateway advertises, and
only that. It refuses a host name or a remote address. The clients are the terminal's `hermes`, `hermes
chat`, and the dashboard's chat relay. So the gateway has to run in the same network namespace as the
container they run in.

## Symptom

In a layout where the gateway has a container and a network of its own, `hermes` in the web container
ends every chat with:

```text
Hermes couldn't start the model connection: Gateway connection failed; no local fallback.
```

Everything else looks healthy. The gateway reports `running`, `hermes doctor` has no failures, the
dashboard's `/api/status` says `gateway_running: true`, and a chat started from inside the gateway
container works.

## Why

The client finds the gateway over the control socket in the shared data folder. That part crosses
containers: it reads the gateway's identity from `gateway.sock`. The gateway then answers with an
`api_origin` such as `http://127.0.0.1:38297`, and the client dials it. In the web container that
address is the web container's own loopback, and nothing listens there.

## What the compose file does

In `docker-compose.yml` the `gateway` service has `network_mode: "service:web"`:

- The gateway's API server is on `127.0.0.1` for the web container too. `GATEWAY_HEALTH_URL` is
  `http://127.0.0.1:8642`.
- `networks`, `ports` and `extra_hosts` belong to `web`. Docker refuses all three on a container that
  shares another's namespace (`conflicting options: custom host-to-IP mapping and the network mode`).
- The gateway starts after `web`. `web` does not wait for the gateway, which would be a cycle.
- Both containers keep the one data folder.

`tests/compose-gateway-namespace.test.sh` holds this layout.

## The data folder

The client also refuses a data folder that is not owned by the user it runs as (uid 1000), or that other
users can write to, with `unsafe_control_path` or `unsafe_control_permissions`. A folder created by
compose, by the Hub, or by whoever ran the command is usually owned by someone else and mode 777.

The `fix-data-permissions` service runs once as root and hands the folder itself, not what is in it, to
uid 1000 before either container starts. Hermes then tightens the mode to 700 on its own. Containers
that run as uid 1000 cannot do this themselves.

## Other deployments

Anything that runs the web and gateway containers, such as the marketplace listing, needs the same three
things on the gateway service: `network_mode: service:<web service>`, no `networks`, `ports` or
`extra_hosts`, and a loopback `GATEWAY_HEALTH_URL` on the web service. It also needs a root step that
makes the data folder's owner uid 1000, and the web service must not depend on the gateway.

When `GATEWAY_HEALTH_URL` names another host, the terminal prints a notice before `hermes` starts
(`gateway_namespace_notice` in `gateway-namespace.sh`) instead of leaving the user with the message above.

## Checking a running app

From inside the web container:

```sh
hermes chat -Q -q "Reply with only the word: ready"
curl -s http://127.0.0.1:18789/api/status      # gateway_running should be true
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8642/health   # 200
```
