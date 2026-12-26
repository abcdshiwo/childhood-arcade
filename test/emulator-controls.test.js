import assert from 'node:assert/strict'
import test from 'node:test'

import { installAudioContextCapture } from '../src/utils/audioGainBridge.js'
import { buildEmulatorOptions } from '../src/composables/nostalgist.js'
import { useEmulator } from '../src/composables/useEmulator.js'

function createFakeAudioEnv() {
  class FakeAudioNode {
    constructor(label) {
      this.label = label
      this.connections = []
    }
    connect(target) {
      this.connections.push(target)
      return target
    }
    disconnect() {
      this.connections.length = 0
    }
  }

  class FakeGainNode extends FakeAudioNode {
    constructor(label = 'gain') {
      super(label)
      this.gain = {
        value: 1,
        setValueAtTime(v) {
          this.value = v
        },
      }
    }
  }

  class FakeAudioContext {
    constructor() {
      this.currentTime = 0
      this.destination = new FakeAudioNode('real-destination')
      this.createdSources = []
    }
    createGain() {
      return new FakeGainNode('gain')
    }
    createBufferSource() {
      const node = new FakeAudioNode('buffer-source')
      this.createdSources.push(node)
      return node
    }
    createMediaStreamDestination() {
      const node = new FakeAudioNode('media-stream-dest')
      node.stream = { id: 'captured-webrtc-audio-stream', getAudioTracks: () => [{ kind: 'audio' }] }
      return node
    }
  }

  return { FakeAudioContext }
}

test('installAudioContextCapture routes destination nodes through speaker gain and independent WebRTC tap', () => {
  const { FakeAudioContext } = createFakeAudioEnv()
  const fakeWindow = { AudioContext: FakeAudioContext }

  const capture = installAudioContextCapture(fakeWindow, { volume: 0.5, muted: false })
  const ctx = new fakeWindow.AudioContext()
  capture.restoreConstructor()

  // Constructor restored immediately after boot
  assert.equal(fakeWindow.AudioContext, FakeAudioContext)

  // RWebAudio connects a BufferSource directly to ctx.destination
  const source = ctx.createBufferSource()
  source.connect(ctx.destination)

  const controller = capture.controller
  assert.ok(controller)
  // Source connected to busGain instead of directly to real destination
  assert.notEqual(source.connections[0], ctx.destination)
  assert.equal(controller.speakerGainValue(), 0.5)

  // WebRTC tap receives audio from busGain even when local speaker is muted
  const stream = controller.captureStream()
  assert.equal(stream?.id, 'captured-webrtc-audio-stream')

  controller.setMuted(true)
  assert.equal(controller.speakerGainValue(), 0)
  controller.setMuted(false)
  controller.setVolume(0.8)
  assert.ok(Math.abs(controller.speakerGainValue() - 0.8) < 1e-6)
})

test('buildEmulatorOptions forwards optional initial sram and state inputs', () => {
  const sram = new Blob(['sram'])
  const state = new Blob(['state'])
  const opts = buildEmulatorOptions({
    core: 'fceumm',
    rom: { fileName: 'zelda.nes', fileContent: new Uint8Array([1]) },
    coreJsUrl: '/fceumm.js',
    coreWasmUrl: '/fceumm.wasm',
    sram,
    state,
  })
  assert.equal(opts.sram, sram)
  assert.equal(opts.state, state)
})

