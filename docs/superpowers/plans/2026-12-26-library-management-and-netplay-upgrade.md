# Subproject D: Library Management & Netplay Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver multi-file batch ROM upload queueing, custom/in-game cover capture (`POST /api/roms/:id/thumbnail`) without contracted SQLite DDL mutations, granular console platform filtering + Recently Played in `Gallery.vue`, and Netplay 2P exclusive seat handoff + live WebRTC RTT latency indicators + online counts + quick chat phrases.

**Architecture:**
1. **Zero-DDL Content-Addressed Thumbnails**: `POST /api/roms/:id/thumbnail` validates PNG/JPEG/WebP magic bytes (`<= 5 MB`), deduplicates into `data/library-assets` via `contentStore.putBytes(..., kind: 'thumbnail')`, upserts `assets`, inserts `rom_asset_refs` (`matchKind: 'exact'`, `importBatchId: null`), updates `roms.activeThumbnailRefId`, and prunes superseded `importBatchId IS NULL` refs/unreferenced assets.
2. **Adaptive Batch Upload Queue**: `UploadDialog.vue` preserves single-file (+ variant parent picker) mode for 1 file and switches to a per-item configurable batch queue for `>= 2` files, executing `POST /api/roms/upload` serially so `contentStore.acquireMutationLock` never contends.
3. **Recently Played & Granular Platform Filter**: `useRecentPlays.js` tracks up to 24 `{ romId, playedAt }` records per user in `localStorage`; `Gallery.vue` adds a `最近游玩` tab and a `platform-filter` `<select>` alongside `core-filter` and `variant-filter`.
4. **Authoritative 2P Seat Handoff & WebRTC RTT**: `server/room-hub.js` manages per-room `p2PeerId` & `allowPlay` (`assign-p2`, `claim-p2`, `release-p2`, auto-seating first guest, releasing on leave) + `getOnlinePeerCount(code)`; `useWebRTC.js` passes sender `peerId` to `onDataMessage` and runs opt-in (`onLatency`) `ping`/`pong` RTT probes over `controls` DataChannel; `Player.vue` releases held P2 keys on every seat change and gates both Guest input capture and Host P2 dispatch.

**Tech Stack:** Vue 3 (`<script setup>`), Hono 4, Drizzle ORM + `better-sqlite3`, WebRTC `RTCDataChannel`, WebSocket (`ws`), Node `node:test`, Vitest, Playwright.

---

### Task 1: Custom ROM Thumbnail Upload API & Emulator Cover Frame Capture

**Files:**
- Modify: `server/routes/roms.js`
- Modify: `src/api/client.js`
- Modify: `src/composables/useEmulator.js`
- Modify: `src/components/emulator-portal/EmulatorPortal.vue`
- Create: `test/manual-thumbnail-api.test.js`
- Modify: `test/emulator-controls.test.js`

- [ ] **Step 1: Write failing tests in `test/manual-thumbnail-api.test.js` and `test/emulator-controls.test.js`**
  - Verify `POST /api/roms/:id/thumbnail` accepts valid PNG/JPEG/WebP magic bytes from owner or admin, rejects SVG/HTML/invalid headers (`400`), rejects `> 5 MB` (`413`), rejects non-owners (`403`), updates `thumbnailUrl` (`?v=<sha256>`) and `thumbnailMatchKind: 'exact'`, serves bytes via `GET /api/roms/:id/thumbnail?v=<sha256>`, and cleans up replaced unreferenced manual thumbnail assets without breaking contracted SQLite triggers.
  - Verify `useEmulator.captureCoverBlob()` returns a PNG `Blob` from `instance.screenshot()`.
- [ ] **Step 2: Run tests to verify RED**
  - Run: `node --test test/manual-thumbnail-api.test.js test/emulator-controls.test.js`
- [ ] **Step 3: Implement `POST /api/roms/:id/thumbnail`, `api.romUploadThumbnail`, and `captureCoverBlob`**
  - Add magic-byte detector (`detectThumbnailMime(bytes)` for PNG, JPEG, WebP) and `romRoutes.post('/:id/thumbnail', requireAuth, ...)` in `server/routes/roms.js`.
  - Add `romUploadThumbnail(id, blob)` in `src/api/client.js`.
  - Add `captureCoverBlob()` in `src/composables/useEmulator.js` and expose on `EmulatorPortal.vue`.
- [ ] **Step 4: Run tests to verify GREEN & commit**
  - Run: `node --test test/manual-thumbnail-api.test.js test/emulator-controls.test.js test/thumbnail-api.test.js`

---

### Task 2: Batch Drag-and-Drop ROM Upload Queue & Cover Upload UI

**Files:**
- Modify: `src/components/UploadDialog.vue`
- Modify: `src/views/MyRoms.vue`
- Modify: `src/components/emulator-portal/ControlPopover.vue`
- Modify: `src/views/Player.vue`
- Create: `test/components/upload-batch-and-cover.test.js`

- [ ] **Step 1: Write failing component tests in `test/components/upload-batch-and-cover.test.js`**
  - Test dropping 3 ROM files (`.nes`, `.gba`, `.sfc`) into `UploadDialog.vue`: auto-detects platforms, allows bulk/per-item platform override, uploads serially, emits `uploaded` per succeeded file, and retains failed items for retry.
  - Test `MyRoms.vue` cover thumbnail upload button (`[data-testid="upload-cover-btn"]`) calling `api.romUploadThumbnail`.
  - Test `ControlPopover.vue` `[data-testid="ctrl-set-cover"]` visibility (`canSetCover`) and event emission (`set-cover`).
