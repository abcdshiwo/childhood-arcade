<template>
  <Transition name="pop">
    <div v-if="open" class="ctrl-popover" data-testid="control-popover" @click.stop>
      <div class="cp-section">
        <div class="cp-vol-head">
          <button
            type="button"
            class="cp-mute-btn"
            :class="{ active: isMuted }"
            data-testid="ctrl-mute"
            @click="$emit('toggle-mute')"
          >
            {{ isMuted ? '取消静音' : '静音' }}
            <kbd>F9</kbd>
          </button>
          <span class="cp-vol-val">{{ isMuted ? '静音' : `${volume}%` }}</span>
        </div>
        <input
          type="range"
          class="cp-slider"
          data-testid="ctrl-volume"
          min="0"
          max="100"
          step="1"
          :value="volume"
          aria-label="音量调节"
          @input="$emit('update:volume', Number($event.target.value))"
        />
      </div>

      <div v-if="showLocalArcadeMultiplayer" class="cp-section cp-mp-arcade">
        <div class="cp-mp-title">本地双人 / 多人上机</div>
        <div class="cp-mp-grid">
          <template v-for="p in [2, 3, 4]" :key="p">
            <button
              type="button"
              class="cp-mp-btn"
              :data-testid="`arcade-p${p}-coin`"
              @click="$emit('arcade-player-control', { player: p, button: 'select' })"
            >
              {{ p }}P 投币
            </button>
            <button
              type="button"
              class="cp-mp-btn"
              :data-testid="`arcade-p${p}-start`"
              @click="$emit('arcade-player-control', { player: p, button: 'start' })"
            >
              {{ p }}P 开始
            </button>
          </template>
        </div>
      </div>

      <div class="cp-actions">
        <button
          v-if="canControlEmulation"
          type="button"
          class="cp-item"
          :class="{ active: isPaused }"
          data-testid="ctrl-pause"
          @click="$emit('toggle-pause')"
        >
          <span>{{ isPaused ? '继续游戏' : '暂停游戏' }}</span>
          <kbd>F10</kbd>
        </button>

        <button
          v-if="canFastForward"
          type="button"
          class="cp-item"
          :class="{ active: isFastForward }"
          data-testid="ctrl-fast-forward"
          @click="$emit('toggle-fast-forward')"
        >
          <span>{{ isFastForward ? '关闭倍速快进' : '倍速快进' }}</span>
          <kbd>Tab</kbd>
        </button>

        <button
          type="button"
          class="cp-item"
          data-testid="ctrl-keymap-hint"
          @click="$emit('show-keymap-hint')"
        >
          <span>查看键位速查</span>
        </button>

        <button
          v-if="canSetCover"
          type="button"
          class="cp-item"
          data-testid="ctrl-set-cover"
          :disabled="settingCover"
          @click="$emit('set-cover')"
        >
          <span>{{ settingCover ? '正在截取封面…' : '设为游戏封面' }}</span>
        </button>

        <button
          v-if="canControlEmulation"
          type="button"
          class="cp-item cp-item-danger"
          :class="{ armed: resetArmed }"
          data-testid="ctrl-reset"
          @click="onResetClick"
        >
          <span>{{ resetArmed ? '确认重置？（再点一次）' : '重置当前游戏' }}</span>
        </button>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  isPaused: { type: Boolean, default: false },
  isMuted: { type: Boolean, default: false },
  volume: { type: Number, default: 100 },
  isFastForward: { type: Boolean, default: false },
  canControlEmulation: { type: Boolean, default: true },
  canFastForward: { type: Boolean, default: true },
  showLocalArcadeMultiplayer: { type: Boolean, default: false },
  canSetCover: { type: Boolean, default: false },
  settingCover: { type: Boolean, default: false },
})

const emit = defineEmits([
  'close',
  'toggle-pause',
  'toggle-mute',
  'update:volume',
  'toggle-fast-forward',
  'reset-game',
  'show-keymap-hint',
  'arcade-player-control',
  'set-cover',
])

const resetArmed = ref(false)
let resetTimer = null

function disarmReset() {
  resetArmed.value = false
  if (resetTimer) {
    clearTimeout(resetTimer)
    resetTimer = null
  }
}

function onResetClick() {
  if (!resetArmed.value) {
    resetArmed.value = true
    resetTimer = setTimeout(() => {
      resetArmed.value = false
      resetTimer = null
    }, 3000)
    return
  }
  disarmReset()
  emit('reset-game')
}

watch(() => props.open, (isOpen) => {
  if (!isOpen) disarmReset()
})

onBeforeUnmount(disarmReset)
</script>

<style scoped>
.ctrl-popover {
  position: fixed;
  right: 16px;
  top: 56px;
  width: 268px;
  max-width: calc(100vw - 24px);
  background: rgba(20, 20, 23, 0.95);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 14px;
  padding: 12px;
  color: #f5f5f7;
  z-index: 65;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
}
.cp-section {
  padding-bottom: 10px;
  margin-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.cp-vol-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.cp-mute-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #f5f5f7;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}
.cp-mute-btn.active {
  background: rgba(239, 68, 68, 0.24);
  border-color: rgba(248, 113, 113, 0.45);
  color: #fecaca;
}
.cp-vol-val {
  font-family: ui-monospace, monospace;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}
.cp-slider {
  width: 100%;
  accent-color: #6366f1;
  cursor: pointer;
}
.cp-mp-title {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.55);
  margin-bottom: 6px;
}
.cp-mp-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 5px;
}
.cp-mp-btn {
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.06);
  color: #f5f5f7;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}
.cp-mp-btn:hover {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(99, 102, 241, 0.5);
}
.cp-actions {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cp-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.04);
  color: #f5f5f7;
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}
.cp-item:hover {
  background: rgba(255, 255, 255, 0.1);
}
.cp-item.active {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(99, 102, 241, 0.5);
  color: #fff;
}
.cp-item-danger {
  color: #fca5a5;
}
.cp-item-danger.armed {
  background: rgba(239, 68, 68, 0.28);
  border-color: rgba(248, 113, 113, 0.55);
  color: #fff;
  font-weight: 600;
}
kbd {
  font-family: ui-monospace, monospace;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.72);
}
.pop-enter-active,
.pop-leave-active {
  transition: transform 0.15s ease, opacity 0.15s ease;
}
.pop-enter-from,
.pop-leave-to {
  transform: translateY(-6px) scale(0.98);
  opacity: 0;
}
</style>
