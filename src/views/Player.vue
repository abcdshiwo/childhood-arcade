<template>
  <div ref="playerRef" class="player-page" @click="onBackgroundClick">
    <GameOverlay
      :title="displayName"
      :title-en="displayNameEn"
      :platform="platformInfo"
      :core-name="coreDisplayName[platformInfo.core] || platformInfo.core"
      :can-save="canUseSaves"
      :can-use-arcade-controls="isArcade"
      :arcade-controls-enabled="arcadeControlsEnabled"
      :can-toggle-crt="isArcade"
      :crt-enabled="crtEnabled"
      :is-paused="emulatorPaused"
      :controls-open="showControls"
      :saves-open="showSaves"
      @back="goBack"
      @fullscreen="onFullscreen"
      @keys="openInputSettings"
      @save-state="toggleSaveDrawer"
      @load-state="onQuickLoad"
      @coin="pressArcadeControl('select')"
      @start="pressArcadeControl('start')"
      @toggle-crt="toggleCrt"
      @toggle-controls="toggleControlsMenu"
    >
      <template #extras>
        <!-- Version switcher: only when this game has multi-version siblings -->
        <div v-if="!isRoomMode && siblings.length > 1" class="ver-switch" @click.stop>
          <button class="ver-btn" @click="versionMenuOpen = !versionMenuOpen">
            <span class="ver-cur">{{ currentVersionLabel }}</span>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <div v-if="versionMenuOpen" class="ver-menu">
            <button
              v-for="v in siblings"
              :key="v.id"
              class="ver-item"
              :class="{ active: v.id === romMeta?.id }"
              @click="switchVersion(v)"
            >{{ v.id === (romMeta?.parentRomId ?? romMeta?.id) ? '原版' : (v.versionLabel || '变体') }}</button>
          </div>
        </div>

        <button v-if="isRoomMode" class="room-chip" :class="{ active: showRoom }" @click="showRoom = !showRoom" title="房间">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
          <span class="chip-count">{{ Object.keys(signalPeers).length }}</span>
          <span
            v-if="primaryRoomPingMs !== null"
            class="chip-ping"
            :class="pingQualityClass(primaryRoomPingMs)"
          >
            {{ primaryRoomPingMs }}ms
          </span>
        </button>
      </template>
    </GameOverlay>

    <div class="emu-area">
      <div class="emu-frame">
        <!-- Host / solo: real Nostalgist emulator.
             Only render when we KNOW we're solo or the host. If we're in a
             room but role is still unknown (welcome not arrived yet), show
             the waiting-guest view instead — starting the emulator for a
             future guest wastes cores + triggers an unmount race. -->
        <EmulatorPortal
          v-if="emulatorReady"
          ref="portalRef"
          class="crt-display"
          :class="{ 'crt-enabled': crtEnabled }"
          :core="platformInfo.core"
          :core-js-url="platformInfo.coreJsUrl"
          :core-wasm-url="platformInfo.coreWasmUrl"
          :rom="rom"
          :bios="bios"
          :sram="initialSram"
          :volume="audioVolume / 100"
          :muted="audioMuted"
          :retroarch-config="retroarchConfig"
          @booted="onBooted"
          @error="(err) => { fatalError = err?.message || '模拟器启动失败' }"
        />

        <div v-else-if="isRoomMode && roomPasswordRequired" class="emu-error">
          <form class="error-card room-pw-card" @submit.prevent="submitDirectRoomPassword">
            <p class="room-pw-title">房间 {{ roomCode }} 需要密码</p>
            <input
              v-model="roomPasswordDraft"
              type="password"
              class="input room-pw-input"
              data-testid="direct-room-password-input"
              placeholder="输入房间密码"
              autofocus
              required
              @keydown.stop
              @keyup.stop
            />
            <p v-if="roomPasswordError" class="room-pw-err">{{ roomPasswordError }}</p>
            <div class="room-pw-actions">
              <button type="button" class="btn" @click="goBack">返回大厅</button>
              <button
                type="submit"
                class="btn btn-primary"
                data-testid="direct-room-password-submit"
                :disabled="roomPasswordBusy || !roomPasswordDraft"
              >
                {{ roomPasswordBusy ? '验证中…' : '进入房间' }}
              </button>
            </div>
          </form>
        </div>

        <div v-else-if="fatalError" class="emu-error">
          <div class="error-card">
            <p>{{ fatalError }}</p>
            <button class="btn btn-primary" @click="goBack">{{ isRoomMode ? '返回大厅' : '返回列表' }}</button>
          </div>
        </div>

        <!-- Guest (or role not yet determined in a room): remote video stream -->
        <div
          v-else-if="isRoomMode && !isHostMode"
          class="guest-view crt-display"
          :class="{ 'crt-enabled': crtEnabled }"
        >
          <video
            ref="remoteVideoRef"
            class="remote-video"
            :class="{ 'stream-visible': remoteStreamActive }"
            autoplay
            playsinline
            muted
            @playing="onVideoPlaying"
          ></video>
          <!-- Waiting overlay: connecting / no stream yet -->
          <div v-if="!remoteStreamActive" class="guest-waiting">
            <div class="spinner"></div>
            <p>{{ !signalMe ? '正在进入房间…' : (hasHostInRoom ? '等待主机画面…' : '等待房主进入房间…') }}</p>
            <p class="muted">{{ connectionStatus }}</p>
          </div>
          <!-- Mute badge: auto-start is always muted to bypass browser autoplay
               policy; this chip lets the user opt in to audio with a tap. -->
          <button v-if="remoteStreamActive && isMuted" class="unmute-chip" @click="unmuteRemote">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6"/></svg>
            点击取消静音
          </button>
        </div>

        <div v-else class="emu-loading">
          <div class="loading-stack">
            <div class="loading-glow"></div>
            <div class="spinner"></div>
          </div>
          <p class="emu-loading-title">
            <span class="dot" style="--i:0"></span><span class="dot" style="--i:1"></span><span class="dot" style="--i:2"></span>
            INSERT COIN
          </p>
          <p class="emu-loading-game">{{ displayName }}</p>
          <p v-if="displayNameEn" class="emu-loading-game-en">{{ displayNameEn }}</p>
          <p class="emu-loading-sub">{{ loadingSub }}</p>
          <button v-if="loadingSlow" class="btn btn-sm emu-loading-retry" @click="reloadPage">长时间未加载，点此刷新</button>
        </div>

        <KeymapHintOverlay
          :open="showKeymapHint"
          :platform="romMeta?.platform || 'arcade'"
          :keyboard-mapping="player1KeyMap"
          :can-save="canUseSaves"
          :show-fast-forward-hint="!isRoomMode"
          @close="dismissKeymapHint"
        />
      </div>
    </div>

    <Transition name="hint">
      <div v-if="showRotateHint" class="rotate-hint" @click="showRotateHint = false">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M12 18h.01"/></svg>
        横屏体验更佳
      </div>
    </Transition>

    <Transition name="hint">
      <div v-if="toastText" class="toast">{{ toastText }}</div>
    </Transition>

    <!-- Virtual pad: host/solo on touch devices, or guest that's allowed to play -->
    <VirtualGamepad
      v-if="(rom && !isGuestMode) || (isGuestMode && canGuestPlay)"
      :platform="romMeta?.platform"
      :on-button="guestButtonInterceptor"
    />

    <RoomPanel
      v-if="isRoomMode"
      :open="showRoom"
      :code="roomCode"
      :connected="signalConnected"
      :is-host="isHostMode"
      :allow-play="roomAllowPlay"
      :me-peer-id="signalMe?.peerId"
      :p2-peer-id="p2PeerId"
      :latencies="peerLatencies"
      :peers="signalPeers"
      :chat="signalChat"
      @close="showRoom = false"
      @send="(t) => signal?.sendChat(t)"
      @assign-p2="(peerId) => signal?.assignP2?.(peerId)"
      @claim-p2="() => signal?.claimP2?.()"
      @release-p2="() => signal?.releaseP2?.()"
    />

    <SaveDrawer
      v-if="canUseSaves"
      :open="showSaves"
      :slots="saveManager.slots.value"
      :sram-info="saveManager.sramInfo.value"
      :active-manual-slot="saveManager.activeManualSlot.value"
      :auto-save-on-exit="saveManager.autoSaveOnExit.value"
      :busy-slot="busySaveSlot"
      @close="showSaves = false; refocusEmulatorCanvas()"
      @select-slot="(s) => saveManager.setActiveManualSlot(s)"
      @save-slot="onSaveToSlot"
      @load-slot="onLoadFromSlot"
      @delete-slot="onDeleteSlot"
      @export-slot="onExportSlot"
      @import-file="onImportSlotFile"
      @update:auto-save-on-exit="(v) => saveManager.setAutoSaveOnExit(v)"
    />

    <ControlPopover
      :open="showControls"
      :is-paused="emulatorPaused"
      :is-muted="effectiveMuted"
      :volume="audioVolume"
      :is-fast-forward="emulatorFastForward"
      :can-control-emulation="!isGuestMode && booted"
      :can-fast-forward="!isRoomMode && !isGuestMode && booted"
      :show-local-arcade-multiplayer="isArcade && !isRoomMode && booted"
      :can-set-cover="canSetCover"
      :setting-cover="settingCover"
      @close="showControls = false; refocusEmulatorCanvas()"
      @toggle-pause="onTogglePause"
      @toggle-mute="onToggleMute"
      @update:volume="onUpdateVolume"
      @toggle-fast-forward="onToggleFastForward"
      @reset-game="onResetGame"
      @show-keymap-hint="openKeymapHintFromMenu"
      @arcade-player-control="pressLocalPlayerArcadeControl"
      @set-cover="onSetCurrentFrameAsCover"
    />

    <InputSettings
      v-if="showInput"
      :platform="romMeta?.platform"
      :is-guest-mode="Boolean(isRoomMode && !isHostMode)"
      :can-hot-apply="booted && !isGuestMode && !applyingInput"
      :applied-snapshot="appliedInputSnapshot"
      @close="showInput = false; refocusEmulatorCanvas()"
      @apply-now="onHotApplyInput"
    />
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, computed, watch, nextTick, reactive, shallowRef } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { api } from '../api/client.js'
import { getPlatformInfo } from '../data/config.js'
import { getArcadeTitle } from '../utils/arcadeTitles.js'
import { isEditableEventTarget } from '../utils/editableTarget.js'
import { resolvePlayerHotkey } from '../utils/playerHotkeys.js'
import { useSaveSlots, slotLabel } from '../composables/useSaveSlots.js'
import {
  createArtifactGenerationGuard,
  resolveBuildArtifacts,
} from '../composables/nostalgist.js'
import { coreDisplayName } from '../constants/cores.js'
import {
  useInputMapping,
  UNASSIGNED_JOYPAD_INDEX,
  buildPlayer2KeyMap,
  buildPlayer2RetroarchConfig,
  keyboardEventInit,
  normalizeKeyboardKey,
  resolveEffectiveLocalPlayerKeyMaps,
} from '../composables/useInputMapping.js'
import { setNativeGamepadMask } from '../utils/physicalGamepads.js'
import { useAuth } from '../composables/useAuth.js'
import { useRecentPlays } from '../composables/useRecentPlays.js'
import { useRoomSignal } from '../composables/useRoomSignal.js'
import { useWebRTC } from '../composables/useWebRTC.js'
import { useGamepads } from '../composables/useGamepads.js'
import EmulatorPortal from '../components/emulator-portal/EmulatorPortal.vue'
import GameOverlay from '../components/emulator-portal/GameOverlay.vue'
import VirtualGamepad from '../components/emulator-portal/VirtualGamepad.vue'
import RoomPanel from '../components/emulator-portal/RoomPanel.vue'
import SaveDrawer from '../components/emulator-portal/SaveDrawer.vue'
import ControlPopover from '../components/emulator-portal/ControlPopover.vue'
import KeymapHintOverlay from '../components/emulator-portal/KeymapHintOverlay.vue'
import InputSettings from '../components/InputSettings.vue'

