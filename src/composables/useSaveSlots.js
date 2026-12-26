import { ref, watch, onBeforeUnmount } from 'vue'
import { api } from '../api/client.js'

export const SRAM_SLOT = -1
export const STATE_SLOTS = Object.freeze([0, 1, 2, 3, 4, 5])

const IDB_NAME = 'arcade-saves-v1'
const IDB_STORE = 'records'
const ACTIVE_SLOT_KEY = 'player:activeManualSlot'
const AUTO_SAVE_KEY = 'player:autoSaveOnExit'
const MAX_IMPORT_BYTES = 32 * 1024 * 1024
const LEGACY_MIGRATED_BASELINE_MS = 1_000

export function slotLabel(slot) {
  return slot === 0 ? '自动存档' : `槽位 ${slot}`
}

function toTimestampMs(value) {
  if (value == null) return 0
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') {
    return value < 1e11 ? value * 1000 : value
  }
  const parsed = Date.parse(String(value))
  return Number.isNaN(parsed) ? 0 : parsed
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

async function toUint8Array(input) {
  if (!input) return null
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  if (typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer())
  }
  return null
}

function createLocalRecordStore(idbFactory) {
  const memoryFallback = new Map()
  let dbPromise = null

  function openDb() {
    if (!idbFactory || typeof idbFactory.open !== 'function') return Promise.resolve(null)
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve) => {
      try {
        const req = idbFactory.open(IDB_NAME, 1)
        req.onupgradeneeded = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'key' })
          }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    return dbPromise
  }

  return {
    async get(key) {
      const db = await openDb()
      if (!db) return memoryFallback.get(key) || null
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly')
          const req = tx.objectStore(IDB_STORE).get(key)
          req.onsuccess = () => resolve(req.result || null)
          req.onerror = () => resolve(memoryFallback.get(key) || null)
        } catch {
          resolve(memoryFallback.get(key) || null)
        }
      })
    },
    async put(record) {
      const db = await openDb()
      if (!db) {
        memoryFallback.set(record.key, record)
        return
      }
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite')
          tx.objectStore(IDB_STORE).put(record)
          tx.oncomplete = () => resolve()
          const fallback = () => {
            memoryFallback.set(record.key, record)
            resolve()
          }
          tx.onerror = fallback
          tx.onabort = fallback
        } catch {
          memoryFallback.set(record.key, record)
          resolve()
        }
      })
    },
    async remove(key) {
      memoryFallback.delete(key)
      const db = await openDb()
      if (!db) return
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite')
          tx.objectStore(IDB_STORE).delete(key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    },
  }
}

function buildKeyPrefix(identity) {
  if (
    !identity?.buildId ||
    !identity?.coreArtifactFingerprint ||
    !identity?.contentManifestSha256
  ) {
    return null
  }
  return `${identity.buildId}:${identity.coreArtifactFingerprint}:${identity.contentManifestSha256}`
}

function legacyLocalStorageKey(identity) {
  const prefix = buildKeyPrefix(identity)
  return prefix ? `state:${prefix}` : null
}

