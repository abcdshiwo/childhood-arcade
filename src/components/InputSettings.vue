<template>
  <Teleport to="body">
    <div class="is-overlay" @click.self="$emit('close')">
      <div class="is-panel" :data-gp-listening="(gpListening || gpCaptureCooldown) ? '1' : null">
        <header class="is-head">
          <div class="is-head-left">
            <h2>按键设置<span v-if="platformName" class="is-plat">· {{ platformName }}</span></h2>
            <span class="is-gp-badge" :class="{ online: connectedPads.length > 0 }">
              {{ connectedPads.length > 0 ? `已连接 ${connectedPads.length} 只手柄` : '未连接手柄' }}
            </span>
          </div>
          <button class="is-close" type="button" aria-label="关闭" @click="$emit('close')">×</button>
        </header>

        <div v-if="!isGuestMode" class="is-players">
          <div class="is-player-tabs">
            <button
              v-for="p in PLAYER_IDS"
              :key="p"
              type="button"
              class="is-ptab"
              :class="{ active: selectedPlayer === p }"
              :data-testid="`player-tab-${p}`"
              @click="selectPlayer(p)"
            >
              {{ p }}P
            </button>
          </div>
          <button
            type="button"
            class="is-preset-btn"
            data-testid="preset-kb-plus-pad"
            title="将 1P 设为纯键盘、2P 绑定第 1 只物理手柄，单手柄也能双人同屏"
            @click="onApplySplitPreset"
          >
            1P 键盘 + 2P 手柄
          </button>
        </div>

        <div v-if="!isGuestMode" class="is-pad-assign">
          <label class="is-pad-label" for="pad-assign-select">{{ selectedPlayer }}P 手柄归属</label>
          <select
            id="pad-assign-select"
            class="is-pad-select"
            data-testid="pad-assign-select"
            :value="currentPadValue"
            @change="onPadAssignChange"
          >
            <option value="none">无（仅使用键盘）</option>
            <option v-for="idx in [0, 1, 2, 3]" :key="idx" :value="String(idx)">
              手柄 #{{ idx + 1 }}{{ padDeviceSuffix(idx) }}
            </option>
          </select>
        </div>

        <div class="is-tabs">
          <button type="button" :class="{ active: tab === 'kb' }" @click="setTab('kb')">键盘映射</button>
          <button type="button" :class="{ active: tab === 'gp' }" @click="setTab('gp')">手柄按钮</button>
        </div>

        <section class="is-grid">
          <div v-for="b in relevantButtons" :key="b.key" class="is-row">
            <div class="is-label">
              <span class="is-btn" :class="`grp-${b.group}`">{{ b.label }}</span>
            </div>

            <div v-if="tab === 'kb'" class="is-slot-wrap">
              <button
                type="button"
                class="is-slot"
                :class="{ listening: listening === b.key }"
                @click="startListen(b.key)"
              >
                {{ listening === b.key ? '按一个键… (Esc 取消)' : (keyboardKeyLabel(currentKeyboard[b.key]) || '—') }}
              </button>
              <button
                v-if="currentKeyboard[b.key] && listening !== b.key"
                type="button"
                class="is-clear"
                :aria-label="`清空 ${b.label}`"
                title="清空该键位"
                @click="onClearKey(b.key)"
              >
                ×
              </button>
            </div>

            <template v-else>
              <button
                type="button"
                class="is-slot"
                :class="{ listening: gpListening === b.key }"
                @click="startGpListen(b.key)"
              >
                {{ gpListening === b.key ? '按手柄上的任意按钮…' : gamepadLabel(b.key) }}
              </button>
            </template>
          </div>
        </section>

        <p class="is-note">
          键位保存在当前浏览器，重新进入游戏后生效。<template v-if="canHotApply">也可点击下方「保存并立即应用」保留当前进度即刻生效。</template>
        </p>

        <footer class="is-foot">
          <button
            type="button"
            class="is-reset"
            @click="onResetCurrent"
          >
            重置 {{ selectedPlayer }}P {{ tab === 'kb' ? '键盘' : '手柄' }}
          </button>
          <div class="is-foot-right">
            <button
              v-if="canHotApply && isDirty"
              type="button"
              class="is-apply"
              data-testid="apply-input-now"
              @click="$emit('apply-now')"
            >
              保存并立即应用
            </button>
            <button type="button" class="is-done" @click="$emit('close')">
              {{ canHotApply && isDirty ? '稍后生效' : '完成' }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  useInputMapping,
  BUTTON_DEFS,
  PLAYER_IDS,
  keyboardKeyLabel,
  normalizeKeyboardKey,
} from '../composables/useInputMapping.js'
import { summarizeConnectedPads } from '../composables/useGamepads.js'
import { readPhysicalGamepads } from '../utils/physicalGamepads.js'
import { getPlatform } from '../constants/platforms.js'

