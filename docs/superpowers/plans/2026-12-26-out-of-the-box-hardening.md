# Subproject A: Out-of-the-Box Hardening & Open-Source Sanitization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver zero-config fresh-database startup with auto-seeded cores/BIOSes, persistent Docker asset storage, LAN HTTP / HTTPS reverse-proxy adaptive session cookies, tiered manual-upload publishing & room hosting with dynamic upload limits, netplay chat keyboard isolation, full repository IP/domain sanitization, and a complete v2 README & branding update.

**Architecture:** Fresh empty SQLite databases are detected before runtime migration checks and atomically initialized directly to the `contracted` schema, followed by idempotent content-addressed registration of built-in `data/cores` and `data/bios` into `core_artifacts`, leaving existing partially-migrated databases strictly fail-closed. Manual web uploads are tagged with `sourceKind: "manual"` in `rom_builds.static_failure_details_json` so `publication-policy.js`, `roms.js`, and `rooms.js` enforce tiered trust (owner room hosting + admin/opt-in public publishing) without fabricating `build_validation_runs` smoke evidence.

**Tech Stack:** Node.js 24+, Hono 4, better-sqlite3, Drizzle ORM, Vue 3, Vite 6, Vitest, Playwright Core, Node built-in test runner (`node:test`).

---

## File Map

- **Create:**
  - `server/db/fresh-bootstrap.js` — Detects 0-table uninitialized SQLite databases and atomically transitions them through baseline, expand, and contract SQL to `phase = 'contracted'`.
  - `server/services/core-seed.js` — Scans `CORES_DIR` and `BIOS_DIR`, stores canonical bytes in `LIBRARY_ASSET_ROOT`, and idempotently registers missing enabled `core_artifacts`.
  - `src/utils/editableTarget.js` — Pure DOM target helper identifying editable controls (`INPUT`, `TEXTAREA`, `SELECT`, `contenteditable`).
  - `test/fresh-bootstrap.test.js` — Verifies empty-DB bootstrap, core/BIOS seeding, immediate manual ROM upload, and preservation of fail-closed behavior on pre-existing `expanded` DBs.
  - `test/auth-cookie.test.js` — Verifies `COOKIE_SECURE=auto|true|false` across LAN HTTP, direct HTTPS, and `X-Forwarded-Proto: https`.
  - `test/manual-upload-policy.test.js` — Verifies `maxUploadBytes`, `allowUserPublicUpload`, admin/user manual upload publishing, private manual upload room creation, and strict batch-import blocking.
  - `test/chat-input-isolation.test.js` — Verifies editable target detection and `Player.vue` / `RoomPanel.vue` keyboard event isolation.
  - `test/repo-sanitization.test.js` — Verifies zero residual private domain, public server IPs, or custom SSH port across all tracked text files.
- **Modify:**
  - `server/db/index.js` — Invoke `bootstrapFreshDatabaseIfEmpty` before `prepareDatabaseForRuntime` and `seedBuiltinCores` after admin seeding.
  - `Dockerfile`, `docker-entrypoint.sh`, `docker-compose.yml`, `.env.example`, `.gitignore` — Persist `LIBRARY_ASSET_ROOT=/data/library-assets` and document `COOKIE_SECURE`.
  - `server/middleware/auth.js` — Export `shouldUseSecureCookie` and apply adaptive `Secure` flag in `setCookie` and `clearCookie`.
  - `server/routes/settings.js` — Add `allowUserPublicUpload` setting and `maxUploadBytes` public read-only field.
  - `server/services/publication-policy.js` — Add `isManualBuildFromDetails`, `canPublishManualRom`, and `'manual'` mode in `publicationMode`.
  - `server/routes/roms.js` — Tag manual uploads with `sourceKind: 'manual'`, honor authorized `isPublic` on upload and `PATCH /:id`.
  - `server/routes/rooms.js` — Allow `readyActiveBuild` to accept complete manual builds for authorized callers.
  - `src/composables/useSettings.js`, `src/components/UploadDialog.vue`, `src/views/MyRoms.vue`, `src/views/Admin.vue` — Wire dynamic `maxUploadBytes` and `allowUserPublicUpload` UI controls.
  - `src/views/Player.vue`, `src/components/emulator-portal/RoomPanel.vue` — Isolate chat and form inputs from game keyboard listeners.
  - `.github/workflows/ci.yml`, `deploy/**`, `docs/superpowers/**`, `tools/arcade-smoke/README.md`, `test/**` — Replace private domain/IPs/ports with RFC 2606 / RFC 5737 placeholders (`arcade.example.com`, `203.0.113.10`, `198.51.100.20`, `2222`).
  - `README.md`, `src/App.vue`, `LICENSE`, `package.json` — Rewrite v2 documentation, update footer to dynamic siteTitle + `v2.0`, and add dual MIT copyright line.

---

### Task 1: Fresh Empty-Database Bootstrap, Core/BIOS Auto-Seeding & Docker Volume Persistence

**Files:**
- Create: `server/db/fresh-bootstrap.js`
- Create: `server/services/core-seed.js`
- Create: `test/fresh-bootstrap.test.js`
- Modify: `server/db/index.js`
- Modify: `Dockerfile`
- Modify: `docker-entrypoint.sh`
- Modify: `docker-compose.yml`
- Modify: `.env.example`
- Modify: `.gitignore`

