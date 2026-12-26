# Subproject B: Multi-Slot Save System, Battery SRAM Sync & Player Controls Upgrade — Design Specification

- **Date:** 2026-12-26
- **Repository:** `abcdshiwo/childhood-arcade`
- **Roadmap Phase:** Subproject B (Phase 2 of `A → B → C → D`)
- **Related Upstream Issues:** `#6` (Save feature usability), `#7` (Multi-slot & persistent progress), `#8` (In-game key remapping immediate effect & keymap visibility)

---

## 1. Context & Problem Statement

Following Subproject A (`0b3235b`), fresh deployments, manual uploads, session cookies, and room chat isolation work out of the box. During actual gameplay in `src/views/Player.vue`, four high-frequency user pain points remain:

1. **Single-Slot Overwrite & Opaque Save States (`Issues #6, #7`)**:
   - Even though `save_states.slot` in SQLite (`server/db/schema.js:145`) and `server/routes/saves.js` already support an integer `slot` column, the frontend only ever writes and reads `slot = 0` with no timestamps, no screenshot previews, no slot selection, and no `.state` file import/export.
   - Local fallback uses `localStorage` base64 strings, which fail on larger SFC / GBA / Arcade / PS1 save states due to browser 5 MB `localStorage` quotas.
2. **Lost In-Game Battery Saves (SRAM) & Exit Progress Loss**:
   - RPG / action-adventure games (e.g., Pokémon, Zelda, Castlevania, PS1 memory cards) write to RetroArch's virtual battery SRAM (`.srm`), which currently vanishes whenever the browser tab closes or refreshes.
   - Exiting a game via the top-bar Back button or `Esc` immediately destroys the emulator without syncing battery SRAM or capturing an automatic recovery save state.
   - Naively calling `nostalgist.saveSRAM()` hangs for 60 seconds (`waitForFile` 120 retries) on Arcade and non-battery ROMs that produce no `.srm` file.
3. **Missing Core Emulator Runtime Controls & Silent Netplay `RWebAudio` Stream**:
   - Players have no UI or desktop hotkeys for **Pause/Resume**, **Mute & Volume (`0%–100%`)**, **Fast-Forward**, or **Reset**, and any new top-bar controls must preserve the strict `320px` mobile viewport zero-overflow budget (`test/browser/player-toolbar.spec.mjs`).
   - RetroArch `v1.22.2` Emscripten cores output audio via `RWebAudio` (`AudioBufferSourceNode -> AudioContext.destination`) rather than legacy `SDL2.audio.scriptProcessorNode` or OpenAL `alcDevice.script`, causing `captureAudioStream()` in `useEmulator.js` to return `null` on modern cores.
4. **Key Remapping Requires Manual Exit/Re-Entry & No First-Time Keymap Hint (`Issue #8`)**:
   - Changing keys in `src/components/InputSettings.vue` forces the player to exit to the gallery, re-open the game, and lose unsaved progress before new RetroArch bindings take effect.
   - Desktop players launching a platform for the first time have no on-screen summary of the active keyboard bindings.

---

## 2. Approved Architecture & Design

### 2.1 Multi-Slot Save Drawer, Thumbnail Previews & `.state` Import/Export (Zero Schema Migration)

The contracted SQLite schema (`0001_arcade_library_contract.sql`) is hash-pinned by `assertContractedSchema`. Because `save_states.slot` is an unconstrained `INTEGER NOT NULL DEFAULT 0` with immutable build triggers (`save_states_build_identity_insert`), we partition slots cleanly without altering any SQL table definition:

- **Slot Partition**:
  - `slot = -1` (`SRAM_SLOT`): Dedicated to raw battery SRAM / memory card data (`sram.sav`). Excluded from save-state slot listings.
  - `slot = 0` (`AUTO_SAVE_SLOT`): Dedicated to automatic exit/background recovery save states. Backward-compatible with legacy single-slot `slot = 0` cloud saves.
  - `slot = 1..5` (`MANUAL_SAVE_SLOTS`): Five user-controlled manual save-state slots.
