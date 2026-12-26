import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { Hono } from 'hono'

const fixtureDir = mkdtempSync(join(tmpdir(), 'arcade-save-slots-api-'))
const dbPath = join(fixtureDir, 'app.db')
const assetRoot = join(fixtureDir, 'library-assets')
const coresDir = join(fixtureDir, 'cores')
const biosDir = join(fixtureDir, 'bios')
const savesDir = join(fixtureDir, 'saves')

mkdirSync(coresDir, { recursive: true })
mkdirSync(join(biosDir, 'arcade'), { recursive: true })
writeFileSync(join(coresDir, 'fceumm.js'), 'console.log("fceumm")\n')
writeFileSync(join(coresDir, 'fceumm.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]))

process.env.DB_PATH = dbPath
process.env.LIBRARY_ASSET_ROOT = assetRoot
process.env.CORES_DIR = coresDir
process.env.BIOS_DIR = biosDir
process.env.SAVES_DIR = savesDir

const [
  { db, runMigrations },
  { authRoutes },
  { romRoutes },
  { saveRoutes },
] = await Promise.all([
  import('../server/db/index.js'),
  import('../server/routes/auth.js'),
  import('../server/routes/roms.js'),
  import('../server/routes/saves.js'),
])

runMigrations()

const app = new Hono()
app.route('/api/auth', authRoutes)
app.route('/api/roms', romRoutes)
app.route('/api/saves', saveRoutes)

after(() => {
  db.$client?.close?.()
  rmSync(fixtureDir, { recursive: true, force: true })
})

const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

let sessionCookie = ''
let seededRom = null

async function ensureFixtureRom() {
  if (seededRom) return seededRom
  const loginRes = await app.request('http://127.0.0.1:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  assert.equal(loginRes.status, 200)
  sessionCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0]

  const form = new FormData()
  form.append('file', new File([Buffer.from('NES-SAVE-TEST')], 'zelda.nes'))
  form.append('title', '塞尔达传说')
  form.append('platform', 'nes')
  form.append('isPublic', 'true')

  const uploadRes = await app.request('http://127.0.0.1:3000/api/roms/upload', {
    method: 'POST',
    headers: { Cookie: sessionCookie },
    body: form,
  })
  assert.equal(uploadRes.status, 200)
  seededRom = await uploadRes.json()
  return seededRom
}

test('rejects out-of-range or non-integer save slots with HTTP 400', async () => {
  const rom = await ensureFixtureRom()
  for (const invalidSlot of ['-2', '6', 'abc', '1.5']) {
    const postRes = await app.request(
      `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=${invalidSlot}`,
      {
        method: 'POST',
        headers: { Cookie: sessionCookie, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('state-bytes'),
      },
    )
    assert.equal(postRes.status, 400, `expected 400 for POST slot=${invalidSlot}`)

    const getRes = await app.request(
      `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=${invalidSlot}`,
      { headers: { Cookie: sessionCookie } },
    )
    assert.equal(getRes.status, 400, `expected 400 for GET slot=${invalidSlot}`)
  }

  // Thumbnail route rejects SRAM slot (-1)
  const sramThumbRes = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}/thumbnail?buildId=${rom.buildId}&slot=-1`,
    {
      method: 'PUT',
      headers: { Cookie: sessionCookie, 'Content-Type': 'image/png' },
      body: SAMPLE_PNG,
    },
  )
  assert.equal(sramThumbRes.status, 400)
})

test('supports SRAM slot (-1), state slots 0..5 listing, and companion PNG thumbnails', async () => {
  const rom = await ensureFixtureRom()

  // Upload battery SRAM (slot = -1)
  const sramBytes = Buffer.from('ZELDA-BATTERY-SRAM-8KB')
  const sramUpload = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=-1`,
    {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'Content-Type': 'application/octet-stream' },
      body: sramBytes,
    },
  )
  assert.equal(sramUpload.status, 200)

  const sramLoad = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=-1`,
    { headers: { Cookie: sessionCookie } },
  )
  assert.equal(sramLoad.status, 200)
  assert.deepEqual(Buffer.from(await sramLoad.arrayBuffer()), sramBytes)

  // Upload slots 0, 2, 5
  for (const slot of [0, 2, 5]) {
    const res = await app.request(
      `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=${slot}`,
      {
        method: 'POST',
        headers: { Cookie: sessionCookie, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from(`STATE-SLOT-${slot}`),
      },
    )
    assert.equal(res.status, 200)
  }

  // Reject non-PNG bytes on PUT /thumbnail
  const badThumb = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}/thumbnail?buildId=${rom.buildId}&slot=2`,
    {
      method: 'PUT',
      headers: { Cookie: sessionCookie, 'Content-Type': 'image/png' },
      body: Buffer.from('NOT-A-PNG-IMAGE'),
    },
  )
  assert.equal(badThumb.status, 400)

  // Upload valid PNG thumbnail for slot 2
  const okThumb = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}/thumbnail?buildId=${rom.buildId}&slot=2`,
    {
      method: 'PUT',
      headers: { Cookie: sessionCookie, 'Content-Type': 'image/png' },
      body: SAMPLE_PNG,
    },
  )
  assert.equal(okThumb.status, 200)

  // List slots for this build
  const listRes = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}/slots?buildId=${rom.buildId}`,
    { headers: { Cookie: sessionCookie } },
  )
  assert.equal(listRes.status, 200)
  const listing = await listRes.json()
  assert.equal(listing.sram.exists, true)
  assert.equal(listing.sram.size, sramBytes.length)
  assert.deepEqual(
    listing.slots.map((s) => ({ slot: s.slot, hasThumbnail: s.hasThumbnail })),
    [
      { slot: 0, hasThumbnail: false },
      { slot: 2, hasThumbnail: true },
      { slot: 5, hasThumbnail: false },
    ],
  )
  const slot2Meta = listing.slots.find((s) => s.slot === 2)
  assert.match(slot2Meta.thumbnailUrl, /\/api\/saves\/\d+\/thumbnail\?buildId=\d+&slot=2/)

  // Fetch PNG thumbnail
  const thumbGet = await app.request(`http://127.0.0.1:3000${slot2Meta.thumbnailUrl}`, {
    headers: { Cookie: sessionCookie },
  })
  assert.equal(thumbGet.status, 200)
  assert.equal(thumbGet.headers.get('content-type'), 'image/png')
  assert.equal(thumbGet.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await thumbGet.arrayBuffer()), SAMPLE_PNG)
})

