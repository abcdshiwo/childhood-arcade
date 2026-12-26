# Multi-Slot Save System, Battery SRAM Sync & Player Controls Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver multi-slot cloud/local save states (`Auto` + Slots `1–5`) with PNG thumbnail previews and `.state` import/export, non-blocking battery SRAM auto-sync with seamless exit auto-save, a `320px`-safe runtime control popover with WebAudio master gain volume/mute (also fixing Netplay `RWebAudio` host audio capture) and collision-free desktop hotkeys, plus zero-progress-loss hot apply on key remapping and a first-time desktop keymap hint overlay.

**Architecture:** Reuse the hash-pinned `save_states.slot` integer column (`slot = -1` for battery SRAM, `slot = 0` for auto-save, `slot = 1..5` for manual slots) with companion PNG files on disk and an IndexedDB client fallback (`arcade-saves-v1`). Wrap RetroArch `RWebAudio` `AudioContext` creation with a `MasterGain` + `MediaStreamDestination` bridge, extract dirty SRAM synchronously from Emscripten MEMFS after `_cmd_savefiles()` without polling, and wire compact overlay drawers/popovers and hot-reboot state preservation into `Player.vue`.

**Tech Stack:** Node.js 24+, Hono 4, SQLite (`better-sqlite3` + Drizzle ORM), Vue 3, Nostalgist 0.21 (RetroArch v1.22.2 Emscripten), WebAudio API, IndexedDB, Node `node:test`, Vitest, Playwright.

---

## File Map

- **Create:**
  - `src/composables/useSaveSlots.js` — Cloud + IndexedDB multi-slot (`0..5`) & battery SRAM (`-1`) manager with byte-digest dedupe and legacy `localStorage` read fallback.
  - `src/utils/audioGainBridge.js` — Scoped `AudioContext` wrapper inserting `busGainNode -> speakerGainNode -> destination` and `busGainNode -> mediaStreamDestination` for `RWebAudio` cores.
  - `src/components/emulator-portal/SaveDrawer.vue` — Slide-over drawer for Auto + Manual Slots `1–5`, thumbnails, `.state` export/import, and `autoSaveOnExit` toggle.
  - `src/components/emulator-portal/ControlPopover.vue` — Compact runtime popover for Pause/Resume, Mute + `0–100%` Volume, Fast-Forward, two-click Reset, and Keymap Hint trigger.
  - `src/components/emulator-portal/KeymapHintOverlay.vue` — Non-blocking first-time desktop keymap strip showing platform-native button labels and desktop hotkeys.
  - `test/save-slots-api.test.js` — Backend integration tests for slot range validation, SRAM (`slot = -1`), slots metadata listing, PNG thumbnails, and cleanup.
  - `test/save-slots-client.test.js` — Unit tests for `useSaveSlots` cloud/local fallback, newest-slot quick load, SRAM dedupe, and legacy `localStorage` migration.
  - `test/emulator-controls.test.js` — Unit tests for `createAudioGainBridge`, non-blocking `extractSram`, pause/resume/restart/fast-forward, and `reboot` state restoration.
  - `test/player-hotkeys.test.js` — Unit tests for collision-free desktop function hotkey routing (`F2/F5/F8/F9/F10/Pause/Tab`).
  - `test/components/save-drawer.test.js` — Component tests for `SaveDrawer.vue`.
  - `test/components/control-popover.test.js` — Component tests for `ControlPopover.vue`.
  - `test/components/input-settings-hot-apply.test.js` — Component tests for `InputSettings.vue` dirty tracking & `apply-now` emission.
