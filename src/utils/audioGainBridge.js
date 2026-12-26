function clampVolume(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 1
  return Math.min(1, Math.max(0, num))
}

function wrapSourceFactories(ctx, realDestination, busGain) {
  const factoryNames = [
    'createBufferSource',
    'createScriptProcessor',
    'createGain',
    'createMediaElementSource',
  ]

  for (const name of factoryNames) {
    const originalFactory = ctx[name]
    if (typeof originalFactory !== 'function') continue

    ctx[name] = function wrappedAudioFactory(...args) {
      const node = originalFactory.apply(this, args)
      if (node && typeof node.connect === 'function' && !node.__arcadeGainWrapped) {
        const originalConnect = node.connect
        Object.defineProperty(node, '__arcadeGainWrapped', {
          value: true,
          enumerable: false,
        })
        node.connect = function wrappedConnect(target, ...rest) {
          if (target === realDestination) {
            return originalConnect.call(this, busGain, ...rest)
          }
          return originalConnect.call(this, target, ...rest)
        }
      }
      return node
    }
  }
}

export function attachAudioGainController(ctx, { volume = 1, muted = false } = {}) {
  if (!ctx || typeof ctx.createGain !== 'function' || !ctx.destination) return null

  const realDestination = ctx.destination
  const busGain = ctx.createGain()
  const speakerGain = ctx.createGain()
  busGain.connect(speakerGain)
  speakerGain.connect(realDestination)

  let currentVolume = clampVolume(volume)
  let currentMuted = Boolean(muted)
  let mediaDestination = null

  function applyGain() {
    const effective = currentMuted ? 0 : currentVolume
    try {
      if (typeof speakerGain.gain?.setValueAtTime === 'function') {
        speakerGain.gain.setValueAtTime(effective, ctx.currentTime || 0)
      }
      if (speakerGain.gain && 'value' in speakerGain.gain) {
        speakerGain.gain.value = effective
      }
    } catch {}
  }

  applyGain()
  wrapSourceFactories(ctx, realDestination, busGain)

  return {
    context: ctx,
    setVolume(nextVolume) {
      currentVolume = clampVolume(nextVolume)
      applyGain()
    },
    setMuted(nextMuted) {
      currentMuted = Boolean(nextMuted)
      applyGain()
    },
    speakerGainValue() {
      return speakerGain.gain?.value ?? (currentMuted ? 0 : currentVolume)
    },
    captureStream() {
      if (mediaDestination?.stream) return mediaDestination.stream
      if (typeof ctx.createMediaStreamDestination !== 'function') return null
      try {
        mediaDestination = ctx.createMediaStreamDestination()
        busGain.connect(mediaDestination)
        return mediaDestination.stream || null
      } catch {
        return null
      }
    },
  }
}

export function installAudioContextCapture(targetGlobal = globalThis, initialAudio = {}) {
  const hasStandard = Boolean(targetGlobal && typeof targetGlobal.AudioContext === 'function')
  const hasWebkit = Boolean(targetGlobal && typeof targetGlobal.webkitAudioContext === 'function')
  const OriginalAudioContext = hasStandard ? targetGlobal.AudioContext : null
  const OriginalWebkitAudioContext = hasWebkit ? targetGlobal.webkitAudioContext : null

  let capturedController = null
  let restored = false

  function makeInterceptor(BaseCtor) {
    function InterceptedAudioContext(...args) {
      const ctx = new BaseCtor(...args)
      const controller = attachAudioGainController(ctx, initialAudio)
      if (controller) capturedController = controller
      return ctx
    }
    InterceptedAudioContext.prototype = BaseCtor.prototype
    return InterceptedAudioContext
  }

  if (OriginalAudioContext) {
    try {
      targetGlobal.AudioContext = makeInterceptor(OriginalAudioContext)
    } catch {}
  }
  if (OriginalWebkitAudioContext) {
    try {
      if (OriginalWebkitAudioContext === OriginalAudioContext && targetGlobal.AudioContext) {
        targetGlobal.webkitAudioContext = targetGlobal.AudioContext
      } else {
        targetGlobal.webkitAudioContext = makeInterceptor(OriginalWebkitAudioContext)
      }
    } catch {}
  }

  return {
    get controller() {
      return capturedController
    },
    restoreConstructor() {
      if (restored) return
      restored = true
      if (OriginalAudioContext) {
        try { targetGlobal.AudioContext = OriginalAudioContext } catch {}
      }
      if (OriginalWebkitAudioContext) {
        try { targetGlobal.webkitAudioContext = OriginalWebkitAudioContext } catch {}
      }
    },
  }
}