const props = defineProps({ id: String })
const router = useRouter()
const route = useRoute()
const { retroarchConfig: inputCfg, mapping } = useInputMapping()
const { user: authUser, isAuthed, loading: authLoading } = useAuth()
const { recordRecentPlay } = useRecentPlays()
const player1KeyMap = shallowRef({ ...(mapping.value?.players?.[1]?.keyboard || mapping.value?.keyboard || {}) })
const player2KeyMap = shallowRef(buildPlayer2KeyMap(player1KeyMap.value))
const localPlayerKeyMaps = shallowRef(
  resolveEffectiveLocalPlayerKeyMaps(
    mapping.value?.players || { 1: { keyboard: player1KeyMap.value } },
  ),
)
const appliedInputSnapshot = ref(JSON.stringify(mapping.value || {}))
const gamepadOverlayMaskToken = Symbol('player-overlay-mask')

// -- State --
const playerRef = ref(null)
const portalRef = ref(null)
const remoteVideoRef = ref(null)
const showRotateHint = ref(false)
const showInput = ref(false)
const showRoom = ref(false)
const showSaves = ref(false)
const showControls = ref(false)
const showKeymapHint = ref(false)
const busySaveSlot = ref(null)
const applyingInput = ref(false)
const settingCover = ref(false)
const toastText = ref('')
const fatalError = ref(null)
const romMeta = ref(null)
const remoteStreamActive = ref(false)
const remoteStreamPlaying = ref(false)
const isMuted = ref(true)
const VOLUME_STORAGE_KEY = 'player:volume'
const MUTED_STORAGE_KEY = 'player:muted'
function readStoredVolume() {
  try {
    const raw = localStorage?.getItem?.(VOLUME_STORAGE_KEY)
    if (raw != null && raw !== '') {
      const n = Number(raw)
      if (Number.isFinite(n)) return Math.min(100, Math.max(0, Math.round(n)))
    }
  } catch {}
  return 100
}
function readStoredMuted() {
  try {
    return localStorage?.getItem?.(MUTED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}
const audioVolume = ref(readStoredVolume())
const audioMuted = ref(readStoredMuted())
const connectionStatus = ref('建立连接…')
const booted = ref(false)
const controlsChannelOpen = ref(false)
const loadingSlow = ref(false)
const CRT_STORAGE_KEY = 'player:crt:arcade'
const crtEnabled = ref(false)
let slowTimer = null
let sramSyncTimer = null
let keymapHintTimer = null
let unregisterRouterGuard = null
let exiting = false
const CONTROL_PULSE_MS = 150
const activeControlPulses = new Map()
const guestControlLocks = new Map()

// Room mode
const roomCode = (route.query.room || '').toString().toUpperCase() || null
const isRoomMode = !!roomCode
let signal = null
const signalConnected = ref(false)
const signalMe = ref(null)
const signalPeers = reactive({})
const peerLatencies = reactive({})
const signalChat = ref([])
const roomInfo = ref(null)
const p2PeerId = ref(null)
const p2SeatManaged = ref(false)
const liveRoomAllowPlay = ref(null)
const hasTurnRelay = ref(false)
const pendingRemoteStream = shallowRef(null)
const roomPasswordRequired = ref(false)
const roomPasswordDraft = ref('')
const roomPasswordError = ref('')
const roomPasswordBusy = ref(false)

function readRoomPassword(code) {
  if (!code) return ''
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage?.getItem === 'function') {
      return sessionStorage.getItem(`room:${code}:pw`) || ''
    }
  } catch {}
  return ''
}

function writeRoomPassword(code, pw) {
  if (!code) return
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage?.setItem === 'function') {
      sessionStorage.setItem(`room:${code}:pw`, pw)
    }
  } catch {}
}

function clearRoomPassword(code) {
  if (!code) return
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage?.removeItem === 'function') {
      sessionStorage.removeItem(`room:${code}:pw`)
    }
  } catch {}
}

function promptRoomPassword(errMsg = '') {
  roomPasswordRequired.value = true
  roomPasswordError.value = errMsg
  fatalError.value = null
  try { rtc?.close() } catch {}
  try { signal?.close() } catch {}
}

const hasHostInRoom = computed(() => Object.values(signalPeers).some((p) => p?.isHost))
const heldNetplayP2Buttons = new Set()
const pendingGuestIds = new Set()
const MAX_PENDING_GUESTS = 256
const MAX_GUEST_RECONNECT_ATTEMPTS = 5
const GUEST_RECONNECT_BASE_MS = 250
const guestReconnectAttempts = new Map()
const guestReconnectTimers = new Map()
let drainingGuestInvites = false
let hostCaptureStream = null
let hostCaptureCanvas = null
const isHostMode = computed(() => isRoomMode && !!signalMe.value?.isHost)
const isGuestMode = computed(() => isRoomMode && signalMe.value && !signalMe.value.isHost)
const roomAllowPlay = computed(() => {
  if (liveRoomAllowPlay.value !== null) return Boolean(liveRoomAllowPlay.value)
  return roomInfo.value?.allowPlay !== false
})
const canGuestPlay = computed(() => {
  if (!roomAllowPlay.value) return false
  if (isGuestMode.value && p2SeatManaged.value) {
    return Boolean(p2PeerId.value && p2PeerId.value === signalMe.value?.peerId)
  }
  return true
})
const primaryRoomPingMs = computed(() => {
  if (!isRoomMode) return null
  if (isHostMode.value) {
    if (p2PeerId.value && Number.isFinite(peerLatencies[p2PeerId.value])) {
      return Math.round(peerLatencies[p2PeerId.value])
    }
    const vals = Object.values(peerLatencies).filter(Number.isFinite)
    return vals.length ? Math.round(Math.min(...vals)) : null
  }
  const hostPeer = Object.values(signalPeers).find((p) => p?.isHost)
  if (hostPeer && Number.isFinite(peerLatencies[hostPeer.id])) {
    return Math.round(peerLatencies[hostPeer.id])
  }
  const vals = Object.values(peerLatencies).filter(Number.isFinite)
  return vals.length ? Math.round(vals[0]) : null
})

function pingQualityClass(ms) {
  if (ms <= 60) return 'ping-good'
  if (ms <= 140) return 'ping-fair'
  return 'ping-poor'
}

function isAuthorizedP2Sender(fromPeerId) {
  if (!roomAllowPlay.value) return false
  if (!p2SeatManaged.value) return true
  return Boolean(p2PeerId.value && fromPeerId === p2PeerId.value)
}

function syncRoomSeatFromMessage(msg) {
  if (!msg || typeof msg !== 'object') return
  if ('allowPlay' in msg && typeof msg.allowPlay === 'boolean') {
    liveRoomAllowPlay.value = msg.allowPlay
  }
  if ('p2PeerId' in msg) {
    const prev = p2PeerId.value
    p2SeatManaged.value = true
    p2PeerId.value = msg.p2PeerId || null
    if (prev !== p2PeerId.value && isHostMode.value) {
      releaseHeldNetplayP2Buttons()
    }
  }
}
const isArcade = computed(() => romMeta.value?.platform === 'arcade')
const arcadeControlsEnabled = computed(() => {
  if (!isArcade.value) return false
  if (isGuestMode.value) return canGuestPlay.value && controlsChannelOpen.value
  return booted.value
})

watch(canGuestPlay, (allowed) => {
  if (allowed) return
  clearGuestControlLocks()
  releaseHeldNetplayP2Buttons()
})

watch(roomAllowPlay, (allowed) => {
  if (allowed) return
  clearGuestControlLocks()
  releaseHeldNetplayP2Buttons()
})

watch(isArcade, (arcade) => {
  if (!arcade) {
    crtEnabled.value = false
    return
  }
  try {
    crtEnabled.value = localStorage.getItem(CRT_STORAGE_KEY) === '1'
  } catch {
    crtEnabled.value = false
  }
}, { immediate: true })

watch(romMeta, (meta) => {
  remoteStreamActive.value = !!meta && remoteStreamPlaying.value
})

function toggleCrt() {
  if (!isArcade.value) return
  crtEnabled.value = !crtEnabled.value
  try {
    localStorage.setItem(CRT_STORAGE_KEY, crtEnabled.value ? '1' : '0')
  } catch {}
  refocusEmulatorCanvas()
}