- [ ] **Step 1: Write the failing test `test/fresh-bootstrap.test.js`**

```js
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import Database from 'better-sqlite3'

import {
  bootstrapFreshDatabaseIfEmpty,
  isFreshEmptyDatabase,
} from '../server/db/fresh-bootstrap.js'
import {
  expandLibraryDatabase,
  prepareDatabaseForRuntime,
  readLibraryMigrationState,
} from '../server/db/migration-runner.js'
import { seedBuiltinCores } from '../server/services/core-seed.js'

test('fresh empty database bootstraps directly to contracted and passes runtime checks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'arcade-fresh-db-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(join(dir, 'app.db'))
  t.after(() => sqlite.close())
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')

  assert.equal(isFreshEmptyDatabase(sqlite), true)
  const bootstrapped = bootstrapFreshDatabaseIfEmpty(sqlite)
  assert.equal(bootstrapped, true)
  assert.equal(isFreshEmptyDatabase(sqlite), false)
  assert.equal(readLibraryMigrationState(sqlite).phase, 'contracted')

  const runtime = prepareDatabaseForRuntime(sqlite)
  assert.equal(runtime.state.phase, 'contracted')
  assert.equal(bootstrapFreshDatabaseIfEmpty(sqlite), false)
})

test('existing expanded database is NOT auto-contracted and remains fail-closed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'arcade-existing-expanded-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(join(dir, 'app.db'))
  t.after(() => sqlite.close())
  sqlite.pragma('foreign_keys = ON')

  expandLibraryDatabase(sqlite)
  assert.equal(isFreshEmptyDatabase(sqlite), false)
  assert.equal(bootstrapFreshDatabaseIfEmpty(sqlite), false)
  assert.throws(
    () => prepareDatabaseForRuntime(sqlite),
    /phase is "expanded"; runtime requires "contracted"/,
  )
})

test('seedBuiltinCores idempotently registers cores and platform BIOS files without overwriting existing enabled cores', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'arcade-core-seed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const coresDir = join(dir, 'cores')
  const biosDir = join(dir, 'bios')
  const assetRoot = join(dir, 'library-assets')
  mkdirSync(coresDir, { recursive: true })
  mkdirSync(join(biosDir, 'arcade'), { recursive: true })
  mkdirSync(join(biosDir, 'fds'), { recursive: true })

  writeFileSync(join(coresDir, 'fbneo.js'), 'console.log("fbneo")\r\n')
  writeFileSync(join(coresDir, 'fbneo.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]))
  writeFileSync(join(coresDir, 'fceumm.js'), 'console.log("fceumm")\n')
  writeFileSync(join(coresDir, 'fceumm.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01]))
  writeFileSync(join(biosDir, 'arcade', 'neogeo.zip'), Buffer.from('neogeo-bios'))
  writeFileSync(join(biosDir, 'fds', 'disksys.rom'), Buffer.from('fds-bios'))

  const sqlite = new Database(join(dir, 'app.db'))
  t.after(() => sqlite.close())
  sqlite.pragma('foreign_keys = ON')
  bootstrapFreshDatabaseIfEmpty(sqlite)
  prepareDatabaseForRuntime(sqlite)

  const first = seedBuiltinCores(sqlite, { coresDir, biosDir, assetRoot })
  assert.deepEqual(first.seededCores.sort(), ['fbneo', 'fceumm'])

  const rows = sqlite
    .prepare('SELECT core_name, is_enabled, bios_manifest_sha256, provenance_json FROM core_artifacts ORDER BY core_name')
    .all()
  assert.equal(rows.length, 2)
  assert.equal(rows[0].core_name, 'fbneo')
  assert.equal(rows[0].is_enabled, 1)
  assert.ok(rows[0].bios_manifest_sha256)
  const fbneoProvenance = JSON.parse(rows[0].provenance_json)
  assert.equal(fbneoProvenance.bios.members[0].fileName, 'neogeo.zip')

  const second = seedBuiltinCores(sqlite, { coresDir, biosDir, assetRoot })
  assert.deepEqual(second.seededCores, [])
})
```

- [ ] **Step 2: Run `node --test test/fresh-bootstrap.test.js` to verify failure**

Run: `node --test test/fresh-bootstrap.test.js`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `server/db/fresh-bootstrap.js`.

- [ ] **Step 3: Implement `server/db/fresh-bootstrap.js`, `server/services/core-seed.js`, and wire `server/db/index.js` + Docker files**

