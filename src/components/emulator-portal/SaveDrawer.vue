<template>
  <Transition name="slide">
    <aside v-if="open" class="save-drawer" data-testid="save-drawer" @click.stop>
      <header class="sd-head">
        <div class="sd-title-wrap">
          <h3 class="sd-title">存档管理</h3>
          <span v-if="sramInfo?.exists" class="sd-sram-badge" title="游戏内电池/记忆卡存档已自动保护">
            电池存档已同步
          </span>
        </div>
        <button class="sd-close" type="button" aria-label="关闭" @click="$emit('close')">×</button>
      </header>

      <div class="sd-bar">
        <label class="sd-auto-toggle">
          <input
            type="checkbox"
            data-testid="auto-save-toggle"
            :checked="autoSaveOnExit"
            @change="$emit('update:autoSaveOnExit', $event.target.checked)"
          />
          <span>退出时自动即时存档</span>
        </label>

        <button class="sd-import-btn" type="button" @click="triggerImport">
          导入 .state
        </button>
        <input
          ref="importInputRef"
          type="file"
          accept=".state,application/octet-stream"
          hidden
          @change="onFileSelected"
        />
      </div>

      <div class="sd-list">
        <div
          v-for="s in slots"
          :key="s.slot"
          class="sd-card"
          :class="{ active: s.slot === activeManualSlot, empty: !s.exists }"
          :data-testid="`save-slot-card-${s.slot}`"
          @click="!s.isAuto && $emit('select-slot', s.slot)"
        >
          <div class="sd-thumb">
            <img
              v-if="s.hasThumbnail && s.thumbnailUrl"
              :src="s.thumbnailUrl"
              :alt="`${s.label} 截图`"
              loading="lazy"
            />
            <span v-else class="sd-thumb-placeholder">
              {{ s.isAuto ? 'AUTO' : `#${s.slot}` }}
            </span>
          </div>

          <div class="sd-meta">
            <div class="sd-meta-top">
              <span class="sd-label">{{ s.label }}</span>
              <span v-if="s.slot === activeManualSlot" class="sd-tag sd-tag-hotkey">F5</span>
              <span v-if="s.exists && s.source" class="sd-tag" :class="`src-${s.source}`">
                {{ s.source === 'cloud' ? '云端' : '本地' }}
              </span>
            </div>
            <div class="sd-meta-sub">
              <template v-if="s.exists">
                {{ fmtTime(s.updatedAt) }} · {{ fmtSize(s.size) }}
              </template>
              <template v-else>
                {{ s.isAuto ? '退出游戏时自动生成快照' : '空槽位 · 点击保存进度' }}
              </template>
            </div>

            <div class="sd-actions" @click.stop>
              <button
                v-if="!s.isAuto"
                type="button"
                class="sd-btn sd-btn-primary"
                :data-testid="`save-btn-${s.slot}`"
                :disabled="busySlot !== null"
                @click="$emit('save-slot', s.slot)"
              >
                {{ busySlot === s.slot ? '处理中…' : (s.exists ? '覆盖' : '保存') }}
              </button>
              <button
                v-if="s.exists"
                type="button"
                class="sd-btn"
                :data-testid="`load-btn-${s.slot}`"
                :disabled="busySlot !== null"
                @click="$emit('load-slot', s.slot)"
              >
                读取
              </button>
              <button
                v-if="s.exists"
                type="button"
                class="sd-btn"
                :data-testid="`export-btn-${s.slot}`"
                :disabled="busySlot !== null"
                @click="$emit('export-slot', s.slot)"
              >
                导出
              </button>
              <button
                v-if="s.exists"
                type="button"
                class="sd-btn sd-btn-danger"
                :data-testid="`delete-btn-${s.slot}`"
                :disabled="busySlot !== null"
                @click="$emit('delete-slot', s.slot)"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  </Transition>
</template>

