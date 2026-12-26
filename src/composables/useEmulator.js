// Vue lifecycle wrapper around Nostalgist. Uses the prepare/start two-phase
// pattern borrowed from retroassembly — we let Nostalgist own the canvas
// element (via getCanvas()) and mount it into our container once ready.

import { ref, shallowRef, onBeforeUnmount } from 'vue'
import { prepareEmulator } from './nostalgist.js'
import { installAudioContextCapture } from '../utils/audioGainBridge.js'

// Some libretro cores probe `navigator.mediaDevices.getUserMedia` on boot,
// which pops an unwanted camera-permission prompt. We null it out during
// start() and restore immediately after — lifted from retroassembly.
const originalGetUserMedia = globalThis.navigator?.mediaDevices?.getUserMedia
  ?.bind(globalThis.navigator.mediaDevices)

export function createPortalCanvas(documentRef = globalThis.document) {
  const canvas = documentRef.createElement('canvas')
  canvas.setAttribute('tabindex', '-1')
  canvas.classList.add('portal-canvas')
  return canvas
}

// Nostalgist currently writes a full-screen fixed layout directly onto the
// canvas, even when the caller supplies the element. Reset those inline
// values so the player portal — and its toolbar above it — owns the layout.
export function normalizePortalCanvas(canvas) {
  Object.assign(canvas.style, {
    display: 'block',
    position: 'static',
    inset: 'auto',
    top: 'auto',
    right: 'auto',
    bottom: 'auto',
    left: 'auto',
    width: '100%',
    height: '100%',
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain',
    zIndex: 'auto',
  })
  return canvas
}