- **Modify:**
  - `server/routes/saves.js` — Add `parseSaveSlot`, `GET /:romId/slots`, `PUT /:romId/thumbnail`, `GET /:romId/thumbnail`, stale thumbnail cleanup on state overwrite, and `sram.sav` naming for `slot = -1`.
  - `src/api/client.js` — Add `saveSlots`, `saveDelete`, `saveThumbnailUpload`, `saveThumbnailUrl`.
  - `src/composables/nostalgist.js` — Forward optional `sram` and `state` options in `buildEmulatorOptions`.
  - `src/composables/useEmulator.js` — Integrate `createAudioGainBridge`, `saveStateBundle`, `extractSram`, `pause`/`resume`, `restart`, `setFastForward`, `setVolume`/`setMuted`, and `reboot`.
  - `src/components/emulator-portal/EmulatorPortal.vue` — Accept `sram`, `volume`, `muted` props and expose new runtime control methods + `reboot`.
  - `src/components/emulator-portal/GameOverlay.vue` — Add `控制菜单` button (`data-testid="control-menu-button"`), paused LED state, and `320px`-safe button spacing.
  - `src/components/InputSettings.vue` — Add `canHotApply` prop, dirty state detection, and `保存并立即应用` (`apply-now`) button.
  - `src/views/Player.vue` — Wire `useSaveSlots`, boot/periodic/exit SRAM & auto-save flush, `SaveDrawer`, `ControlPopover`, `KeymapHintOverlay`, desktop hotkeys, and hot-apply reboot (with Netplay sender track refresh).
  - `test/components/game-overlay-crt.test.js` — Update toolbar `320px` CSS budget assertions and verify `control-menu-button`.
  - `test/browser/player-toolbar.spec.mjs` — Verify all 9 arcade controls remain strictly inside `320px` bounds (`scrollWidth === clientWidth === 320`) alongside new `api` mock methods.

---

### Task 1: Backend Multi-Slot, SRAM (`slot = -1`) & Companion PNG Thumbnail API

**Files:**
- Create: `test/save-slots-api.test.js`
- Modify: `server/routes/saves.js`
- Modify: `src/api/client.js`

- [ ] **Step 1: Write the failing test `test/save-slots-api.test.js`**

Test cases in `test/save-slots-api.test.js`:
1. Rejects out-of-range or non-integer `slot` values (`-2`, `6`, `abc`, `1.5`) with HTTP `400`.
2. Uploads SRAM (`slot = -1`) and manual save states (`slot = 0`, `slot = 2`, `slot = 5`), attaches a valid PNG thumbnail to `slot = 2` (rejecting non-PNG bytes with `400`), and verifies `GET /api/saves/:romId/slots?buildId=...` lists slots `[0, 2, 5]` (excluding `-1`) with `hasThumbnail: true` on `slot = 2` and `sram.exists === true`.
3. Overwriting `slot = 2` state clears its stale companion PNG thumbnail until a new thumbnail is uploaded; `DELETE /api/saves/:romId?buildId=...&slot=2` deletes both `.state` and `.png`.

- [ ] **Step 2: Run `node --test test/save-slots-api.test.js` to verify failure**

Run: `node --test test/save-slots-api.test.js`
Expected: FAIL (`404` on `/slots` and `/thumbnail`, `200` instead of `400` on invalid slot).

- [ ] **Step 3: Implement `server/routes/saves.js` & `src/api/client.js` enhancements**

In `server/routes/saves.js`:
- Add `export function parseSaveSlot(raw, { allowSram = true } = {})` validating integer in `[allowSram ? -1 : 0, 5]`.
- Add `const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])` and `const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024`.
- Add `GET /:romId/slots`, `GET /:romId/thumbnail`, and `PUT /:romId/thumbnail` routes before `GET /:romId`.
- Use `sram.sav` for `slot === -1` and `slot-${slot}.state` / `slot-${slot}.png` for `slot >= 0`.
- On `POST /:romId` (for `slot >= 0`), `try { unlinkSync(thumbnailPath) } catch {}` so overwritten states never display stale screenshots.
- On `DELETE /:romId`, unlink both state/sram file and companion `slot-${slot}.png`.