function dispatchMappedKey(action, mappedKey) {
  if (!mappedKey) return
  const type = action === 'down' ? 'keydown' : 'keyup'
  for (const target of [window, document]) {
    try {
      target.dispatchEvent(new KeyboardEvent(type, keyboardEventInit(mappedKey)))
    } catch {}
  }
}

function releaseMappedPulse(pulseId) {
  const pulse = activeControlPulses.get(pulseId)
  if (!pulse) return
  activeControlPulses.delete(pulseId)
  if (pulse.timer) clearTimeout(pulse.timer)
  dispatchMappedKey('up', pulse.mappedKey)
}

function startMappedPulse(player, keyMap, button) {
  const pulseId = `${player}:${button}`
  if (activeControlPulses.has(pulseId)) return false
  const mappedKey = keyMap?.[button]
  if (!mappedKey) return false

  const pulse = { mappedKey, timer: null }
  activeControlPulses.set(pulseId, pulse)
  pulse.timer = setTimeout(() => releaseMappedPulse(pulseId), CONTROL_PULSE_MS)
  dispatchMappedKey('down', mappedKey)
  return true
}

function releaseMappedPulses(player = null) {
  for (const pulseId of [...activeControlPulses.keys()]) {
    if (!player || pulseId.startsWith(`${player}:`)) releaseMappedPulse(pulseId)
  }
}

function clearGuestControlLocks() {
  for (const timer of guestControlLocks.values()) clearTimeout(timer)
  guestControlLocks.clear()
}

function lockGuestControl(button) {
  if (guestControlLocks.has(button)) return false
  const timer = setTimeout(() => guestControlLocks.delete(button), CONTROL_PULSE_MS)
  guestControlLocks.set(button, timer)
  return true
}

function pressArcadeControl(button) {
  if (!arcadeControlsEnabled.value) return
  if (isGuestMode.value) {
    if (!lockGuestControl(button)) return
    rtc?.sendControlPulse(button)
    refocusEmulatorCanvas()
    return
  }
  startMappedPulse('p1', player1KeyMap.value, button)
  refocusEmulatorCanvas()
}

function pressLocalPlayerArcadeControl({ player, button }) {
  if (!arcadeControlsEnabled.value || isRoomMode) return
  const keyMap = localPlayerKeyMaps.value?.[player]
  if (keyMap?.[button]) {
    startMappedPulse(`p${player}`, keyMap, button)
  } else {
    portalRef.value?.pressButton?.(button, player, CONTROL_PULSE_MS)
  }
  refocusEmulatorCanvas()
}

// WebRTC
let rtc = null

const siblings = ref([])        // all versions in the family (parent + children)
const versionMenuOpen = ref(false)

const rom = shallowRef(null)
const bios = shallowRef([])
const initialSram = shallowRef(null)
const biosReady = ref(false)
const artifactGeneration = createArtifactGenerationGuard()
const canUseSaves = computed(() => (
  isRoomMode ? Boolean(isHostMode.value && isAuthed?.value) : !isGuestMode.value
))
const emulatorPaused = computed(() => Boolean(portalRef.value?.isPaused))
const emulatorFastForward = computed(() => Boolean(portalRef.value?.isFastForward))
const effectiveMuted = computed(() => (isGuestMode.value ? isMuted.value : audioMuted.value))

const saveManager = useSaveSlots({
  getIdentity: () => {
    const build = romMeta.value?.activeBuild
    if (
      !romMeta.value?.id ||
      !build?.id ||
      !build?.core?.artifactFingerprint ||
      !build?.contentManifestSha256
    ) {
      return null
    }
    return {
      romId: romMeta.value.id,
      buildId: build.id,
      coreArtifactFingerprint: build.core.artifactFingerprint,
      contentManifestSha256: build.contentManifestSha256,
    }
  },
  isAuthenticated: () => Boolean(isAuthed?.value),
})
const emulatorReady = computed(() => (
  !!rom.value
  && biosReady.value
  && !authLoading.value
  && !fatalError.value
  && !roomPasswordRequired.value
  && (!isRoomMode || isHostMode.value)
))

function freezeBootMappings() {
  const players = mapping.value?.players
  player1KeyMap.value = { ...(players?.[1]?.keyboard || mapping.value?.keyboard || {}) }
  player2KeyMap.value = buildPlayer2KeyMap(player1KeyMap.value)
  localPlayerKeyMaps.value = resolveEffectiveLocalPlayerKeyMaps(
    players || { 1: { keyboard: player1KeyMap.value } },
  )
  appliedInputSnapshot.value = JSON.stringify(mapping.value || {})
}

watch(emulatorReady, (ready, wasReady) => {
  if (ready) {
    booted.value = false
    freezeBootMappings()
  } else if (wasReady) {
    booted.value = false
    releaseHeldNetplayP2Buttons()
    releaseMappedPulses()
  }
}, { flush: 'sync' })

async function resolveRuntimeArtifacts() {
  const generation = artifactGeneration.begin()
  const build = romMeta.value?.activeBuild
  if (!build) {
    rom.value = null
    bios.value = []
    initialSram.value = null
    biosReady.value = false
    return
  }
  try {
    const [runtime, loadedSram] = await Promise.all([
      resolveBuildArtifacts(build),
      isGuestMode.value ? Promise.resolve(null) : saveManager.loadSram().catch(() => null),
    ])
    if (!artifactGeneration.isCurrent(generation)) return
    rom.value = runtime.rom.length === 1 ? runtime.rom[0] : runtime.rom
    bios.value = runtime.bios
    initialSram.value = loadedSram
    biosReady.value = true
  } catch (err) {
    if (!artifactGeneration.isCurrent(generation)) return
    fatalError.value = `下载 ROM 失败：${err.message}`
    biosReady.value = false
  }
}

// Guest spectators receive the game via WebRTC from the host and never need
// the ROM file locally — in room mode we defer the ROM fetch until the
// `welcome` frame confirms we're the host (signalMe arrives). This also keeps
// anonymous spectators from hitting the auth-gated build file endpoint.
// A reconnect assigns a fresh peerId to signalMe but does not change the
// room role. Only a ROM change or an actual host/guest role change should
// invalidate the emulator runtime.
watch([romMeta, () => signalMe.value?.isHost], () => {
  artifactGeneration.invalidate()
  rom.value = null
  bios.value = []
  biosReady.value = false
  if (isRoomMode) {
    if (!signalMe.value) return
    if (!signalMe.value.isHost) return
  }
  resolveRuntimeArtifacts()
})
const platformInfo = computed(() => getPlatformInfo(romMeta.value))

// Human-readable loading hint — arcade takes much longer than NES/GBA
// because FBNeo ships a ~2 MB core plus up to 5 MB of BIOS files.
const loadingSub = computed(() => {
  const p = romMeta.value?.platform
  if (!p) return '正在获取游戏信息…'
  if (p === 'arcade') return '街机核心首次加载较慢（10-30 秒），请耐心等待'
  if (p === 'psx') return '核心较大，首次加载约需 10 秒'
  return '核心与 ROM 下载中…'
})

function dismissKeymapHint() {
  showKeymapHint.value = false
  if (keymapHintTimer) {
    clearTimeout(keymapHintTimer)
    keymapHintTimer = null
  }
}

function scheduleKeymapHint(durationMs = 4500) {
  dismissKeymapHint()
  showKeymapHint.value = true
  keymapHintTimer = setTimeout(() => {
    showKeymapHint.value = false
    keymapHintTimer = null
  }, durationMs)
}

function maybeShowFirstTimeKeymapHint() {
  if (typeof window === 'undefined' || window.innerWidth < 768) return
  const plat = romMeta.value?.platform || 'arcade'
  const seenKey = `player:keymap-hint-seen:${plat}`
  try {
    if (localStorage?.getItem?.(seenKey) === '1') return
    localStorage?.setItem?.(seenKey, '1')
  } catch {}
  scheduleKeymapHint(4500)
}

function onBooted() {
  booted.value = true
  loadingSlow.value = false
  if (slowTimer) { clearTimeout(slowTimer); slowTimer = null }
  if (romMeta.value?.id) recordRecentPlay(romMeta.value.id)
  maybeShowFirstTimeKeymapHint()
  drainPendingGuestInvites()
}

function reloadPage() { window.location.reload() }
const localizedRom = computed(() => {
  const meta = romMeta.value
  if (!meta) return null
  const metadata = meta.metadata && typeof meta.metadata === 'object' ? meta.metadata : {}
  return {
    ...metadata,
    ...meta,
    coreName: meta.coreName || metadata.coreName || meta.activeBuild?.core?.name,
    setName: meta.setName || metadata.setName || meta.setNameNormalized,
    setNameNormalized: meta.setNameNormalized || metadata.setNameNormalized || meta.setName,
    title: meta.title || metadata.title,
    originalTitle: meta.originalTitle || metadata.originalTitle,
  }
})
const localizedTitle = computed(() => localizedRom.value ? getArcadeTitle(localizedRom.value) : null)
const displayName = computed(() => localizedTitle.value?.titleZh || (isGuestMode.value ? '连接中…' : '加载中…'))
const displayNameEn = computed(() => localizedTitle.value?.showEnglish ? localizedTitle.value.titleEn : '')
watch(() => signalMe.value?.isHost, (isHost, wasHost) => {
  if (isHost !== wasHost) {
    releaseHeldNetplayP2Buttons()
    releaseMappedPulses()
    clearGuestControlLocks()
  }
  if (isHost && !wasHost) {
    freezeBootMappings()
  } else if (!isHost) {
    disposeHostCaptureStream()
  }
}, { flush: 'sync' })
watch(authLoading, (loading) => {
  // A direct /play URL can mount Player before /api/auth/me resolves. Wait for
  // useInputMapping's user-specific localStorage refresh before freezing P2.
  if (!loading && !booted.value) {
    freezeBootMappings()
  }
}, { flush: 'sync' })
// Merge P2 bindings when hosting netplay so guest input maps cleanly without
// letting a local gamepad hijack the remote guest's Player 2 slot.
const retroarchConfig = computed(() => {
  const base = inputCfg.value || {}
  if (isRoomMode && signalMe.value?.isHost) {
    return {
      ...base,
      ...buildPlayer2RetroarchConfig(player2KeyMap.value),
      input_player2_joypad_index: UNASSIGNED_JOYPAD_INDEX,
    }
  }
  return base
})

