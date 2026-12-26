import { Hono } from 'hono'
import { and, asc, eq } from 'drizzle-orm'
import { createReadStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { stream } from 'hono/streaming'
import { db } from '../db/index.js'
import { coreArtifacts, romBuilds, saveStates, roms, STATUS } from '../db/schema.js'
import { requireAuth } from '../middleware/auth.js'

export const SRAM_SLOT = -1
export const MIN_STATE_SLOT = 0
export const MAX_STATE_SLOT = 5

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024 // 2 MB

const liveSave = (extra) =>
  extra ? and(eq(saveStates.status, STATUS.normal), extra) : eq(saveStates.status, STATUS.normal)

const SAVES_DIR = resolve(process.env.SAVES_DIR || 'data/saves')
const MAX_STATE_BYTES = Number(process.env.MAX_STATE_BYTES) || 8 * 1024 * 1024 // 8 MB

export const saveRoutes = new Hono()

export function parseSaveSlot(raw, { allowSram = true } = {}) {
  if (raw === undefined || raw === null || raw === '') return 0
  const normalized = String(raw).trim()
  if (!/^-?\d+$/.test(normalized)) return null
  const parsed = Number(normalized)
  const minSlot = allowSram ? SRAM_SLOT : MIN_STATE_SLOT
  if (!Number.isInteger(parsed) || parsed < minSlot || parsed > MAX_STATE_SLOT) {
    return null
  }
  return parsed === 0 ? 0 : parsed
}

function userBuildSaveDir(userId, buildFingerprint) {
  return join(SAVES_DIR, String(userId), buildFingerprint)
}

function slotDataPath(userId, buildFingerprint, slot) {
  const dir = userBuildSaveDir(userId, buildFingerprint)
  return slot === SRAM_SLOT ? join(dir, 'sram.sav') : join(dir, `slot-${slot}.state`)
}

function slotThumbnailPath(userId, buildFingerprint, slot) {
  if (slot < MIN_STATE_SLOT) return null
  return join(userBuildSaveDir(userId, buildFingerprint), `slot-${slot}.png`)
}

function updatedVersionToken(updatedAt, filePath = null) {
  let token = 0
  if (updatedAt instanceof Date) token = updatedAt.getTime()
  else {
    const numeric = Number(updatedAt)
    token = Number.isFinite(numeric) ? (numeric < 1e11 ? numeric * 1000 : numeric) : 0
  }
  if (filePath) {
    try {
      const mtime = Math.trunc(statSync(filePath).mtimeMs)
      if (mtime > token) token = mtime
    } catch {}
  }
  return token
}

function serialize(row, extras = {}) {
  return {
    id: row.id,
    romId: row.romId,
    romBuildId: row.romBuildId,
    buildFingerprint: row.buildFingerprint,
    coreArtifactFingerprint: row.coreArtifactFingerprint,
    contentManifestSha256: row.contentManifestSha256,
    slot: row.slot,
    size: row.fileSize,
    updatedAt: row.updatedAt,
    ...extras,
  }
}

function positiveInteger(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

async function resolveBuildIdentity({ romId, buildId, user }) {
  const rom = (await db.select().from(roms).where(and(
    eq(roms.id, romId),
    eq(roms.status, STATUS.normal),
  )).limit(1))[0]
  if (!rom) return { error: 'ROM 不存在', status: 404 }
  if (rom.userId !== user.id && !rom.isPublic && user.role !== 'admin') {
    return { error: '无权为该 ROM 存档', status: 403 }
  }
  const build = (await db.select().from(romBuilds).where(eq(romBuilds.id, buildId)).limit(1))[0]
  if (!build || build.romId !== romId) {
    return { error: '构建与 ROM 不匹配', status: 409 }
  }
  const core = (await db.select().from(coreArtifacts)
    .where(eq(coreArtifacts.id, build.coreArtifactId)).limit(1))[0]
  if (!core) return { error: '构建核心不存在', status: 409 }
  return {
    rom,
    build,
    core,
    identity: {
      romId,
      romBuildId: build.id,
      buildFingerprint: build.buildFingerprint,
      coreArtifactFingerprint: core.artifactFingerprint,
      contentManifestSha256: build.contentManifestSha256,
    },
  }
}

function saveIdentityWhere(userId, buildId, slot) {
  return liveSave(and(
    eq(saveStates.userId, userId),
    eq(saveStates.romBuildId, buildId),
    eq(saveStates.slot, slot),
  ))
}

// List all state saves for the current user (excludes internal SRAM slot = -1)
saveRoutes.get('/mine', requireAuth, async (c) => {
  const me = c.get('user')
  const rows = await db.select().from(saveStates)
    .where(liveSave(eq(saveStates.userId, me.id)))
  return c.json({ saves: rows.filter((r) => r.slot >= MIN_STATE_SLOT).map((r) => serialize(r)) })
})

// List slot metadata + battery SRAM summary for a specific ROM + immutable build
saveRoutes.get('/:romId/slots', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)

  const rows = await db.select().from(saveStates)
    .where(liveSave(and(
      eq(saveStates.userId, me.id),
      eq(saveStates.romBuildId, buildId),
    )))
    .orderBy(asc(saveStates.slot))

  const sramRow = rows.find((r) => r.slot === SRAM_SLOT) || null
  const sramExists = Boolean(sramRow && existsSync(sramRow.filePath))

  const seenSlots = new Set()
  const slots = rows
    .filter((r) => {
      if (r.slot < MIN_STATE_SLOT || r.slot > MAX_STATE_SLOT) return false
      if (!existsSync(r.filePath)) return false
      if (seenSlots.has(r.slot)) return false
      seenSlots.add(r.slot)
      return true
    })
    .map((row) => {
      const thumbPath = slotThumbnailPath(me.id, resolved.build.buildFingerprint, row.slot)
      const hasThumbnail = Boolean(thumbPath && existsSync(thumbPath))
      const v = updatedVersionToken(row.updatedAt, hasThumbnail ? thumbPath : null)
      return serialize(row, {
        hasThumbnail,
        thumbnailUrl: hasThumbnail
          ? `/api/saves/${romId}/thumbnail?buildId=${buildId}&slot=${row.slot}&v=${v}`
          : null,
      })
    })

  return c.json({
    slots,
    sram: sramExists
      ? { exists: true, size: sramRow.fileSize, updatedAt: sramRow.updatedAt }
      : { exists: false, size: null, updatedAt: null },
  })
})