In `src/api/client.js`:
- Add `saveSlots(romId, buildId)`, `saveDelete(romId, buildId, slot = 0)`, `saveThumbnailUpload(romId, buildId, slot, blob)`, and `saveThumbnailUrl(romId, buildId, slot, updatedAt)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/save-slots-api.test.js test/rom-build-api.test.js test/emulator-canvas.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add server/routes/saves.js src/api/client.js test/save-slots-api.test.js
npm run check:arcade-staged
git commit -m "feat: add multi-slot save listing, SRAM slot, and PNG thumbnail endpoints"
```

---

### Task 2: Client Multi-Slot & SRAM Storage Manager (`useSaveSlots.js`)

**Files:**
- Create: `test/save-slots-client.test.js`
- Create: `src/composables/useSaveSlots.js`

- [ ] **Step 1: Write the failing test `test/save-slots-client.test.js`**

Test cases:
1. Authenticated mode lists cloud slots `0..5`, uploads state + PNG thumbnail on `saveToSlot(2, { state, thumbnail })`, updates `activeManualSlot` to `2`, and `quickLoadLatest()` picks the slot with the newest `updatedAt`.
2. Guest / offline fallback stores multi-slot blobs & thumbnails locally, migrates legacy `localStorage` `state:<buildId>:<coreFp>:<manifestSha>` into `slot = 0`, and deletes slots cleanly.
3. `syncSramIfChanged(bytes)` uploads `slot = -1` on first non-empty bytes, skips upload when called again with identical bytes, and uploads again when bytes mutate.

- [ ] **Step 2: Run `node --test test/save-slots-client.test.js` to verify failure**

Run: `node --test test/save-slots-client.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/composables/useSaveSlots.js`).

- [ ] **Step 3: Implement `src/composables/useSaveSlots.js`**

Implement `createSaveSlotsManager` and `useSaveSlots` supporting:
- Slots `0..5` metadata view (`slot = 0` labeled `'自动存档'`, `1..5` labeled `'槽位 1'..'槽位 5'`).
- IndexedDB store `arcade-saves-v1` with graceful in-memory fallback map when `globalThis.indexedDB` is absent.
- Legacy `localStorage` base64 reader for `slot = 0`.
- `loadSram()`, `syncSramIfChanged(bytesOrBlob)` with SHA-256 / byte-array equality check.
- `importSlotFile(slot, file)` and `exportSlotBlob(slot)`.
- Persistent `activeManualSlot` (`1..5`) and `autoSaveOnExit` (`true` default).

- [ ] **Step 4: Run `node --test test/save-slots-client.test.js` to verify pass**

Run: `node --test test/save-slots-client.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/composables/useSaveSlots.js test/save-slots-client.test.js
npm run check:arcade-staged
git commit -m "feat: add cloud and local multi-slot save and SRAM sync manager"
```

---

### Task 3: WebAudio Master Gain Bridge, Non-Blocking SRAM Extraction & Emulator Runtime Controls

**Files:**
- Create: `test/emulator-controls.test.js`
- Create: `src/utils/audioGainBridge.js`
- Modify: `src/composables/nostalgist.js`
- Modify: `src/composables/useEmulator.js`
- Modify: `src/components/emulator-portal/EmulatorPortal.vue`

- [ ] **Step 1: Write the failing test `test/emulator-controls.test.js`**

Test cases:
1. `withAudioGainBridge` intercepts an `AudioContext` created during `start()`, routes `source.connect(ctx.destination)` through `busGain -> speakerGain -> destination`, scales `speakerGain.gain.value` on `setVolume(0.4)` / `setMuted(true)`, and returns a live `captureStream()` tapped from `busGain` (unaffected by speaker mute).
2. `useEmulator.extractSram()` calls `Module._cmd_savefiles()`, reads MEMFS `sramFilePath` synchronously when non-empty, and returns `null` immediately without hanging when the file does not exist.
3. `useEmulator` supports `saveStateBundle()`, `pause()`, `resume()`, `restart()`, `setFastForward()`, and `reboot({ retroarchConfig, sram, state })` (passing `sram` and `state` into `prepareEmulator`).