Create `server/db/fresh-bootstrap.js`:
```js
import { readFileSync } from 'node:fs'

import {
  DEFAULT_CONTRACT_SQL_PATH,
  assertContractedSchema,
} from './contract-schema.js'
import {
  CONTRACT_BASELINE_TAG,
  DEFAULT_MIGRATIONS_FOLDER,
  expandLibraryDatabase,
  loadMigrationManifest,
  readLibraryMigrationState,
} from './migration-runner.js'

export function isFreshEmptyDatabase(sqlite) {
  const existing = sqlite
    .prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get()
  return Number(existing?.count ?? 0) === 0
}

export function bootstrapFreshDatabaseIfEmpty(
  sqlite,
  {
    migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
    contractSqlPath = DEFAULT_CONTRACT_SQL_PATH,
  } = {},
) {
  if (!isFreshEmptyDatabase(sqlite)) return false

  expandLibraryDatabase(sqlite, { migrationsFolder })
  const state = readLibraryMigrationState(sqlite)
  if (state.phase !== 'expanded') {
    throw new Error(`fresh bootstrap expected phase "expanded", got "${state.phase}"`)
  }

  const manifest = loadMigrationManifest(migrationsFolder)
  const contractEntry = manifest.find(({ tag }) => tag === CONTRACT_BASELINE_TAG)
  if (!contractEntry) {
    throw new Error(`missing migration entry ${CONTRACT_BASELINE_TAG}`)
  }
  const contractSql = readFileSync(contractSqlPath, 'utf8')

  const originalForeignKeys = sqlite.pragma('foreign_keys', { simple: true })
  const originalLegacyAlter = sqlite.pragma('legacy_alter_table', { simple: true })
  sqlite.pragma('foreign_keys = OFF')
  sqlite.pragma('legacy_alter_table = ON')
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    sqlite
      .prepare(
        "UPDATE library_migration_state SET phase = 'backfilled' WHERE id = 1 AND phase = 'expanded'",
      )
      .run()
    sqlite.exec(contractSql)
    assertContractedSchema(sqlite, { contractSqlPath, migrationsFolder })
    sqlite
      .prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)')
      .run(contractEntry.hash, contractEntry.folderMillis)
    const updated = sqlite
      .prepare(
        "UPDATE library_migration_state SET phase = 'contracted' WHERE id = 1 AND phase = 'backfilled'",
      )
      .run()
    if (updated.changes !== 1) {
      throw new Error('fresh bootstrap failed to advance migration phase to contracted')
    }
    sqlite.exec('COMMIT')
  } catch (error) {
    if (sqlite.inTransaction) sqlite.exec('ROLLBACK')
    throw error
  } finally {
    sqlite.pragma(`legacy_alter_table = ${originalLegacyAlter ? 'ON' : 'OFF'}`)
    sqlite.pragma(`foreign_keys = ${originalForeignKeys ? 'ON' : 'OFF'}`)
  }

  const foreignKeyViolations = sqlite.prepare('PRAGMA foreign_key_check').all()
  if (foreignKeyViolations.length > 0) {
    throw new Error('fresh bootstrap foreign-key check failed')
  }
  return true
}
```