<script setup>
import { ref } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  slots: { type: Array, default: () => [] },
  sramInfo: { type: Object, default: () => ({ exists: false }) },
  activeManualSlot: { type: Number, default: 1 },
  autoSaveOnExit: { type: Boolean, default: true },
  busySlot: { type: Number, default: null },
})

const emit = defineEmits([
  'close',
  'save-slot',
  'load-slot',
  'delete-slot',
  'export-slot',
  'import-file',
  'select-slot',
  'update:autoSaveOnExit',
])

const importInputRef = ref(null)

function triggerImport() {
  importInputRef.value?.click?.()
}

function onFileSelected(e) {
  const file = e.target.files?.[0]
  if (e.target) e.target.value = ''
  if (!file) return
  emit('import-file', { slot: props.activeManualSlot || 1, file })
}

function fmtSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

function fmtTime(ts) {
  if (!ts) return '刚刚'
  const d = new Date(typeof ts === 'number' && ts < 1e11 ? ts * 1000 : ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}
</script>

<style scoped>
.save-drawer {
  position: fixed;
  right: 16px;
  top: 60px;
  bottom: 16px;
  width: 360px;
  max-width: calc(100vw - 24px);
  background: rgba(20, 20, 23, 0.94);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  display: flex;
  flex-direction: column;
  color: #f5f5f7;
  z-index: 60;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
}
.sd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.sd-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sd-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.sd-sram-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(52, 199, 89, 0.2);
  color: #4ade80;
  font-weight: 500;
}
.sd-close {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  border: 0;
  cursor: pointer;
  font-size: 19px;
  line-height: 1;
}
.sd-close:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.sd-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 12px;
}
.sd-auto-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: rgba(255, 255, 255, 0.82);
  cursor: pointer;
}
.sd-import-btn {
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}
.sd-import-btn:hover {
  background: rgba(255, 255, 255, 0.15);
}
.sd-list {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sd-card {
  display: flex;
  gap: 12px;
  padding: 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  transition: border-color 0.16s ease, background 0.16s ease;
}
.sd-card.active {
  border-color: rgba(99, 102, 241, 0.55);
  background: rgba(99, 102, 241, 0.1);
}
.sd-thumb {
  width: 76px;
  height: 57px;
  border-radius: 8px;
  overflow: hidden;
  background: #0b0b0d;
  border: 1px solid rgba(255, 255, 255, 0.08);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.sd-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  image-rendering: pixelated;
}
.sd-thumb-placeholder {
  font-family: ui-monospace, monospace;
  font-size: 11px;
  font-weight: 700;
  color: rgba(255, 255, 255, 0.35);
  letter-spacing: 0.06em;
}
.sd-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sd-meta-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sd-label {
  font-size: 13px;
  font-weight: 600;
}
.sd-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  font-weight: 600;
}
.sd-tag-hotkey {
  background: rgba(99, 102, 241, 0.28);
  color: #c7d2fe;
  font-family: ui-monospace, monospace;
}
.src-cloud {
  background: rgba(56, 189, 248, 0.2);
  color: #7dd3fc;
}
.src-local {
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.78);
}
.sd-meta-sub {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.52);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sd-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 4px;
}
.sd-btn {
  padding: 3px 9px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #f5f5f7;
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}
.sd-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}
.sd-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.sd-btn-primary {
  background: rgba(99, 102, 241, 0.32);
  border-color: rgba(99, 102, 241, 0.55);
  color: #fff;
}
.sd-btn-primary:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.48);
}
.sd-btn-danger {
  color: #fca5a5;
  border-color: rgba(248, 113, 113, 0.25);
}
.sd-btn-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.22);
}

.slide-enter-active,
.slide-leave-active {
  transition: transform 0.2s ease, opacity 0.2s ease;
}
.slide-enter-from,
.slide-leave-to {
  transform: translateX(14px);
  opacity: 0;
}

@media (max-width: 600px) {
  .save-drawer {
    left: 8px;
    right: 8px;
    width: auto;
    top: 52px;
    bottom: 8px;
  }
}
</style>
