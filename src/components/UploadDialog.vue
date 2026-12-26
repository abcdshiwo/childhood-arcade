<template>
  <Teleport to="body">
    <div class="mask" @click.self="!uploading && $emit('close')">
      <div class="dialog" role="dialog" aria-modal="true" aria-label="上传 ROM">
        <header class="dh">
          <h3>上传 ROM<span v-if="isBatchMode" class="dh-count">（批量 {{ queue.length }} 个）</span></h3>
          <button
            class="btn btn-ghost btn-icon btn-sm"
            :disabled="uploading"
            aria-label="关闭"
            @click="$emit('close')"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </header>

        <div
          class="drop"
          :class="{ dragging, 'has-file': queue.length > 0 }"
          @click="!queue.length && $refs.fileInput.click()"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <input ref="fileInput" type="file" multiple hidden @change="onFile" />

          <template v-if="queue.length === 0">
            <div class="drop-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            </div>
            <p class="drop-title">拖拽一个或多个 ROM 文件到此处</p>
            <p class="drop-sub">或点击选择（支持多选批量入队）· 单文件最大 {{ maxMb }} MB</p>
          </template>

          <template v-else-if="!isBatchMode && singleItem">
            <div class="file-row">
              <div class="file-icon mono">{{ extBadge(singleItem.file.name) }}</div>
              <div class="file-meta">
                <div class="fn">{{ singleItem.file.name }}</div>
                <div class="fs">{{ fmtSize(singleItem.file.size) }}</div>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                :disabled="uploading"
                @click.stop="$refs.fileInput.click()"
              >
                + 添加更多
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-icon btn-sm"
                :disabled="uploading"
                aria-label="移除"
                @click.stop="clearQueue"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>
          </template>

          <template v-else>
            <div class="batch-bar" @click.stop>
              <span class="batch-stat">
                队列 {{ queue.length }} 项
                <template v-if="doneCount > 0">· 已完成 {{ doneCount }}</template>
                <template v-if="failedCount > 0">· 失败 {{ failedCount }}</template>
              </span>
              <div class="batch-actions">
                <select
                  class="batch-plat-select"
                  data-testid="batch-platform-select"
                  aria-label="统一套用平台"
                  :disabled="uploading"
                  @change="onApplyBatchPlatform($event)"
                >
                  <option value="">统一套用平台…</option>
                  <option v-for="[id, p] in platformList" :key="id" :value="id">
                    {{ p.shortLabel }} · {{ p.displayName }}
                  </option>
                </select>
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="uploading"
                  @click="$refs.fileInput.click()"
                >
                  + 添加
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="uploading"
                  @click="clearQueue"
                >
                  清空
                </button>
              </div>
            </div>

            <div class="queue-list" @click.stop>
              <div
                v-for="item in queue"
                :key="item.id"
                class="q-row"
                :class="`st-${item.status}`"
                data-testid="upload-queue-row"
              >
                <div class="file-icon q-icon mono">{{ extBadge(item.file.name) }}</div>
                <div class="q-main">
                  <div class="q-inputs">
                    <input
                      v-model.trim="item.title"
                      class="q-title"
                      :disabled="uploading || item.status === 'done'"
                      placeholder="标题"
                    />
                    <select
                      v-model="item.platform"
                      class="q-plat"
                      data-testid="queue-item-platform"
                      :disabled="uploading || item.status === 'done'"
                    >
                      <option value="">选择平台…</option>
                      <option v-for="[id, p] in platformList" :key="id" :value="id">
                        {{ p.shortLabel }}
                      </option>
                    </select>
                  </div>
                  <div class="q-sub">
                    <span>{{ item.file.name }} · {{ fmtSize(item.file.size) }}</span>
                    <span v-if="item.status === 'uploading'" class="q-badge uploading">{{ item.progress }}%</span>
                    <span v-else-if="item.status === 'done'" class="q-badge done">✓ 已完成</span>
                    <span v-else-if="item.status === 'error'" class="q-badge err-text">✕ {{ item.error }}</span>
                    <span v-else-if="!item.platform" class="q-badge warn-text">请选择平台</span>
                  </div>
                </div>
                <button
                  v-if="item.status !== 'done'"
                  type="button"
                  class="btn btn-ghost btn-icon btn-sm"
                  :disabled="uploading"
                  aria-label="移除该文件"
                  @click="removeItem(item.id)"
                >
                  ×
                </button>
              </div>
            </div>
          </template>
        </div>

        <template v-if="!isBatchMode && singleItem">
          <div class="field">
            <label class="label">标题</label>
            <input v-model.trim="singleItem.title" class="input" placeholder="留空使用文件名" />
          </div>

          <div class="field">
            <label class="label">平台</label>
            <div class="plat-grid">
              <button
                v-for="[id, p] in platformList"
                :key="id"
                type="button"
                class="plat-btn"
                :class="{ active: singleItem.platform === id }"
                :style="{ '--pc': p.color }"
                @click="singleItem.platform = id"
              >
                <span class="pd"></span>
                <span>{{ p.shortLabel }}</span>
              </button>
            </div>
          </div>
        </template>

        <label class="pub-row" :class="{ disabled: !canPublishDirectly }">
          <div class="sw">
            <input type="checkbox" v-model="isPublic" :disabled="!canPublishDirectly" />
            <span class="track"><span class="thumb"></span></span>
          </div>
          <div class="pub-text">
            <div class="pr-t">公开给所有玩家</div>
            <div class="pr-s">
              {{ canPublishDirectly
                ? '其他用户也可以在游戏库里看到并试玩'
                : '当前仅管理员可设为公开（个人游玩与联机建房不受限制）' }}
            </div>
          </div>
        </label>

        <template v-if="!isBatchMode">
          <label class="pub-row">
            <div class="sw">
              <input type="checkbox" v-model="asVariant" :disabled="!sameCandidates.length" />
              <span class="track"><span class="thumb"></span></span>
            </div>
            <div class="pub-text">
              <div class="pr-t">作为已有游戏的版本</div>
              <div class="pr-s">
                {{ sameCandidates.length
                  ? '选择父 ROM，本文件作为变体（如拳皇97 的 Plus / 风云再起）'
                  : '先上传一个同平台的 ROM 才能作为其变体' }}
              </div>
            </div>
          </label>

          <div v-if="asVariant && sameCandidates.length" class="field variant-field">
            <label class="label">父 ROM</label>
            <input v-model="parentQuery" class="input" placeholder="搜索父 ROM（按标题或文件名）" />
            <div v-if="filteredParents.length" class="parent-list">
              <button
                v-for="r in filteredParents.slice(0, 8)"
                :key="r.id"
                type="button"
                class="parent-row"
                :class="{ selected: parentRomId === r.id }"
                @click="parentRomId = r.id"
              >
                <span class="parent-title">{{ r.title }}</span>
                <span class="parent-file">{{ r.fileName }}</span>
              </button>
            </div>
            <div v-else class="parent-empty">没有匹配结果</div>
            <label class="label" style="margin-top: 12px;">版本名</label>
            <input v-model.trim="versionLabel" class="input" placeholder="如：Plus / 风云再起 / 大蛇版" maxlength="64" />
          </div>
        </template>

        <div v-if="error || singleItem?.error" class="err">{{ error || singleItem?.error }}</div>

        <footer class="df">
          <button type="button" class="btn" :disabled="uploading" @click="$emit('close')">
            {{ doneCount > 0 && failedCount > 0 && !uploading ? '关闭' : '取消' }}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-testid="upload-submit-btn"
            :disabled="!canSubmit || uploading"
            @click="submit"
          >
            <span v-if="!uploading">{{ submitButtonLabel }}</span>
            <span v-else>{{ uploadingLabel }}</span>
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { platforms } from '../constants/platforms.js'
import { api } from '../api/client.js'
import { useAuth } from '../composables/useAuth.js'
import { useSettings } from '../composables/useSettings.js'

