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

  test('renders 2P seat handoff controls, live RTT badges, and quick chat phrases', async () => {
    const hostWrapper = mount(RoomPanel, {
      props: {
        open: true,
        code: 'ABC234',
        connected: true,
        isHost: true,
        allowPlay: true,
        mePeerId: 'p-host',
        p2PeerId: 'p-alice',
        latencies: { 'p-alice': 24, 'p-bob': 95 },
        peers: {
          'p-host': { id: 'p-host', username: 'host', isHost: true },
          'p-alice': { id: 'p-alice', username: 'alice', isHost: false },
          'p-bob': { id: 'p-bob', username: 'bob', isHost: false },
        },
        chat: [],
      },
    })

    expect(hostWrapper.text()).toContain('2P 玩家')
    expect(hostWrapper.text()).toContain('24ms')
    expect(hostWrapper.text()).toContain('95ms')

    // Host can assign Bob to 2P or revoke Alice's 2P seat
    await hostWrapper.get('[data-testid="assign-p2-p-bob"]').trigger('click')
    await hostWrapper.get('[data-testid="revoke-p2-p-alice"]').trigger('click')
    expect(hostWrapper.emitted('assign-p2')).toEqual([['p-bob'], [null]])

    // Quick phrase sends chat immediately
    const quickBtns = hostWrapper.findAll('[data-testid="quick-phrase-btn"]')
    expect(quickBtns.length).toBeGreaterThanOrEqual(4)
    await quickBtns[0].trigger('click')
    expect(hostWrapper.emitted('send')?.length).toBe(1)
    hostWrapper.unmount()

    // Guest view when 2P seat is vacant -> shows "坐上 2P" button
    const guestWrapper = mount(RoomPanel, {
      props: {
        open: true,
        code: 'ABC234',
        connected: true,
        isHost: false,
        allowPlay: true,
        mePeerId: 'p-bob',
        p2PeerId: null,
        peers: {
          'p-host': { id: 'p-host', username: 'host', isHost: true },
          'p-bob': { id: 'p-bob', username: 'bob', isHost: false },
        },
        chat: [],
      },
    })
    await guestWrapper.get('[data-testid="claim-p2-btn"]').trigger('click')
    expect(guestWrapper.emitted('claim-p2')).toHaveLength(1)
    guestWrapper.unmount()
  })
})
