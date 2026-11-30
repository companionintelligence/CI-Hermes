# Memory Connect Gate

## Story: Safe connect gate routing

> As a Hermes user opening the app before connecting Companion Memory, the interstitial gate never links to a non-HTTP(S) scheme or embedded credentials and suppresses itself if no valid launcher exists.

### Blocking gate renders only for unconfigured state with a safe launcher

When state is not `unconfigured` or no valid `http(s)` launcher URL is present, the blocking gate stands down.

```quint
type GateState = {
  unconfigured: bool,
  safeLauncher: bool,
  blocking: bool,
}

pure val initial: GateState = {
  unconfigured: true,
  safeLauncher: false,
  blocking: false,
}

pure def canShowGate(g: GateState): bool =
  g.unconfigured and g.safeLauncher

pure def showGate(g: GateState): GateState =
  { ...g, blocking: true }

pure def supplyLauncher(g: GateState): GateState =
  { ...g, safeLauncher: true }

pure def alwaysBlockingIsSafe(g: GateState): bool =
  not(g.blocking) or (g.unconfigured and g.safeLauncher)

pure def sometimesBlocked(g: GateState): bool =
  g.blocking
```
