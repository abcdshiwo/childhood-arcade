# Subproject C: Local 2P–4P Multiplayer & Gamepad Couch Mode — Design Specification

- **Date:** 2026-12-26
- **Repository:** `abcdshiwo/childhood-arcade`
- **Roadmap Phase:** Subproject C (Phase 3 of `A → B → C → D`)
- **Related Upstream Issues:** `#3` (Local 2-player / multi-player & physical controller experience)

---

## 1. Context & Problem Statement

Following Subproject A (`0b3235b`) and Subproject B (`7ae582a`), single-player emulation, multi-slot cloud/local saves, battery SRAM sync, and Netplay rooms work reliably. However, local same-screen multiplayer (`2P–4P`) and physical gamepad / living-room TV usage still suffer from four architectural limitations:

1. **Double Gamepad Dispatch & 1P-Only Hardcoding (`src/composables/useGamepads.js:26-43`)**:
   - RetroArch `v1.22.2` Emscripten cores compile with the native `rwebpad` Web Gamepad driver (`_emscripten_sample_gamepad_data` + `input_player%u_joypad_index` + `input_player%u_analog_dpad_mode = 1`).
   - Simultaneously, `useGamepads.js` polls `pad.index === 0` every animation frame and dispatches synthetic `window` `KeyboardEvent`s for 1P keys, causing **duplicate button triggers** in solo/host gameplay while ignoring `pad.index` `1..3` altogether.
2. **Missing Left Analog Stick in Netplay Guest Mode**:
   - Unlike local RetroArch `rwebpad`, Netplay guests stream `<video>` and forward inputs via `useGamepads.js` (`onButton` interceptor). Because `useGamepads.js` only reads `pad.buttons[]` and ignores `pad.axes[0..1]`, Netplay guests using analog sticks cannot move.
3. **No Local 2P–4P Keyboard Bindings or "1 Keyboard + 1 Gamepad" Assignment (`src/composables/useInputMapping.js`)**:
   - `useInputMapping.js` only generates `input_player1_*` config keys; `input_player2_*` is only injected when hosting an online Netplay room.
   - Two players sharing one PC with **one keyboard and one physical controller** cannot play 2P together because plugging in one gamepad forces `navigator.getGamepads()[0]` onto Player 1 alongside the keyboard unless `input_player1_joypad_index` can be unassigned (`99`) and `input_player2_joypad_index` assigned to `0`.
4. **No Couch / TV Gamepad UI Navigation**:
   - Living-room / TV players must keep a mouse or keyboard handy to pick games in `Gallery.vue`, switch tabs, or open/navigate in-game drawers (`ControlPopover`, `SaveDrawer`, `InputSettings`).

---

## 2. Approved Architecture & Design

### 2.1 1P–4P Multi-Player Mapping & Exclusive Physical Gamepad Assignment (`useInputMapping.js`)

- **Backward-Compatible Data Model**:
  - `mapping.value` stores:
    - `players`: `{ 1: PlayerConfig, 2: PlayerConfig, 3: PlayerConfig, 4: PlayerConfig }` where each `PlayerConfig` is `{ keyboard: Record<ButtonKey, string>, gamepad: Record<ButtonKey, number>, padIndex: 0 | 1 | 2 | 3 | null }`.
    - Top-level aliases `keyboard` (`players[1].keyboard`) and `gamepad` (`players[1].gamepad`) remain synchronized so all existing 1P consumers and unit tests (`test/input-mapping.test.js`, `test/components/player-crt.test.js`) remain 100% compatible.
  - Existing stored `input-mapping:<userId>` payloads with legacy `{ keyboard, gamepad }` automatically migrate into `players[1]` while seeding defaults for `players[2..4]`.
- **Collision-Free Default Profiles**:
  - **Player 1 (`padIndex: 0`)**: Keyboard `W/A/S/D` + `K/J/I/U` + `Q/E/Z/C` + `num1` (Select/Coin) + `enter` (Start).
  - **Player 2 (`padIndex: 1`)**: Keyboard `up/down/left/right` (Arrow keys) + `keypad1/keypad2/keypad5/keypad4` (`a/b/x/y`) + `keypad7/keypad9` (`l/r`) + `keypad0/keypad3` (`l2/r2`) + `divide` (Select/Coin) + `multiply` (Start). Zero key overlap with Player 1 defaults.
  - **Player 3 (`padIndex: 2`) & Player 4 (`padIndex: 3`)**: Keyboard unbound (`""` -> `'nul'` in RetroArch config, customizable on demand); standard W3C Xbox gamepad button map (`DEFAULT_GAMEPAD`).