Create `server/services/core-seed.js`:
```js
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { createContentStore } from './content-store.js'
import {
  canonicalizeLibraryJson,
  computeCoreArtifactFingerprint,
  ensureAssetRecord,
  hashCanonicalLibraryJson,
} from './library-service.js'
import { createHash } from 'node:crypto'

const BUILTIN_CORE_NAMES = Object.freeze([
  'fbneo',
  'mame2003_plus',
  'fbalpha2012',
  'fbalpha2012_cps1',
  'fbalpha2012_cps2',
  'fceumm',
  'nestopia',
  'quicknes',
  'snes9x',
  'mgba',
  'gambatte',
  'gearboy',
  'tgbdual',
  'vba_next',
  'genesis_plus_gx',
  'picodrive',
  'gearsystem',
  'pcsx_rearmed',
])

const CORE_BIOS_SUBDIRS = Object.freeze({
  fbneo: ['arcade'],
  mame2003_plus: ['arcade'],
  fbalpha2012: ['arcade'],
  fbalpha2012_cps1: ['arcade'],
  fbalpha2012_cps2: ['arcade'],
  fceumm: ['fds'],
  nestopia: ['fds'],
  pcsx_rearmed: ['psx'],
})

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function collectBiosFiles(biosDir, coreName) {
  const subdirs = CORE_BIOS_SUBDIRS[coreName] || []
  const files = []
  for (const sub of subdirs) {
    const dir = join(biosDir, sub)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en'))) {
      const fullPath = join(dir, entry)
      if (!statSync(fullPath).isFile()) continue
      files.push({ fileName: entry, fullPath })
    }
  }
  return files.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'))
}

export function seedBuiltinCores(
  sqlite,
  {
    coresDir = resolve(process.env.CORES_DIR || 'data/cores'),
    biosDir = resolve(process.env.BIOS_DIR || 'data/bios'),
    assetRoot = resolve(process.env.LIBRARY_ASSET_ROOT || 'data/library-assets'),
  } = {},
) {
  if (!existsSync(coresDir)) return { seededCores: [] }
  const contentStore = createContentStore({ root: assetRoot })
  const seededCores = []

  for (const coreName of BUILTIN_CORE_NAMES) {
    const alreadyEnabled = sqlite
      .prepare('SELECT id FROM core_artifacts WHERE core_name = ? AND is_enabled = 1 LIMIT 1')
      .get(coreName)
    if (alreadyEnabled) continue

    const jsPath = join(coresDir, `${coreName}.js`)
    const wasmPath = join(coresDir, `${coreName}.wasm`)
    if (!existsSync(jsPath) || !existsSync(wasmPath)) continue

    const rawJs = readFileSync(jsPath)
    const canonicalJs = Buffer.from(rawJs.toString('utf8').replaceAll('\r\n', '\n'), 'utf8')
    const rawWasm = readFileSync(wasmPath)

    const storedJs = contentStore.putBytes({
      bytes: canonicalJs,
      expectedSha256: sha256(canonicalJs),
      expectedSize: canonicalJs.length,
      hashMode: 'raw',
      kind: 'core_js',
    })
    const storedWasm = contentStore.putBytes({
      bytes: rawWasm,
      expectedSha256: sha256(rawWasm),
      expectedSize: rawWasm.length,
      hashMode: 'raw',
      kind: 'core_wasm',
    })

    const biosEntries = collectBiosFiles(biosDir, coreName).map(({ fileName, fullPath }) => {
      const bytes = readFileSync(fullPath)
      const stored = contentStore.putBytes({
        bytes,
        expectedSha256: sha256(bytes),
        expectedSize: bytes.length,
        hashMode: 'raw',
        kind: 'bios',
      })
      return { fileName, bytes, stored }
    })

    let biosManifest = null
    let biosManifestSha256 = null
    let storedBiosManifest = null
    if (biosEntries.length > 0) {
      biosManifest = {
        schemaVersion: 1,
        kind: 'core-bios-manifest-v1',
        members: biosEntries.map(({ fileName, stored }) => ({
          fileName,
          sha256: stored.sha256,
          fileSize: stored.fileSize,
          filePath: stored.filePath,
        })),
      }
      biosManifestSha256 = hashCanonicalLibraryJson(biosManifest)
      const manifestBytes = Buffer.from(canonicalizeLibraryJson(biosManifest), 'utf8')
      storedBiosManifest = contentStore.putBytes({
        bytes: manifestBytes,
        expectedSha256: biosManifestSha256,
        expectedSize: manifestBytes.length,
        hashMode: 'raw',
        kind: 'bios_manifest',
      })
    }

    const displayVersion = 'builtin-v1'
    const sourceCommit = 'builtin-seed'
    const artifactFingerprint = computeCoreArtifactFingerprint({
      coreName,
      displayVersion,
      sourceCommit,
      jsSha256: storedJs.sha256,
      wasmSha256: storedWasm.sha256,
      datSha256: null,
      biosManifestSha256,
    })

    sqlite.transaction(() => {
      const jsAsset = ensureAssetRecord(sqlite, {
        ...storedJs,
        kind: 'core_js',
        mimeType: 'text/javascript',
      }).row
      const wasmAsset = ensureAssetRecord(sqlite, {
        ...storedWasm,
        kind: 'core_wasm',
        mimeType: 'application/wasm',
      }).row

      let biosManifestAsset = null
      const biosProvenanceMembers = []
      for (const item of biosEntries) {
        const asset = ensureAssetRecord(sqlite, {
          ...item.stored,
          kind: 'bios',
          mimeType: 'application/octet-stream',
        }).row
        biosProvenanceMembers.push({
          fileName: item.fileName,
          assetId: asset.id,
          rawSha256: item.stored.sha256,
          rawFileSize: item.stored.fileSize,
          sha256: item.stored.sha256,
          fileSize: item.stored.fileSize,
          filePath: item.stored.filePath,
        })
      }
      if (storedBiosManifest) {
        biosManifestAsset = ensureAssetRecord(sqlite, {
          ...storedBiosManifest,
          kind: 'bios_manifest',
          mimeType: 'application/json',
        }).row
      }

      const provenanceJson = canonicalizeLibraryJson({
        schemaVersion: 1,
        kind: 'builtin-core-seed-v1',
        coreName,
        bios: biosManifestAsset
          ? {
              manifestAssetId: biosManifestAsset.id,
              manifestSha256: biosManifestSha256,
              members: biosProvenanceMembers,
            }
          : null,
      })

      const existingByFp = sqlite
        .prepare('SELECT id FROM core_artifacts WHERE artifact_fingerprint = ? LIMIT 1')
        .get(artifactFingerprint)
      if (existingByFp) {
        sqlite
          .prepare('UPDATE core_artifacts SET is_enabled = 1 WHERE id = ?')
          .run(existingByFp.id)
      } else {
        sqlite
          .prepare(`
            INSERT INTO core_artifacts
              (core_name, display_version, source_commit, js_asset_id, js_sha256,
               wasm_asset_id, wasm_sha256, dat_asset_id, dat_sha256, bios_asset_id,
               bios_manifest_sha256, artifact_fingerprint, provenance_json, is_enabled)
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, 1)
          `)
          .run(
            coreName,
            displayVersion,
            sourceCommit,
            jsAsset.id,
            storedJs.sha256,
            wasmAsset.id,
            storedWasm.sha256,
            biosManifestAsset?.id ?? null,
            biosManifestSha256,
            artifactFingerprint,
            provenanceJson,
          )
      }
    })()

    seededCores.push(coreName)
  }

  return { seededCores }
}
```

Update `server/db/index.js` `runMigrations()`:
```js
import { bootstrapFreshDatabaseIfEmpty } from './fresh-bootstrap.js'
import { seedBuiltinCores } from '../services/core-seed.js'
...
export function runMigrations() {
  bootstrapFreshDatabaseIfEmpty(sqlite)
  prepareDatabaseForRuntime(sqlite)
  seedAdminUser()
  seedBuiltinCores(sqlite)
}
```