- **Backend Endpoints (`server/routes/saves.js`)**:
  - Strict slot validation helper `parseSaveSlot(raw, { allowSram = true } = {})`: accepts only integers in `[-1, 5]` (or `[0, 5]` when `allowSram = false`), returning HTTP `400` on invalid values.
  - `GET /api/saves/:romId/slots?buildId=<id>`: returns `{ slots, sram }` for the authenticated user and exact immutable `buildId`:
    - `slots`: array of active rows where `slot BETWEEN 0 AND 5`, sorted by `slot ASC`, each serialized with `{ id, romId, romBuildId, slot, size, updatedAt, hasThumbnail, thumbnailUrl }`.
    - `sram`: `{ exists: boolean, size: number | null, updatedAt: Date | number | null }` summarizing `slot = -1`.
  - `GET /api/saves/:romId?buildId=<id>&slot=<-1..5>` and `POST /api/saves/:romId?buildId=<id>&slot=<-1..5>`: retain raw binary `application/octet-stream` transport (`sram.sav` for `slot = -1`, `slot-${slot}.state` for `0..5`), preserving 100% compatibility with existing `api.saveLoad` / `api.saveUpload` tests.
  - `PUT /api/saves/:romId/thumbnail?buildId=<id>&slot=<0..5>` & `GET /api/saves/:romId/thumbnail?buildId=<id>&slot=<0..5>`:
    - Stores/serves the companion PNG screenshot (`<= 2 MiB`, verified PNG signature `89 50 4E 47 0D 0A 1A 0A`) at `SAVES_DIR/<userId>/<buildFingerprint>/slot-${slot}.png` with `Cache-Control: private, no-store`.
    - `DELETE /api/saves/:romId?buildId=<id>&slot=<-1..5>` removes both the `.state`/`sram.sav` file and any companion `slot-${slot}.png` before soft-deleting the DB row.
- **Client Storage Tier (`src/composables/useSaveSlots.js`)**:
  - Cloud-first for authenticated users, with automatic fallback to an IndexedDB database (`arcade-saves-v1`, store `records`, key `${buildId}:${coreArtifactFingerprint}:${contentManifestSha256}:${slot}`) capable of storing multi-megabyte `Blob` states, PNG thumbnails, and SRAM for unauthenticated guests (`guestPlayEnabled`) or offline fallback.
  - Seamlessly reads legacy `localStorage` `state:<buildId>:<coreFp>:<manifestSha>` into `slot = 0` when no IndexedDB `slot = 0` record exists yet.
- **UI (`src/components/emulator-portal/SaveDrawer.vue`)**:
  - Top-bar「存档」button (or `F2`) opens `SaveDrawer.vue` over the right edge of the player.
  - Displays:
    - Header with active manual slot indicator, **「退出时自动即时存档」** toggle (`localStorage` `player:autoSaveOnExit`, default `true`), and **「导入 .state 文件」** action (imports into currently selected manual slot `1..5` and loads immediately).
    - **Auto Slot (`slot = 0`)** card + **Manual Slots `1..5`** cards: 4:3 thumbnail preview (or stylized placeholder), slot title, relative/formatted timestamp, byte size, storage badge (`云端` / `本地`), and actions: **保存** (manual slots `1..5`), **读取**, **导出 `.state`**, **删除**.
  - Top-bar「读档」button (or `F8`) executes **Quick Load**: loads the most recently updated populated slot across `0..5` (preferring latest `updatedAt`), toasting the slot name and source (`已读档（槽位 2 · 云端）`).
  - `F5` executes **Quick Save** into `activeManualSlot` (default `1`, updated whenever the user saves to or selects a manual slot `1..5`), capturing both state and PNG thumbnail.

### 2.2 Non-Blocking Battery SRAM Sync & Seamless Exit Auto-Save

- **Boot-Time SRAM Injection**:
  - In `Player.vue` (solo or Netplay host; never guest), `resolveRuntimeArtifacts()` loads both the ROM/BIOS artifacts and `useSaveSlots.loadSram()` (`slot = -1`) in parallel. If an SRAM blob exists, it is passed via `:sram="initialSram"` to `EmulatorPortal.vue` -> `useEmulator.boot({ ..., sram })` -> `buildEmulatorOptions({ ..., sram })`.
- **Synchronous Non-Blocking VFS SRAM Extraction (`extractSram()`)**:
  - Implemented in `useEmulator.js` without `nostalgist.saveSRAM()`'s 60-second polling loop:
    1. Calls `inst.getEmscriptenModule()?._cmd_savefiles?.()` to flush any dirty SRAM in RetroArch C memory to Emscripten MEMFS synchronously.
    2. Reads `const sramPath = inst.getEmulator?.()?.sramFilePath` via `const fs = inst.getEmscriptenFS?.()`. Checks `fs.analyzePath?.(sramPath)?.exists` (or `try { fs.stat(sramPath) } catch { return null }`).
    3. If the file exists and `size > 0`, reads `Uint8Array` via `fs.readFile(sramPath)` in `< 0.5 ms`; otherwise returns `null` immediately.
  - `useSaveSlots` tracks the last synced byte digest (SHA-256 hex or length+byte comparison) so unchanged SRAM never triggers redundant network/IDB writes.