const props = defineProps({
  uploadHandler: { type: Function, default: null },
})
const emit = defineEmits(['close', 'uploaded'])
const { isAdmin } = useAuth()
const { settings } = useSettings()

let nextId = 0
const queue = ref([])
const isPublic = ref(false)
const uploading = ref(false)
const error = ref('')
const dragging = ref(false)
const maxBytes = computed(() => Number(settings.value?.maxUploadBytes) || 100 * 1024 * 1024)
const maxMb = computed(() => Math.max(1, Math.round(maxBytes.value / 1024 / 1024)))
const canPublishDirectly = computed(() => Boolean(isAdmin?.value || settings.value?.allowUserPublicUpload))

watch(canPublishDirectly, (allowed) => {
  if (!allowed) isPublic.value = false
})

const isBatchMode = computed(() => queue.value.length > 1)
const singleItem = computed(() => (queue.value.length === 1 ? queue.value[0] : null))
const doneCount = computed(() => queue.value.filter((i) => i.status === 'done').length)
const failedCount = computed(() => queue.value.filter((i) => i.status === 'error').length)
const actionableItems = computed(() =>
  queue.value.filter(
    (item) =>
      item.status !== 'done' &&
      item.file.size <= maxBytes.value &&
      Boolean(item.platform),
  ),
)
const canSubmit = computed(() => actionableItems.value.length > 0)