- **Exclusive Physical Controller Assignment & `"1P Keyboard + 2P Gamepad #1"` Preset**:
  - `setPlayerPadIndex(player, padIndex)`: `padIndex` is `0 | 1 | 2 | 3 | null` (`null` = keyboard-only). If another player `other !== player` currently holds the same non-null `padIndex`, `players[other].padIndex` is automatically cleared to `null` (or swapped when applying presets) so one physical controller never drives two players simultaneously.
  - `applySplitKeyboardGamepadPreset()`: one-click preset setting `players[1].padIndex = null` (1P uses keyboard only) and `players[2].padIndex = 0` (2P uses Physical Gamepad #1).
- **Generated `retroarchConfig`**:
  - Emits `input_max_users: 4`.
  - For `p` in `1..4`:
    - Emits `input_player${p}_joypad_index`: `typeof players[p].padIndex === 'number' ? players[p].padIndex : UNASSIGNED_JOYPAD_INDEX` (`99`, outside browser `0..3` gamepad slots so RetroArch `rwebpad` ignores gamepads for that player).
    - Emits `input_player${p}_${key}` (`players[p].keyboard[key] || 'nul'`) and `input_player${p}_${key}_btn` (when `typeof players[p].gamepad[key] === 'number'`).
  - **Netplay Host Isolation**: When `isRoomMode && signalMe.value?.isHost`, `Player.vue` still overlays `buildPlayer2RetroarchConfig(player2KeyMap.value)` onto `retroarchConfig` and sets `input_player2_joypad_index: 99` so Player 2 is exclusively driven by the remote WebRTC guest without altering the user's saved local 2P settings.

### 2.2 Gamepad Polling Modes, Guest Analog Stick & Multi-Player Arcade Coin/Start

- **Mode-Aware `useGamepads.js`**:
  - Exposes live `connectedPads` metadata (`Array<{ index, id, label }>`) reactive across `gamepadconnected` / `gamepaddisconnected` and RAF polling.
  - Accepts `{ mode, onButton, onMenuToggle, guestPadIndex }`:
    - **`mode = 'native'` (Solo / Netplay Host active gameplay)**: Does **not** dispatch synthetic `KeyboardEvent`s for retropad buttons (eliminating double-input with RetroArch `rwebpad`). Only watches for the **Menu Chord** across any connected pad:
      - Rising edge of `Guide / Home` (`buttons[16]`) **OR** simultaneous hold of `L3 + R3` (`buttons[10].pressed && buttons[11].pressed`), invoking `onMenuToggle()` once per press latch (never colliding with Arcade `Select + Start`).
    - **`mode = 'guest'` (Netplay Guest gameplay)**: Polls the guest's active pad (`guestPadIndex` or first connected pad), translating both `pad.buttons[]` (via `players[1].gamepad` mapping) **and** left analog stick `pad.axes[0..1]` (with hysteresis deadzone: activate at `>= 0.45`, release at `< 0.30` for `left/right/up/down`, merged via logical OR with D-Pad buttons so stick release does not cancel held D-Pad and vice versa) into `onButton('down' | 'up', button)` calls over WebRTC DataChannel, plus `onMenuToggle()` on `Guide` / `L3+R3`.
    - **`mode = 'paused'` (When UI modal/drawer/popover is open)**: Suspends gameplay button forwarding and yields input to the global Gamepad UI Navigator (`§2.4`).
- **Local 2P–4P Arcade Coin & Start Quick Actions**:
  - In solo Arcade mode (`isArcade && !isRoomMode`), `ControlPopover.vue` adds a compact **`2P–4P 街机投币 / 开始`** row (`2P 投币`, `2P 开始`, and expandable/inline `3P/4P` triggers when configured) that dispatches a 150 ms key pulse for that player's frozen keyboard mapping (or `EmulatorPortal` programmatic `press({ button, player })` fallback when a player has no keyboard key bound for `select`/`start`!). Using `EmulatorPortal.pressButton(button, player)` (or mapped key pulse) ensures even a gamepad-only 3P/4P with unbound keyboard keys can coin-in from the UI!

### 2.3 1P–4P Multi-Player Control Center (`InputSettings.vue`)

- **Player Selector Bar (`1P` / `2P` / `3P` / `4P`)**:
  - Top segmented selector (`data-testid="player-tab-1"..4`; hidden/locked to `1P` when `isGuestMode` prop is true).
  - Live connected controller counter badge (`已连接 N 只手柄` / `未检测到手柄`).
- **Controller Assignment & One-Click Split Preset**:
  - Per-player `<select data-testid="pad-assign-select">` choosing between `无（仅使用键盘）` and `手柄 #1`..`手柄 #4` (displaying live device summary when connected, or `手柄 #N（待接入）` when unplugged).
  - Quick-action button **`1P 键盘 + 2P 手柄`** (`data-testid="preset-kb-plus-pad"`) calling `applySplitKeyboardGamepadPreset()`.
- **Smart Per-Player Key & Button Capture**:
  - Keyboard capture records into `selectedPlayer` (`1..4`), with a per-row `×` clear button allowing individual keys on `2P–4P` to be unbound (`""` -> `'nul'`) without blocking `Backspace` or `Delete` from being bound as gameplay keys.
  - Gamepad capture listens to the physical pad assigned to `selectedPlayer` (or if `padIndex === null`, pressing a button on *any* connected pad auto-assigns that pad's `index` to `selectedPlayer` and records the button!).
  - Retains full compatibility with Subproject B's **`保存并立即应用`** (`apply-now`) hot-reboot flow whenever any of `1P..4P` bindings or `padIndex` assignments change!

### 2.4 Living-Room Couch Mode: Global Gamepad 2D Spatial UI Navigation (`useGamepadUiNav.js`)

- **Activation Boundary (Zero Gameplay Interference)**:
  - Mounted once in `App.vue` via `useGamepadUiNav({ route })`.
  - **Active when**:
    1. Current route is NOT `Player` (`!route.meta?.fullscreen` — i.e., `Gallery`, `Rooms`, `MyRoms`, `Admin`, `Auth`), OR
    2. Current route IS `Player`, AND an overlay surface is open in the DOM (`[data-testid="control-popover"]`, `[data-testid="save-drawer"]`, `.is-panel` in `InputSettings`, or `.room-panel` in `RoomPanel`).
  - **Completely dormant** during active `Player` gameplay when no overlay surface is open.
- **Controls & Spatial Focus Engine (`src/utils/spatialNav.js`)**:
  - **Scope confinement**: When a modal/drawer/popover is open, candidate focusables are restricted to that topmost open container; otherwise candidates include visible interactive elements (`a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]`).
  - **Directional movement (`D-Pad` buttons `12..15` or Left Stick `axes[0..1]` with `0.5` threshold, initial press immediate + `320 ms` initial repeat delay + `110 ms` repeat interval)**:
    - Computes bounding rectangles and picks the best candidate in the requested half-plane (`up`, `down`, `left`, `right`) minimizing Euclidean primary-axis + weighted orthogonal-axis distance (`primaryDist + 2.5 * orthoDist`), calling `.focus()` and `.scrollIntoView({ block: 'nearest', inline: 'nearest' })`.
    - Sets `document.documentElement.dataset.gamepadNav = '1'` so global CSS highlights the focused element with a crisp high-contrast arcade focus ring (cleared on pointer/mouse move).
  - **Confirm (`A` / `buttons[0]`)**:
    - Activates `.click()` on the focused element (or focuses the first visible game card / primary control if nothing is focused yet).
  - **Back / Cancel (`B` / `buttons[1]`)**:
    - If an in-game popover/drawer/modal or dialog is open, dispatches `Escape` (closing the topmost overlay cleanly and returning focus to the emulator canvas!).
    - Else on non-Gallery pages (`/rooms`, `/my`, `/admin`), navigates back (`router.push('/')`).
  - **Header Status Pill (`AppHeader.vue`)**:
    - Displays a subtle controller icon badge (`data-testid="header-gamepad-badge"`) showing connected gamepad count (`1`..`4`) whenever `connectedPads.length > 0`.

---

## 3. Testing & Verification Strategy

1. **Multi-Player Mapping & Exclusive Pad Assignment Unit Tests (`test/multiplayer-mapping.test.js`)**:
   - Verify 1P & 2P default keyboard profiles have zero overlapping keys across all 14 buttons.
   - Verify legacy single-player `localStorage` JSON migrates cleanly to `players[1]` while populating `players[2..4]`.
   - Verify `setPlayerPadIndex` enforces exclusive ownership across `1P..4P`, `applySplitKeyboardGamepadPreset` configures `1P -> null (99)` and `2P -> 0`, and `retroarchConfig` emits `input_max_users: 4` and `input_player1..4_*`.
2. **Gamepad Polling, Analog Stick Hysteresis & Menu Chord Unit Tests (`test/gamepad-polling.test.js`)**:
   - Verify `mode = 'native'` never dispatches synthetic retropad `KeyboardEvent`s while firing `onMenuToggle` once on `Guide (16)` or `L3+R3 (10+11)` chord.
   - Verify `mode = 'guest'` translates `axes[0..1]` (`0.45` engage / `0.30` release) and merges D-Pad + stick state without premature keyup when one input remains held.
3. **2D Spatial Navigation Engine Unit Tests (`test/spatial-nav.test.js`)**:
   - Verify `pickNextSpatialTarget` navigates a 4-column card grid (`left/right/up/down`), jumps from grid top row to filter/tab controls, respects modal container scoping, and skips hidden/disabled elements.
4. **Component Tests (`test/components/multiplayer-settings.test.js`)**:
   - Verify `InputSettings.vue` switches `1P..4P` tabs, assigns physical controllers, applies the `1P 键盘 + 2P 手柄` preset, marks dirty state, and emits `apply-now`.
   - Verify `ControlPopover.vue` renders solo Arcade `2P` coin/start triggers and emits `arcade-player-control`.
5. **Full 3-Layer Regression (`npm test` + `npm run build`)**:
   - All existing Node, Component, and Playwright Chromium Browser tests continue to pass with zero regressions.
