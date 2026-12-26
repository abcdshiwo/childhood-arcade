# Netplay TURN Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make friend-room WebRTC sessions connect across CGNAT and restrictive NATs without losing ICE candidates that arrive during signaling.

**Architecture:** Coturn runs on the public reverse-proxy host and uses its REST-style shared-secret authentication. The application creates short-lived credentials only for peers accepted into a room and includes them in the existing `welcome` WebSocket message. The browser merges those relay entries with the built-in STUN entries before creating a peer connection, and queues remote ICE until a matching remote description is ready.

**Tech Stack:** Node.js `node:crypto`, Hono WebSockets, Vue 3, browser WebRTC, Node test runner, coturn, systemd.

---

### Task 1: Issue short-lived TURN credentials to accepted room peers

**Files:**
- Create: `server/services/turn-credentials.js`
- Modify: `server/routes/rooms-ws.js`
- Modify: `server/room-hub.js`
- Modify: `deploy/childhood-arcade.env.example`
- Test: `test/turn-credentials.test.js`

- [ ] **Step 1: Write failing credential and room-welcome tests**

Test that a complete environment produces one ICE server whose username is `<expiry>:<subject>` and whose credential is Base64 HMAC-SHA1 of that username. Test that absent configuration disables TURN, partial/invalid configuration fails closed, and `addPeer` copies only the issued public ICE data into `welcome`.

```js
const expected = createHmac('sha1', secret).update(username).digest('base64')
assert.deepEqual(issueTurnIceServers(config, { subject: 'room-user', nowMs }), [{
  urls: ['turn:arcade.example.com:3478?transport=udp'],
  username,
  credential: expected,
}])
```

- [ ] **Step 2: Run the focused test and observe the expected missing-module failure**

Run: `node --test test/turn-credentials.test.js`

Expected: FAIL because `server/services/turn-credentials.js` does not exist.

- [ ] **Step 3: Implement strict configuration and credential issuance**

Use `TURN_URLS`, `TURN_SHARED_SECRET`, and optional `TURN_CREDENTIAL_TTL_SECONDS`. Accept only `turn:`/`turns:` URLs, require URLs and secret together, clamp the credential lifetime to an operationally safe range, sanitize the subject, and never serialize the shared secret.

```js
export function issueTurnIceServers(config, { subject, nowMs = Date.now() } = {}) {
  if (!config) return []
  const expiresAt = Math.floor(nowMs / 1000) + config.ttlSeconds
  const username = `${expiresAt}:${safeSubject(subject)}`
  const credential = createHmac('sha1', config.sharedSecret)
    .update(username)
    .digest('base64')
  return [{ urls: [...config.urls], username, credential }]
}
```

- [ ] **Step 4: Include credentials in `welcome` only after room authorization**

`rooms-ws.js` issues credentials after password/host checks and passes them into `hub.addPeer`. `room-hub.js` adds `iceServers` to the first `welcome` message without broadcasting them to other peers.

- [ ] **Step 5: Run focused tests and commit**

Run: `node --test test/turn-credentials.test.js`

Expected: PASS.

Commit: `fix: issue temporary TURN credentials to room peers`

### Task 2: Preserve ICE candidates and apply relay configuration before peer creation

**Files:**
- Modify: `src/composables/useWebRTC.js`
- Modify: `src/views/Player.vue`
- Test: `test/webrtc-ice.test.js`
- Test: `test/components/player-crt.test.js`

- [ ] **Step 1: Write failing WebRTC race tests**

Use a deterministic fake `RTCPeerConnection`. Prove that a candidate arriving before the offer is retained, a candidate arriving while `setRemoteDescription` is pending is not added early, and both candidates are added in arrival order after the remote description resolves. Prove runtime TURN entries are present in the constructor configuration of the first peer.

```js
await rtc.handleIce('peer-1', firstCandidate)
const offerPromise = rtc.handleOffer('peer-1', offer)
await rtc.handleIce('peer-1', secondCandidate)
assert.deepEqual(pc.addedCandidates, [])
remoteDescription.resolve()
await offerPromise
assert.deepEqual(pc.addedCandidates, [firstCandidate, secondCandidate])
```

- [ ] **Step 2: Run the focused test and observe candidate loss**

Run: `node --test test/webrtc-ice.test.js`

Expected: FAIL because early candidates are discarded and runtime TURN configuration has no API.

- [ ] **Step 3: Add bounded per-peer candidate queues**

Keep at most 256 candidates per unknown/not-ready peer. Mark the remote description ready only after `setRemoteDescription` resolves, then drain in order. Clear queued candidates on `closePeer`/`close`; surface post-description candidate errors instead of silently treating them as timing races.