- [ ] **Step 2: Run Vitest to verify RED**
  - Run: `npx vitest run test/components/upload-batch-and-cover.test.js`
- [ ] **Step 3: Implement batch upload queue & cover UI**
  - Upgrade `UploadDialog.vue` with multi-file queue state, single-file variant preservation, batch platform helper, and serial upload runner (`uploadRomRequest` injectable/XHR).
  - Add `4:3` mini cover preview + cover file upload action in `MyRoms.vue`.
  - Add `canSetCover` prop & `set-cover` action button in `ControlPopover.vue` and wire `onSetCurrentFrameAsCover` in `Player.vue`.
- [ ] **Step 4: Run Vitest to verify GREEN & commit**
  - Run: `npm run test:component`

---

### Task 3: Granular Platform Filter & Recently Played

**Files:**
- Create: `src/composables/useRecentPlays.js`
- Modify: `src/views/Gallery.vue`
- Modify: `src/views/Player.vue`
- Create: `test/recent-plays.test.js`
- Modify: `test/components/gallery.test.js`

- [ ] **Step 1: Write failing tests in `test/recent-plays.test.js` and `test/components/gallery.test.js`**
  - Verify `useRecentPlays` deduplicates, caps at 24 entries, orders newest-first, and isolates per user ID.
  - Verify `Gallery.vue` filters by specific console platform (`[data-testid="platform-filter"]`, e.g. `gba` vs `nes` under Nintendo) and displays/orders recently played ROMs under `[data-testid="recent-tab"]`.
- [ ] **Step 2: Run tests to verify RED**
  - Run: `node --test test/recent-plays.test.js; npx vitest run test/components/gallery.test.js`
- [ ] **Step 3: Implement `useRecentPlays.js`, `Gallery.vue` filters/tab, and `Player.vue` recording**
  - Create `src/composables/useRecentPlays.js`.
  - Wire `recordRecentPlay(romMeta.value?.id)` in `Player.vue` (`onBooted` & `onVideoPlaying`).
  - Add `recent` tab and `platform-filter` `<select>` in `src/views/Gallery.vue`.
- [ ] **Step 4: Run tests to verify GREEN & commit**
  - Run: `node --test test/recent-plays.test.js && npx vitest run test/components/gallery.test.js`

---

### Task 4: Netplay 2P Seat Handoff, DataChannel Ping Telemetry, Online Count & Quick Phrases

**Files:**
- Modify: `server/room-hub.js`
- Modify: `server/routes/rooms.js`
- Modify: `src/composables/useRoomSignal.js`
- Modify: `src/composables/useWebRTC.js`
- Modify: `src/components/emulator-portal/RoomPanel.vue`
- Modify: `src/views/Rooms.vue`
- Modify: `src/views/Player.vue`
- Create: `test/room-seat-and-ping.test.js`
- Modify: `test/components/room-panel-chat.test.js`
- Modify: `test/components/rooms-localization.test.js`

- [ ] **Step 1: Write failing tests in `test/room-seat-and-ping.test.js`, `test/components/room-panel-chat.test.js`, and `test/components/rooms-localization.test.js`**
  - Verify `room-hub.js` auto-seats first non-host guest as `p2PeerId`, keeps 2nd guest as spectator, handles host `assign-p2` (transfer & revoke to `null`), guest `release-p2` & `claim-p2`, `setRoomAllowPlay(code, false)` revocation, and `getOnlinePeerCount(code)`.
  - Verify `useWebRTC.js` forwards `(message, peerId)` in `onDataMessage`, measures `ping`/`pong` RTT via `onLatency(rttMs, peerId)` without polluting callers that omit `onLatency`, and cleans up ping timers on close.
  - Verify `RoomPanel.vue` renders P2 seat badges/handoff buttons, RTT latency indicator, and quick phrase buttons with cooldown; verify `Rooms.vue` renders `onlineCount`.
- [ ] **Step 2: Run tests to verify RED**
  - Run: `node --test test/room-seat-and-ping.test.js test/control-pulse.test.js; npx vitest run test/components/room-panel-chat.test.js test/components/rooms-localization.test.js`
- [ ] **Step 3: Implement 2P seat handoff, RTT ping/pong, online count, and quick phrases**
  - Upgrade `server/room-hub.js`, `server/routes/rooms.js`, `src/composables/useRoomSignal.js`, `src/composables/useWebRTC.js`.
  - Upgrade `RoomPanel.vue`, `Rooms.vue`, and `Player.vue` (including `heldNetplayP2Buttons` release on seat switch/disconnect and top-bar `.room-chip` RTT dot/ms).
- [ ] **Step 4: Run tests to verify GREEN & commit**
  - Run: `node --test test/room-seat-and-ping.test.js test/control-pulse.test.js test/room-signal.test.js && npm run test:component`

---

### Task 5: `README.md` v2 Feature Sync, Code Review & Full Verification

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update `README.md` v2 feature matrix**
  - Document multi-slot cloud/offline saves & non-blocking battery SRAM sync, 1P–4P local multiplayer & couch gamepad UI navigation, batch ROM upload queue & custom/in-game cover capture, granular platform filter & Recently Played, and Netplay 2P seat handoff + live WebRTC RTT indicator.
- [ ] **Step 2: Run sanitization, staged check, full 3-layer test suite & independent code review**
  - Run: `npm audit --omit=dev && npm test && npm run build && node --check server/index.js`
  - Run: `node --test test/repo-sanitization.test.js && npm run check:arcade-staged`