const props = defineProps({
  platform: { type: String, default: null },
  canHotApply: { type: Boolean, default: false },
  isGuestMode: { type: Boolean, default: false },
  appliedSnapshot: { type: String, default: '' },
})
const emit = defineEmits(['close', 'apply-now'])

const {
  mapping,
  setKeyboard,
  clearKeyboardKey,
  setGamepad,
  setPlayerPadIndex,
  applySplitKeyboardGamepadPreset,
  resetKeyboard,
  resetGamepad,
} = useInputMapping()

const fallbackSnapshot = JSON.stringify(mapping.value)
const baselineSnapshot = computed(() => props.appliedSnapshot || fallbackSnapshot)
const isDirty = computed(() => JSON.stringify(mapping.value) !== baselineSnapshot.value)

const selectedPlayer = ref(1)
const tab = ref('kb')
const listening = ref(null)
const gpListening = ref(null)
const gpCaptureCooldown = ref(false)
const connectedPads = ref([])

const prevPressed = Object.create(null)

function snapshotPhysicalPadButtons() {
  const rawPads = readPhysicalGamepads().filter((p) => p && p.connected !== false)
  for (const pad of rawPads) {
    for (let i = 0; i < (pad.buttons?.length || 0); i++) {
      prevPressed[`${pad.index}:${i}`] = Boolean(pad.buttons[i]?.pressed)
    }
  }
}

function cancelListening() {
  listening.value = null
  gpListening.value = null
}

watch(
  () => props.isGuestMode,
  (guest) => {
    cancelListening()
    if (guest) selectedPlayer.value = 1
  },
  { immediate: true },
)

const currentPlayerConfig = computed(() => {
  const p = selectedPlayer.value
  return mapping.value?.players?.[p] || {
    keyboard: p === 1 ? mapping.value?.keyboard || {} : {},
    gamepad: p === 1 ? mapping.value?.gamepad || {} : {},
    padIndex: p === 1 ? 0 : null,
  }
})

const currentKeyboard = computed(() => currentPlayerConfig.value.keyboard || {})
const currentGamepad = computed(() => currentPlayerConfig.value.gamepad || {})
const currentPadValue = computed(() => {
  const idx = currentPlayerConfig.value.padIndex
  return typeof idx === 'number' ? String(idx) : 'none'
})

function selectPlayer(p) {
  selectedPlayer.value = p
  cancelListening()
}

function setTab(nextTab) {
  tab.value = nextTab
  cancelListening()
}

function padDeviceSuffix(idx) {
  const found = connectedPads.value.find((p) => p.index === idx)
  if (!found) return '（待接入）'
  const shortLabel = found.label.length > 20 ? `${found.label.slice(0, 20)}…` : found.label
  return ` · ${shortLabel}`
}

function onPadAssignChange(e) {
  cancelListening()
  const raw = e.target.value
  const nextIdx = raw === 'none' ? null : Number(raw)
  setPlayerPadIndex?.(selectedPlayer.value, Number.isInteger(nextIdx) ? nextIdx : null)
}

function onApplySplitPreset() {
  cancelListening()
  applySplitKeyboardGamepadPreset?.()
}

function onClearKey(btn) {
  cancelListening()
  if (typeof clearKeyboardKey === 'function') {
    clearKeyboardKey(btn, selectedPlayer.value)
  } else {
    setKeyboard(btn, '', selectedPlayer.value)
  }
}

function onResetCurrent() {
  cancelListening()
  if (tab.value === 'kb') resetKeyboard(selectedPlayer.value)
  else resetGamepad(selectedPlayer.value)
}