// -- Load ROM meta --
async function loadMeta() {
  const id = Number(props.id)
  try {
    if (isRoomMode) {
      const pw = readRoomPassword(roomCode)
      const room = await api.roomJoin(roomCode, pw)
      roomPasswordRequired.value = false
      roomInfo.value = room
      let locked = null
      try {
        locked = await api.romBuild(room.romBuildId)
      } catch {
        // Spectators stream the host canvas and do not need protected ROM bytes.
      }
      const found = {
        id: room.romId,
        userId: room.romUserId ?? null,
        title: room.romTitle,
        platform: room.romPlatform,
        setName: room.romSetName,
        setNameNormalized: room.romSetName,
        versionLabel: room.romVersionLabel,
        variantKind: room.romVariantKind,
        buildId: room.romBuildId,
        coreName: room.coreName,
        coreVersion: room.coreVersion,
        coreArtifactFingerprint: room.coreArtifactFingerprint,
        activeBuild: locked?.build ?? null,
      }
      romMeta.value = found
      siblings.value = [found]
      return
    }

    const [{ roms: mine }, { roms: pub }] = await Promise.all([
      api.romsMine().catch(() => ({ roms: [] })),
      api.romsPublic().catch(() => ({ roms: [] })),
    ])
    // /public only returns parents; fall back to the versions endpoint when
    // landing directly on a child id (version switcher / bookmark).
    let found = [...mine, ...pub].find((r) => r.id === id)
    if (!found) {
      try {
        const { versions } = await api.romVersions(id)
        found = versions.find((r) => r.id === id)
      } catch {}
    }
    if (!found) {
      fatalError.value = 'ROM 未找到或无权访问 (id=' + id + ')'
      return
    }
    romMeta.value = found
    offerLegacySaveImport()
    // Load sibling versions for the top-bar switcher. Runtime dependencies are
    // already fixed by the active build returned above.
    try {
      const seedId = found.parentRomId || found.id
      const { versions } = await api.romVersions(seedId)
      siblings.value = versions || []
    } catch {
      siblings.value = [found]
    }
  } catch (err) {
    if (isRoomMode && (err?.data?.needsPassword || err?.status === 401)) {
      const hadPw = Boolean(readRoomPassword(roomCode))
      promptRoomPassword(hadPw ? (err?.message || '房间密码不正确') : '')
      return
    }
    fatalError.value = err.message
  }
}

async function submitDirectRoomPassword() {
  const pw = roomPasswordDraft.value
  if (!pw || roomPasswordBusy.value || !roomCode) return
  roomPasswordBusy.value = true
  roomPasswordError.value = ''
  try {
    await api.roomJoin(roomCode, pw)
    writeRoomPassword(roomCode, pw)
    roomPasswordRequired.value = false
    fatalError.value = null
    await loadMeta()
    setupRoom()
  } catch (err) {
    roomPasswordError.value = err?.message || '密码不正确'
  } finally {
    roomPasswordBusy.value = false
  }
}

const currentVersionLabel = computed(() => {
  if (!romMeta.value) return ''
  if (!romMeta.value.parentRomId) return '原版'
  return romMeta.value.versionLabel || '变体'
})

async function switchVersion(v) {
  versionMenuOpen.value = false
  if (isRoomMode) return
  if (!v || v.id === romMeta.value?.id) return
  await flushProgressBeforeExit()
  router.push(`/play/${v.id}`)
}

// -- Save states (cloud if authed + rom in DB, else localStorage) --
const localKey = computed(() => {
  const build = romMeta.value?.activeBuild
  if (!build?.id || !build?.core?.artifactFingerprint || !build?.contentManifestSha256) return null
  return `state:${build.id}:${build.core.artifactFingerprint}:${build.contentManifestSha256}`
})

function legacySaveKey() {
  return romMeta.value ? `state:${platformInfo.value.core}:${romMeta.value.id}` : null
}

function legacySaveDecisionKey(key) {
  return key ? `state:legacy-reviewed:${key}` : null
}

function offerLegacySaveImport() {
  if (isRoomMode || typeof window === 'undefined') return
  const oldKey = legacySaveKey()
  const decisionKey = legacySaveDecisionKey(oldKey)
  const destinationKey = localKey.value
  if (!oldKey || !decisionKey || !destinationKey) return
  const legacyState = localStorage.getItem(oldKey)
  if (!legacyState || localStorage.getItem(decisionKey)) return
  const shouldImport = window.confirm('发现旧版未归属存档。是否手动导入到当前精确游戏版本？请确认它确实属于这个版本。')
  localStorage.setItem(decisionKey, shouldImport ? 'imported' : 'dismissed')
  if (!shouldImport) return
  localStorage.setItem(destinationKey, legacyState)
  showToast('旧存档已导入，未自动读档')
}

function refocusEmulatorCanvas() {
  const overlayStillOpen = Boolean(
    showControls.value || showSaves.value || showInput.value || versionMenuOpen.value,
  )
  if (
    overlayStillOpen &&
    typeof document !== 'undefined' &&
    document.documentElement?.dataset?.gamepadNav === '1'
  ) {
    return
  }
  const active = typeof document !== 'undefined' ? document.activeElement : null
  if (active && !isEditableEventTarget(active)) {
    try { active.blur?.() } catch {}
  }
  try { portalRef.value?.canvas?.focus?.({ preventScroll: true }) } catch {}
}

function onBackgroundClick() {
  showControls.value = false
  showSaves.value = false
  versionMenuOpen.value = false
  refocusEmulatorCanvas()
}

async function syncDirtySram() {
  if (!booted.value || isGuestMode.value || applyingInput.value) return false
  const bytes = portalRef.value?.extractSram?.()
  if (!bytes) return false
  return saveManager.syncSramIfChanged(bytes)
}

function toggleSaveDrawer() {
  if (!canUseSaves.value) return showToast('客人模式不支持存档')
  showControls.value = false
  showSaves.value = !showSaves.value
  if (showSaves.value) saveManager.refreshSlots()
  else refocusEmulatorCanvas()
}

function toggleControlsMenu() {
  showControls.value = !showControls.value
  if (showControls.value) showSaves.value = false
  else refocusEmulatorCanvas()
}

function openInputSettings() {
  showControls.value = false
  showSaves.value = false
  showInput.value = true
}

const canSetCover = computed(() => Boolean(
  isAuthed?.value &&
  booted.value &&
  !isGuestMode.value &&
  romMeta.value?.id &&
  (
    authUser?.value?.role === 'admin' ||
    (authUser?.value?.id != null && romMeta.value?.userId === authUser.value.id)
  ),
))

function openKeymapHintFromMenu() {
  showControls.value = false
  scheduleKeymapHint(6000)
  refocusEmulatorCanvas()
}

async function onSetCurrentFrameAsCover() {
  if (!canSetCover.value || settingCover.value || !romMeta.value?.id) return
  settingCover.value = true
  try {
    let coverBlob = await portalRef.value?.captureCoverBlob?.()
    if (!coverBlob) {
      const bundle = await captureCurrentStateBundle()
      coverBlob = bundle?.thumbnail ?? null
    }
    if (!coverBlob) {
      showToast('截取当前画面失败')
      return
    }
    const updated = await api.romUploadThumbnail(romMeta.value.id, coverBlob)
    if (updated && romMeta.value?.id === updated.id) {
      romMeta.value = { ...romMeta.value, thumbnailUrl: updated.thumbnailUrl, thumbnailMatchKind: updated.thumbnailMatchKind }
    }
    showControls.value = false
    showToast('已将当前画面设为游戏封面')
  } catch (err) {
    showToast(err?.message || '设置封面失败')
  } finally {
    settingCover.value = false
    refocusEmulatorCanvas()
  }
}

async function captureCurrentStateBundle() {
  if (typeof portalRef.value?.saveStateBundle === 'function') {
    return portalRef.value.saveStateBundle()
  }
  const state = await portalRef.value?.saveState?.()
  return state ? { state, thumbnail: null } : null
}

