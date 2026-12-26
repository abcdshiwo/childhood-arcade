# Local 2P–4P Multiplayer & Gamepad Couch Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver 1P–4P local multiplayer keyboard & physical controller assignment (including `"1P Keyboard + 2P Single Gamepad"` exclusive assignment), eliminate solo RetroArch gamepad double-dispatch while adding Netplay guest left-stick hysteresis and `Guide / L3+R3` menu chords, and provide living-room 2D spatial gamepad UI navigation across Gallery and in-game overlays.

**Architecture:** Upgrade `useInputMapping.js` to a backward-compatible `players[1..4]` store emitting `input_max_users: 4` and `input_player{1..4}_joypad_index` (`0..3` or `99` when keyboard-only), refactor `useGamepads.js` into `'native' | 'guest' | 'paused'` polling modes with left-stick hysteresis (`0.45 / 0.30`), add a pure 2D spatial focus selector (`src/utils/spatialNav.js`) driven globally by `useGamepadUiNav.js`, and upgrade `InputSettings.vue` + `ControlPopover.vue` + `Player.vue` for 1P–4P configuration and multi-player arcade coin/start pulses.

**Tech Stack:** Vue 3, Vite 6, Nostalgist 0.21 (RetroArch v1.22.2 `rwebpad`), W3C Gamepad API, Node `node:test`, Vitest, Playwright.

---

## File Map

- **Create:**
  - `src/utils/spatialNav.js` — Pure 2D spatial focus target selector and overlay scope resolver.
  - `src/composables/useGamepadUiNav.js` — Global living-room couch-mode gamepad UI navigator (`D-Pad/Stick` move, `A` confirm, `B` close/back) dormant during unobstructed gameplay.
  - `test/multiplayer-mapping.test.js` — Unit tests for 1P–4P defaults, legacy storage migration, exclusive `padIndex` assignment, `1P Keyboard + 2P Gamepad` preset, and `retroarchConfig` generation.
  - `test/gamepad-polling.test.js` — Unit tests for `'native'` zero double-dispatch, `Guide / L3+R3` menu chord latching, `'guest'` analog stick hysteresis + D-Pad OR merging, and `'paused'` release cleanup.
  - `test/spatial-nav.test.js` — Unit tests for 2D grid/toolbar spatial focus selection and modal container confinement.
  - `test/components/multiplayer-settings.test.js` — Component tests for `1P..4P` tabs, physical controller assignment, `1P 键盘 + 2P 手柄` preset, hot-apply dirty detection, and `ControlPopover` 2P–4P arcade coin/start actions.
- **Modify:**
  - `src/composables/useInputMapping.js` — Add `players[1..4]`, `DEFAULT_PLAYER2_KEYBOARD`, `UNASSIGNED_JOYPAD_INDEX = 99`, `setPlayerPadIndex`, `applySplitKeyboardGamepadPreset`, `clearKeyboardKey`, and 4-player `retroarchConfig`.
  - `src/composables/useGamepads.js` — Export `createGamepadPoller` and `useGamepads` with `'native' | 'guest' | 'paused'` modes, `connectedPads` metadata, analog stick hysteresis, and menu chord callbacks.
  - `src/composables/useEmulator.js` & `src/components/emulator-portal/EmulatorPortal.vue` — Expose `pressButton(button, player, durationMs)` for unbound-keyboard 2P–4P arcade coin/start pulses.
  - `src/components/InputSettings.vue` — Add `1P..4P` segmented tabs, physical pad assignment selector, `1P 键盘 + 2P 手柄` preset button, per-key `×` clear button, and multi-pad button capture.
  - `src/components/emulator-portal/ControlPopover.vue` — Add solo Arcade `2P–4P` coin/start quick pulse buttons.
  - `src/views/Player.vue` — Wire mode-aware `useGamepads` + `onMenuToggle`, 1P–4P frozen key maps, Netplay host P2 isolation (`input_player2_joypad_index: 99`), and multi-player arcade coin/start pulses.
  - `src/components/AppHeader.vue`, `src/App.vue`, `src/assets/global.css` — Mount `useGamepadUiNav`, render connected controller badge in header, and style `[data-gamepad-nav="1"]` focus ring.

---

### Task 1: 1P–4P Multi-Player Input Mapping & Exclusive Gamepad Assignment

**Files:**
- Create: `test/multiplayer-mapping.test.js`
- Modify: `src/composables/useInputMapping.js`

- [ ] **Step 1: Write failing test `test/multiplayer-mapping.test.js`**
- [ ] **Step 2: Run `node --test test/multiplayer-mapping.test.js` to verify failure**
- [ ] **Step 3: Implement 1P–4P mapping store & `buildMultiPlayerRetroarchConfig` in `src/composables/useInputMapping.js`**
- [ ] **Step 4: Run `node --test test/multiplayer-mapping.test.js test/input-mapping.test.js` to verify pass**
- [ ] **Step 5: Commit**

---

### Task 2: Mode-Aware Gamepad Polling, Guest Analog Stick Hysteresis & Menu Chord

**Files:**
- Create: `test/gamepad-polling.test.js`
- Modify: `src/composables/useGamepads.js`

- [ ] **Step 1: Write failing test `test/gamepad-polling.test.js`**
- [ ] **Step 2: Run `node --test test/gamepad-polling.test.js` to verify failure**
- [ ] **Step 3: Implement `createGamepadPoller` and mode-aware `useGamepads` in `src/composables/useGamepads.js`**
- [ ] **Step 4: Run `node --test test/gamepad-polling.test.js` to verify pass**
- [ ] **Step 5: Commit**

---

### Task 3: 2D Spatial Focus Engine & Global Couch-Mode Gamepad UI Navigator

**Files:**
- Create: `test/spatial-nav.test.js`
- Create: `src/utils/spatialNav.js`
- Create: `src/composables/useGamepadUiNav.js`
- Modify: `src/components/AppHeader.vue`
- Modify: `src/App.vue`
- Modify: `src/assets/global.css`

- [ ] **Step 1: Write failing test `test/spatial-nav.test.js`**
- [ ] **Step 2: Run `node --test test/spatial-nav.test.js` to verify failure**
- [ ] **Step 3: Implement `spatialNav.js`, `useGamepadUiNav.js`, `AppHeader.vue` gamepad badge, `App.vue` hook, and `global.css` focus ring**
- [ ] **Step 4: Run `node --test test/spatial-nav.test.js && npm run test:component` to verify pass**
- [ ] **Step 5: Commit**

---

### Task 4: 1P–4P Multi-Player Control Center UI, Multi-Player Arcade Coin/Start & `Player.vue` Integration

**Files:**
- Create: `test/components/multiplayer-settings.test.js`
- Modify: `src/composables/useEmulator.js`
- Modify: `src/components/emulator-portal/EmulatorPortal.vue`
- Modify: `src/components/InputSettings.vue`
- Modify: `src/components/emulator-portal/ControlPopover.vue`
- Modify: `src/views/Player.vue`

- [ ] **Step 1: Write failing component test `test/components/multiplayer-settings.test.js`**
- [ ] **Step 2: Run `npx vitest run test/components/multiplayer-settings.test.js` to verify failure**
- [ ] **Step 3: Implement 1P–4P `InputSettings.vue`, `ControlPopover.vue` 2P–4P coin/start, `pressButton`, and `Player.vue` wiring**
- [ ] **Step 4: Run full verification suite (`npm audit --omit=dev && npm test && npm run build && node --check server/index.js`)**
- [ ] **Step 5: Commit**
