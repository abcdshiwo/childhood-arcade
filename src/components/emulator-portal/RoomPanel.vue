<template>
  <Transition name="slide">
    <aside v-if="open" class="room-panel" @click.stop>
      <header class="rp-head">
        <div class="rp-title">
          <span class="rp-code">{{ code }}</span>
          <button
            type="button"
            class="rp-copy-btn"
            data-testid="copy-room-invite"
            @click="copyInvite"
          >
            {{ copiedInvite ? '已复制' : '复制邀请' }}
          </button>
          <span class="rp-state" :class="connected ? 'ok' : 'pending'">
            {{ connected ? (isHost ? '主机' : '已连接') : '连接中…' }}
          </span>
        </div>
        <button class="rp-close" @click="$emit('close')" aria-label="关闭">×</button>
      </header>

      <section class="rp-members">
        <div class="rp-section-head">
          <span class="rp-section-title">房间成员 ({{ sortedPeers.length }})</span>
          <span v-if="!allowPlay" class="rp-mode-tag">全员观战模式</span>
        </div>
        <ul class="rp-list">
          <li v-for="p in sortedPeers" :key="p.id" :class="{ me: p.id === mePeerId }">
            <div class="m-info">
              <span class="m-name">{{ p.username || '游客' }}</span>
              <span v-if="p.isHost" class="m-host">主机 1P</span>
              <span v-else-if="allowPlay && p.id === p2PeerId" class="m-p2">2P 玩家</span>
              <span v-else class="m-observer">观战</span>
              <span
                v-if="peerRtt(p.id) !== null"
                class="m-ping"
                :class="pingTier(peerRtt(p.id))"
                :title="`实时网络往返延迟 ${peerRtt(p.id)} ms`"
              >
                {{ peerRtt(p.id) }}ms
              </span>
            </div>

            <div v-if="connected && allowPlay" class="m-actions">
              <template v-if="isHost && !p.isHost">
                <button
                  v-if="p.id === p2PeerId"
                  type="button"
                  class="rp-seat-btn warn"
                  :data-testid="`revoke-p2-${p.id}`"
                  @click="$emit('assign-p2', null)"
                >
                  收回 2P
                </button>
                <button
                  v-else
                  type="button"
                  class="rp-seat-btn"
                  :data-testid="`assign-p2-${p.id}`"
                  @click="$emit('assign-p2', p.id)"
                >
                  设为 2P
                </button>
              </template>
              <template v-else-if="!isHost && p.id === mePeerId">
                <button
                  v-if="p.id === p2PeerId"
                  type="button"
                  class="rp-seat-btn warn"
                  data-testid="release-p2-btn"
                  @click="$emit('release-p2')"
                >
                  让出 2P
                </button>
                <button
                  v-else-if="!p2PeerId"
                  type="button"
                  class="rp-seat-btn"
                  data-testid="claim-p2-btn"
                  @click="$emit('claim-p2')"
                >
                  坐上 2P
                </button>
              </template>
            </div>
          </li>
        </ul>
      </section>

      <section class="rp-chat">
        <div class="rp-section-title">聊天</div>
        <div class="rp-log" ref="logRef">
          <div v-for="(c, i) in chat" :key="i" class="msg" :class="{ me: c.from === mePeerId }">
            <span class="msg-from">{{ c.fromName || '匿名' }}</span>
            <span class="msg-text">{{ c.text }}</span>
          </div>
        </div>

        <div class="rp-quick-bar">
          <button
            v-for="phrase in QUICK_PHRASES"
            :key="phrase"
            type="button"
            class="rp-quick-btn"
            data-testid="quick-phrase-btn"
            :disabled="!connected || quickCoolingDown"
            @click="sendQuickPhrase(phrase)"
          >
            {{ phrase }}
          </button>
        </div>

        <form class="rp-input" @submit.prevent="submit">
          <input
            v-model="draft"
            data-testid="room-chat-input"
            placeholder="说点什么…"
            maxlength="500"
            :disabled="!connected"
            @keydown.stop="onInputKeydown"
            @keyup.stop
            @keypress.stop
          />
          <button type="submit" :disabled="!draft.trim() || !connected">发送</button>
        </form>
      </section>
    </aside>
  </Transition>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'

const QUICK_PHRASES = Object.freeze([
  '🪙 投币开打！',
  '🔥 漂亮！',
  '⏳ 等我一下',
  '🎮 换人上！',
  '👏 好配合！',
])

const props = defineProps({
  open: Boolean,
  code: String,
  connected: Boolean,
  isHost: Boolean,
  allowPlay: { type: Boolean, default: true },
  mePeerId: String,
  p2PeerId: { type: String, default: null },
  latencies: { type: Object, default: () => ({}) },
  peers: { type: Object, default: () => ({}) },
  chat: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'send', 'assign-p2', 'claim-p2', 'release-p2'])

const draft = ref('')
const logRef = ref(null)
const quickCoolingDown = ref(false)
const copiedInvite = ref(false)
let cooldownTimer = null
let copiedTimer = null

async function copyInvite() {
  const inviteUrl =
    typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : String(props.code || '')
  try {
    await navigator?.clipboard?.writeText?.(inviteUrl)
    copiedInvite.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedInvite.value = false
      copiedTimer = null
    }, 1500)
  } catch {}
}

const sortedPeers = computed(() => {
  const arr = Object.values(props.peers || {})
  arr.sort((a, b) => {
    if (a.isHost !== b.isHost) return (b.isHost ? 1 : 0) - (a.isHost ? 1 : 0)
    const aP2 = a.id === props.p2PeerId ? 1 : 0
    const bP2 = b.id === props.p2PeerId ? 1 : 0
    return bP2 - aP2
  })
  return arr
})