async function onSaveToSlot(slot = saveManager.activeManualSlot.value) {
  if (!canUseSaves.value) return showToast('客人模式不支持存档')
  if (!booted.value || applyingInput.value) return showToast('游戏尚未就绪')
  if (busySaveSlot.value !== null) return
  busySaveSlot.value = slot
  try {
    await syncDirtySram().catch(() => {})
    const bundle = await captureCurrentStateBundle()
    if (!bundle?.state) return showToast('存档失败')
    const { source } = await saveManager.saveToSlot(slot, bundle)
    showToast(`已存入${slotLabel(slot)}（${source === 'cloud' ? '云端' : '本地'}）`)
  } catch (err) {
    console.warn('[saves] save failed', err)
    showToast(err?.message || '存档失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

async function onLoadFromSlot(slot) {
  if (!canUseSaves.value) return showToast('客人模式不支持读档')
  if (!booted.value || applyingInput.value) return showToast('游戏尚未就绪')
  if (busySaveSlot.value !== null) return
  busySaveSlot.value = slot
  try {
    const loaded = await saveManager.loadFromSlot(slot)
    if (!loaded?.blob) return showToast('该槽位无存档')
    await portalRef.value?.loadState?.(loaded.blob)
    showToast(`已读取${slotLabel(slot)}（${loaded.source === 'cloud' ? '云端' : '本地'}）`)
  } catch (err) {
    console.warn('[saves] load failed', err)
    showToast(err?.message || '读档失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

async function onQuickLoad() {
  if (!canUseSaves.value) return showToast('客人模式不支持读档')
  if (!romMeta.value || !booted.value || applyingInput.value || busySaveSlot.value !== null) return
  busySaveSlot.value = -99
  try {
    const loaded = await saveManager.quickLoadLatest()
    if (!loaded?.blob) return showToast('无存档')
    await portalRef.value?.loadState?.(loaded.blob)
    showToast(`已读取${slotLabel(loaded.slot)}（${loaded.source === 'cloud' ? '云端' : '本地'}）`)
  } catch (err) {
    console.warn('[saves] quick load failed', err)
    showToast('读档失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

async function onDeleteSlot(slot) {
  if (!canUseSaves.value || busySaveSlot.value !== null) return
  busySaveSlot.value = slot
  try {
    await saveManager.deleteSlot(slot)
    showToast(`已删除${slotLabel(slot)}`)
  } catch (err) {
    showToast(err?.message || '删除存档失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

async function onExportSlot(slot) {
  if (!canUseSaves.value || busySaveSlot.value !== null) return
  busySaveSlot.value = slot
  try {
    const loaded = await saveManager.loadFromSlot(slot)
    if (!loaded?.blob) return showToast('该槽位无存档')
    const url = URL.createObjectURL(loaded.blob)
    const link = document.createElement('a')
    const setName = romMeta.value?.setNameNormalized || romMeta.value?.id || 'rom'
    const buildId = romMeta.value?.activeBuild?.id || 'build'
    link.href = url
    link.download = `${setName}-b${buildId}-slot${slot}.state`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast(`已导出${slotLabel(slot)}`)
  } catch (err) {
    showToast(err?.message || '导出失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

async function onImportSlotFile({ slot, file }) {
  if (!canUseSaves.value || !file || busySaveSlot.value !== null || applyingInput.value) return
  busySaveSlot.value = slot
  try {
    const imported = await saveManager.importSlotFile(slot, file)
    if (booted.value && imported?.blob) {
      await portalRef.value?.loadState?.(imported.blob)
    }
    showToast(`已导入并加载至${slotLabel(imported.slot)}`)
  } catch (err) {
    showToast(err?.message || '导入存档失败')
  } finally {
    busySaveSlot.value = null
    refocusEmulatorCanvas()
  }
}

function onTogglePause() {
  if (isGuestMode.value || !booted.value || applyingInput.value) return
  portalRef.value?.togglePause?.()
  showToast(portalRef.value?.isPaused ? '已暂停' : '继续游戏')
  refocusEmulatorCanvas()
}

function onToggleMute() {
  if (isGuestMode.value) {
    const v = remoteVideoRef.value
    if (!v) return
    if (isMuted.value) {
      unmuteRemote()
    } else {
      v.muted = true
      isMuted.value = true
    }
    refocusEmulatorCanvas()
    return
  }
  audioMuted.value = !audioMuted.value
  try { localStorage?.setItem?.(MUTED_STORAGE_KEY, audioMuted.value ? '1' : '0') } catch {}
  showToast(audioMuted.value ? '已静音' : '已取消静音')
  refocusEmulatorCanvas()
}

function onUpdateVolume(nextVal) {
  const clamped = Math.min(100, Math.max(0, Math.round(Number(nextVal) || 0)))
  audioVolume.value = clamped
  try { localStorage?.setItem?.(VOLUME_STORAGE_KEY, String(clamped)) } catch {}
  if (remoteVideoRef.value) {
    remoteVideoRef.value.volume = clamped / 100
  }
  if (clamped > 0 && audioMuted.value && !isGuestMode.value) {
    audioMuted.value = false
    try { localStorage?.setItem?.(MUTED_STORAGE_KEY, '0') } catch {}
  }
}

function onToggleFastForward() {
  if (isRoomMode || isGuestMode.value || !booted.value || applyingInput.value) return
  portalRef.value?.toggleFastForward?.()
  showToast(portalRef.value?.isFastForward ? '倍速快进已开启' : '已恢复原速')
  refocusEmulatorCanvas()
}

function onResetGame() {
  if (isGuestMode.value || !booted.value || applyingInput.value) return
  showControls.value = false
  portalRef.value?.restart?.()
  showToast('游戏已重置')
  refocusEmulatorCanvas()
}

async function onHotApplyInput() {
  showInput.value = false
  if (!booted.value || isGuestMode.value || applyingInput.value) return
  applyingInput.value = true
  releaseHeldNetplayP2Buttons()
  releaseMappedPulses()
  showToast('正在应用新键位…')
  try {
    const sramBytes = portalRef.value?.extractSram?.()
    if (sramBytes) {
      await saveManager.syncSramIfChanged(sramBytes).catch(() => {})
      initialSram.value = new Blob([sramBytes], { type: 'application/octet-stream' })
    }
    const stateSnapshot = await portalRef.value?.saveState?.().catch(() => null)
    freezeBootMappings()
    if (typeof portalRef.value?.reboot === 'function') {
      await portalRef.value.reboot({
        retroarchConfig: retroarchConfig.value,
        sram: initialSram.value,
        state: stateSnapshot,
      })
    }
    if (isHostMode.value) {
      disposeHostCaptureStream()
      for (const p of Object.values(signalPeers)) {
        if (!p.isHost && p.id !== signalMe.value?.peerId) queueGuestInvite(p.id)
      }
      drainPendingGuestInvites()
    }
    showToast('新键位已立即生效')
  } catch (err) {
    console.warn('[input] hot apply failed', err)
    if (!portalRef.value?.canvas) booted.value = false
    showToast('热重载键位失败，重新进入游戏后生效')
  } finally {
    applyingInput.value = false
    refocusEmulatorCanvas()
  }
}

async function flushProgressBeforeExit() {
  if (!booted.value || isGuestMode.value || applyingInput.value) return
  const task = (async () => {
    await syncDirtySram().catch(() => {})
    if (canUseSaves.value && saveManager.autoSaveOnExit.value) {
      const bundle = await captureCurrentStateBundle().catch(() => null)
      if (bundle?.state) {
        await saveManager.saveToSlot(0, bundle).catch(() => {})
      }
    }
  })()
  await Promise.race([
    task,
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])
}

// -- Navigation / misc --
async function goBack() {
  if (exiting) return
  exiting = true
  try {
    await flushProgressBeforeExit()
  } finally {
    if (isRoomMode) {
      clearRoomPassword(roomCode)
      router.push('/rooms')
    } else {
      router.push('/')
    }
  }
}
async function onFullscreen() {
  const fullscreenElement = document.fullscreenElement || document.webkitFullscreenElement
  if (fullscreenElement) {
    if (document.exitFullscreen) await document.exitFullscreen()
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen()
    return
  }

  const player = playerRef.value
  if (player?.requestFullscreen) await player.requestFullscreen()
  else if (player?.webkitRequestFullscreen) player.webkitRequestFullscreen()
}
function showToast(text) {
  toastText.value = text
  setTimeout(() => { toastText.value = '' }, 1600)
}

function onKeyDown(e) {
  if (isEditableEventTarget(e.target)) {
    if (e.key === 'Escape') e.target.blur?.()
    return
  }
  if (e.key === 'Escape') {
    if (showInput.value) return
    if (versionMenuOpen.value) {
      e.preventDefault()
      versionMenuOpen.value = false
      refocusEmulatorCanvas()
      return
    }
    if (showControls.value) {
      e.preventDefault()
      showControls.value = false
      refocusEmulatorCanvas()
      return
    }
    if (showSaves.value) {
      e.preventDefault()
      showSaves.value = false
      refocusEmulatorCanvas()
      return
    }
    if (showRoom.value) {
      e.preventDefault()
      showRoom.value = false
      refocusEmulatorCanvas()
      return
    }
    const fullscreenEl = document.fullscreenElement || document.webkitFullscreenElement
    if (!fullscreenEl) goBack()
    return
  }

  const soloExtraKeyboards = isRoomMode
    ? []
    : [
        localPlayerKeyMaps.value?.[2],
        localPlayerKeyMaps.value?.[3],
        localPlayerKeyMaps.value?.[4],
      ]

  const hk = resolvePlayerHotkey(e, {
    inputModalOpen: showInput.value,
    isRoomMode,
    isGuestMode: Boolean(isGuestMode.value),
    canSave: canUseSaves.value,
    player1Keyboard: player1KeyMap.value,
    extraKeyboards: soloExtraKeyboards,
  })
  if (!hk) return
  if (hk.preventDefault) e.preventDefault()

  if (hk.action === 'quick-save') onSaveToSlot(saveManager.activeManualSlot.value)
  else if (hk.action === 'quick-load') onQuickLoad()
  else if (hk.action === 'toggle-save-drawer') toggleSaveDrawer()
  else if (hk.action === 'toggle-mute') onToggleMute()
  else if (hk.action === 'toggle-pause') onTogglePause()
  else if (hk.action === 'fast-forward-on') portalRef.value?.setFastForward?.(true)
}

function onKeyUp(e) {
  const soloExtraKeyboards = isRoomMode
    ? []
    : [
        localPlayerKeyMaps.value?.[2],
        localPlayerKeyMaps.value?.[3],
        localPlayerKeyMaps.value?.[4],
      ]
  const hk = resolvePlayerHotkey(e, {
    inputModalOpen: showInput.value,
    isRoomMode,
    isGuestMode: Boolean(isGuestMode.value),
    canSave: canUseSaves.value,
    player1Keyboard: player1KeyMap.value,
    extraKeyboards: soloExtraKeyboards,
  })
  if (!hk) return
  if (hk.preventDefault) e.preventDefault()
  if (hk.action === 'fast-forward-off') portalRef.value?.setFastForward?.(false)
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    portalRef.value?.setFastForward?.(false)
    syncDirtySram().catch(() => {})
  }
}

function onWindowBlur() {
  portalRef.value?.setFastForward?.(false)
}

function onPageHide() {
  const bytes = portalRef.value?.extractSram?.()
  if (bytes) saveManager.syncSramIfChanged(bytes).catch(() => {})
}

// Fires when the remote video element actually has decoded frames on screen
// (not merely when tracks arrive). Using this instead of onRemoteStream avoids
// hiding the waiting overlay before any pixel has been drawn.
let lastRecordedGuestRecentRomId = null
watch(
  [() => romMeta.value?.id, remoteStreamPlaying, () => Boolean(authLoading?.value)],
  ([romId, playing, loadingAuth]) => {
    if (!playing || loadingAuth || !romId) return
    if (lastRecordedGuestRecentRomId === romId) return
    lastRecordedGuestRecentRomId = romId
    recordRecentPlay(romId)
  },
)

function onVideoPlaying() {
  remoteStreamPlaying.value = true
  remoteStreamActive.value = !!romMeta.value
}

// Browser autoplay policy blocks playback with audio until a user gesture.
// We start muted + let the user tap this chip to enable sound.
async function unmuteRemote() {
  const v = remoteVideoRef.value
  if (!v) return
  try {
    v.muted = false
    await v.play()
    isMuted.value = false
  } catch (err) {
    console.warn('[webrtc] unmute failed:', err)
  }
}

// ============================================================
// Room mode — signaling + WebRTC
// ============================================================
const REVERSE_KEY_MAP = computed(() => {
  const cfg = mapping.value.keyboard || {}
  const m = {}
  for (const [btn, key] of Object.entries(cfg)) m[key] = btn
  return m
})

function attachRemoteStream(stream) {
  pendingRemoteStream.value = stream || null
  const v = remoteVideoRef.value
  if (!v || !stream) return
  // Only assign srcObject when the MediaStream reference actually changed;
  // dual-track (video + audio) WebRTC streams must not reset HTMLMediaElement
  // and abort an in-flight play() call.
  if (v.srcObject !== stream) {
    v.srcObject = stream
    v.volume = audioVolume.value / 100
    v.muted = true
    isMuted.value = true
  }
  if (v.paused !== false) {
    v.play?.().catch?.((err) => {
      if (err?.name === 'AbortError') return
      console.warn('[webrtc] video.play() blocked:', err)
      remoteStreamActive.value = false
    })
  }
}

watch(remoteVideoRef, (video) => {
  if (video && pendingRemoteStream.value) {
    attachRemoteStream(pendingRemoteStream.value)
  }
})

function setupRoom() {
  try { rtc?.close() } catch {}
  try { signal?.close() } catch {}
  const password = readRoomPassword(roomCode)
  signal = useRoomSignal({ code: roomCode, password })

  rtc = useWebRTC({
    signal,
    onRemoteStream: (stream) => {
      attachRemoteStream(stream)
    },
    onDataMessage: (data, fromPeerId) => {
      // Host: re-dispatch guest button as the collision-free P2 key (if authorized 2P seat)
      if (isHostMode.value && data?.type === 'input' && data.button) {
        if (!isAuthorizedP2Sender(fromPeerId)) return
        dispatchP2Button(data.action, data.button)
      }
    },
    onControlPulse: (message, fromPeerId) => {
      if (!isHostMode.value || !isAuthorizedP2Sender(fromPeerId) || !booted.value || !isArcade.value) return
      startMappedPulse('p2', player2KeyMap.value, message?.button)
    },
    onLatency: (rttMs, peerId) => {
      if (peerId && Number.isFinite(rttMs)) {
        peerLatencies[peerId] = rttMs
      }
    },
    onPeerFailure: (peerId) => {
      if (peerId) delete peerLatencies[peerId]
      if (signalMe.value?.isHost && signalPeers[peerId]) {
        pendingGuestIds.delete(peerId)
        if (!p2SeatManaged.value || peerId === p2PeerId.value) {
          releaseHeldNetplayP2Buttons()
        }
        connectionStatus.value = '连接中断，正在重试…'
        scheduleGuestReconnect(peerId)
      } else if (!signalMe.value?.isHost) {
        controlsChannelOpen.value = false
        clearGuestControlLocks()
        clearRemoteStream()
        connectionStatus.value = hasTurnRelay.value
          ? '连接中断，等待主机重连…'
          : '直连受阻，等待主机重试（跨异地网络需配置 TURN 中继）'
      }
    },
    onStateChange: (s, peerId) => {
      if (s === 'connected' && isHostMode.value && peerId) clearGuestReconnect(peerId)
      const currentHostPeer = !isHostMode.value
        ? Object.values(signalPeers).find((p) => p?.isHost)
        : null
      const isStaleGuestHostPeer = Boolean(
        !isHostMode.value && peerId && currentHostPeer && peerId !== currentHostPeer.id,
      )
      if (s === 'controls:open' && !isStaleGuestHostPeer) controlsChannelOpen.value = true
      if (
        s === 'controls:close'
        || s === 'dc:close'
        || s === 'disconnected'
        || s === 'failed'
        || s === 'closed'
        || s === 'ice:disconnected'
        || s === 'ice:failed'
        || s === 'ice:closed'
      ) {
        if (peerId) delete peerLatencies[peerId]
        if (!isHostMode.value && !isStaleGuestHostPeer) {
          controlsChannelOpen.value = false
          clearGuestControlLocks()
        }
        if (
          isHostMode.value
            ? (!peerId || !p2SeatManaged.value || peerId === p2PeerId.value)
            : !isStaleGuestHostPeer
        ) {
          releaseHeldNetplayP2Buttons()
        }
      }

      if (s === 'connected' || s === 'dc:open' || s === 'controls:open') {
        if (!isStaleGuestHostPeer) connectionStatus.value = '已连接'
      } else if (s === 'connecting' || s === 'new') {
        if (!isHostMode.value && !isStaleGuestHostPeer) connectionStatus.value = '握手中…'
      } else if (s === 'disconnected' || s === 'failed' || s === 'closed') {
        if (!isHostMode.value && !isStaleGuestHostPeer) {
          connectionStatus.value = '连接断开'
        } else if (isHostMode.value && Object.keys(peerLatencies).length === 0) {
          connectionStatus.value = '等待访客连接…'
        }
      }
    },
  })

  signal.on('welcome', (msg) => {
    hasTurnRelay.value = Array.isArray(msg.iceServers) && msg.iceServers.some((s) => {
      const urls = Array.isArray(s?.urls) ? s.urls : [s?.urls]
      return urls.some((u) => typeof u === 'string' && /^turns?:/i.test(u))
    })
    rtc.setIceServers?.(msg.iceServers)
    signalMe.value = { peerId: msg.peerId, isHost: msg.isHost }
    for (const key of Object.keys(signalPeers)) delete signalPeers[key]
    for (const p of (msg.peers || [])) signalPeers[p.id] = p
    signalChat.value = Array.isArray(msg.chat) ? [...msg.chat] : []
    syncRoomSeatFromMessage(msg)
    showRoom.value = true
    if (msg.isHost) {
      for (const p of (msg.peers || [])) {
        if (!p.isHost && p.id !== msg.peerId) queueGuestInvite(p.id)
      }
    } else if (!hasHostInRoom.value) {
      connectionStatus.value = '房主尚未连接，进入房间后将自动开始推流…'
    } else {
      connectionStatus.value = '已进入房间，等待房主推流…'
    }
  })
  signal.on('peer-joined', (msg) => {
    signalPeers[msg.peer.id] = msg.peer
    syncRoomSeatFromMessage(msg)
    if (signalMe.value?.isHost && msg.peer && !msg.peer.isHost) {
      queueGuestInvite(msg.peer.id)
    } else if (!signalMe.value?.isHost && msg.peer?.isHost) {
      connectionStatus.value = '房主已就位，正在建立画面连接…'
    }
  })
  signal.on('peer-left', (msg) => {
    clearGuestReconnect(msg.peerId)
    pendingGuestIds.delete(msg.peerId)
    delete signalPeers[msg.peerId]
    delete peerLatencies[msg.peerId]
    const wasActiveP2 = !p2SeatManaged.value || msg.peerId === p2PeerId.value
    syncRoomSeatFromMessage(msg)
    rtc?.closePeer(msg.peerId)
    const lostHost = msg.wasHost && !signalMe.value?.isHost
    if (lostHost) {
      controlsChannelOpen.value = false
      clearGuestControlLocks()
      releaseHeldNetplayP2Buttons()
      clearRemoteStream()
      showToast(msg.reconnecting ? '主机重连中…' : '房主已离开')
      connectionStatus.value = msg.reconnecting ? '等待主机回来…' : '主机已离开'
    } else if (signalMe.value?.isHost && wasActiveP2) {
      releaseHeldNetplayP2Buttons()
    }
  })
  signal.on('seat-updated', (msg) => {
    const prevP2 = p2PeerId.value
    syncRoomSeatFromMessage(msg)
    if (!signalMe.value?.isHost && prevP2 !== p2PeerId.value) {
      if (p2PeerId.value === signalMe.value?.peerId) {
        showToast('你已接管 2P 控制权')
      } else if (prevP2 === signalMe.value?.peerId) {
        showToast('已切换为观战模式')
      }
    }
  })
  signal.on('chat', (msg) => {
    signalChat.value.push({ from: msg.from, fromName: msg.fromName, text: msg.text, at: msg.at })
  })
  signal.on('offer',  async (msg) => { await rtc.handleOffer(msg.from, msg.sdp, msg.negotiationId) })
  signal.on('answer', async (msg) => { await rtc.handleAnswer(msg.from, msg.sdp, msg.negotiationId) })
  signal.on('ice',    async (msg) => { await rtc.handleIce(msg.from, msg.candidate, msg.negotiationId) })
  signal.on('room-closed', () => {
    toastText.value = '房间已关闭'
    setTimeout(() => router.push('/rooms'), 1500)
  })
  signal.on('error', (msg) => {
    if (msg.reason === 'bad-password') {
      const hadPw = Boolean(readRoomPassword(roomCode))
      promptRoomPassword(hadPw ? '房间密码错误，请重新输入' : '')
      return
    }
    fatalError.value = ({
      'netplay-disabled': '管理员已关闭对战功能',
      'room-not-found':   '房间不存在或已关闭',
      'host-offline':     '房主不在线，请稍后再试',
    })[msg.reason] || ('信令错误：' + msg.reason)
  })
  signal.on('superseded', () => {
    signalConnected.value = false
    controlsChannelOpen.value = false
    pendingGuestIds.clear()
    clearAllGuestReconnects()
    rtc?.close()
    clearRemoteStream()
    clearGuestControlLocks()
    releaseHeldNetplayP2Buttons()
    fatalError.value = '当前标签页已被新连接接管'
  })
  signal.on('closed', () => {
    signalConnected.value = false
    controlsChannelOpen.value = false
    for (const k of Object.keys(peerLatencies)) delete peerLatencies[k]
    pendingGuestIds.clear()
    clearAllGuestReconnects()
    rtc?.close()
    clearRemoteStream()
    connectionStatus.value = '信令断开，正在重新连接…'
    clearGuestControlLocks()
    releaseHeldNetplayP2Buttons()
  })

  signal.connect()
  watch(signal.connected, (v) => { signalConnected.value = v })
}

function clearRemoteStream() {
  pendingRemoteStream.value = null
  remoteStreamPlaying.value = false
  remoteStreamActive.value = false
  const video = remoteVideoRef.value
  if (!video) return
  try { video.pause?.() } catch {}
  try { video.srcObject = null } catch {}
}

function disposeHostCaptureStream() {
  try { hostCaptureStream?.getTracks?.().forEach((track) => track.stop?.()) } catch {}
  hostCaptureStream = null
  hostCaptureCanvas = null
}

function clearGuestReconnect(peerId) {
  const timer = guestReconnectTimers.get(peerId)
  if (timer) clearTimeout(timer)
  guestReconnectTimers.delete(peerId)
  guestReconnectAttempts.delete(peerId)
}

function clearAllGuestReconnects() {
  for (const timer of guestReconnectTimers.values()) clearTimeout(timer)
  guestReconnectTimers.clear()
  guestReconnectAttempts.clear()
}

function scheduleGuestReconnect(peerId) {
  if (
    !peerId
    || !isHostMode.value
    || !signalPeers[peerId]
    || guestReconnectTimers.has(peerId)
  ) return

  const attempt = (guestReconnectAttempts.get(peerId) || 0) + 1
  if (attempt > MAX_GUEST_RECONNECT_ATTEMPTS) {
    connectionStatus.value = hasTurnRelay.value
      ? '连接失败，请让玩家重新进入房间'
      : '直连受阻（跨网联机请在服务端配置 TURN 中继）'
    return
  }
  guestReconnectAttempts.set(peerId, attempt)
  const delay = Math.min(4_000, GUEST_RECONNECT_BASE_MS * (2 ** (attempt - 1)))
  const timer = setTimeout(() => {
    guestReconnectTimers.delete(peerId)
    if (!isHostMode.value || !signalPeers[peerId]) return
    queueGuestInvite(peerId)
  }, delay)
  guestReconnectTimers.set(peerId, timer)
}

function queueGuestInvite(peerId) {
  if (!peerId || pendingGuestIds.has(peerId)) return
  if (pendingGuestIds.size >= MAX_PENDING_GUESTS) return
  pendingGuestIds.add(peerId)
  drainPendingGuestInvites()
}

async function drainPendingGuestInvites() {
  if (drainingGuestInvites || !booted.value || !isHostMode.value) return
  drainingGuestInvites = true
  try {
    for (const peerId of pendingGuestIds) {
      const started = await hostInviteGuest(peerId)
      pendingGuestIds.delete(peerId)
      if (!started) scheduleGuestReconnect(peerId)
    }
  } finally {
    drainingGuestInvites = false
    if (pendingGuestIds.size > 0) queueMicrotask(drainPendingGuestInvites)
  }
}

// -- Host: capture canvas + audio, start an RTCPeerConnection to the guest --
async function hostInviteGuest(peerId) {
  await nextTick()
  if (!booted.value || !isHostMode.value) return false
  const portal = portalRef.value
  const canvas = portal?.canvas
  if (!canvas?.captureStream) return false

  let stream
  try {
    const tracks = hostCaptureStream?.getTracks?.() || []
    const tracksLive = hostCaptureStream
      && hostCaptureCanvas === canvas
      && tracks.some((track) => track?.kind === 'video' && track?.readyState !== 'ended')
    if (!tracksLive) {
      try { hostCaptureStream?.getTracks?.().forEach((track) => track.stop?.()) } catch {}
      hostCaptureStream = canvas.captureStream(60)
      hostCaptureCanvas = canvas
      try {
        const audioStream = portal.captureAudioStream?.()
        for (const track of audioStream?.getAudioTracks?.() || []) hostCaptureStream.addTrack(track)
      } catch (err) {
        console.warn('[host] audio capture failed, proceeding video-only', err)
      }
    }
    stream = hostCaptureStream
    if (!stream) return false
  } catch (err) {
    console.warn('[host] canvas capture failed, retaining invite', err)
    return false
  }

  try {
    const started = await rtc.startCall(peerId, stream)
    return started !== false
  } catch (err) {
    console.warn('[host] WebRTC offer failed, retaining invite', err)
    return false
  }
}

// -- Host: convert guest-sent retropad button into the corresponding P2 key
function dispatchP2Button(action, button) {
  if (action !== 'down' && action !== 'up') return
  const p2Map = player2KeyMap.value
  if (!p2Map || typeof button !== 'string' || !Object.hasOwn(p2Map, button)) return
  if (action === 'down') heldNetplayP2Buttons.add(button)
  else heldNetplayP2Buttons.delete(button)
  dispatchMappedKey(action, p2Map[button])
}

function releaseHeldNetplayP2Buttons() {
  for (const btn of [...heldNetplayP2Buttons]) {
    heldNetplayP2Buttons.delete(btn)
    dispatchMappedKey('up', player2KeyMap.value[btn])
  }
  releaseMappedPulses('p2')
}

// -- Guest: forward keyboard events as button-name messages
function guestKeyHandler(e) {
  if (isEditableEventTarget(e.target)) return
  if (!rtc || !signalMe.value || signalMe.value.isHost) return
  if (!canGuestPlay.value) return
  const k = normalizeKeyboardKey(e.key, e.code, e.location)
  const button = REVERSE_KEY_MAP.value[k]
  if (!button) return
  e.preventDefault()
  rtc.sendData({ type: 'input', action: e.type === 'keydown' ? 'down' : 'up', button })
}

// Shared button-intercept for both VirtualGamepad and gamepad: returns true
// (=handled) if we're a room guest and we forward the input over the DC
// instead of letting it dispatch a local keyboard event.
function guestButtonInterceptor(action, button) {
  if (!isRoomMode) return false
  if (!signalMe.value || signalMe.value.isHost) return false
  if (!canGuestPlay.value) return true   // observer mode: swallow
  rtc?.sendData({ type: 'input', action, button })
  return true
}

// RoomPanel (`showRoom`) is intentionally excluded: it auto-opens on Netplay
// room welcome as a non-modal side panel and must never pause guest gamepads
// or mask host controller input (C1).
const blockingOverlayOpen = computed(() => Boolean(
  showInput.value || showControls.value || showSaves.value || versionMenuOpen.value,
))

watch(
  blockingOverlayOpen,
  (open) => {
    setNativeGamepadMask(gamepadOverlayMaskToken, open)
  },
  { immediate: true },
)

const gamepadMode = computed(() => {
  if (blockingOverlayOpen.value) return 'paused'
  return isGuestMode.value ? 'guest' : 'native'
})

function onGamepadMenuChord() {
  if (showInput.value) {
    showInput.value = false
    refocusEmulatorCanvas()
    return
  }
  if (versionMenuOpen.value) {
    versionMenuOpen.value = false
    refocusEmulatorCanvas()
    return
  }
  if (showSaves.value) {
    showSaves.value = false
    refocusEmulatorCanvas()
    return
  }
  toggleControlsMenu()
}

useGamepads({
  mode: gamepadMode,
  guestPadIndex: computed(() => mapping.value?.players?.[1]?.padIndex ?? null),
  onButton: guestButtonInterceptor,
  onMenuToggle: onGamepadMenuChord,
})

// Re-fetch when the route id changes (e.g. user picked a different version
// from the top-bar switcher — same component, same view, new rom id).
watch(() => props.id, (now, prev) => {
  if (!prev || now === prev) return
  const sramBytes = portalRef.value?.extractSram?.()
  if (sramBytes) saveManager.syncSramIfChanged(sramBytes).catch(() => {})
  lastRecordedGuestRecentRomId = null
  releaseHeldNetplayP2Buttons()
  releaseMappedPulses()
  clearGuestControlLocks()
  controlsChannelOpen.value = false
  pendingGuestIds.clear()
  clearAllGuestReconnects()
  disposeHostCaptureStream()
  freezeBootMappings()
  fatalError.value = null
  loadingSlow.value = false
  showSaves.value = false
  showControls.value = false
  versionMenuOpen.value = false
  exiting = false
  romMeta.value = null
  siblings.value = []
  booted.value = false
  loadMeta()
})

onMounted(() => {
  exiting = false
  if (window.innerWidth < 768 && window.innerHeight > window.innerWidth) {
    showRotateHint.value = true
    setTimeout(() => { showRotateHint.value = false }, 3500)
  }
  if (typeof router?.beforeEach === 'function') {
    unregisterRouterGuard = router.beforeEach(async (to, from) => {
      if (!exiting && from?.path?.startsWith('/play/') && to?.path !== from?.path) {
        await flushProgressBeforeExit()
      }
    })
  }
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('keyup', onKeyUp, true)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('pagehide', onPageHide)
  sramSyncTimer = setInterval(() => { syncDirtySram().catch(() => {}) }, 30_000)
  loadMeta()
  // If the emulator still hasn't booted after 30 s, surface a "long load" hint
  // so the user knows they can refresh instead of staring at a spinner.
  slowTimer = setTimeout(() => { if (!booted.value) loadingSlow.value = true }, 30000)
  if (isRoomMode) {
    setupRoom()
    document.addEventListener('keydown', guestKeyHandler, true)
    document.addEventListener('keyup', guestKeyHandler, true)
  }
})

onBeforeUnmount(() => {
  setNativeGamepadMask(gamepadOverlayMaskToken, false)
  onPageHide()
  try { unregisterRouterGuard?.() } catch {}
  unregisterRouterGuard = null
  artifactGeneration.invalidate()
  dismissKeymapHint()
  releaseHeldNetplayP2Buttons()
  releaseMappedPulses()
  clearGuestControlLocks()
  controlsChannelOpen.value = false
  document.removeEventListener('keydown', onKeyDown, true)
  document.removeEventListener('keyup', onKeyUp, true)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('pagehide', onPageHide)
  document.removeEventListener('keydown', guestKeyHandler, true)
  document.removeEventListener('keyup', guestKeyHandler, true)
  if (sramSyncTimer) { clearInterval(sramSyncTimer); sramSyncTimer = null }
  if (slowTimer) { clearTimeout(slowTimer); slowTimer = null }
  clearAllGuestReconnects()
  disposeHostCaptureStream()
  try { rtc?.close() } catch {}
  try { signal?.close() } catch {}
})
</script>

<style scoped>
.player-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  background: #000;
  position: relative;
  overflow: hidden;
  /* Kill iOS / WeChat long-press menus (复制/搜一搜/翻译 等) that steal
     pointer events mid-stroke and leave the stick/buttons in a stuck state. */
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}
.player-page :deep(.portal-canvas) {
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  touch-action: none;
}
.emu-area {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  z-index: 1;
  min-height: 0;
  overflow: hidden;
}
.emu-frame { width: 100%; height: 100%; position: relative; overflow: hidden; }

.crt-display {
  isolation: isolate;
}
.crt-display.crt-enabled :deep(.portal-canvas),
.guest-view.crt-display.crt-enabled .remote-video {
  filter: contrast(1.08) saturate(1.1) brightness(0.96);
}
.crt-display.crt-enabled::before,
.crt-display.crt-enabled::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}
.crt-display.crt-enabled::before {
  background: repeating-linear-gradient(
    180deg,
    transparent 0,
    transparent 2px,
    rgba(0, 0, 0, 0.26) 2px,
    rgba(0, 0, 0, 0.26) 3px
  );
  opacity: 0.52;
}
.crt-display.crt-enabled::after {
  background: radial-gradient(
    ellipse at center,
    transparent 55%,
    rgba(0, 0, 0, 0.12) 76%,
    rgba(0, 0, 0, 0.46) 100%
  );
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.32);
}

.guest-view {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  background: #000;
}
.remote-video {
  max-width: 100%; max-height: 100%;
  background: #000;
  object-fit: contain;
  opacity: 0;
}
.remote-video.stream-visible { opacity: 1; }
.guest-waiting {
  position: absolute; inset: 0;
  display: flex; flex-direction: column;
  align-items: center; justify-content: center;
  gap: 12px;
  background: rgba(0,0,0,0.6);
  color: #fff;
  backdrop-filter: blur(6px);
  z-index: 4;
}
.guest-waiting p { margin: 0; font-size: 14px; }
.guest-waiting .muted { font-size: 11px; color: rgba(255,255,255,0.5); letter-spacing: 0.08em; }

/* Tap-to-unmute chip for guests — floats in bottom-right of video area */
.unmute-chip {
  position: absolute;
  right: 16px;
  bottom: 16px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent);
  background: rgba(8, 8, 12, 0.85);
  color: var(--accent);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: var(--shadow-sm);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  z-index: 5;
  transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out);
}
.unmute-chip:hover { color: #fff; background: color-mix(in srgb, var(--accent) 35%, transparent); }

.emu-error, .emu-loading {
  position: absolute; inset: 0;
  display: flex; flex-direction: column;
  align-items: center; justify-content: center;
  gap: 10px;
  background:
    radial-gradient(ellipse at 50% 42%, color-mix(in srgb, var(--accent) 18%, transparent) 0%, rgba(0,0,0,0) 60%),
    #000;
  z-index: 10;
  padding: 24px;
  text-align: center;
}
/* Faint CRT scanlines on the loading screen — on-brand for an arcade loader. */
.emu-loading::before {
  content: '';
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(
    180deg,
    rgba(255, 255, 255, 0) 0px,
    rgba(255, 255, 255, 0) 2px,
    rgba(255, 255, 255, 0.035) 2px,
    rgba(255, 255, 255, 0.035) 3px
  );
  pointer-events: none;
}

.loading-stack { position: relative; width: 40px; height: 40px; margin-bottom: 4px; }
.loading-glow {
  position: absolute;
  inset: -14px;
  border-radius: 50%;
  background: radial-gradient(circle, color-mix(in srgb, var(--accent) 55%, transparent) 0%, transparent 65%);
  filter: blur(6px);
  animation: glow-pulse 1.8s ease-in-out infinite;
}
@keyframes glow-pulse {
  0%, 100% { opacity: 0.5; transform: scale(0.92); }
  50%      { opacity: 1;   transform: scale(1.1);  }
}

.emu-loading-title {
  margin: 0;
  color: #F5F5F7;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.22em;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-variant-numeric: tabular-nums;
  animation: coin-blink 1.6s ease-in-out infinite;
}
@keyframes coin-blink {
  0%, 50%, 100% { opacity: 1; }
  60%, 90%      { opacity: 0.45; }
}
.emu-loading-title .dot {
  width: 5px; height: 5px;
  border-radius: 50%;
  background: #818CF8;
  box-shadow: 0 0 6px var(--accent);
  animation: dot-bounce 1.2s ease-in-out infinite;
  animation-delay: calc(var(--i) * 140ms);
}
@keyframes dot-bounce {
  0%, 80%, 100% { transform: scale(0.4); opacity: 0.4; }
  40%           { transform: scale(1);   opacity: 1;   }
}

.emu-loading-game {
  margin: 0;
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.emu-loading-game-en {
  margin: -2px 0 0;
  color: rgba(255, 255, 255, 0.58);
  font-size: 11px;
  line-height: 1.3;
  max-width: min(90vw, 420px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.emu-loading-sub {
  margin: 0;
  color: rgba(255, 255, 255, 0.55);
  font-size: 12px;
  max-width: 300px;
  line-height: 1.55;
  letter-spacing: 0.01em;
}
.emu-loading-retry {
  margin-top: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: #F5F5F7;
  border-color: rgba(255, 255, 255, 0.18);
  position: relative; z-index: 1;
}
.emu-loading-retry:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
}
.error-card {
  text-align: center;
  padding: 28px 36px;
  border-radius: 16px;
  background: #141416;
  border: 1px solid rgba(255,255,255,0.08);
  max-width: 320px;
  color: #fff;
}
.error-card p { color: rgba(255,255,255,0.75); font-size: 14px; margin: 0 0 16px; line-height: 1.5; }

.spinner {
  position: relative;
  width: 40px; height: 40px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.08);
  border-top-color: #818CF8;
  border-right-color: color-mix(in srgb, var(--accent) 50%, transparent);
  animation: spin 0.9s cubic-bezier(0.55, 0.15, 0.45, 0.85) infinite;
  z-index: 1;
}
@keyframes spin { to { transform: rotate(360deg); } }

.room-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 36px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255,255,255,0.08);
  background: rgba(255,255,255,0.06);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.ver-switch { position: relative; }
.ver-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(255,255,255,0.12);
  background: rgba(255,255,255,0.06);
  color: #fff;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background 0.14s ease;
}
.ver-btn:hover { background: rgba(255,255,255,0.14); }
.ver-cur { color: rgba(255,255,255,0.9); }
.ver-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 140px;
  padding: 6px;
  background: rgba(22, 22, 24, 0.96);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0,0,0,0.5);
  z-index: 40;
}
.ver-item {
  display: block;
  width: 100%;
  padding: 6px 10px;
  background: transparent;
  border: 0;
  border-radius: 6px;
  color: rgba(255,255,255,0.85);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.ver-item:hover { background: rgba(255,255,255,0.08); color: #fff; }
.ver-item.active { background: color-mix(in srgb, var(--accent) 30%, transparent); color: #fff; }
.room-chip:hover { background: rgba(255,255,255,0.12); }
.room-chip.active { background: color-mix(in srgb, var(--accent) 30%, transparent); color: #fff; border-color: color-mix(in srgb, var(--accent) 50%, transparent); }
.chip-count {
  background: rgba(0,0,0,0.3);
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
}
.chip-ping {
  font-family: ui-monospace, monospace;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 999px;
  font-variant-numeric: tabular-nums;
}
.chip-ping.ping-good { background: rgba(52, 199, 89, 0.22); color: #4ade80; }
.chip-ping.ping-fair { background: rgba(245, 158, 11, 0.24); color: #fbbf24; }
.chip-ping.ping-poor { background: rgba(239, 68, 68, 0.25); color: #f87171; }

.rotate-hint, .toast {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  padding: 9px 16px;
  border-radius: 999px;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  background: rgba(20, 20, 22, 0.85);
  backdrop-filter: blur(20px);
  border: 1px solid rgba(255,255,255,0.08);
  z-index: 100;
}
.rotate-hint { bottom: 90px; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.rotate-hint svg { animation: rotPhone 1.8s ease-in-out infinite; }
@keyframes rotPhone {
  0%, 100% { transform: rotate(0); }
  50%      { transform: rotate(90deg); }
}
.toast { bottom: 60px; }

.room-pw-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: min(340px, calc(100vw - 48px));
}
.room-pw-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #fff;
}
.room-pw-input {
  width: 100%;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #fff;
}
.room-pw-err {
  margin: 0;
  font-size: 12px;
  color: #f87171;
}
.room-pw-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.hint-enter-active, .hint-leave-active {
  transition: opacity 0.25s var(--ease-out), transform 0.25s var(--ease-out);
}
.hint-enter-from, .hint-leave-to {
  opacity: 0; transform: translateX(-50%) translateY(12px);
}

@media (max-width: 380px) {
  .room-chip,
  .ver-btn {
    width: 30px;
    min-width: 30px;
    height: 34px;
    padding: 0;
    justify-content: center;
    border-radius: 6px;
  }
  .chip-count,
  .chip-ping,
  .ver-cur { display: none; }
}

@media (min-width: 769px) {
  .emu-area { padding: 16px 24px; }
  .emu-frame {
    max-width: 1100px;
    max-height: calc(100vh - 32px);
    margin: 0 auto;
    border-radius: 16px;
    border: 1px solid rgba(255,255,255,0.08);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }
}
</style>