const submitButtonLabel = computed(() => {
  if (isBatchMode.value) {
    if (failedCount.value > 0 && doneCount.value > 0) {
      return `重试失败项 (${actionableItems.value.length})`
    }
    return `批量上传 (${actionableItems.value.length})`
  }
  if (singleItem.value?.status === 'error') return '重试上传'
  return '上传'
})

const uploadingLabel = computed(() => {
  const active = queue.value.find((i) => i.status === 'uploading')
  if (!isBatchMode.value) return `${active?.progress ?? 0}%`
  return `上传中 ${doneCount.value + 1}/${queue.value.length} (${active?.progress ?? 0}%)`
})

const asVariant = ref(false)
const parentRomId = ref(null)
const versionLabel = ref('')
const existingRoms = ref([])
const parentQuery = ref('')

onMounted(async () => {
  try {
    const { roms } = await api.romsMine()
    existingRoms.value = (roms || []).filter((r) => !r.parentRomId)
  } catch {
    existingRoms.value = []
  }
})

const platformList = computed(() => Object.entries(platforms))

const sameCandidates = computed(() => {
  const plat = singleItem.value?.platform
  if (!plat) return []
  return existingRoms.value.filter((r) => r.platform === plat)
})

const filteredParents = computed(() => {
  const q = parentQuery.value.trim().toLowerCase()
  if (!q) return sameCandidates.value
  return sameCandidates.value.filter((r) =>
    r.title.toLowerCase().includes(q) || r.fileName.toLowerCase().includes(q),
  )
})

watch(asVariant, (on) => {
  if (!on) { parentRomId.value = null; versionLabel.value = ''; parentQuery.value = '' }
})
watch(isBatchMode, (batch) => {
  if (batch) asVariant.value = false
})
watch(() => singleItem.value?.platform, () => { parentRomId.value = null; parentQuery.value = '' })

function extBadge(name = '') {
  return (String(name).split('.').pop() || 'ROM').toUpperCase().slice(0, 4)
}

function guessPlatform(name) {
  const ext = String(name).split('.').pop()?.toLowerCase() || ''
  for (const [id, p] of Object.entries(platforms)) {
    if (p.fileExtensions.includes('.' + ext)) return id
  }
  return ''
}

function enqueueFiles(fileList) {
  const incoming = Array.from(fileList || []).filter(Boolean)
  if (incoming.length === 0) return
  error.value = ''

  for (const f of incoming) {
    const overLimit = f.size > maxBytes.value
    const sizeErr = overLimit ? `文件超过 ${maxMb.value}MB` : ''
    if (overLimit && incoming.length === 1 && queue.value.length === 0) {
      error.value = sizeErr
      return
    }
    queue.value.push({
      id: ++nextId,
      file: f,
      title: f.name.replace(/\.[^.]+$/, ''),
      platform: guessPlatform(f.name),
      status: overLimit ? 'error' : 'pending',
      progress: 0,
      error: sizeErr,
    })
  }
}

function onFile(e) {
  enqueueFiles(e.target.files)
  if (e.target) e.target.value = ''
}

function onDrop(e) {
  dragging.value = false
  if (uploading.value) return
  enqueueFiles(e.dataTransfer?.files)
}

function removeItem(id) {
  if (uploading.value) return
  queue.value = queue.value.filter((item) => item.id !== id)
  if (queue.value.length > 0 && queue.value.every((i) => i.status === 'done')) {
    error.value = ''
    emit('close')
    return
  }
  if (failedCount.value === 0) {
    error.value = ''
  }
}

function clearQueue() {
  if (uploading.value) return
  queue.value = []
  error.value = ''
}