- [ ] **Step 2: Run `node --test test/emulator-controls.test.js` to verify failure**

Run: `node --test test/emulator-controls.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/utils/audioGainBridge.js`).

- [ ] **Step 3: Implement `audioGainBridge.js`, `nostalgist.js`, `useEmulator.js` & `EmulatorPortal.vue`**

- Create `src/utils/audioGainBridge.js` exporting `installAudioContextCapture(targetGlobal = globalThis)`.
- Update `buildEmulatorOptions` in `src/composables/nostalgist.js` to pass `options.sram = sram` and `options.state = state` when provided.
- Update `src/composables/useEmulator.js` and `src/components/emulator-portal/EmulatorPortal.vue` to expose `saveState`, `saveStateBundle`, `extractSram`, `pause`, `resume`, `restart`, `setFastForward`, `toggleFastForward`, `setVolume`, `setMuted`, `reboot`, `isPaused`, and `isFastForward`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/emulator-controls.test.js test/emulator-canvas.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/audioGainBridge.js src/composables/nostalgist.js src/composables/useEmulator.js src/components/emulator-portal/EmulatorPortal.vue test/emulator-controls.test.js
npm run check:arcade-staged
git commit -m "feat: add WebAudio gain bridge, non-blocking SRAM extraction, and runtime controls"
```

---

### Task 4: `SaveDrawer.vue`, `ControlPopover.vue`, `KeymapHintOverlay.vue`, `InputSettings.vue` Hot-Apply & `GameOverlay.vue`

**Files:**
- Create: `src/components/emulator-portal/SaveDrawer.vue`
- Create: `src/components/emulator-portal/ControlPopover.vue`
- Create: `src/components/emulator-portal/KeymapHintOverlay.vue`
- Modify: `src/components/InputSettings.vue`
- Modify: `src/components/emulator-portal/GameOverlay.vue`
- Create: `test/components/save-drawer.test.js`, `test/components/control-popover.test.js`, `test/components/input-settings-hot-apply.test.js`
- Modify: `test/components/game-overlay-crt.test.js`

- [ ] **Step 1: Write failing component tests (`save-drawer.test.js`, `control-popover.test.js`, `input-settings-hot-apply.test.js`, `game-overlay-crt.test.js`)**

Test cases:
- `save-drawer.test.js`: renders Auto (`slot = 0`) + Manual Slots `1–5`, emits `save-slot`, `load-slot`, `delete-slot`, `export-slot`, `import-file`, and `update:autoSaveOnExit`.
- `control-popover.test.js`: emits `toggle-pause`, `toggle-mute`, `update:volume`, `toggle-fast-forward`, requires two clicks within 3s before emitting `reset-game`, and emits `show-keymap-hint`.
- `input-settings-hot-apply.test.js`: hides `apply-input-now` until a binding changes while `canHotApply` is true, then reveals `保存并立即应用` and emits `apply-now` on click.
- `game-overlay-crt.test.js`: verifies `[data-testid="control-menu-button"]` emits `toggle-controls`, reflects `isPaused` status indicator, and preserves `320px` toolbar CSS rules.

- [ ] **Step 2: Run `npm run test:component` to verify failure**

Run: `npm run test:component`
Expected: FAIL.

- [ ] **Step 3: Implement `SaveDrawer.vue`, `ControlPopover.vue`, `KeymapHintOverlay.vue` and update `InputSettings.vue` + `GameOverlay.vue`**

Implement clean dark-chrome components matching `RoomPanel.vue` / `GameOverlay.vue` visual tokens, keeping `320px` `.player-bar` buttons at `gap: 3px; padding: 6px 3px;` and `.bar-btn` `min-width: 28px; padding: 3px;` so 9 arcade buttons fit inside `320px` without overflow.

- [ ] **Step 4: Run `npm run test:component` and `test/emulator-canvas.test.js` to verify pass**

Run: `node --test test/emulator-canvas.test.js && npm run test:component`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/emulator-portal/SaveDrawer.vue src/components/emulator-portal/ControlPopover.vue src/components/emulator-portal/KeymapHintOverlay.vue src/components/InputSettings.vue src/components/emulator-portal/GameOverlay.vue test/components/save-drawer.test.js test/components/control-popover.test.js test/components/input-settings-hot-apply.test.js test/components/game-overlay-crt.test.js
npm run check:arcade-staged
git commit -m "feat: add multi-slot save drawer, control popover, keymap hint, and hot-apply settings UI"
```

