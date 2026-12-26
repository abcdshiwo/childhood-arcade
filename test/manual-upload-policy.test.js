import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { Hono } from 'hono'

const fixtureDir = mkdtempSync(join(tmpdir(), 'arcade-manual-upload-policy-'))
const dbPath = join(fixtureDir, 'app.db')
const assetRoot = join(fixtureDir, 'library-assets')
const coresDir = join(fixtureDir, 'cores')
const biosDir = join(fixtureDir, 'bios')

mkdirSync(coresDir, { recursive: true })
mkdirSync(join(biosDir, 'arcade'), { recursive: true })
writeFileSync(join(coresDir, 'fceumm.js'), 'console.log("fceumm")\n')
writeFileSync(join(coresDir, 'fceumm.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]))

process.env.DB_PATH = dbPath
process.env.LIBRARY_ASSET_ROOT = assetRoot
process.env.CORES_DIR = coresDir
process.env.BIOS_DIR = biosDir
process.env.SAVES_DIR = join(fixtureDir, 'saves')
process.env.MAX_UPLOAD_BYTES = String(256 * 1024 * 1024)

const [
  { db, runMigrations },
  { authRoutes },
  { romRoutes, romBuildRoutes },
  { roomRoutes },
  { publicSettingsRoutes, adminSettingsRoutes },
] = await Promise.all([
  import('../server/db/index.js'),
  import('../server/routes/auth.js'),
  import('../server/routes/roms.js'),
  import('../server/routes/rooms.js'),
  import('../server/routes/settings.js'),
])

runMigrations()

const app = new Hono()
app.route('/api/auth', authRoutes)
app.route('/api/roms', romRoutes)
app.route('/api/rom-builds', romBuildRoutes)
app.route('/api/rooms', roomRoutes)
app.route('/api/settings', publicSettingsRoutes)
app.route('/api/admin/settings', adminSettingsRoutes)

after(() => {
  db.$client?.close?.()
  rmSync(fixtureDir, { recursive: true, force: true })
})

function extractCookie(res) {
  const header = res.headers.get('set-cookie') || ''
  return header.split(';')[0]
}

async function loginOrRegister(path, username, password) {
  const res = await app.request(`http://192.168.1.20:3000/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return extractCookie(res)
}

async function uploadNesRom(cookie, { fileName, title, isPublic = false }) {
  const form = new FormData()
  form.append('file', new File([Buffer.from(`NES-ROM-${fileName}`)], fileName, { type: 'application/octet-stream' }))
  form.append('title', title)
  form.append('platform', 'nes')
  form.append('isPublic', String(isPublic))
  return app.request('http://192.168.1.20:3000/api/roms/upload', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: form,
  })
}

test('GET /api/settings exposes allowUserPublicUpload default and configured maxUploadBytes', async () => {
  const res = await app.request('http://192.168.1.20:3000/api/settings')
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.allowUserPublicUpload, '0')
  assert.equal(body.maxUploadBytes, 256 * 1024 * 1024)
})

test('admin manual upload can publish immediately and create netplay rooms', async () => {
  const adminCookie = await loginOrRegister('login', 'admin', 'admin123')
  const uploadRes = await uploadNesRom(adminCookie, {
    fileName: 'contra_admin.nes',
    title: '魂斗罗（管理员版）',
    isPublic: true,
  })
  assert.equal(uploadRes.status, 200, await uploadRes.clone().text())
  const uploaded = await uploadRes.json()
  assert.equal(uploaded.isPublic, true)
  assert.equal(uploaded.publicationMode, 'manual')

  const publicRes = await app.request('http://192.168.1.20:3000/api/roms/public')
  assert.equal(publicRes.status, 200)
  const { roms } = await publicRes.json()
  assert.ok(roms.some((r) => r.id === uploaded.id))

  const roomRes = await app.request('http://192.168.1.20:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '魂斗罗开黑', romId: uploaded.id, isPublic: true }),
  })
  assert.equal(roomRes.status, 200, await roomRes.clone().text())
})

test('regular user manual upload defaults private, can host rooms, and respects allowUserPublicUpload toggle', async () => {
  const adminCookie = await loginOrRegister('login', 'admin', 'admin123')
  const userCookie = await loginOrRegister('register', 'player_one', 'secret123')

  // Upload while allowUserPublicUpload is '0': forced private even if isPublic=true requested
  const uploadRes = await uploadNesRom(userCookie, {
    fileName: 'mario_user.nes',
    title: '超级马里奥（个人收藏）',
    isPublic: true,
  })
  assert.equal(uploadRes.status, 200, await uploadRes.clone().text())
  const rom = await uploadRes.json()
  assert.equal(rom.isPublic, false)
  assert.equal(rom.publicationMode, 'manual')

  // PATCH to public is forbidden for regular user when allowUserPublicUpload='0'
  const patchDenied = await app.request(`http://192.168.1.20:3000/api/roms/${rom.id}`, {
    method: 'PATCH',
    headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPublic: true }),
  })
  assert.equal(patchDenied.status, 403)

  // Yet regular user CAN create a netplay room with their own manual upload!
  const roomRes = await app.request('http://192.168.1.20:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '马里奥好友房', romId: rom.id, isPublic: false }),
  })
  assert.equal(roomRes.status, 200, await roomRes.clone().text())

  // Enable allowUserPublicUpload='1' via admin settings
  const enableRes = await app.request('http://192.168.1.20:3000/api/admin/settings', {
    method: 'PATCH',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ allowUserPublicUpload: true }),
  })
  assert.equal(enableRes.status, 200)

  // Now regular user CAN publish their manual upload
  const patchAllowed = await app.request(`http://192.168.1.20:3000/api/roms/${rom.id}`, {
    method: 'PATCH',
    headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPublic: true }),
  })
  assert.equal(patchAllowed.status, 200, await patchAllowed.clone().text())
  const updated = await patchAllowed.json()
  assert.equal(updated.isPublic, true)

  // Batch-imported unverified build (simulated via batch_build_refs) must still be blocked
  const sqlite = db.$client
  sqlite.prepare(`
    INSERT INTO import_batches (id, owner_user_id, cold_source_sha256, manifest_sha256, status)
    VALUES ('batch-guard-1', 1, ?, ?, 'committed_private')
  `).run('a'.repeat(64), 'b'.repeat(64))
  const batchUploadRes = await uploadNesRom(userCookie, {
    fileName: 'batch_locked.nes',
    title: '批量未验证样本',
    isPublic: false,
  })
  const batchRom = await batchUploadRes.json()
  sqlite.prepare('INSERT INTO batch_build_refs (import_batch_id, rom_build_id) VALUES (?, ?)').run(
    'batch-guard-1',
    batchRom.buildId,
  )

  const batchPatch = await app.request(`http://192.168.1.20:3000/api/roms/${batchRom.id}`, {
    method: 'PATCH',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPublic: true }),
  })
  assert.equal(batchPatch.status, 409)

  const batchRoom = await app.request('http://192.168.1.20:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '应被拒绝的批量未验证房间', romId: batchRom.id }),
  })
  assert.equal(batchRoom.status, 409)

  // Manual build with an accepted failed validation run (compatStatus='blocked') must also be blocked
  const blockedUploadRes = await uploadNesRom(adminCookie, {
    fileName: 'blocked_manual.nes',
    title: '验证失败的手动上传',
    isPublic: false,
  })
  const blockedRom = await blockedUploadRes.json()
  const coreRow = sqlite.prepare('SELECT artifact_fingerprint FROM core_artifacts LIMIT 1').get()
  sqlite.prepare(`
    INSERT INTO build_validation_runs
      (rom_build_id, browser_sha256, harness_version, core_artifact_fingerprint,
       result, failure_code, acceptance, accepted_at, policy_version)
    VALUES (?, ?, 'smoke-v1', ?, 'failed', 'BOOT_CRASH', 'accepted', unixepoch(), 'v1')
  `).run(blockedRom.buildId, 'c'.repeat(64), coreRow.artifact_fingerprint)

  const blockedPatch = await app.request(`http://192.168.1.20:3000/api/roms/${blockedRom.id}`, {
    method: 'PATCH',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPublic: true }),
  })
  assert.equal(blockedPatch.status, 409)

  const blockedRoom = await app.request('http://192.168.1.20:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '应被拒绝的崩溃构建房间', romId: blockedRom.id }),
  })
  assert.equal(blockedRoom.status, 409)
})