// Upload companion PNG thumbnail for an existing state slot (0..5)
saveRoutes.put('/:romId/thumbnail', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  const slot = parseSaveSlot(c.req.query('slot'), { allowSram: false })
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)
  if (slot === null) return c.json({ error: '无效的存档槽位' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)

  const row = (await db.select().from(saveStates)
    .where(saveIdentityWhere(me.id, buildId, slot))
    .limit(1))[0]
  if (!row) return c.json({ error: '请先保存该槽位状态再上传缩略图' }, 404)

  const buf = Buffer.from(await c.req.arrayBuffer())
  if (buf.length < PNG_MAGIC.length || !buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    return c.json({ error: '缩略图必须为有效的 PNG 图像' }, 400)
  }
  if (buf.length > MAX_THUMBNAIL_BYTES) {
    return c.json({ error: '缩略图超过 2MB 上限' }, 413)
  }

  const dir = userBuildSaveDir(me.id, resolved.build.buildFingerprint)
  mkdirSync(dir, { recursive: true })
  const thumbPath = slotThumbnailPath(me.id, resolved.build.buildFingerprint, slot)
  await writeFile(thumbPath, buf)
  const v = updatedVersionToken(row.updatedAt, thumbPath) || Date.now()
  return c.json({
    ok: true,
    slot,
    thumbnailUrl: `/api/saves/${romId}/thumbnail?buildId=${buildId}&slot=${slot}&v=${v}`,
  })
})

// Stream companion PNG thumbnail for an existing state slot (0..5)
saveRoutes.get('/:romId/thumbnail', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  const slot = parseSaveSlot(c.req.query('slot'), { allowSram: false })
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)
  if (slot === null) return c.json({ error: '无效的存档槽位' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)

  const row = (await db.select().from(saveStates)
    .where(saveIdentityWhere(me.id, buildId, slot))
    .limit(1))[0]
  if (!row) return c.json({ error: '无存档缩略图' }, 404)

  const thumbPath = slotThumbnailPath(me.id, resolved.build.buildFingerprint, slot)
  let st
  try {
    st = statSync(thumbPath)
  } catch {
    return c.json({ error: '无存档缩略图' }, 404)
  }

  c.header('Content-Type', 'image/png')
  c.header('Content-Length', String(st.size))
  c.header('Cache-Control', 'private, no-store')
  return stream(c, async (s) => {
    const rs = createReadStream(thumbPath)
    await s.pipe(new ReadableStream({
      start(controller) {
        rs.on('data', (chunk) => controller.enqueue(chunk))
        rs.on('end', () => controller.close())
        rs.on('error', (err) => controller.error(err))
      },
    }))
  })
})