- **Lifecycle Hooks**:
  - Background interval every `30_000 ms` while `booted && !isGuestMode` syncs dirty SRAM silently.
  - `document` `visibilitychange` (`hidden`) triggers best-effort SRAM sync.
  - `goBack()` awaits `flushProgressBeforeExit()` bounded by a `1500 ms` `Promise.race` timeout before `router.push(...)`:
    1. Flushes dirty SRAM (`slot = -1`).
    2. If `autoSaveOnExit` is enabled (`true` by default) and `canSave` is true (`(isAuthed || !isRoomMode) && !isGuestMode`), captures `{ state, thumbnail }` via `portalRef.saveStateBundle()` (keeping `portalRef.saveState()` returning `state` `Blob` for backward compatibility) and writes `slot = 0`.

### 2.3 WebAudio Master Gain Bridge, `ControlPopover.vue` & Desktop Hotkeys

- **WebAudio Master Gain & Netplay Audio Tap (`src/utils/audioGainBridge.js`)**:
  - During `emu.start()` in `useEmulator.js`, a scoped `AudioContext` constructor wrapper intercepts the `AudioContext` instance created by RetroArch's `RWebAudio` driver (restoring `window.AudioContext` in `finally`).
  - On that `AudioContext`, `AudioNode.prototype.connect` (or instance `destination` routing via an overridden connect on `BufferSourceNode`s targeting `ctx.destination`) routes audio nodes targeting `ctx.destination` into a `busGainNode` (`gain = 1.0`):
    - `busGainNode -> speakerGainNode -> realDestination` (`speakerGainNode.gain.value = muted ? 0 : volume`).
    - `busGainNode -> mediaStreamDestination` (lazily attached when `captureAudioStream()` is called by Netplay host, with legacy `SDL2`/`AL` fallback preserved).
  - Benefits:
    - Real-time `0%–100%` volume slider and instant mute with zero clicks across all 18 cores.
    - Host local mute/volume adjustments do not mute the WebRTC audio stream sent to Netplay guests.
    - Fixes silent WebRTC host audio streaming on RetroArch `v1.22.2` `RWebAudio` cores.
- **Compact Top Bar & `ControlPopover.vue` (`320px` Budget Preserved)**:
  - `GameOverlay.vue` adds one icon button `控制菜单` (`data-testid="control-menu-button"`, `aria-label="控制菜单"`).
  - At `@media (max-width: 380px)`, `.player-bar` uses `gap: 3px; padding: 6px 3px;` and `.bar-btn` uses `min-width: 28px; padding: 3px;` so all 9 arcade controls (`9 * 28 + 8 * 3 + 6 = 282px < 320px`, leaving `38px` for `.bar-center`) remain strictly inside `320px` with zero horizontal scroll.
  - `ControlPopover.vue` provides:
    - **暂停 / 继续** (`pause()` / `resume()`, synced with `isPaused`; hidden/disabled for Netplay guests).
    - **静音开关 + 音量滑块 (`0%–100%`)** (persisted in `localStorage` `player:volume` = `100` default and `player:muted` = `'0'` default; controls `speakerGainNode` for solo/host and `remoteVideoRef` for Netplay guests).
    - **倍速快进（Fast-Forward）** (toggles `FAST_FORWARD` command on Nostalgist; disabled in Netplay room mode).
    - **重置游戏（Reset）** (first click arms `确认重置？` for 3 seconds; second click calls `restart()` and clears `isPaused`; disabled for Netplay guests).
    - **键位速查** (opens `KeymapHintOverlay.vue`).
- **Collision-Free Desktop Function Hotkeys**:
  - Handled in `Player.vue` capture listener when `!isEditableEventTarget(e.target)`, `!showInput`, and no `ctrlKey || altKey || metaKey` modifier is pressed, skipping any key currently bound in `player1KeyMap`:
    - `F5`: Quick Save to `activeManualSlot` (`1..5`)
    - `F8`: Quick Load latest slot (`0..5`)
    - `F2`: Toggle `SaveDrawer`
    - `F9`: Toggle Mute
    - `F10` or `Pause`: Toggle Pause / Resume (solo/host)
    - `Tab`: Hold-to-Fast-Forward (`keydown` activates if not already fast-forwarding, `keyup` deactivates; `e.preventDefault()` prevents focus loss; solo only)