- [ ] **Step 4: Add runtime ICE server configuration**

Expose `setIceServers(servers)`. Merge validated room-provided TURN entries with the built-in STUN entries and apply the configuration before any peer is created. In `Player.vue`, call `rtc.setIceServers(msg.iceServers)` at the start of the `welcome` handler.

- [ ] **Step 5: Run focused and component tests and commit**

Run: `node --test test/webrtc-ice.test.js test/control-pulse.test.js`

Run: `npx vitest run test/components/player-crt.test.js`

Expected: all PASS.

Commit: `fix: retain ICE candidates during room negotiation`

### Task 3: Retry early guests and rebuild peers after signaling reconnects

**Files:**
- Modify: `src/views/Player.vue`
- Test: `test/components/player-crt.test.js`
- Test: `test/browser/player-toolbar.spec.mjs`

- [ ] **Step 1: Write failing slow-start and reconnect tests**

Prove that a guest joining before `portalRef`/the emulator is ready remains pending and is invited after `onBooted`. Prove that `signal.closed` clears every stale peer connection and remote-stream flag, then the next `welcome` creates fresh connections and data channels even when the remote peer ID is unchanged.

```js
signalHandlers['peer-joined']({ peer: guest })
assert.equal(startCallCount, 0)
await playerBooted()
assert.equal(startCallCount, 1)

signalHandlers.closed()
assert.equal(rtcCloseCount, 1)
signalHandlers.welcome(hostReconnectWelcome)
assert.equal(freshPeerConnectionCount, 1)
```

- [ ] **Step 2: Run the focused tests and observe permanent invite loss/stale peer reuse**

Run: `npx vitest run test/components/player-crt.test.js`

Expected: FAIL because `hostInviteGuest` returns permanently before readiness and `closed` only updates a status flag.

- [ ] **Step 3: Queue guests until the host is actually ready**

Maintain a bounded `pendingGuestIds` set. Add non-host peers from `welcome`/`peer-joined`, remove them on `peer-left`, and drain after `onBooted`. Remove an ID only after `rtc.startCall` succeeds; retain it across temporary portal/canvas absence without a one-shot 20-second deadline.

- [ ] **Step 4: Reset stale WebRTC state on signaling close**

On unexpected signal closure call `rtc.close()`, clear decoded-stream state and control-channel state, and show reconnecting status. The existing WebSocket reconnect/welcome path then creates fresh peer connections; keep intentional component unmount idempotent.

- [ ] **Step 5: Run component/browser regressions and commit**

Run: `npx vitest run test/components/player-crt.test.js`

Run: `npx playwright test test/browser/player-toolbar.spec.mjs`

Expected: all PASS.

Commit: `fix: reconnect room peers after slow starts and signal drops`

### Task 4: Verify, package, and deploy TURN-backed netplay

**Files:**
- Modify remotely: `/etc/turnserver.conf`
- Modify remotely: `/etc/default/coturn`
- Modify remotely: `/etc/childhood-arcade.env`
- Create remotely: `/srv/childhood-arcade/releases/<commit>`

- [ ] **Step 1: Run complete local verification**

Run: `npm test`

Run: `npm run build`

Run: `git diff --check`

Expected: zero failures, successful Vite build, no whitespace errors.

- [ ] **Step 2: Install and configure coturn on `203.0.113.10`**

Use a new random shared secret, public realm `arcade.example.com`, UDP/TCP listener `3478`, a narrow documented relay range, quotas, fingerprinting, and systemd enablement. Preserve every existing Nginx site and listener.

- [ ] **Step 3: Verify TURN from the separate application server**

Generate a time-limited credential and run coturn's client from `198.51.100.20` against `203.0.113.10` over UDP and TCP. Confirm an allocated relay address and bidirectional packets rather than relying only on an open port check.

- [ ] **Step 4: Deploy an immutable application release**

Create a high-compression archive from the verified commit, upload once, extract into a new release directory, keep mutable data shared, add `TURN_URLS`, `TURN_SHARED_SECRET`, and TTL to the mode-0600 environment file, atomically switch `/srv/childhood-arcade/current`, and restart only `childhood-arcade.service`.

- [ ] **Step 5: Verify production behavior and rollback readiness**

Check both systemd services are active/enabled, `/api/health` is 200 internally and publicly, Nginx configuration still passes, WebSocket welcome contains expiring TURN data but no shared secret, and a real two-peer browser probe selects a `relay` ICE candidate. Retain the prior release symlink target and coturn configuration backup for rollback.