Update `Dockerfile` (`ENV` block), `docker-entrypoint.sh` (`mkdir -p ... /data/library-assets`), `docker-compose.yml`, `.env.example`, and `.gitignore` (`data/library-assets/`).

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/fresh-bootstrap.test.js test/library-expand-migration.test.js test/library-contract-migration.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add server/db/fresh-bootstrap.js server/services/core-seed.js server/db/index.js Dockerfile docker-entrypoint.sh docker-compose.yml .env.example .gitignore test/fresh-bootstrap.test.js
npm run check:arcade-staged
git commit -m "feat: auto-bootstrap fresh databases and seed builtin emulator cores"
```

---

### Task 2: Adaptive `Secure` Session Cookie Policy for LAN HTTP & Reverse-Proxy HTTPS

**Files:**
- Create: `test/auth-cookie.test.js`
- Modify: `server/middleware/auth.js:88-114`

- [ ] **Step 1: Write the failing test `test/auth-cookie.test.js`**

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { shouldUseSecureCookie } from '../server/middleware/auth.js'

function mockContext(url, headers = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  )
  return {
    req: {
      url,
      header: (name) => normalized[name.toLowerCase()],
    },
  }
}

test('auto mode omits Secure on plain LAN HTTP even when NODE_ENV=production', () => {
  const c = mockContext('http://192.168.1.50:3000/api/auth/login')
  assert.equal(shouldUseSecureCookie(c, { NODE_ENV: 'production' }), false)
})

test('auto mode enables Secure on direct HTTPS or X-Forwarded-Proto: https', () => {
  const directHttps = mockContext('https://arcade.example.com/api/auth/login')
  assert.equal(shouldUseSecureCookie(directHttps, { NODE_ENV: 'production' }), true)

  const proxiedHttps = mockContext('http://127.0.0.1:3000/api/auth/login', {
    'X-Forwarded-Proto': 'https, http',
  })
  assert.equal(shouldUseSecureCookie(proxiedHttps, { NODE_ENV: 'production' }), true)

  const proxiedHttp = mockContext('http://127.0.0.1:3000/api/auth/login', {
    'X-Forwarded-Proto': 'http',
  })
  assert.equal(shouldUseSecureCookie(proxiedHttp, { NODE_ENV: 'production' }), false)
})

test('explicit COOKIE_SECURE=true or false overrides auto detection', () => {
  const httpCtx = mockContext('http://192.168.1.50:3000/api/auth/login')
  const httpsCtx = mockContext('https://arcade.example.com/api/auth/login')

  assert.equal(shouldUseSecureCookie(httpCtx, { COOKIE_SECURE: 'true' }), true)
  assert.equal(shouldUseSecureCookie(httpCtx, { COOKIE_SECURE: '1' }), true)
  assert.equal(shouldUseSecureCookie(httpsCtx, { COOKIE_SECURE: 'false' }), false)
  assert.equal(shouldUseSecureCookie(httpsCtx, { COOKIE_SECURE: '0' }), false)
})
```

- [ ] **Step 2: Run `node --test test/auth-cookie.test.js` to verify failure**

Run: `node --test test/auth-cookie.test.js`
Expected: FAIL (`shouldUseSecureCookie` not exported).

- [ ] **Step 3: Implement `shouldUseSecureCookie` in `server/middleware/auth.js`**

```js
export function shouldUseSecureCookie(c, env = process.env) {
  const mode = String(env.COOKIE_SECURE ?? 'auto').trim().toLowerCase()
  if (mode === 'true' || mode === '1') return true
  if (mode === 'false' || mode === '0') return false

  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (forwardedProto) return forwardedProto === 'https'

  try {
    return new URL(c.req.url).protocol === 'https:'
  } catch {
    return false
  }
}

function setCookie(c, token, expiresAt) {
  const maxAge = Math.floor((expiresAt.getTime() - Date.now()) / 1000)
  const attrs = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ]
  if (shouldUseSecureCookie(c)) attrs.push('Secure')
  c.header('Set-Cookie', attrs.join('; '))
}

function clearCookie(c) {
  const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0']
  if (shouldUseSecureCookie(c)) attrs.push('Secure')
  c.header('Set-Cookie', attrs.join('; '))
}
```

- [ ] **Step 4: Run `node --test test/auth-cookie.test.js` to verify pass**

Run: `node --test test/auth-cookie.test.js`
Expected: PASS (3/3).

- [ ] **Step 5: Commit**

```bash
git add server/middleware/auth.js test/auth-cookie.test.js
npm run check:arcade-staged
git commit -m "fix: adapt session cookie Secure flag to HTTP LAN and HTTPS proxies"
```

---

### Task 3: Tiered Manual-Upload Trust Policy, Room Hosting & Dynamic `MAX_UPLOAD_BYTES`

**Files:**
- Create: `test/manual-upload-policy.test.js`
- Modify: `server/routes/settings.js`
- Modify: `server/services/publication-policy.js`
- Modify: `server/routes/roms.js`
- Modify: `server/routes/rooms.js`
- Modify: `src/composables/useSettings.js`
- Modify: `src/components/UploadDialog.vue`
- Modify: `src/views/MyRoms.vue`
- Modify: `src/views/Admin.vue`

