import assert from 'node:assert/strict'
import test from 'node:test'

import { createSaveSlotsManager } from '../src/composables/useSaveSlots.js'

const SAMPLE_PNG = new Blob(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  ],
  { type: 'image/png' },
)

function createMockStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

function makeBuildIdentity() {
  return {
    romId: 7,
    buildId: 41,
    coreArtifactFingerprint: 'core-fp-41',
    contentManifestSha256: 'manifest-sha-41',
  }
}

test('authenticated mode manages cloud slots 0..5, thumbnails, activeManualSlot, and quickLoadLatest', async () => {
  const cloudRows = new Map()
  const cloudBlobs = new Map()
  const cloudThumbs = new Map()
  let clock = 1_700_000_000_000

  const mockApi = {
    async saveSlots(romId, buildId) {
      const slots = [...cloudRows.values()]
        .filter((r) => r.slot >= 0)
        .sort((a, b) => a.slot - b.slot)
        .map((r) => ({
          ...r,
          hasThumbnail: cloudThumbs.has(r.slot),
          thumbnailUrl: cloudThumbs.has(r.slot)
            ? `/api/saves/${romId}/thumbnail?buildId=${buildId}&slot=${r.slot}&v=${r.updatedAt}`
            : null,
        }))
      const sram = cloudRows.get(-1)
      return {
        slots,
        sram: sram
          ? { exists: true, size: sram.size, updatedAt: sram.updatedAt }
          : { exists: false, size: null, updatedAt: null },
      }
    },
    async saveUpload(romId, buildId, blob, slot = 0) {
      clock += 1000
      const bytes = Buffer.from(await blob.arrayBuffer())
      cloudBlobs.set(slot, new Blob([bytes]))
      cloudThumbs.delete(slot)
      const row = { id: slot + 10, romId, romBuildId: buildId, slot, size: bytes.length, updatedAt: clock }
      cloudRows.set(slot, row)
      return row
    },
    async saveThumbnailUpload(romId, buildId, slot, blob) {
      cloudThumbs.set(slot, blob)
      return {
        ok: true,
        slot,
        thumbnailUrl: `/api/saves/${romId}/thumbnail?buildId=${buildId}&slot=${slot}&v=${clock}`,
      }
    },
    async saveLoad(_romId, _buildId, slot = 0) {
      return cloudBlobs.get(slot) || null
    },
    async saveDelete(_romId, _buildId, slot = 0) {
      cloudRows.delete(slot)
      cloudBlobs.delete(slot)
      cloudThumbs.delete(slot)
      return { ok: true }
    },
  }

  const manager = createSaveSlotsManager({
    getIdentity: makeBuildIdentity,
    isAuthenticated: () => true,
    apiClient: mockApi,
    storage: createMockStorage(),
  })

  await manager.refreshSlots()
  assert.equal(manager.slots.value.length, 6)
  assert.equal(manager.slots.value.every((s) => !s.exists), true)
  assert.equal(manager.activeManualSlot.value, 1)
  assert.equal(manager.autoSaveOnExit.value, true)

  await manager.saveToSlot(2, {
    state: new Blob(['SLOT-2-DATA']),
    thumbnail: SAMPLE_PNG,
  })
  assert.equal(manager.activeManualSlot.value, 2)
  const slot2 = manager.slots.value.find((s) => s.slot === 2)
  assert.equal(slot2.exists, true)
  assert.equal(slot2.source, 'cloud')
  assert.equal(slot2.hasThumbnail, true)
  assert.match(slot2.thumbnailUrl, /slot=2/)

  await manager.saveToSlot(0, { state: new Blob(['AUTO-SLOT-NEWER']) })
  // Auto-slot save must not overwrite activeManualSlot
  assert.equal(manager.activeManualSlot.value, 2)

  const latest = await manager.quickLoadLatest()
  assert.equal(latest.slot, 0)
  assert.equal(latest.source, 'cloud')
  assert.equal(await latest.blob.text(), 'AUTO-SLOT-NEWER')

  await manager.deleteSlot(0)
  const nextLatest = await manager.quickLoadLatest()
  assert.equal(nextLatest.slot, 2)
  assert.equal(await nextLatest.blob.text(), 'SLOT-2-DATA')
})

test('guest/local fallback stores multi-slot blobs, migrates legacy localStorage slot 0, and imports files', async () => {
  const storage = createMockStorage()
  const id = makeBuildIdentity()
  const legacyKey = `state:${id.buildId}:${id.coreArtifactFingerprint}:${id.contentManifestSha256}`
  storage.setItem(legacyKey, Buffer.from('LEGACY-LOCAL-SLOT-0').toString('base64'))

  const manager = createSaveSlotsManager({
    getIdentity: () => id,
    isAuthenticated: () => false,
    apiClient: {},
    storage,
  })

  await manager.refreshSlots()
  const slot0 = manager.slots.value.find((s) => s.slot === 0)
  assert.equal(slot0.exists, true)
  assert.equal(slot0.source, 'local')

  const loadedLegacy = await manager.loadFromSlot(0)
  assert.equal(await loadedLegacy.blob.text(), 'LEGACY-LOCAL-SLOT-0')

  const imported = await manager.importSlotFile(3, new Blob(['IMPORTED-STATE-3']))
  assert.equal(imported.slot, 3)
  assert.equal(await imported.blob.text(), 'IMPORTED-STATE-3')
  assert.equal(manager.activeManualSlot.value, 3)
})

test('syncSramIfChanged deduplicates identical SRAM bytes and uploads only on mutation', async () => {
  let uploadCalls = 0
  let storedSram = null
  const mockApi = {
    async saveSlots() {
      return { slots: [], sram: { exists: Boolean(storedSram), size: storedSram?.size ?? null, updatedAt: 1 } }
    },
    async saveUpload(_romId, _buildId, blob, slot) {
      assert.equal(slot, -1)
      uploadCalls += 1
      storedSram = new Blob([await blob.arrayBuffer()])
      return { slot: -1, size: storedSram.size }
    },
    async saveLoad(_romId, _buildId, slot) {
      assert.equal(slot, -1)
      return storedSram
    },
  }

  const manager = createSaveSlotsManager({
    getIdentity: makeBuildIdentity,
    isAuthenticated: () => true,
    apiClient: mockApi,
    storage: createMockStorage(),
  })

  assert.equal(await manager.syncSramIfChanged(null), false)
  assert.equal(await manager.syncSramIfChanged(new Uint8Array(0)), false)
  assert.equal(uploadCalls, 0)

  const v1 = new Uint8Array([1, 2, 3, 4, 5])
  assert.equal(await manager.syncSramIfChanged(v1), true)
  assert.equal(uploadCalls, 1)

  // Identical bytes -> skipped
  assert.equal(await manager.syncSramIfChanged(new Uint8Array([1, 2, 3, 4, 5])), false)
  assert.equal(uploadCalls, 1)

  // Mutated bytes -> uploaded
  assert.equal(await manager.syncSramIfChanged(new Uint8Array([1, 2, 9, 4, 5])), true)
  assert.equal(uploadCalls, 2)

  const loaded = await manager.loadSram()
  assert.deepEqual(new Uint8Array(await loaded.arrayBuffer()), new Uint8Array([1, 2, 9, 4, 5]))
})