function onApplyBatchPlatform(e) {
  const nextPlat = e.target.value
  if (!nextPlat) return
  for (const item of queue.value) {
    if (item.status !== 'done') {
      item.platform = nextPlat
    }
  }
  e.target.value = ''
}

function fmtSize(b) {
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB'
  return (b / 1024 / 1024).toFixed(1) + ' MB'
}

function sendViaXhr(fd, onProgress) {
  if (typeof props.uploadHandler === 'function') {
    return props.uploadHandler(fd, onProgress)
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/roms/upload')
    xhr.withCredentials = true
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText)
        if (xhr.status >= 200 && xhr.status < 300) resolve(data)
        else reject(new Error(data?.error || `上传失败 (${xhr.status})`))
      } catch {
        reject(new Error('响应解析失败'))
      }
    }
    xhr.onerror = () => reject(new Error('网络错误'))
    xhr.send(fd)
  })
}

async function submit() {
  const targets = actionableItems.value
  if (!targets.length || uploading.value) return
  uploading.value = true
  error.value = ''
  const batch = isBatchMode.value

  try {
    for (const item of targets) {
      item.status = 'uploading'
      item.progress = 0
      item.error = ''
      const fd = new FormData()
      fd.append('file', item.file)
      fd.append('title', item.title || item.file.name)
      fd.append('platform', item.platform)
      fd.append('isPublic', String(isPublic.value))
      if (!batch && asVariant.value && parentRomId.value) {
        fd.append('parentRomId', String(parentRomId.value))
        fd.append('versionLabel', versionLabel.value || '变体')
      }

      try {
        const data = await sendViaXhr(fd, (pct) => {
          item.progress = pct
        })
        item.status = 'done'
        item.progress = 100
        if (batch) {
          emit('uploaded', data, { keepOpen: true })
        } else {
          emit('uploaded', data)
        }
      } catch (err) {
        item.status = 'error'
        item.error = err?.message || '上传失败'
        if (!batch) {
          error.value = item.error
        }
      }
    }

    if (batch) {
      const remainingFailures = queue.value.filter((i) => i.status !== 'done').length
      if (remainingFailures === 0) {
        emit('close')
      } else {
        error.value = `已完成 ${doneCount.value} 个，${remainingFailures} 个未成功（可调整平台后重试）`
      }
    }
  } finally {
    uploading.value = false
  }
}
</script>

<style scoped>
.mask {
  position: fixed; inset: 0;
  background: rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  z-index: 300;
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
  animation: fadeIn 0.2s var(--ease-out);
}
@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

.dialog {
  width: 100%;
  max-width: 560px;
  max-height: 90vh;
  overflow-y: auto;
  border-radius: var(--r-lg);
  padding: 24px 26px;
  background: var(--bg-1);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-lg);
  animation: popIn 0.2s var(--ease-spring);
}
@keyframes popIn { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: scale(1); } }

.dh { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
.dh h3 { margin: 0; font-size: 18px; font-weight: 600; color: var(--text-primary); }
.dh-count { font-size: 13px; font-weight: 500; color: var(--text-tertiary); margin-left: 4px; }

.drop {
  position: relative;
  border: 2px dashed var(--border-strong);
  border-radius: var(--r-md);
  padding: 26px;
  text-align: center;
  cursor: pointer;
  color: var(--text-secondary);
  transition: all var(--t) var(--ease-out);
  background: var(--bg-2);
}
.drop:hover { border-color: var(--accent); }
.drop.dragging { border-color: var(--accent); background: var(--accent-soft); color: var(--text-primary); }
.drop.has-file { padding: 12px; border-style: solid; border-color: var(--border); cursor: default; background: var(--bg-1); }

.drop-icon {
  width: 52px; height: 52px;
  margin: 0 auto 10px;
  border-radius: var(--r-md);
  background: var(--accent);
  color: #fff;
  display: flex; align-items: center; justify-content: center;
}
.drop-title { margin: 8px 0 4px; font-weight: 600; font-size: 14px; color: var(--text-primary); }
.drop-sub { margin: 0; font-size: 12px; color: var(--text-tertiary); }

.file-row { display: flex; align-items: center; gap: 10px; text-align: left; }
.file-icon {
  flex-shrink: 0;
  width: 42px; height: 42px;
  border-radius: var(--r-sm);
  background: var(--accent-soft);
  color: var(--accent);
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 800;
  letter-spacing: 0.04em;
}
.file-meta { flex: 1; min-width: 0; }
.fn { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.fs { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }

.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}
.batch-stat {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}
.batch-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.batch-plat-select {
  height: 28px;
  padding: 0 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--border-strong);
  background: var(--bg-2);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
}

