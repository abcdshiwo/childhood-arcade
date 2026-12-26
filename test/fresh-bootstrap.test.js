import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  const sqlite = new Database(join(dir, 'app.db'))
  t.after(() => {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })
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
  const sqlite = new Database(join(dir, 'app.db'))
  t.after(() => {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })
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
  t.after(() => {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })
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

  // Ignore dotfiles / OS metadata files, and refresh builtin-seed contract when new BIOS files arrive
  writeFileSync(join(biosDir, 'arcade', '.DS_Store'), Buffer.from('junk'))
  writeFileSync(join(biosDir, 'arcade', 'Thumbs.db'), Buffer.from('junk'))
  const metadataOnly = seedBuiltinCores(sqlite, { coresDir, biosDir, assetRoot })
  assert.deepEqual(metadataOnly.seededCores, [])

  writeFileSync(join(biosDir, 'arcade', 'pgm.zip'), Buffer.from('pgm-bios'))
  const refreshed = seedBuiltinCores(sqlite, { coresDir, biosDir, assetRoot })
  assert.deepEqual(refreshed.seededCores, ['fbneo'])
  const activeFbneo = sqlite
    .prepare("SELECT id, provenance_json FROM core_artifacts WHERE core_name = 'fbneo' AND is_enabled = 1")
    .all()
  assert.equal(activeFbneo.length, 1)
  assert.deepEqual(
    JSON.parse(activeFbneo[0].provenance_json).bios.members.map((m) => m.fileName),
    ['neogeo.zip', 'pgm.zip'],
  )
})

test('Docker, dockerignore, and gitignore persist LIBRARY_ASSET_ROOT under /data and exclude runtime assets from build context', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  const entrypoint = readFileSync(new URL('../docker-entrypoint.sh', import.meta.url), 'utf8')
  const gitignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
  const dockerignore = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8')

  assert.match(dockerfile, /LIBRARY_ASSET_ROOT=\/data\/library-assets/)
  assert.match(entrypoint, /\/data\/library-assets/)
  assert.match(gitignore, /^data\/library-assets\/$/m)
  assert.match(dockerignore, /^data\/library-assets\/?$/m)
})