// Get the save or SRAM for a specific ROM + slot (returns binary blob)
saveRoutes.get('/:romId', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  const slot = parseSaveSlot(c.req.query('slot'), { allowSram: true })
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)
  if (slot === null) return c.json({ error: '无效的存档槽位' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)
  const row = (await db.select().from(saveStates)
    .where(saveIdentityWhere(me.id, buildId, slot))
    .limit(1))[0]
  if (!row) return c.json({ error: '无存档' }, 404)

  let st
  try { st = statSync(row.filePath) }
  catch { return c.json({ error: '存档文件缺失' }, 404) }

  c.header('Content-Type', 'application/octet-stream')
  c.header('Content-Length', String(st.size))
  c.header('X-Save-Updated-At', String(row.updatedAt instanceof Date ? Math.floor(row.updatedAt.getTime() / 1000) : row.updatedAt))
  return stream(c, async (s) => {
    const rs = createReadStream(row.filePath)
    await s.pipe(new ReadableStream({
      start(controller) {
        rs.on('data', (chunk) => controller.enqueue(chunk))
        rs.on('end', () => controller.close())
        rs.on('error', (err) => controller.error(err))
      },
    }))
  })
})

// Upload / overwrite save or SRAM for a ROM + slot (body is raw binary)
saveRoutes.post('/:romId', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  const slot = parseSaveSlot(c.req.query('slot'), { allowSram: true })
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)
  if (slot === null) return c.json({ error: '无效的存档槽位' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)

  const buf = Buffer.from(await c.req.arrayBuffer())
  if (!buf.length) return c.json({ error: '空存档' }, 400)
  if (buf.length > MAX_STATE_BYTES) return c.json({ error: `存档超过 ${Math.round(MAX_STATE_BYTES / 1024 / 1024)}MB` }, 413)

  const userDir = userBuildSaveDir(me.id, resolved.build.buildFingerprint)
  mkdirSync(userDir, { recursive: true })
  const filePath = slotDataPath(me.id, resolved.build.buildFingerprint, slot)
  await writeFile(filePath, buf)

  // Clear any previous companion thumbnail so an overwritten state never pairs with a stale screenshot
  const thumbPath = slotThumbnailPath(me.id, resolved.build.buildFingerprint, slot)
  if (thumbPath) {
    try { unlinkSync(thumbPath) } catch {}
  }

  // Atomic transactional upsert (revives soft-deleted rows and cleans up any historical duplicates)
  const row = db.transaction((tx) => {
    const candidates = tx
      .select()
      .from(saveStates)
      .where(and(
        eq(saveStates.userId, me.id),
        eq(saveStates.romBuildId, buildId),
        eq(saveStates.slot, slot),
      ))
      .orderBy(asc(saveStates.id))
      .all()

    if (candidates.length > 0) {
      const [primary, ...duplicates] = candidates
      for (const dup of duplicates) {
        if (dup.status !== STATUS.deleted) {
          tx.update(saveStates).set({ status: STATUS.deleted }).where(eq(saveStates.id, dup.id)).run()
        }
      }
      return tx
        .update(saveStates)
        .set({
          filePath,
          fileSize: buf.length,
          status: STATUS.normal,
          updatedAt: new Date(),
        })
        .where(eq(saveStates.id, primary.id))
        .returning()
        .get()
    }

    return tx
      .insert(saveStates)
      .values({
        userId: me.id,
        ...resolved.identity,
        slot,
        filePath,
        fileSize: buf.length,
      })
      .returning()
      .get()
  })
  return c.json(serialize(row))
})

// Delete a save or SRAM slot
saveRoutes.delete('/:romId', requireAuth, async (c) => {
  const me = c.get('user')
  const romId = Number(c.req.param('romId'))
  const buildId = positiveInteger(c.req.query('buildId'))
  const slot = parseSaveSlot(c.req.query('slot'), { allowSram: true })
  if (!buildId) return c.json({ error: '缺少有效的 buildId' }, 400)
  if (slot === null) return c.json({ error: '无效的存档槽位' }, 400)

  const resolved = await resolveBuildIdentity({ romId, buildId, user: me })
  if (resolved.error) return c.json({ error: resolved.error }, resolved.status)
  const matchingRows = await db.select().from(saveStates)
    .where(saveIdentityWhere(me.id, buildId, slot))
  if (matchingRows.length === 0) return c.json({ ok: true })
  for (const row of matchingRows) {
    try { unlinkSync(row.filePath) } catch {}
  }
  const thumbPath = slotThumbnailPath(me.id, resolved.build.buildFingerprint, slot)
  if (thumbPath) {
    try { unlinkSync(thumbPath) } catch {}
  }
  await db.update(saveStates)
    .set({ status: STATUS.deleted })
    .where(saveIdentityWhere(me.id, buildId, slot))
  return c.json({ ok: true })
})
