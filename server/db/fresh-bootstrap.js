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
    for (const tableName of ['roms', 'rooms', 'save_states', 'favorites']) {
      const rowCount = Number(
        sqlite.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get()?.count ?? 0,
      )
      if (rowCount !== 0) {
        throw new Error(`fresh bootstrap refused non-empty table "${tableName}" (${rowCount} rows)`)
      }
    }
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