---

### Task 5: `Player.vue` Full Integration, Desktop Hotkeys & `320px` Browser Toolbar Verification

**Files:**
- Create: `src/utils/playerHotkeys.js`
- Create: `test/player-hotkeys.test.js`
- Modify: `src/views/Player.vue`
- Modify: `test/browser/player-toolbar.spec.mjs`

- [ ] **Step 1: Write failing `test/player-hotkeys.test.js` and update `test/browser/player-toolbar.spec.mjs` for 9-button `320px` toolbar**

Test cases:
- `test/player-hotkeys.test.js`: maps `F5` (quick-save), `F8` (quick-load), `F2` (toggle-save-drawer), `F9` (toggle-mute), `F10`/`Pause` (toggle-pause), and `Tab` down/up (fast-forward hold), while ignoring editable targets, modifier combos (`Ctrl/Alt/Meta`), open `InputSettings` modal, or keys explicitly bound in `player1KeyMap`.
- `test/browser/player-toolbar.spec.mjs`: verifies `['返回', '投币', '开始', 'CRT 滤镜', '存档', '读档', '控制菜单', '按键设置', '全屏']` all stay strictly within `320px` (`scrollWidth === clientWidth === 320`) in real Chromium.

- [ ] **Step 2: Run `node --test test/player-hotkeys.test.js` to verify failure**

Run: `node --test test/player-hotkeys.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/utils/playerHotkeys.js`).

- [ ] **Step 3: Implement `src/utils/playerHotkeys.js` and wire `Player.vue`**

In `src/views/Player.vue`:
- Wire `useSaveSlots` for current `romMeta` & `activeBuild`:
  - Load initial `sram` alongside `resolveBuildArtifacts` before mounting `EmulatorPortal`.
  - Run `30s` periodic dirty SRAM sync + `visibilitychange` sync + `flushProgressBeforeExit()` (`1500ms` timeout guard) on `goBack()` / `onBeforeRouteLeave`.
  - Connect `SaveDrawer.vue` (top-bar `存档` / `F2`), quick load (top-bar `读档` / `F8`), and quick save (`F5`).
- Connect `ControlPopover.vue` (top-bar `控制菜单`), persisted volume/mute (`localStorage` `player:volume` / `player:muted`, controlling `EmulatorPortal` for solo/host and `remoteVideoRef` for Netplay guest), pause/resume, fast-forward, reset, and `KeymapHintOverlay.vue` (auto-shown once per platform on desktop boot).
- Connect `InputSettings` `@apply-now` -> capture state & flush SRAM -> `freezeBootMappings()` -> `portalRef.reboot({ retroarchConfig: retroarchConfig.value, sram, state })` -> refresh Netplay host stream if active -> toast `新键位已立即生效`.

- [ ] **Step 4: Run full verification suite**

Run: `npm audit --omit=dev && npm test && npm run build && node --check server/index.js`
Expected: 0 vulnerabilities, 100% Node + Component + Browser tests passing, clean production build.

- [ ] **Step 5: Commit**

```bash
git add src/utils/playerHotkeys.js src/views/Player.vue test/player-hotkeys.test.js test/browser/player-toolbar.spec.mjs
npm run check:arcade-staged
git commit -m "feat: integrate multi-slot saves, SRAM sync, hotkeys, and hot-apply controls into Player"
```