function decodeBase64ToBytes(raw) {
  if (!raw || typeof raw !== 'string') return null
  try {
    if (typeof atob === 'function') {
      const bin = atob(raw)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
    return new Uint8Array(Buffer.from(raw, 'base64'))
  } catch {
    return null
  }
}

function emptySlotViews() {
  return STATE_SLOTS.map((slot) => ({
    slot,
    label: slotLabel(slot),
    isAuto: slot === 0,
    exists: false,
    size: null,
    updatedAt: null,
    source: null,
    hasThumbnail: false,
    thumbnailUrl: null,
  }))
}

function shouldPreferLocalOverCloud(local, cloud) {
  if (!local?.bytes?.byteLength) return false
  if (!cloud) return true
  return Boolean(local.pendingSync && toTimestampMs(local.updatedAt) > toTimestampMs(cloud.updatedAt))
}

export function createSaveSlotsManager({
  getIdentity,
  isAuthenticated,
  apiClient = api,
  storage = globalThis.localStorage,
  idbFactory = globalThis.indexedDB,
} = {}) {
  const localStore = createLocalRecordStore(idbFactory)
  const slots = ref(emptySlotViews())
  const sramInfo = ref({ exists: false, size: null, updatedAt: null, source: null })
  const loading = ref(false)
  let primedPrefix = null
  let lastLocalSramPrefix = null
  let lastLocalSramBytes = null
  let lastCloudSramPrefix = null
  let lastCloudSramBytes = null
  let stateEpoch = 0
  const activeObjectUrls = new Set()

  function readStoredSlot() {
    try {
      const parsed = Number(storage?.getItem?.(ACTIVE_SLOT_KEY))
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 5) return parsed
    } catch {}
    return 1
  }

  function readStoredAutoSave() {
    try {
      const raw = storage?.getItem?.(AUTO_SAVE_KEY)
      if (raw === '0' || raw === 'false') return false
    } catch {}
    return true
  }

  const activeManualSlot = ref(readStoredSlot())
  const autoSaveOnExit = ref(readStoredAutoSave())

  function setActiveManualSlot(slot) {
    if (!Number.isInteger(slot) || slot < 1 || slot > 5) return
    activeManualSlot.value = slot
    try { storage?.setItem?.(ACTIVE_SLOT_KEY, String(slot)) } catch {}
  }

  function setAutoSaveOnExit(enabled) {
    const val = Boolean(enabled)
    autoSaveOnExit.value = val
    try { storage?.setItem?.(AUTO_SAVE_KEY, val ? '1' : '0') } catch {}
  }

  function revokeObjectUrls() {
    for (const url of activeObjectUrls) {
      try { URL.revokeObjectURL?.(url) } catch {}
    }
    activeObjectUrls.clear()
  }

  function makeLocalThumbUrl(thumbBytes) {
    if (!thumbBytes || !thumbBytes.byteLength) return null
    try {
      if (typeof URL?.createObjectURL === 'function') {
        const url = URL.createObjectURL(new Blob([thumbBytes], { type: 'image/png' }))
        activeObjectUrls.add(url)
        return url
      }
    } catch {}
    if (typeof Buffer !== 'undefined') {
      return `data:image/png;base64,${Buffer.from(thumbBytes).toString('base64')}`
    }
    return null
  }

  async function readLocalSlotRecord(identity, slot) {
    const prefix = buildKeyPrefix(identity)
    if (!prefix) return null
    const record = await localStore.get(`${prefix}:${slot}`)
    if (record?.bytes?.byteLength) return record

    if (slot === 0) {
      const legacyKey = legacyLocalStorageKey(identity)
      const raw = legacyKey ? storage?.getItem?.(legacyKey) : null
      const bytes = decodeBase64ToBytes(raw)
      if (bytes?.byteLength) {
        // Persist migrated legacy slot 0 once with a fixed baseline timestamp so
        // subsequent refreshSlots() calls never re-date it ahead of newer manual saves.
        const migrated = {
          key: `${prefix}:0`,
          slot: 0,
          bytes,
          thumbBytes: null,
          size: bytes.byteLength,
          updatedAt: LEGACY_MIGRATED_BASELINE_MS,
          pendingSync: false,
        }
        await localStore.put(migrated)
        return migrated
      }
    }
    return null
  }

  async function writeLocalSlotRecord(
    identity,
    slot,
    bytes,
    thumbBytes = null,
    { pendingSync = true, updatedAt = Date.now() } = {},
  ) {
    const prefix = buildKeyPrefix(identity)
    if (!prefix || !bytes?.byteLength) return null
    const record = {
      key: `${prefix}:${slot}`,
      slot,
      bytes: new Uint8Array(bytes),
      thumbBytes: thumbBytes?.byteLength ? new Uint8Array(thumbBytes) : null,
      size: bytes.byteLength,
      updatedAt,
      pendingSync: Boolean(pendingSync),
    }
    await localStore.put(record)
    return record
  }

  async function refreshSlots() {
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    const callEpoch = ++stateEpoch
    if (!prefix || !identity?.romId) {
      revokeObjectUrls()
      slots.value = emptySlotViews()
      sramInfo.value = { exists: false, size: null, updatedAt: null, source: null }
      primedPrefix = null
      return slots.value
    }

    loading.value = true
    try {
      const cloudBySlot = new Map()
      let cloudSram = null

      if (isAuthenticated?.() && typeof apiClient?.saveSlots === 'function') {
        try {
          const res = await apiClient.saveSlots(identity.romId, identity.buildId)
          for (const item of res?.slots || []) {
            cloudBySlot.set(item.slot, item)
          }
          if (res?.sram?.exists) cloudSram = res.sram
        } catch {
          // Offline or transient API error — fall back cleanly to local records
        }
      }

      const [localRecords, localSram] = await Promise.all([
        Promise.all(STATE_SLOTS.map((slot) => readLocalSlotRecord(identity, slot))),
        readLocalSlotRecord(identity, SRAM_SLOT),
      ])

      // Discard stale response if build switched or another refresh superseded this call
      if (callEpoch !== stateEpoch || buildKeyPrefix(getIdentity?.()) !== prefix) {
        return slots.value
      }

      revokeObjectUrls()

      slots.value = STATE_SLOTS.map((slot, idx) => {
        const cloud = cloudBySlot.get(slot)
        const local = localRecords[idx]
        const preferLocal = shouldPreferLocalOverCloud(local, cloud)

        if (preferLocal) {
          const thumbUrl = makeLocalThumbUrl(local.thumbBytes)
          return {
            slot,
            label: slotLabel(slot),
            isAuto: slot === 0,
            exists: true,
            size: local.size,
            updatedAt: toTimestampMs(local.updatedAt),
            source: 'local',
            hasThumbnail: Boolean(thumbUrl),
            thumbnailUrl: thumbUrl,
          }
        }
        if (cloud) {
          return {
            slot,
            label: slotLabel(slot),
            isAuto: slot === 0,
            exists: true,
            size: cloud.size,
            updatedAt: toTimestampMs(cloud.updatedAt),
            source: 'cloud',
            hasThumbnail: Boolean(cloud.hasThumbnail),
            thumbnailUrl: cloud.thumbnailUrl || null,
          }
        }
        return {
          slot,
          label: slotLabel(slot),
          isAuto: slot === 0,
          exists: false,
          size: null,
          updatedAt: null,
          source: null,
          hasThumbnail: false,
          thumbnailUrl: null,
        }
      })

      if (shouldPreferLocalOverCloud(localSram, cloudSram)) {
        sramInfo.value = {
          exists: true,
          size: localSram.size,
          updatedAt: toTimestampMs(localSram.updatedAt),
          source: 'local',
        }
      } else if (cloudSram) {
        sramInfo.value = {
          exists: true,
          size: cloudSram.size,
          updatedAt: toTimestampMs(cloudSram.updatedAt),
          source: 'cloud',
        }
      } else {
        sramInfo.value = { exists: false, size: null, updatedAt: null, source: null }
      }

      primedPrefix = prefix
      return slots.value
    } finally {
      if (callEpoch === stateEpoch) loading.value = false
    }
  }

  async function saveToSlot(slot, { state, thumbnail = null } = {}) {
    if (!STATE_SLOTS.includes(slot)) throw new Error('无效的存档槽位')
    const identity = getIdentity?.()
    if (!identity?.romId || !buildKeyPrefix(identity)) throw new Error('游戏构建尚未就绪')

    const stateBytes = await toUint8Array(state)
    if (!stateBytes?.byteLength) throw new Error('存档内容为空')
    const thumbBytes = thumbnail ? await toUint8Array(thumbnail) : null

    if (slot >= 1 && slot <= 5) setActiveManualSlot(slot)

    const nowMs = Date.now()
    let source = 'local'
    await writeLocalSlotRecord(identity, slot, stateBytes, thumbBytes, {
      pendingSync: true,
      updatedAt: nowMs,
    })

    if (isAuthenticated?.() && typeof apiClient?.saveUpload === 'function') {
      try {
        const uploaded = await apiClient.saveUpload(
          identity.romId,
          identity.buildId,
          new Blob([stateBytes], { type: 'application/octet-stream' }),
          slot,
        )
        if (thumbBytes?.byteLength && typeof apiClient?.saveThumbnailUpload === 'function') {
          await apiClient.saveThumbnailUpload(
            identity.romId,
            identity.buildId,
            slot,
            new Blob([thumbBytes], { type: 'image/png' }),
          ).catch(() => {})
        }
        await writeLocalSlotRecord(identity, slot, stateBytes, thumbBytes, {
          pendingSync: false,
          updatedAt: toTimestampMs(uploaded?.updatedAt) || nowMs,
        })
        source = 'cloud'
      } catch {
        source = 'local'
      }
    }

    await refreshSlots()
    return { slot, source }
  }

  async function loadFromSlot(slot) {
    if (!STATE_SLOTS.includes(slot)) throw new Error('无效的存档槽位')
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    if (!identity?.romId || !prefix) return null

    const local = await readLocalSlotRecord(identity, slot)
    if (local?.pendingSync && local?.bytes?.byteLength) {
      // Check if local pendingSync is newer than any known cloud version
      const cloudSlotMeta = slots.value.find((s) => s.slot === slot && s.source === 'cloud')
      if (!cloudSlotMeta || toTimestampMs(local.updatedAt) >= (cloudSlotMeta.updatedAt || 0)) {
        if (slot >= 1 && slot <= 5) setActiveManualSlot(slot)
        return {
          blob: new Blob([local.bytes], { type: 'application/octet-stream' }),
          slot,
          source: 'local',
        }
      }
    }

    if (isAuthenticated?.() && typeof apiClient?.saveLoad === 'function') {
      try {
        const cloudBlob = await apiClient.saveLoad(identity.romId, identity.buildId, slot)
        if (cloudBlob && cloudBlob.size > 0) {
          if (slot >= 1 && slot <= 5) setActiveManualSlot(slot)
          return { blob: cloudBlob, slot, source: 'cloud' }
        }
      } catch {
        // Fall through to local record
      }
    }

    if (local?.bytes?.byteLength) {
      if (slot >= 1 && slot <= 5) setActiveManualSlot(slot)
      return {
        blob: new Blob([local.bytes], { type: 'application/octet-stream' }),
        slot,
        source: 'local',
      }
    }
    return null
  }

  async function quickLoadLatest() {
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    if (!prefix) return null
    if (primedPrefix !== prefix) await refreshSlots()

    const populated = slots.value
      .filter((s) => s.exists)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))

    for (const candidate of populated) {
      const loaded = await loadFromSlot(candidate.slot)
      if (loaded) return loaded
    }
    return loadFromSlot(0)
  }

  async function deleteSlot(slot) {
    if (!STATE_SLOTS.includes(slot)) throw new Error('无效的存档槽位')
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    if (!prefix) return

    if (isAuthenticated?.() && typeof apiClient?.saveDelete === 'function') {
      await apiClient.saveDelete(identity.romId, identity.buildId, slot).catch(() => {})
    }
    await localStore.remove(`${prefix}:${slot}`)
    if (slot === 0) {
      const legacyKey = legacyLocalStorageKey(identity)
      if (legacyKey) {
        try { storage?.removeItem?.(legacyKey) } catch {}
      }
    }
    await refreshSlots()
  }

  async function importSlotFile(slot, fileOrBlob) {
    const targetSlot = STATE_SLOTS.includes(slot) ? slot : activeManualSlot.value
    const bytes = await toUint8Array(fileOrBlob)
    if (!bytes?.byteLength) throw new Error('导入的存档文件为空')
    if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error('存档文件超过 32MB 上限')
    const blob = new Blob([bytes], { type: 'application/octet-stream' })
    const { source } = await saveToSlot(targetSlot, { state: blob, thumbnail: null })
    return { blob, slot: targetSlot, source }
  }

  async function loadSram() {
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    const callEpoch = stateEpoch
    if (!prefix || !identity?.romId) return null

    const local = await readLocalSlotRecord(identity, SRAM_SLOT)
    if (local?.pendingSync && local?.bytes?.byteLength) {
      if (callEpoch === stateEpoch && buildKeyPrefix(getIdentity?.()) === prefix) {
        lastLocalSramPrefix = prefix
        lastLocalSramBytes = new Uint8Array(local.bytes)
      }
      return new Blob([local.bytes], { type: 'application/octet-stream' })
    }

    if (isAuthenticated?.() && typeof apiClient?.saveLoad === 'function') {
      try {
        const cloudBlob = await apiClient.saveLoad(identity.romId, identity.buildId, SRAM_SLOT)
        if (cloudBlob && cloudBlob.size > 0) {
          const bytes = new Uint8Array(await cloudBlob.arrayBuffer())
          if (callEpoch === stateEpoch && buildKeyPrefix(getIdentity?.()) === prefix) {
            lastLocalSramPrefix = prefix
            lastLocalSramBytes = bytes
            lastCloudSramPrefix = prefix
            lastCloudSramBytes = bytes
          }
          return new Blob([bytes], { type: 'application/octet-stream' })
        }
      } catch {}
    }

    if (local?.bytes?.byteLength) {
      if (callEpoch === stateEpoch && buildKeyPrefix(getIdentity?.()) === prefix) {
        lastLocalSramPrefix = prefix
        lastLocalSramBytes = new Uint8Array(local.bytes)
      }
      return new Blob([local.bytes], { type: 'application/octet-stream' })
    }
    return null
  }

  async function syncSramIfChanged(input) {
    const identity = getIdentity?.()
    const prefix = buildKeyPrefix(identity)
    const callEpoch = stateEpoch
    if (!prefix || !identity?.romId) return false

    const bytes = await toUint8Array(input)
    if (!bytes || bytes.byteLength === 0) return false

    const authed = Boolean(isAuthenticated?.() && typeof apiClient?.saveUpload === 'function')
    const localUnchanged = lastLocalSramPrefix === prefix && bytesEqual(lastLocalSramBytes, bytes)
    const cloudUnchanged = !authed || (lastCloudSramPrefix === prefix && bytesEqual(lastCloudSramBytes, bytes))

    if (localUnchanged && cloudUnchanged) {
      return false
    }

    const nowMs = Date.now()
    if (!localUnchanged) {
      await writeLocalSlotRecord(identity, SRAM_SLOT, bytes, null, {
        pendingSync: true,
        updatedAt: nowMs,
      })
      if (callEpoch === stateEpoch && buildKeyPrefix(getIdentity?.()) === prefix) {
        lastLocalSramPrefix = prefix
        lastLocalSramBytes = new Uint8Array(bytes)
      }
    }

    if (authed && !cloudUnchanged) {
      try {
        const uploaded = await apiClient.saveUpload(
          identity.romId,
          identity.buildId,
          new Blob([bytes], { type: 'application/octet-stream' }),
          SRAM_SLOT,
        )
        await writeLocalSlotRecord(identity, SRAM_SLOT, bytes, null, {
          pendingSync: false,
          updatedAt: toTimestampMs(uploaded?.updatedAt) || nowMs,
        })
        if (callEpoch === stateEpoch && buildKeyPrefix(getIdentity?.()) === prefix) {
          lastCloudSramPrefix = prefix
          lastCloudSramBytes = new Uint8Array(bytes)
        }
      } catch {
        // Keep pendingSync: true so the next periodic tick or exit flush retries cloud upload
      }
    }

    return true
  }

  function resetSyncState() {
    stateEpoch += 1
    lastLocalSramPrefix = null
    lastLocalSramBytes = null
    lastCloudSramPrefix = null
    lastCloudSramBytes = null
    primedPrefix = null
    revokeObjectUrls()
  }

  return {
    slots,
    sramInfo,
    loading,
    activeManualSlot,
    autoSaveOnExit,
    setActiveManualSlot,
    setAutoSaveOnExit,
    refreshSlots,
    saveToSlot,
    loadFromSlot,
    quickLoadLatest,
    deleteSlot,
    importSlotFile,
    loadSram,
    syncSramIfChanged,
    resetSyncState,
    dispose: resetSyncState,
  }
}

export function useSaveSlots({ getIdentity, isAuthenticated }) {
  const manager = createSaveSlotsManager({ getIdentity, isAuthenticated })
  watch(
    () => [buildKeyPrefix(getIdentity?.()), Boolean(isAuthenticated?.())],
    ([nextPrefix], [prevPrefix] = []) => {
      if (nextPrefix !== prevPrefix) manager.resetSyncState()
      if (nextPrefix) manager.refreshSlots()
    },
    { immediate: true },
  )
  onBeforeUnmount(() => manager.dispose())
  return manager
}