function peerRtt(peerId) {
  const val = props.latencies?.[peerId]
  return Number.isFinite(val) && val > 0 ? Math.round(val) : null
}

function pingTier(ms) {
  if (ms <= 60) return 'ping-good'
  if (ms <= 140) return 'ping-fair'
  return 'ping-poor'
}

function onInputKeydown(e) {
  if (e.key === 'Escape') {
    e.currentTarget?.blur?.()
  }
}

function sendQuickPhrase(phrase) {
  if (!props.connected || quickCoolingDown.value) return
  emit('send', phrase)
  quickCoolingDown.value = true
  cooldownTimer = setTimeout(() => {
    quickCoolingDown.value = false
    cooldownTimer = null
  }, 1200)
}

function submit() {
  const text = draft.value.trim()
  if (!text) return
  emit('send', text)
  draft.value = ''
}

watch(() => props.chat.length, async () => {
  await nextTick()
  if (logRef.value) logRef.value.scrollTop = logRef.value.scrollHeight
})

onBeforeUnmount(() => {
  if (cooldownTimer) clearTimeout(cooldownTimer)
  if (copiedTimer) clearTimeout(copiedTimer)
})
</script>

<style scoped>
.room-panel {
  position: fixed;
  right: 16px;
  top: 64px;
  bottom: 16px;
  width: 332px;
  max-width: calc(100vw - 32px);
  background: rgba(20, 20, 22, 0.92);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 18px;
  display: flex;
  flex-direction: column;
  color: #fff;
  z-index: 50;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}
.rp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}
.rp-title { display: flex; align-items: center; gap: 8px; }
.rp-code  { font-family: ui-monospace, monospace; font-size: 14px; letter-spacing: 0.12em; }
.rp-copy-btn {
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}
.rp-copy-btn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
.rp-state {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}
.rp-state.ok { background: rgba(52, 199, 89, 0.25); }
.rp-state.pending { background: rgba(255, 149, 0, 0.22); }
.rp-close {
  width: 28px; height: 28px; border-radius: 50%;
  background: transparent; color: rgba(255,255,255,0.6);
  border: 0; cursor: pointer; font-size: 18px; line-height: 1;
}
.rp-close:hover { background: rgba(255,255,255,0.08); color: #fff; }

.rp-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.rp-section-title {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: rgba(255,255,255,0.4);
  margin-bottom: 6px;
}
.rp-section-head .rp-section-title { margin-bottom: 0; }
.rp-mode-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.6);
}

.rp-members { padding: 12px 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.06); }
.rp-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 5px; max-height: 180px; overflow-y: auto; }
.rp-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 8px;
  font-size: 13px;
}
.rp-list li.me { background: color-mix(in srgb, var(--accent) 16%, transparent); }
.m-info {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.m-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.m-host {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--warn) 25%, transparent);
  color: var(--warn);
  white-space: nowrap;
}
.m-p2 {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(52, 199, 89, 0.24);
  color: #4ade80;
  font-weight: 600;
  white-space: nowrap;
}
.m-observer {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(255,255,255,0.08);
  color: rgba(255,255,255,0.6);
  white-space: nowrap;
}
.m-ping {
  font-family: ui-monospace, monospace;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ping-good { background: rgba(52, 199, 89, 0.18); color: #4ade80; }
.ping-fair { background: rgba(245, 158, 11, 0.22); color: #fbbf24; }
.ping-poor { background: rgba(239, 68, 68, 0.24); color: #f87171; }

.m-actions { flex-shrink: 0; }
.rp-seat-btn {
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid rgba(99, 102, 241, 0.45);
  background: rgba(99, 102, 241, 0.22);
  color: #e0e7ff;
  font-size: 11px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
}
.rp-seat-btn:hover { background: rgba(99, 102, 241, 0.36); color: #fff; }
.rp-seat-btn.warn {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.18);
  color: #fde68a;
}
.rp-seat-btn.warn:hover { background: rgba(245, 158, 11, 0.3); }

.rp-chat { flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 12px 16px; }
.rp-log {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 4px;
  margin-bottom: 8px;
}
.msg { font-size: 13px; line-height: 1.4; }
.msg-from { color: rgba(255,255,255,0.5); margin-right: 6px; }
.msg.me .msg-from { color: #5ac8fa; }

.rp-quick-bar {
  display: flex;
  gap: 5px;
  overflow-x: auto;
  padding-bottom: 8px;
  scrollbar-width: none;
}
.rp-quick-bar::-webkit-scrollbar { display: none; }
.rp-quick-btn {
  flex-shrink: 0;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.88);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}
.rp-quick-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
}
.rp-quick-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.rp-input { display: flex; gap: 8px; }
.rp-input input {
  flex: 1;
  background: rgba(255,255,255,0.06);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 10px;
  padding: 8px 12px;
  color: #fff;
  font-size: 13px;
  outline: none;
}
.rp-input input:focus { border-color: rgba(10,132,255,0.5); }
.rp-input button {
  background: rgba(10,132,255,0.3);
  color: #fff;
  border: 0;
  border-radius: 10px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.rp-input button:disabled { opacity: 0.4; cursor: not-allowed; }

.slide-enter-active, .slide-leave-active { transition: transform 0.22s ease, opacity 0.22s ease; }
.slide-enter-from, .slide-leave-to { transform: translateX(12px); opacity: 0; }

@media (max-width: 600px) {
  .room-panel { right: 8px; left: 8px; width: auto; top: 56px; bottom: 8px; }
}
</style>
