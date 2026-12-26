import { mount } from '@vue/test-utils'
import { describe, expect, test, vi } from 'vitest'

import RoomPanel from '../../src/components/emulator-portal/RoomPanel.vue'

describe('RoomPanel chat keyboard isolation', () => {
  test('stops keydown/keyup/keypress bubbling to document while preserving chat submission', async () => {
    const docKeydown = vi.fn()
    const docKeyup = vi.fn()
    const docKeypress = vi.fn()
    document.addEventListener('keydown', docKeydown)
    document.addEventListener('keyup', docKeyup)
    document.addEventListener('keypress', docKeypress)

    try {
      const wrapper = mount(RoomPanel, {
        attachTo: document.body,
        props: {
          open: true,
          code: 'ABC234',
          connected: true,
          isHost: true,
          allowPlay: true,
          mePeerId: 'p1',
          peers: { p1: { id: 'p1', username: 'host', isHost: true } },
          chat: [],
        },
      })

      const input = wrapper.get('[data-testid="room-chat-input"]')
      for (const key of ['w', 'a', 's', 'd', '1', 'Enter']) {
        await input.trigger('keydown', { key })
        await input.trigger('keypress', { key })
        await input.trigger('keyup', { key })
      }

      expect(docKeydown).not.toHaveBeenCalled()
      expect(docKeyup).not.toHaveBeenCalled()
      expect(docKeypress).not.toHaveBeenCalled()

      input.element.focus()
      expect(document.activeElement).toBe(input.element)
      await input.trigger('keydown', { key: 'Escape' })
      expect(document.activeElement).not.toBe(input.element)
      expect(docKeydown).not.toHaveBeenCalled()

      await input.setValue('w1 投币开打！')
      await wrapper.get('form.rp-input').trigger('submit')
      expect(wrapper.emitted('send')).toEqual([['w1 投币开打！']])
      expect(input.element.value).toBe('')

      wrapper.unmount()
    } finally {
      document.removeEventListener('keydown', docKeydown)
      document.removeEventListener('keyup', docKeyup)
      document.removeEventListener('keypress', docKeypress)
    }
  })
})