.queue-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 270px;
  overflow-y: auto;
  text-align: left;
}
.q-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--bg-2);
}
.q-row.st-done {
  border-color: color-mix(in srgb, var(--success) 40%, var(--border));
  background: color-mix(in srgb, var(--success) 6%, var(--bg-2));
}
.q-row.st-error {
  border-color: color-mix(in srgb, var(--error) 45%, var(--border));
}
.q-icon { width: 36px; height: 36px; font-size: 10px; }
.q-main { flex: 1; min-width: 0; }
.q-inputs {
  display: flex;
  gap: 6px;
}
.q-title {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--border);
  background: var(--bg-1);
  color: var(--text-primary);
  font-size: 13px;
  font-family: inherit;
}
.q-plat {
  width: 98px;
  flex-shrink: 0;
  height: 30px;
  padding: 0 6px;
  border-radius: var(--r-sm);
  border: 1px solid var(--border);
  background: var(--bg-1);
  color: var(--text-primary);
  font-size: 12px;
  font-family: inherit;
}
.q-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-tertiary);
}
.q-badge { font-weight: 600; white-space: nowrap; }
.q-badge.uploading { color: var(--accent); }
.q-badge.done { color: var(--success); }
.q-badge.err-text { color: var(--error); }
.q-badge.warn-text { color: var(--warn); }

.field { margin-top: 18px; }

.plat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  padding: 2px;
}
.plat-btn {
  --pc: var(--accent);
  display: flex; align-items: center; gap: 6px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border);
  background: var(--bg-1);
  color: var(--text-secondary);
  border-radius: var(--r-md);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--t-fast);
  font-family: inherit;
}
.plat-btn:hover { color: var(--text-primary); background: var(--bg-3); }
.plat-btn.active {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
  font-weight: 600;
}
.pd { width: 6px; height: 6px; border-radius: 50%; background: var(--pc); }
.plat-btn.active .pd { background: currentColor; }

.pub-row {
  display: flex; gap: 14px; align-items: center;
  margin-top: 16px;
  padding: 13px 15px;
  border-radius: var(--r-md);
  background: var(--bg-2);
  border: 1px solid var(--border);
  cursor: pointer;
  transition: background var(--t-fast);
}
.pub-row:hover { background: var(--bg-3); }
.pub-row.disabled { opacity: 0.68; cursor: not-allowed; }
.pub-row.disabled .sw input { cursor: not-allowed; }
.sw { position: relative; flex-shrink: 0; }
.sw input { opacity: 0; position: absolute; width: 100%; height: 100%; top: 0; left: 0; margin: 0; cursor: pointer; }
.track {
  position: relative; display: block;
  width: 40px; height: 24px;
  border-radius: 12px;
  background: var(--bg-3);
  border: 1px solid var(--border);
  transition: all var(--t);
}
.thumb {
  position: absolute; top: 2px; left: 2px;
  width: 18px; height: 18px;
  background: #fff;
  border-radius: 50%;
  box-shadow: var(--shadow-xs);
  transition: all var(--t) var(--ease-spring);
}
.sw input:checked + .track { background: var(--success); border-color: var(--success); }
.sw input:checked + .track .thumb { transform: translateX(16px); }
.pr-t { font-size: 14px; font-weight: 600; color: var(--text-primary); }
.pr-s { font-size: 12px; color: var(--text-tertiary); margin-top: 3px; }

.variant-field { display: flex; flex-direction: column; gap: 8px; }
.parent-list {
  margin-top: 6px;
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.parent-row {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
  transition: background var(--t-fast);
}
.parent-row:last-child { border-bottom: none; }
.parent-row:hover { background: var(--bg-3); }
.parent-row.selected { background: var(--accent-soft); color: var(--accent); }
.parent-title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.parent-file { color: var(--text-tertiary); font-size: 11px; flex-shrink: 0; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.parent-empty { padding: 12px; font-size: 12px; color: var(--text-tertiary); text-align: center; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-2); }

.err {
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--error) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--error) 30%, transparent);
  color: var(--error);
  font-size: 13px;
}

.df { display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px; }
</style>