- [ ] **Step 1: Write the failing test `test/manual-upload-policy.test.js`**

Test cases in `test/manual-upload-policy.test.js`:
1. `GET /api/settings` exposes `allowUserPublicUpload` (`'0'` default) and numeric `maxUploadBytes`.
2. Admin uploading via `POST /api/roms/upload` with `isPublic=true` immediately publishes the manual ROM (`isPublic === true`, `publicationMode === 'manual'`) and exposes it in `GET /api/roms/public`.
3. Regular user uploading with `isPublic=true` while `allowUserPublicUpload='0'` creates a private ROM (`isPublic === false`), `PATCH /api/roms/:id { isPublic: true }` returns `403`, **AND** the regular user CAN create a Netplay room (`POST /api/rooms`) with that manual ROM (`200`).
4. When admin sets `allowUserPublicUpload='1'`, regular user CAN publish their manual ROM via upload or `PATCH /api/roms/:id`, while batch-imported unverified builds (`batch_build_refs`) still return `409` on `PATCH` and `POST /api/rooms`.

- [ ] **Step 2: Run `node --test test/manual-upload-policy.test.js` to verify failure**

Run: `node --test test/manual-upload-policy.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement backend policy & frontend upload/settings integration**

In `server/services/publication-policy.js`:
```js
export function experimentalPublicationEnabled() {
  return process.env.ARCADE_EXPERIMENTAL_UNVERIFIED === '1'
}

export function isManualBuildDetails(staticFailureDetailsJson) {
  if (!staticFailureDetailsJson) return false
  try {
    return JSON.parse(staticFailureDetailsJson)?.sourceKind === 'manual'
  } catch {
    return false
  }
}

export function canPublishManualRom({ user, allowUserPublicUpload = false }) {
  if (!user) return false
  if (user.role === 'admin') return true
  return allowUserPublicUpload === true || allowUserPublicUpload === '1'
}

export function publicationMode({
  rom,
  build,
  hasBatchReference = false,
  isManualBuild = false,
}) {
  if (!build) return null
  if (build.compatStatus === 'ready') return 'verified'
  if (
    isManualBuild &&
    !hasBatchReference &&
    build.staticStatus === 'complete'
  ) {
    return 'manual'
  }
  if (
    experimentalPublicationEnabled() &&
    rom?.isPublic &&
    build.staticStatus === 'complete' &&
    build.compatStatus === 'unverified' &&
    hasBatchReference
  ) {
    return 'experimental'
  }
  return null
}
```

In `server/routes/settings.js`:
- Add `'allowUserPublicUpload'` to `PUBLIC_KEYS`, `WRITABLE_KEYS`, and `DEFAULTS` (`allowUserPublicUpload: '0'`).
- Add `export function getMaxUploadBytes(env = process.env)` returning `Number(env.MAX_UPLOAD_BYTES) > 0 ? Number(env.MAX_UPLOAD_BYTES) : 100 * 1024 * 1024`.
- Include `maxUploadBytes: getMaxUploadBytes()` in `GET /api/settings`.

In `server/routes/roms.js`:
- Query `batchBuildRefs` unconditionally in `hydrateBuilds` (so `hasBatchReference` is always accurate) and pass `isManualBuild: isManualBuildDetails(root.staticFailureDetailsJson)` to `publicationMode(...)`. Do the same in `romRoutes.get('/:id/thumbnail')` (selecting `staticFailureDetailsJson: romBuilds.staticFailureDetailsJson`).
- In `POST /api/roms/upload`:
  - Read `const requestedPublic = ['true', '1'].includes(String(body.isPublic || '').toLowerCase())`.
  - Check `const allowUserPublic = await getSetting('allowUserPublicUpload', '0')`.
  - Compute `const initialIsPublic = requestedPublic && canPublishManualRom({ user, allowUserPublicUpload: allowUserPublic })`.
  - Store `staticFailureDetailsJson: JSON.stringify({ sourceKind: 'manual', runtimeArchiveFileName: runtimeArchiveFileName(file.name) })` and set `isPublic: initialIsPublic`.
- In `PATCH /api/roms/:id`:
  - When `body.isPublic === true`: fetch serialized ROM & underlying active build; if `serialized?.compatStatus === 'ready'`, allow; else if `serialized?.publicationMode === 'manual'`, allow if `canPublishManualRom({ user, allowUserPublicUpload: await getSetting('allowUserPublicUpload', '0') })`, otherwise return `c.json({ error: '当前仅管理员可公开未验证的手动上传 ROM' }, 403)`; else return `c.json({ error: '构建尚未通过验证，不能公开' }, 409)`.

In `server/routes/rooms.js`:
- In `readyActiveBuild(tx, rom)`: compute `const hasBatchRef = Boolean(tx.select({ buildId: batchBuildRefs.romBuildId }).from(batchBuildRefs).where(eq(batchBuildRefs.romBuildId, build.id)).limit(1).get())` and `const isManualBuild = !hasBatchRef && isManualBuildDetails(build.staticFailureDetailsJson)`, passing both to `publicationMode(...)`.

In `src/composables/useSettings.js`, `src/components/UploadDialog.vue`, `src/views/MyRoms.vue`, and `src/views/Admin.vue`:
- Normalize `guestPlayEnabled`, `allowUserPublicUpload` to booleans and `maxUploadBytes` to number (default `104857600`) in `useSettings.js`.
- Update `UploadDialog.vue` to derive `maxBytes` / `maxMb` from `settings.value.maxUploadBytes`, and gate `isPublic` checkbox on `isAdmin || settings.value.allowUserPublicUpload`.
- Update `MyRoms.vue` and `Admin.vue` public toggle `:disabled` and `buildStatusLabel` so `publicationMode === 'manual'` displays `'手动上传'` and allows authorized toggling, and add the `allowUserPublicUpload` toggle to `Admin.vue` site settings.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/manual-upload-policy.test.js test/rom-build-api.test.js test/thumbnail-api.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add server/routes/settings.js server/services/publication-policy.js server/routes/roms.js server/routes/rooms.js src/composables/useSettings.js src/components/UploadDialog.vue src/views/MyRoms.vue src/views/Admin.vue test/manual-upload-policy.test.js
npm run check:arcade-staged
git commit -m "feat: support tiered manual upload publishing, room hosting, and dynamic upload limits"
```