### 2.4 Hot-Apply Key Remapping (`Issue #8`) & First-Time `KeymapHintOverlay.vue`

- **Zero-Progress-Loss Hot Apply (`InputSettings.vue` + `EmulatorPortal.vue`)**:
  - `InputSettings.vue` accepts `canHotApply: Boolean` (`booted && !isGuestMode`) and tracks `isDirty` by comparing live `mapping` JSON against the snapshot taken on mount.
  - When `canHotApply && isDirty`, the footer renders primary button **「保存并立即应用」** (`data-testid="apply-input-now"`) alongside **「稍后生效」** (`close`) and **「重置键盘/手柄」**.
  - Clicking **「保存并立即应用」** emits `apply-now` (while keeping the fallback hint `'键位保存在当前浏览器，重新进入游戏后生效。'` when `canHotApply` is false):
    1. `Player.vue` captures `state` via `portalRef.saveState()` and flushes dirty SRAM.
    2. Calls `freezeBootMappings()` so `player1KeyMap`, `player2KeyMap`, and `retroarchConfig` reflect the new bindings.
    3. Calls `await portalRef.reboot({ state })`: destroys the old Nostalgist instance, boots a fresh instance with the updated `retroarchConfig` (and latest SRAM), and loads `state` immediately after `start()` if `state` was captured.
    4. If hosting an active Netplay room with connected peers, refreshes `hostCaptureStream` tracks onto active `RTCPeerConnection` senders (or re-invites peers) so guests continue viewing seamlessly.
    5. Resets transient `isPaused` / `isFastForward` flags and toasts `新键位已立即生效`.
- **First-Time `KeymapHintOverlay.vue`**:
  - Non-blocking translucent HUD pill bar at the bottom of `.emu-frame` on desktop (`window.innerWidth >= 768`).
  - Auto-displays once per platform on first boot (`localStorage` key `player:keymap-hint-seen:<platform>`) for `4500 ms` (dismissible immediately via `×` or re-opened anytime from `ControlPopover.vue`).
  - Renders current platform-native button labels (`getPlatform(platform).buttonLabels`) paired with `keyboardKeyLabel(mapping.keyboard[key])`, plus `F5 快存 · F8 快读 · F2 存档槽 · Tab 加速`.

---

## 3. Testing & Verification Strategy

1. **Backend Multi-Slot, SRAM & Thumbnail API Tests (`test/save-slots-api.test.js`)**:
   - Verify `slot` validation (`-1..5` allowed; `-2`, `6`, `NaN` rejected with `400`).
   - Verify `slot = -1` SRAM upload/load appears under `sram` summary in `GET /api/saves/:romId/slots` without polluting `slots` (`0..5`).
   - Verify multi-slot (`0, 1, 2, 5`) upload, PNG thumbnail `PUT`/`GET` (rejecting non-PNG payloads), `slots` listing order, immutable build isolation, and `DELETE` cleaning up both `.state` and `.png`.
2. **Emulator Audio Bridge & Non-Blocking SRAM Unit Tests (`test/emulator-controls.test.js`)**:
   - Verify `createAudioGainBridge` intercepts `AudioContext` destination connections, scales `speakerGainNode` on `setVolume` / `setMuted`, and keeps `captureAudioStream()` live even when local speaker output is muted.
   - Verify `extractSram` synchronously reads dirty MEMFS SRAM after `_cmd_savefiles()` and returns `null` immediately without hanging when no SRAM file exists.
   - Verify `EmulatorPortal` / `useEmulator` `pause`, `resume`, `restart`, `toggleFastForward`, and `reboot({ state })` lifecycles.
3. **Component Tests (`test/components/save-drawer.test.js`, `test/components/control-popover.test.js`, `test/components/input-settings-hot-apply.test.js`)**:
   - Verify `SaveDrawer.vue` renders Auto + Slots 1–5, triggers save/load/delete/export/import, and persists `autoSaveOnExit`.
   - Verify `ControlPopover.vue` pause/resume, mute/volume slider, two-step reset confirmation, fast-forward toggle, and keymap hint trigger.
   - Verify `InputSettings.vue` reveals `保存并立即应用` when modified while `canHotApply` is true and emits `apply-now`.
4. **Real Chromium Browser Layout & Toolbar Regression (`test/browser/player-toolbar.spec.mjs`)**:
   - Verify all 9 arcade toolbar buttons fit strictly within a `320px` viewport (`scrollWidth === clientWidth === 320`) with zero clipping or overflow, while preserving Coin/Start pulse behavior for solo and guest roles.