test('useEmulator supports non-blocking extractSram, runtime controls, and in-place reboot with state', async () => {
  const canvasEl = {
    style: {},
    isConnected: true,
    setAttribute() {},
    classList: { add() {} },
    focus() {},
    remove() {},
  }
  const fakeDoc = {
    fullscreenElement: null,
    createElement: () => ({ ...canvasEl, style: {} }),
  }

  let sramVfsBytes = null
  let savefilesCalled = 0
  const commands = []
  const preparedCalls = []

  const prepareMock = async (opts) => {
    preparedCalls.push(opts)
    let status = 'initial'
    return {
      getCanvas: () => canvasEl,
      async start() {
        status = 'running'
      },
      async exit() {
        status = 'terminated'
      },
      pause() {
        status = 'paused'
      },
      resume() {
        status = 'running'
      },
      restart() {
        commands.push('RESET')
        status = 'running'
      },
      getStatus: () => status,
      sendCommand(cmd) {
        commands.push(cmd)
      },
      async saveState() {
        return {
          state: new Blob(['STATE-BYTES']),
          thumbnail: new Blob(['THUMB-BYTES'], { type: 'image/png' }),
        }
      },
      async loadState(stateBlob) {
        commands.push(`LOAD_STATE:${await stateBlob.text()}`)
      },
      getEmulator: () => ({ sramFilePath: '/home/web_user/retroarch/userdata/saves/FCEUmm/zelda.srm' }),
      getEmscriptenModule: () => ({
        _cmd_savefiles() {
          savefilesCalled += 1
        },
      }),
      getEmscriptenFS: () => ({
        stat(path) {
          if (!sramVfsBytes || !path.endsWith('zelda.srm')) throw new Error('ENOENT')
          return { size: sramVfsBytes.byteLength }
        },
        readFile(path) {
          if (!sramVfsBytes || !path.endsWith('zelda.srm')) throw new Error('ENOENT')
          return sramVfsBytes
        },
      }),
    }
  }

  const emu = useEmulator({
    documentRef: fakeDoc,
    navigatorRef: {},
    prepare: prepareMock,
    registerBeforeUnmount: () => {},
  })
  emu.wrapperRef.value = { append() {} }

  await emu.boot({
    core: 'fceumm',
    coreJsUrl: '/fceumm.js',
    coreWasmUrl: '/fceumm.wasm',
    rom: { fileName: 'zelda.nes', fileContent: new Uint8Array([1]) },
    sram: new Blob(['INITIAL-SRAM']),
  })
  assert.equal(preparedCalls.length, 1)
  assert.ok(preparedCalls[0].sram)

  // Non-blocking extractSram returns null immediately when no .srm file exists
  assert.equal(emu.extractSram(), null)
  assert.equal(savefilesCalled, 1)

  // When core writes SRAM bytes, extractSram returns exact Uint8Array synchronously
  sramVfsBytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef])
  const extracted = emu.extractSram()
  assert.deepEqual(extracted, new Uint8Array([0xde, 0xad, 0xbe, 0xef]))
  assert.equal(savefilesCalled, 2)

  // saveStateBundle preserves both state and thumbnail while saveState returns state Blob
  const bundle = await emu.saveStateBundle()
  assert.equal(await bundle.state.text(), 'STATE-BYTES')
  assert.equal(await bundle.thumbnail.text(), 'THUMB-BYTES')
  assert.equal(await (await emu.saveState()).text(), 'STATE-BYTES')

  // Pause / resume / fast-forward / restart
  emu.pause()
  assert.equal(emu.isPaused.value, true)
  emu.resume()
  assert.equal(emu.isPaused.value, false)

  emu.setFastForward(true)
  assert.equal(emu.isFastForward.value, true)
  emu.setFastForward(true) // idempotent — must not toggle twice!
  assert.equal(commands.filter((c) => c === 'FAST_FORWARD').length, 1)
  emu.setFastForward(false)
  assert.equal(emu.isFastForward.value, false)
  assert.equal(commands.filter((c) => c === 'FAST_FORWARD').length, 2)

  // Reboot in-place with updated retroarchConfig and preserved state
  await emu.reboot({
    retroarchConfig: { input_player1_a: 'l' },
    state: bundle.state,
  })
  assert.equal(preparedCalls.length, 2)
  assert.equal(preparedCalls[1].retroarchConfig.input_player1_a, 'l')
  assert.ok(commands.includes('LOAD_STATE:STATE-BYTES'))
})

