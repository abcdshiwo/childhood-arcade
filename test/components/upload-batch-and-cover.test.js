import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  api: {
    romsMine: vi.fn(),
    romsTrash: vi.fn(),
    romUploadThumbnail: vi.fn(),
    romUpdate: vi.fn(),
    romDelete: vi.fn(),
    romRestore: vi.fn(),
  },
  auth: null,
  settings: null,
  routerPush: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: harness.routerPush }),
}))

vi.mock('../../src/api/client.js', () => ({ api: harness.api }))

vi.mock('../../src/composables/useAuth.js', () => ({
  useAuth: () => harness.auth,
}))

vi.mock('../../src/composables/useSettings.js', () => ({
  useSettings: () => ({ settings: harness.settings }),
}))

import UploadDialog from '../../src/components/UploadDialog.vue'
import MyRoms from '../../src/views/MyRoms.vue'
import ControlPopover from '../../src/components/emulator-portal/ControlPopover.vue'

beforeEach(() => {
  vi.clearAllMocks()
  harness.auth = {
    user: ref({ id: 1, username: 'admin', role: 'admin' }),
    isAdmin: ref(true),
    isAuthed: ref(true),
  }
  harness.settings = ref({ maxUploadBytes: 64 * 1024 * 1024, allowUserPublicUpload: '0' })
  harness.api.romsMine.mockResolvedValue({ roms: [] })
  harness.api.romsTrash.mockResolvedValue({ roms: [] })
})

describe('Batch ROM Upload Queue & Custom Cover UI', () => {
  test('UploadDialog queues multiple dropped ROMs, infers platforms, uploads serially, and retains failed items for retry', async () => {
    const callOrder = []
    let failSecondOnce = true

    const uploadHandler = vi.fn(async (fd, onProgress) => {
      const f = fd.get('file')
      const plat = fd.get('platform')
      const title = fd.get('title')
      callOrder.push(`${f.name}:${plat}:${title}`)
      onProgress(50)
      if (f.name === 'zelda.gba' && failSecondOnce) {
        failSecondOnce = false
        throw new Error('模拟网络波动')
      }
      onProgress(100)
      return { id: callOrder.length, title, platform: plat, fileName: f.name }
    })

    const wrapper = mount(UploadDialog, {
      global: { stubs: { teleport: true } },
      props: { uploadHandler },
    })
    await flushPromises()

    const files = [
      new File(['nes-bytes'], 'contra.nes', { type: 'application/octet-stream' }),
      new File(['gba-bytes'], 'zelda.gba', { type: 'application/octet-stream' }),
      new File(['sfc-bytes'], 'chrono.sfc', { type: 'application/octet-stream' }),
    ]

    await wrapper.get('.drop').trigger('drop', {
      dataTransfer: { files },
    })

    const rows = wrapper.findAll('[data-testid="upload-queue-row"]')
    expect(rows).toHaveLength(3)

    const platSelects = wrapper.findAll('[data-testid="queue-item-platform"]')
    expect(platSelects.map((s) => s.element.value)).toEqual(['nes', 'gba', 'sfc'])

    // Trigger batch upload -> 2 succeed, 1 fails -> dialog stays open for retry
    await wrapper.get('[data-testid="upload-submit-btn"]').trigger('click')
    await flushPromises()

    expect(callOrder).toEqual([
      'contra.nes:nes:contra',
      'zelda.gba:gba:zelda',
      'chrono.sfc:sfc:chrono',
    ])
    expect(wrapper.emitted('uploaded')).toHaveLength(2)
    expect(wrapper.emitted('uploaded')[0][1]).toEqual({ keepOpen: true })
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.text()).toContain('模拟网络波动')

    // Retry -> only retries the failed zelda.gba item, then emits close!
    await wrapper.get('[data-testid="upload-submit-btn"]').trigger('click')
    await flushPromises()

    expect(callOrder).toHaveLength(4)
    expect(callOrder[3]).toBe('zelda.gba:gba:zelda')
    expect(wrapper.emitted('uploaded')).toHaveLength(3)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  test('MyRoms uploads a custom cover image for a ROM row and updates its thumbnail preview', async () => {
    harness.api.romsMine.mockResolvedValue({
      roms: [
        {
          id: 42,
          title: '魂斗罗',
          platform: 'nes',
          fileName: 'contra.nes',
          fileSize: 131072,
          isPublic: false,
          compatStatus: 'unverified',
          publicationMode: 'manual',
          thumbnailUrl: null,
          createdAt: 1710000000,
        },
      ],
    })
    harness.api.romUploadThumbnail.mockResolvedValue({
      id: 42,
      title: '魂斗罗',
      platform: 'nes',
      fileName: 'contra.nes',
      fileSize: 131072,
      isPublic: false,
      compatStatus: 'unverified',
      publicationMode: 'manual',
      thumbnailUrl: '/api/roms/42/thumbnail?v=' + 'b'.repeat(64),
      thumbnailMatchKind: 'exact',
      createdAt: 1710000000,
    })

    const wrapper = mount(MyRoms, {
      global: { stubs: { UploadDialog: true } },
    })
    await flushPromises()

    const fileInput = wrapper.get('[data-testid="cover-file-input-42"]')
    const pngFile = new File(['png'], 'cover.png', { type: 'image/png' })
    Object.defineProperty(fileInput.element, 'files', {
      value: [pngFile],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()

    expect(harness.api.romUploadThumbnail).toHaveBeenCalledWith(42, pngFile)
    expect(wrapper.find('img.rom-cover-img').exists()).toBe(true)
    expect(wrapper.get('img.rom-cover-img').attributes('src')).toContain('/api/roms/42/thumbnail?v=')
  })

  test('ControlPopover renders set-cover action when canSetCover is true and emits set-cover', async () => {
    const wrapper = mount(ControlPopover, {
      props: {
        open: true,
        canControlEmulation: true,
        canSetCover: true,
      },
    })

    const btn = wrapper.get('[data-testid="ctrl-set-cover"]')
    expect(btn.text()).toContain('设为游戏封面')
    await btn.trigger('click')
    expect(wrapper.emitted('set-cover')).toHaveLength(1)
  })

  test('UploadDialog closes cleanly when removing the only failed item after partial batch completion (I5)', async () => {
    const uploadHandler = vi.fn(async (fd) => {
      const f = fd.get('file')
      if (f.name === 'bad.nes') throw new Error('解析失败')
      return { id: 1, title: 'good', platform: 'nes', fileName: f.name }
    })

    const wrapper = mount(UploadDialog, {
      global: { stubs: { teleport: true } },
      props: { uploadHandler },
    })
    await flushPromises()

    await wrapper.get('.drop').trigger('drop', {
      dataTransfer: {
        files: [
          new File(['ok'], 'good.nes'),
          new File(['bad'], 'bad.nes'),
        ],
      },
    })

    await wrapper.get('[data-testid="upload-submit-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toBeUndefined()

    // Dismissing the remaining failed item leaves only already-completed items -> auto-closes!
    await wrapper.get('[aria-label="移除该文件"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