export function useEmulator({
  documentRef = globalThis.document,
  navigatorRef = globalThis.navigator,
  prepare = prepareEmulator,
  registerBeforeUnmount = onBeforeUnmount,
} = {}) {
  // Where Nostalgist's generated canvas gets inserted.
  const wrapperRef = ref(null)
  const booting = ref(false)
  const error = ref(null)
  const instance = shallowRef(null)
  const isPaused = ref(false)
  const isFastForward = ref(false)

  // Cached for WebRTC's canvas.captureStream() call later
  let currentCanvas = null
  let wakeLock = null
  let lifecycleEpoch = 0
  let activeBoots = 0
  let audioController = null
  let currentVolume = 1
  let currentMuted = false
  let lastBootOptions = null

  function closeAudioController(ctrl) {
    try {
      ctrl?.context?.close?.()
    } catch {}
  }

  async function cleanupBoot(emu, canvasElement, emulatorCanvas = null, exitEmulator = true) {
    if (instance.value === emu) instance.value = null
    if (currentCanvas === emulatorCanvas || currentCanvas === canvasElement) currentCanvas = null
    if (exitEmulator) {
      try { await emu?.exit?.() } catch {}
    }
    emulatorCanvas?.remove?.()
    if (canvasElement !== emulatorCanvas) canvasElement?.remove?.()
  }

  async function boot({
    core,
    rom,
    romUrl,
    romFileName,
    coreJsUrl,
    coreWasmUrl,
    bios = [],
    sram = null,
    state = null,
    volume,
    muted,
    retroarchConfig = {},
    shader,
  }) {
    if (!wrapperRef.value) throw new Error('wrapper not mounted')
    if (instance.value) return instance.value
    if (volume !== undefined) currentVolume = Number(volume)
    if (muted !== undefined) currentMuted = Boolean(muted)
    lastBootOptions = {
      core,
      rom,
      romUrl,
      romFileName,
      coreJsUrl,
      coreWasmUrl,
      bios,
      sram,
      retroarchConfig,
      shader,
    }
    isPaused.value = false
    isFastForward.value = false
    audioController = null
    activeBoots += 1
    booting.value = true
    error.value = null
    const bootEpoch = lifecycleEpoch
    let canvasElement = null
    let emulatorCanvas = null
    let emu = null
    try {
      // Accept either a unified `rom` (object | array | url) or the legacy
      // romUrl/romFileName pair. Normalising here keeps callers flexible.
      const romInput = rom !== undefined
        ? rom
        : (romFileName ? { fileName: romFileName, fileContent: romUrl } : romUrl)
      canvasElement = createPortalCanvas(documentRef)
      wrapperRef.value.append(canvasElement)
      emu = await prepare({
        core,
        coreJsUrl,
        coreWasmUrl,
        rom: romInput,
        bios,
        sram,
        state,
        retroarchConfig,
        shader,
        element: canvasElement,
      })

      // Re-check mount: prepareEmulator is async (seconds), the component may
      // have been torn down while we waited (e.g. guest role arrived and the
      // v-if flipped). Bail cleanly instead of crashing on a null wrapper.
      if (bootEpoch !== lifecycleEpoch || !wrapperRef.value) {
        await cleanupBoot(emu, canvasElement)
        return null
      }
      instance.value = emu

      emulatorCanvas = normalizePortalCanvas(emu.getCanvas())
      currentCanvas = emulatorCanvas
      if (!emulatorCanvas.isConnected) wrapperRef.value.append(emulatorCanvas)

      const audioCapture = installAudioContextCapture(globalThis, {
        volume: currentVolume,
        muted: currentMuted,
      })
      try { navigatorRef.mediaDevices.getUserMedia = null } catch {}
      try { await emu.start() }
      finally {
        audioCapture.restoreConstructor()
        try { navigatorRef.mediaDevices.getUserMedia = originalGetUserMedia } catch {}
      }
      audioController = audioCapture.controller

      // Keep the portal layout authoritative if a core/startup hook writes
      // Nostalgist's defaults again while the emulator is starting.
      normalizePortalCanvas(emulatorCanvas)

      // destroy() invalidates the epoch before releasing the old instance. If
      // navigation/unmount happened while start() was pending, the stale boot
      // must not refocus the page or acquire a fresh wake lock afterwards.
      if (
        bootEpoch !== lifecycleEpoch
        || !wrapperRef.value
        || instance.value !== emu
      ) {
        closeAudioController(audioCapture.controller)
        if (audioController === audioCapture.controller) audioController = null
        await cleanupBoot(
          emu,
          canvasElement,
          emulatorCanvas,
          instance.value === emu,
        )
        return null
      }

      emulatorCanvas.focus({ preventScroll: true })

      let acquiredWakeLock = null
      try { acquiredWakeLock = await navigatorRef?.wakeLock?.request('screen') } catch {}

      // A wake-lock request can remain pending after navigation. Never attach
      // a late lock (or report a successful boot) once destroy() invalidated
      // this lifecycle epoch.
      if (
        bootEpoch !== lifecycleEpoch
        || !wrapperRef.value
        || instance.value !== emu
      ) {
        closeAudioController(audioCapture.controller)
        if (audioController === audioCapture.controller) audioController = null
        try { await acquiredWakeLock?.release?.() } catch {}
        await cleanupBoot(
          emu,
          canvasElement,
          emulatorCanvas,
          instance.value === emu,
        )
        return null
      }
      wakeLock = acquiredWakeLock

      return emu
    } catch (err) {
      closeAudioController(audioController)
      audioController = null
      const staleBoot = bootEpoch !== lifecycleEpoch || !wrapperRef.value
        || (emu !== null && instance.value !== emu)
      await cleanupBoot(
        emu,
        canvasElement,
        emulatorCanvas,
        !staleBoot,
      )
      if (staleBoot) return null
      error.value = err
      throw err
    } finally {
      activeBoots = Math.max(0, activeBoots - 1)
      booting.value = activeBoots > 0
    }
  }

  async function saveStateBundle() {
    if (!instance.value) return null
    const res = await instance.value.saveState()
    if (!res) return null
    return {
      state: res.state ?? res,
      thumbnail: res.thumbnail ?? null,
    }
  }

  async function saveState() {
    const bundle = await saveStateBundle()
    return bundle?.state ?? null
  }

  async function captureCoverBlob() {
    const inst = instance.value
    if (!inst) return null
    let rawBlob = null
    if (typeof inst.screenshot === 'function') {
      try {
        rawBlob = await inst.screenshot()
      } catch {}
    }
    if (!rawBlob && typeof currentCanvas?.toBlob === 'function') {
      rawBlob = await new Promise((resolve) => {
        try {
          currentCanvas.toBlob((blob) => resolve(blob || null), 'image/png')
        } catch {
          resolve(null)
        }
      })
    }
    if (!rawBlob && typeof inst.saveState === 'function') {
      try {
        rawBlob = (await saveStateBundle())?.thumbnail ?? null
      } catch {}
    }
    if (!rawBlob) return null

    if (
      typeof createImageBitmap === 'function' &&
      typeof documentRef?.createElement === 'function'
    ) {
      try {
        const bmp = await createImageBitmap(rawBlob)
        const maxSide = Math.max(bmp.width || 0, bmp.height || 0)
        if (maxSide > 640) {
          const scale = 640 / maxSide
          const w = Math.max(1, Math.round(bmp.width * scale))
          const h = Math.max(1, Math.round(bmp.height * scale))
          const off = documentRef.createElement('canvas')
          off.width = w
          off.height = h
          const ctx = off.getContext?.('2d')
          if (ctx && typeof off.toBlob === 'function') {
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(bmp, 0, 0, w, h)
            const resized = await new Promise((resolve) =>
              off.toBlob((b) => resolve(b || null), 'image/png'),
            )
            bmp.close?.()
            if (resized) return resized
          }
        }
        bmp.close?.()
      } catch {}
    }
    return rawBlob
  }

  async function loadState(blobOrArrayBuffer) {
    if (!instance.value) return
    await instance.value.loadState(blobOrArrayBuffer)
  }

  function extractSram() {
    const inst = instance.value
    if (!inst) return null
    try {
      inst.getEmscriptenModule?.()?._cmd_savefiles?.()
    } catch {}
    const sramPath = inst.getEmulator?.()?.sramFilePath
    const fs = inst.getEmscriptenFS?.()
    if (!sramPath || !fs || typeof fs.readFile !== 'function') return null
    try {
      const st = typeof fs.stat === 'function' ? fs.stat(sramPath) : null
      if (st && !(st.size > 0)) return null
      const raw = fs.readFile(sramPath, { encoding: 'binary' })
      if (!raw || !(raw.byteLength > 0)) return null
      return raw instanceof Uint8Array
        ? new Uint8Array(raw)
        : new Uint8Array(raw.buffer || raw)
    } catch {
      return null
    }
  }

  function pause() {
    if (!instance.value) return
    instance.value.pause?.()
    isPaused.value = true
  }

  function resume() {
    if (!instance.value) return
    instance.value.resume?.()
    isPaused.value = false
  }

  function togglePause() {
    if (isPaused.value) resume()
    else pause()
  }

  function restart() {
    if (!instance.value) return
    instance.value.restart?.()
    isPaused.value = false
  }

  async function pressButton(button, player = 1, durationMs = 150) {
    if (!instance.value || !button) return false
    if (typeof instance.value.press === 'function') {
      await instance.value.press({ button, player, time: durationMs })
      return true
    }
    return false
  }

  function setFastForward(enabled) {
    const next = Boolean(enabled)
    if (!instance.value || isFastForward.value === next) return
    instance.value.sendCommand?.('FAST_FORWARD')
    isFastForward.value = next
  }

  function toggleFastForward() {
    setFastForward(!isFastForward.value)
  }

  function setVolume(volume) {
    currentVolume = Number(volume)
    audioController?.setVolume?.(currentVolume)
  }

  function setMuted(muted) {
    currentMuted = Boolean(muted)
    audioController?.setMuted?.(currentMuted)
  }

  function canvas() { return currentCanvas }

  // Tap into Nostalgist's internal AudioContext via MediaStreamDestination so
  // the host-mode WebRTC path can forward audio to the guest. Prefers the
  // RWebAudio master gain bridge and falls back to legacy SDL2 / OpenAL taps.
  function captureAudioStream() {
    const bridged = audioController?.captureStream?.()
    if (bridged) return bridged

    const inst = instance.value
    if (!inst) return null
    const emuModule = inst?.getEmscripten?.()?.Module
    const ctx = emuModule?.audioContext || emuModule?.AL?.currentCtx?.audioCtx
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') return null
    try {
      const dest = ctx.createMediaStreamDestination()
      if (emuModule?.SDL2?.audio?.scriptProcessorNode) {
        emuModule.SDL2.audio.scriptProcessorNode.connect(dest)
      } else if (emuModule?.AL?.alcDevice?.script) {
        emuModule.AL.alcDevice.script.connect(dest)
      } else {
        return null
      }
      return dest.stream
    } catch {
      return null
    }
  }

  async function toggleFullscreen() {
    const el = wrapperRef.value
    if (!el) return
    if (documentRef.fullscreenElement) {
      await documentRef.exitFullscreen?.()
    } else {
      await el.requestFullscreen?.()
    }
  }

  async function destroy() {
    lifecycleEpoch += 1
    const inst = instance.value
    const ctrl = audioController
    instance.value = null
    currentCanvas = null
    audioController = null
    isPaused.value = false
    isFastForward.value = false
    closeAudioController(ctrl)
    try { await wakeLock?.release() } catch {}
    wakeLock = null
    if (!inst) return
    try { await inst.exit() } catch {}
  }

  async function reboot({ retroarchConfig, sram, state } = {}) {
    if (!lastBootOptions) return null
    const nextOptions = {
      ...lastBootOptions,
      ...(retroarchConfig !== undefined ? { retroarchConfig } : {}),
      ...(sram !== undefined ? { sram } : {}),
      volume: currentVolume,
      muted: currentMuted,
    }
    await destroy()
    const bootedInstance = await boot(nextOptions)
    if (bootedInstance && state) {
      await loadState(state)
    }
    return bootedInstance
  }

  registerBeforeUnmount(() => { destroy() })

  return {
    wrapperRef,
    booting,
    error,
    instance,
    isPaused,
    isFastForward,
    boot,
    saveState,
    saveStateBundle,
    captureCoverBlob,
    loadState,
    extractSram,
    pause,
    resume,
    togglePause,
    restart,
    pressButton,
    setFastForward,
    toggleFastForward,
    setVolume,
    setMuted,
    reboot,
    canvas,
    captureAudioStream,
    toggleFullscreen,
    destroy,
  }
}