---

### Task 4: Netplay Room Chat Input Focus Isolation (Host & Guest)

**Files:**
- Create: `src/utils/editableTarget.js`
- Create: `test/chat-input-isolation.test.js`
- Modify: `src/views/Player.vue`
- Modify: `src/components/emulator-portal/RoomPanel.vue`

- [ ] **Step 1: Write the failing test `test/chat-input-isolation.test.js`**

```js
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { isEditableEventTarget } from '../src/utils/editableTarget.js'

test('isEditableEventTarget identifies form inputs, textareas, selects, and contenteditable nodes', () => {
  assert.equal(isEditableEventTarget(null), false)
  assert.equal(isEditableEventTarget({ tagName: 'CANVAS' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'textarea' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(
    isEditableEventTarget({
      tagName: 'SPAN',
      closest: (selector) => (selector.includes('contenteditable') ? {} : null),
    }),
    true,
  )
})

test('Player and RoomPanel isolate editable inputs from game key capture and RetroArch bubbling', async () => {
  const [player, roomPanel] = await Promise.all([
    readFile(new URL('../src/views/Player.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/emulator-portal/RoomPanel.vue', import.meta.url), 'utf8'),
  ])

  assert.match(player, /isEditableEventTarget/)
  assert.match(roomPanel, /@keydown\.stop/)
  assert.match(roomPanel, /@keyup\.stop/)
})
```

- [ ] **Step 2: Run `node --test test/chat-input-isolation.test.js` to verify failure**

Run: `node --test test/chat-input-isolation.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/utils/editableTarget.js`).

- [ ] **Step 3: Implement `src/utils/editableTarget.js` and wire `Player.vue` + `RoomPanel.vue`**

Create `src/utils/editableTarget.js`:
```js
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

export function isEditableEventTarget(target) {
  if (!target || typeof target !== 'object') return false
  if (target.isContentEditable === true) return true
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : ''
  if (EDITABLE_TAGS.has(tag)) return true
  if (typeof target.closest === 'function' && target.closest(EDITABLE_SELECTOR)) {
    return true
  }
  return false
}
```

In `src/views/Player.vue`:
- Import `{ isEditableEventTarget } from '../utils/editableTarget.js'`.
- In `onKeyDown(e)`:
  ```js
  function onKeyDown(e) {
    if (isEditableEventTarget(e.target)) {
      if (e.key === 'Escape') e.target.blur?.()
      return
    }
    if (e.key === 'Escape' && !document.fullscreenElement) goBack()
  }
  ```
- In `guestKeyHandler(e)`:
  ```js
  function guestKeyHandler(e) {
    if (isEditableEventTarget(e.target)) return
    if (!rtc || !signalMe.value || signalMe.value.isHost) return
    ...
  ```

In `src/components/emulator-portal/RoomPanel.vue`:
- Add `@keydown.stop @keyup.stop @keypress.stop` on the `<input v-model="draft" ... />` element so typing in chat never bubbles to RetroArch's `window`/`document` listeners while still triggering `<form @submit.prevent="submit">` on Enter.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/chat-input-isolation.test.js && npm run test:component`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add src/utils/editableTarget.js src/views/Player.vue src/components/emulator-portal/RoomPanel.vue test/chat-input-isolation.test.js
npm run check:arcade-staged
git commit -m "fix: isolate room chat input from host and guest game key bindings"
```

---

### Task 5: Public Repository Sanitization (Domain, Server IPs & SSH Ports)

**Files:**
- Create: `test/repo-sanitization.test.js`
- Modify: `.github/workflows/ci.yml`, `deploy/README.md`, `deploy/childhood-arcade.env.example`, `deploy/coturn/turnserver.conf`, `deploy/nginx/arcade-bootstrap.conf`, `deploy/nginx/arcade.conf`, `deploy/systemd/childhood-arcade-tunnel.service`, `docs/superpowers/plans/2026-08-14-arcade-input-toolbar-fix.md`, `docs/superpowers/plans/2026-08-15-arcade-library-expansion-implementation.md`, `docs/superpowers/plans/2026-08-18-arcade-title-localization.md`, `docs/superpowers/plans/2026-08-19-netplay-turn-reliability.md`, `docs/superpowers/specs/2026-08-14-arcade-library-expansion-design.md`, `tools/arcade-smoke/README.md`, `test/components/player-crt.test.js`, `test/room-signal.test.js`, `test/smoke-contract.test.js`, `test/turn-credentials.test.js`, `test/webrtc-ice.test.js`

- [ ] **Step 1: Write the failing test `test/repo-sanitization.test.js`**

```js
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const FORBIDDEN_LITERALS = [
  ['arcade', 'abcds', 'de'].join('.'),
  ['43', '159', '2', '240'].join('.'),
  ['160', '236', '110', '53'].join('.'),
  `59${'222'}`,
]

