import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { Hono } from 'hono'
import { eq } from 'drizzle-orm'

const fixtureDir = mkdtempSync(join(tmpdir(), 'arcade-manual-thumb-api-'))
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
process.env.MAX_UPLOAD_BYTES = String(64 * 1024 * 1024)

const [
  { db, runMigrations },
  { assets, romAssetRefs },
  { authRoutes },
  { romRoutes, romBuildRoutes },
] = await Promise.all([
  import('../server/db/index.js'),
  import('../server/db/schema.js'),
  import('../server/routes/auth.js'),
  import('../server/routes/roms.js'),
])

runMigrations()

const app = new Hono()
app.route('/api/auth', authRoutes)
app.route('/api/roms', romRoutes)
app.route('/api/rom-builds', romBuildRoutes)

after(() => {
  db.$client?.close?.()
  rmSync(fixtureDir, { recursive: true, force: true })
})

const PNG_1X1_A = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)
const WEBP_TINY_B = Buffer.from(
  '5249464614000000574542505650384c080000002f00000000000000',
  'hex',
)

function extractCookie(res) {
  const header = res.headers.get('set-cookie') || ''
  return header.split(';')[0]
}

async function loginOrRegister(path, username, password) {
  const res = await app.request(`http://127.0.0.1:3000/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  return extractCookie(res)
}

async function uploadNesRom(cookie, fileName, title) {
  const form = new FormData()
  form.append('file', new File([Buffer.from(`NES-${fileName}`)], fileName, { type: 'application/octet-stream' }))
  form.append('title', title)
  form.append('platform', 'nes')
  form.append('isPublic', 'false')
  const res = await app.request('http://127.0.0.1:3000/api/roms/upload', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: form,
  })
  assert.equal(res.status, 200, await res.clone().text())
  return res.json()
}

test('POST /api/roms/:id/thumbnail stores content-addressed PNG/WebP cover, enforces ownership & magic-bytes, and prunes superseded manual cover', async () => {
  const ownerCookie = await loginOrRegister('register', 'cover_owner', 'secret123')
  const otherCookie = await loginOrRegister('register', 'cover_stranger', 'secret123')
  const adminCookie = await loginOrRegister('login', 'admin', 'admin123')

  const rom = await uploadNesRom(ownerCookie, 'super_mario.nes', '超级马力欧')
  assert.equal(rom.thumbnailUrl, null)

  // Non-owner rejected with 403
  const forbiddenRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: otherCookie, 'Content-Type': 'image/png' },
    body: PNG_1X1_A,
  })
  assert.equal(forbiddenRes.status, 403)

  // SVG / XSS payload disguised as image/png rejected by magic-byte check with 400
  const svgRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'image/png' },
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  })
  assert.equal(svgRes.status, 400)

  // > 5 MB payload rejected with 413
  const hugePng = Buffer.concat([PNG_1X1_A, Buffer.alloc(5 * 1024 * 1024 + 16)])
  const hugeRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'image/png' },
    body: hugePng,
  })
  assert.equal(hugeRes.status, 413)

  // Owner uploads valid PNG cover via binary body
  const okRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'image/png' },
    body: PNG_1X1_A,
  })
  assert.equal(okRes.status, 200, await okRes.clone().text())
  const updated1 = await okRes.json()
  assert.ok(updated1.thumbnailUrl?.startsWith(`/api/roms/${rom.id}/thumbnail?v=`))
  assert.equal(updated1.thumbnailMatchKind, 'exact')

  const firstSha = updated1.thumbnailUrl.split('?v=')[1]
  const firstAsset = db.select().from(assets).where(eq(assets.sha256, firstSha)).limit(1).get()
  assert.ok(firstAsset)
  assert.equal(firstAsset.kind, 'thumbnail')
  assert.equal(firstAsset.mimeType, 'image/png')

  // Serving private cover works for owner
  const getThumb1 = await app.request(`http://127.0.0.1:3000${updated1.thumbnailUrl}`, {
    headers: { Cookie: ownerCookie },
  })
  assert.equal(getThumb1.status, 200)
  assert.equal(getThumb1.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await getThumb1.arrayBuffer()), PNG_1X1_A)

  // Admin replaces cover via multipart/form-data WebP -> old unreferenced manual thumbnail ref & asset are pruned!
  const form = new FormData()
  form.append('file', new File([WEBP_TINY_B], 'cover.webp', { type: 'image/webp' }))
  const replaceRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: form,
  })
  assert.equal(replaceRes.status, 200, await replaceRes.clone().text())
  const updated2 = await replaceRes.json()
  assert.notEqual(updated2.thumbnailUrl, updated1.thumbnailUrl)

  const remainingRefs = db.select().from(romAssetRefs).where(eq(romAssetRefs.romId, rom.id)).all()
  assert.equal(remainingRefs.length, 1)
  const oldAssetStillInDb = db.select().from(assets).where(eq(assets.id, firstAsset.id)).limit(1).get()
  assert.equal(oldAssetStillInDb, undefined)
  assert.equal(existsSync(join(assetRoot, firstAsset.filePath)), false)

  // JPEG magic-byte upload succeeds and GET sets X-Content-Type-Options: nosniff (M5)
  const jpegBytes = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0\xff\xd9', 'latin1'),
  ])
  const jpegRes = await app.request(`http://127.0.0.1:3000/api/roms/${rom.id}/thumbnail`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'image/jpeg' },
    body: jpegBytes,
  })
  assert.equal(jpegRes.status, 200, await jpegRes.clone().text())
  const updated3 = await jpegRes.json()
  const getJpeg = await app.request(`http://127.0.0.1:3000${updated3.thumbnailUrl}`, {
    headers: { Cookie: ownerCookie },
  })
  assert.equal(getJpeg.status, 200)
  assert.equal(getJpeg.headers.get('content-type'), 'image/jpeg')
  assert.equal(getJpeg.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await getJpeg.arrayBuffer()), jpegBytes)
})