test('useEmulator closes captured AudioContext on destroy to prevent WebAudio handle leaks', async () => {
  const { FakeAudioContext } = createFakeAudioEnv()
  let closedCount = 0
  FakeAudioContext.prototype.close = function close() {
    closedCount += 1
  }
  const origAudioCtx = globalThis.AudioContext
  globalThis.AudioContext = FakeAudioContext

  try {
    const canvasEl = {
      style: {},
      isConnected: true,
      setAttribute() {},
      classList: { add() {} },
      focus() {},
      remove() {},
    }
    const emu = useEmulator({
      documentRef: { fullscreenElement: null, createElement: () => ({ ...canvasEl, style: {} }) },
      navigatorRef: {},
      prepare: async () => ({
        getCanvas: () => canvasEl,
        async start() {
          // Core creates AudioContext during start()
          new globalThis.AudioContext()
        },
        async exit() {},
      }),
      registerBeforeUnmount: () => {},
    })
    emu.wrapperRef.value = { append() {} }
    await emu.boot({
      core: 'fceumm',
      coreJsUrl: '/fceumm.js',
      coreWasmUrl: '/fceumm.wasm',
      rom: { fileName: 'a.nes', fileContent: new Uint8Array([1]) },
    })
    assert.equal(closedCount, 0)
    await emu.destroy()
    assert.equal(closedCount, 1)
  } finally {
    globalThis.AudioContext = origAudioCtx
  }
})

test('useEmulator.captureCoverBlob captures current screenshot frame as PNG Blob', async () => {
  const canvasEl = {
    style: {},
    isConnected: true,
    setAttribute() {},
    classList: { add() {} },
    focus() {},
    remove() {},
  }
  const emu = useEmulator({
    documentRef: { fullscreenElement: null, createElement: () => ({ ...canvasEl, style: {} }) },
    navigatorRef: {},
    prepare: async () => ({
      getCanvas: () => canvasEl,
      async start() {},
      async exit() {},
      async screenshot() {
        return new Blob(['PNG-FRAME-BYTES'], { type: 'image/png' })
      },
    }),
    registerBeforeUnmount: () => {},
  })
  emu.wrapperRef.value = { append() {} }

  assert.equal(await emu.captureCoverBlob(), null)

  await emu.boot({
    core: 'fceumm',
    coreJsUrl: '/fceumm.js',
    coreWasmUrl: '/fceumm.wasm',
    rom: { fileName: 'a.nes', fileContent: new Uint8Array([1]) },
  })
  const cover = await emu.captureCoverBlob()
  assert.ok(cover instanceof Blob)
  assert.equal(cover.type, 'image/png')
  assert.equal(await cover.text(), 'PNG-FRAME-BYTES')
})

test('useEmulator.captureCoverBlob falls back to currentCanvas.toBlob when screenshot() fails (C1)', async () => {
  const canvasEl = {
    style: {},
    isConnected: true,
    setAttribute() {},
    classList: { add() {} },
    focus() {},
    remove() {},
    toBlob(cb, mime) {
      cb(new Blob(['CANVAS-FALLBACK-PNG'], { type: mime || 'image/png' }))
    },
  }
  const emu = useEmulator({
    documentRef: { fullscreenElement: null, createElement: () => ({ ...canvasEl, style: {} }) },
    navigatorRef: {},
    prepare: async () => ({
      getCanvas: () => canvasEl,
      async start() {},
      async exit() {},
      async screenshot() {
        throw new Error('screenshot unsupported')
      },
    }),
    registerBeforeUnmount: () => {},
  })
  emu.wrapperRef.value = { append() {} }

  await emu.boot({
    core: 'fceumm',
    coreJsUrl: '/fceumm.js',
    coreWasmUrl: '/fceumm.wasm',
    rom: { fileName: 'a.nes', fileContent: new Uint8Array([1]) },
  })
  const fallbackCover = await emu.captureCoverBlob()
  assert.ok(fallbackCover instanceof Blob)
  assert.equal(await fallbackCover.text(), 'CANVAS-FALLBACK-PNG')
})