test('tracked text files contain no private deployment domains, server IPs, or custom SSH ports', () => {
  const listed = spawnSync('git', ['ls-files', '-z'], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(listed.status, 0)
  const files = listed.stdout
    .split('\0')
    .filter(Boolean)
    .filter((file) => !/\.(?:wasm|bin|rom|zip)$/i.test(file))

  const violations = []
  for (const relativePath of files) {
    const text = readFileSync(resolve(PROJECT_ROOT, relativePath), 'utf8')
    for (const needle of FORBIDDEN_LITERALS) {
      if (text.includes(needle)) {
        violations.push(`${relativePath} contains redacted token`)
      }
    }
  }

  assert.deepEqual(violations, [])
})
```

- [ ] **Step 2: Run `node --test test/repo-sanitization.test.js` to verify failure**

Run: `node --test test/repo-sanitization.test.js`
Expected: FAIL listing the unsanitized files.

- [ ] **Step 3: Replace private identifiers with RFC 2606 / RFC 5737 placeholders**

Apply consistent replacements across the 18 text files:
- Domain → `arcade.example.com`
- Proxy / TURN public IP → `203.0.113.10`
- Application host IP → `198.51.100.20`
- Custom SSH port → `2222`

- [ ] **Step 4: Run `node --test test/repo-sanitization.test.js` and full `test:node` + `test:component` to verify pass**

Run: `node --test test/repo-sanitization.test.js test/contract-inputs.test.js test/smoke-contract.test.js test/turn-credentials.test.js test/webrtc-ice.test.js test/room-signal.test.js && npm run test:component`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml deploy/ docs/superpowers/ tools/arcade-smoke/README.md test/
npm run check:arcade-staged
git commit -m "chore: sanitize deployment templates and docs with RFC placeholders"
```

---

### Task 6: Complete `README.md` v2 Rewrite, Footer Branding & MIT License Update

**Files:**
- Modify: `README.md`
- Modify: `src/App.vue`
- Modify: `LICENSE`
- Modify: `package.json`

- [ ] **Step 1: Update `package.json` version to `2.0.0`, `LICENSE` dual copyright, `src/App.vue` footer, and rewrite `README.md`**

- `package.json` & `package-lock.json` root version: `"2.0.0"`.
- `LICENSE`:
  ```text
  MIT License

  Copyright (c) 2026 abcdshiwo
  Copyright (c) 2026 YiZe
  ...
  ```
- `src/App.vue`: Import `useSettings` and update footer to:
  ```html
  <footer v-if="showChrome" class="app-footer">
    <span>{{ settings.siteTitle }}</span>
    <span class="dot">·</span>
    <span>Maintained by abcdshiwo</span>
    <span class="dot">·</span>
    <span class="mono">v2.0</span>
  </footer>
  ```
- `README.md`: Write comprehensive v2 documentation for `abcdshiwo/childhood-arcade` covering:
  - Project定位与核心亮点（14 大平台 + 多街机核心 FBNeo / MAME2003+ / FBAlpha2012 CPS1·CPS2、SHA-256 内容寻址不可变构建库、656 款双语街机目录、CRT 滤镜与可靠投币/开始脉冲控制栏、WebRTC + Coturn 穿透对战与断线重连、MOBA 触控与连发、零配置空库自举与 NAS HTTP/HTTPS 自适应登录）
  - 快速开始（源码开发、生产部署、`docker compose up -d --build`）
  - 完整环境变量说明（`PORT`、`HOST`、`DB_PATH`、`LIBRARY_ASSET_ROOT`、`CORES_DIR`、`BIOS_DIR`、`SAVES_DIR`、`COOKIE_SECURE`、`MAX_UPLOAD_BYTES`、`MAX_STATE_BYTES`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`TURN_URLS`、`TURN_SHARED_SECRET`、`TURN_CREDENTIAL_TTL_SECONDS`）
  - 反向代理与 Coturn 穿透部署指引（指向 `deploy/`）
  - 架构图、测试命令（`npm test` 三层测试矩阵）与 MIT 开源许可声明

- [ ] **Step 2: Run full verification suite**

Run: `npm audit --omit=dev && npm test && npm run build && node --check server/index.js`
Expected: 0 vulnerabilities, 100% tests passing across Node + Component + Browser suites, clean production build.

- [ ] **Step 3: Commit**

```bash
git add README.md LICENSE package.json package-lock.json src/App.vue
npm run check:arcade-staged
git commit -m "docs: rewrite README for v2 architecture and update branding"
```