const relevantButtons = computed(() => {
  if (!props.platform) return BUTTON_DEFS
  const p = getPlatform(props.platform)
  const allowed = new Set(p?.buttons || BUTTON_DEFS.map((b) => b.key))
  const labels = p?.buttonLabels || {}
  const rows = BUTTON_DEFS
    .filter((b) => allowed.has(b.key))
    .map((b) => ({ ...b, label: labels[b.key] || b.label }))

  const groupOrder = { dpad: 0, face: 1, shoulder: 2, system: 3 }
  return rows.sort((a, b) => {
    const g = (groupOrder[a.group] ?? 9) - (groupOrder[b.group] ?? 9)
    if (g !== 0) return g
    if (a.group === 'dpad') return 0
    return String(a.label).localeCompare(String(b.label), undefined, { numeric: true })
  })
})
const platformName = computed(() => (props.platform ? getPlatform(props.platform).displayName : null))

function startListen(btn) {
  gpListening.value = null
  listening.value = btn
}

function startGpListen(btn) {
  listening.value = null
  // Snapshot already-held buttons so pressing A (button 0) via gamepad UI nav
  // does not immediately self-bind button 0 in the same animation frame (C5)!
  snapshotPhysicalPadButtons()
  gpListening.value = btn
}

function onKey(e) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (listening.value !== null || gpListening.value !== null) {
      cancelListening()
    } else {
      emit('close')
    }
    return
  }
  if (!listening.value) return
  e.preventDefault()
  e.stopPropagation()
  setKeyboard(listening.value, normalizeKeyboardKey(e.key, e.code, e.location), selectedPlayer.value)
  listening.value = null
}

let rafId = null
function pollGp() {
  const rawPads = readPhysicalGamepads().filter((p) => p && p.connected !== false)
  connectedPads.value = summarizeConnectedPads(rawPads)

  if (gpListening.value) {
    const assignedIdx = currentPlayerConfig.value.padIndex
    const candidatePads =
      typeof assignedIdx === 'number' && rawPads.some((p) => p.index === assignedIdx)
        ? rawPads.filter((p) => p.index === assignedIdx)
        : rawPads

    outer: for (const pad of candidatePads) {
      for (let i = 0; i < pad.buttons.length; i++) {
        const key = `${pad.index}:${i}`
        const pressed = Boolean(pad.buttons[i]?.pressed)
        // Skip Guide / Home (button 16) which is reserved for the menu chord (I5)
        if (i === 16) {
          prevPressed[key] = pressed
          continue
        }
        if (pressed && !prevPressed[key]) {
          if (assignedIdx === null && !props.isGuestMode) {
            setPlayerPadIndex?.(selectedPlayer.value, pad.index)
          }
          setGamepad(gpListening.value, i, selectedPlayer.value)
          gpListening.value = null
          gpCaptureCooldown.value = true
          prevPressed[key] = pressed
          break outer
        }
        prevPressed[key] = pressed
      }
    }
  } else {
    let anyPressed = false
    for (const pad of rawPads) {
      for (let i = 0; i < pad.buttons.length; i++) {
        const pressed = Boolean(pad.buttons[i]?.pressed)
        if (pressed) anyPressed = true
        prevPressed[`${pad.index}:${i}`] = pressed
      }
    }
    if (gpCaptureCooldown.value && !anyPressed) {
      gpCaptureCooldown.value = false
    }
  }
  rafId = requestAnimationFrame(pollGp)
}

function gamepadLabel(btn) {
  const idx = currentGamepad.value[btn]
  return typeof idx === 'number' ? `按钮 ${idx}` : '—'
}

onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  snapshotPhysicalPadButtons()
  rafId = requestAnimationFrame(pollGp)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  if (rafId) cancelAnimationFrame(rafId)
})
</script>