test('overwriting state clears stale thumbnail and DELETE removes both state and thumbnail files', async () => {
  const rom = await ensureFixtureRom()

  // Overwrite slot 2 state without uploading a new thumbnail
  const overwriteRes = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=2`,
    {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('NEWER-STATE-SLOT-2'),
    },
  )
  assert.equal(overwriteRes.status, 200)

  const listAfterOverwrite = await (
    await app.request(`http://127.0.0.1:3000/api/saves/${rom.id}/slots?buildId=${rom.buildId}`, {
      headers: { Cookie: sessionCookie },
    })
  ).json()
  assert.equal(listAfterOverwrite.slots.find((s) => s.slot === 2)?.hasThumbnail, false)

  // Re-attach thumbnail, then delete slot 2 and verify files on disk are cleaned up
  await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}/thumbnail?buildId=${rom.buildId}&slot=2`,
    {
      method: 'PUT',
      headers: { Cookie: sessionCookie, 'Content-Type': 'image/png' },
      body: SAMPLE_PNG,
    },
  )

  const userBuildDir = join(savesDir, '1', rom.activeBuild.fingerprint)
  assert.equal(existsSync(join(userBuildDir, 'slot-2.state')), true)
  assert.equal(existsSync(join(userBuildDir, 'slot-2.png')), true)

  const delRes = await app.request(
    `http://127.0.0.1:3000/api/saves/${rom.id}?buildId=${rom.buildId}&slot=2`,
    {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    },
  )
  assert.equal(delRes.status, 200)
  assert.equal(existsSync(join(userBuildDir, 'slot-2.state')), false)
  assert.equal(existsSync(join(userBuildDir, 'slot-2.png')), false)
})