<style scoped>
.is-overlay {
  position: fixed; inset: 0; z-index: 200;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(6px);
  padding: 20px;
}
.is-panel {
  width: 460px; max-width: 100%; max-height: 88vh;
  display: flex; flex-direction: column;
  background: #141416;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  color: #fff;
  overflow: hidden;
}
.is-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
.is-head-left {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
}
.is-head h2 { margin: 0; font-size: 15px; font-weight: 600; }
.is-plat { color: rgba(255,255,255,0.5); font-weight: 400; margin-left: 6px; }
.is-gp-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.55);
}
.is-gp-badge.online {
  background: rgba(52, 199, 89, 0.2);
  color: #4ade80;
}
.is-close {
  width: 30px; height: 30px; border-radius: 50%;
  background: transparent; color: rgba(255,255,255,0.6);
  border: 0; cursor: pointer; font-size: 20px; line-height: 1;
}
.is-close:hover { background: rgba(255,255,255,0.08); color: #fff; }

.is-players {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 18px 8px;
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
.is-player-tabs {
  display: flex;
  gap: 4px;
}
.is-ptab {
  padding: 5px 12px;
  border-radius: 8px;
  border: 1px solid rgba(255,255,255,0.1);
  background: rgba(255,255,255,0.04);
  color: rgba(255,255,255,0.7);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.is-ptab.active {
  background: #6366f1;
  border-color: #818cf8;
  color: #fff;
}
.is-preset-btn {
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(99, 102, 241, 0.45);
  background: rgba(99, 102, 241, 0.16);
  color: #c7d2fe;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.is-preset-btn:hover {
  background: rgba(99, 102, 241, 0.28);
  color: #fff;
}

.is-pad-assign {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 18px;
  background: rgba(255,255,255,0.025);
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
.is-pad-label {
  font-size: 12px;
  color: rgba(255,255,255,0.72);
  white-space: nowrap;
}
.is-pad-select {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255,255,255,0.12);
  background: #1d1d21;
  color: #fff;
  font-size: 12px;
  font-family: inherit;
}

.is-tabs { display: flex; gap: 4px; padding: 10px 18px; border-bottom: 1px solid rgba(255,255,255,0.06); }
.is-tabs button {
  flex: 1;
  padding: 7px 12px;
  background: transparent;
  color: rgba(255,255,255,0.6);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
}
.is-tabs .active { background: rgba(10,132,255,0.22); border-color: rgba(10,132,255,0.5); color: #fff; }

.is-grid {
  flex: 1;
  overflow-y: auto;
  padding: 10px 18px;
  display: grid; grid-template-columns: 1fr; gap: 6px;
}
.is-row {
  display: grid; grid-template-columns: 80px 1fr; gap: 12px; align-items: center;
}
.is-label { display: flex; align-items: center; }
.is-btn {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 12px; font-weight: 600;
  background: rgba(255,255,255,0.08);
  color: #fff;
}
.grp-dpad     { background: rgba(99, 102, 241, 0.25); }
.grp-face     { background: rgba(255, 149, 0, 0.25); }
.grp-shoulder { background: rgba(52, 199, 89, 0.25); }
.grp-system   { background: rgba(255, 255, 255, 0.14); }

.is-slot-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}
.is-slot {
  flex: 1;
  text-align: left;
  padding: 8px 12px;
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 8px;
  color: #fff;
  font-family: ui-monospace, monospace;
  font-size: 12px;
  cursor: pointer;
}
.is-slot:hover { background: rgba(255,255,255,0.08); }
.is-slot.listening {
  background: rgba(10,132,255,0.22);
  border-color: rgba(10,132,255,0.5);
  color: #7ac7ff;
}
.is-clear {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid rgba(255,255,255,0.1);
  background: rgba(255,255,255,0.05);
  color: rgba(255,255,255,0.65);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  flex-shrink: 0;
}
.is-clear:hover {
  background: rgba(239, 68, 68, 0.22);
  color: #fca5a5;
}

.is-note {
  margin: 0;
  padding: 0 18px 12px;
  color: rgba(255,255,255,0.5);
  font-size: 12px;
  line-height: 1.5;
}

.is-foot {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid rgba(255,255,255,0.06);
}
.is-foot-right { display: flex; align-items: center; gap: 8px; }
.is-reset, .is-done, .is-apply {
  padding: 8px 14px; border-radius: 10px; font-size: 13px; font-weight: 600;
  cursor: pointer; border: 0;
}
.is-reset { background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.8); }
.is-reset:hover { background: rgba(255,255,255,0.14); }
.is-apply { background: #6366f1; color: #fff; }
.is-apply:hover { background: #4f46e5; }
.is-done  { background: rgba(10,132,255,0.3); color: #fff; }
.is-done:hover { background: rgba(10,132,255,0.45); }
</style>
