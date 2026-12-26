#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import Database from 'better-sqlite3'

import {
  canonicalizeLibraryJson,
  computeCoreArtifactFingerprint,
  hashCanonicalLibraryJson,
} from '../server/services/library-service.js'

const [dbPath, outputPath, datPath, coreRoot, biosPath] = process.argv.slice(2)
if (!dbPath || !outputPath || !datPath || !coreRoot || !biosPath) {
  throw new Error('usage: generate-legacy-manifest.mjs DB OUTPUT DAT CORE_ROOT BIOS_PATH')
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = (path) => {
  const absolute = resolve(path)
  if (!existsSync(absolute) || !statSync(absolute).isFile()) {
    throw new Error(`required file is missing: ${absolute}`)
  }
  return { path: absolute, bytes: readFileSync(absolute) }
}
const contract = (path, hashMode = 'raw') => {
  const file = read(path)
  const rawSha256 = sha256(file.bytes)
  const rawSize = file.bytes.length
  const canonicalBytes = hashMode === 'lf-normalized-text'
    ? Buffer.from(file.bytes.toString('utf8').replaceAll('\r\n', '\n'), 'utf8')
    : file.bytes
  return {
    path: file.path,
    hashMode,
    expectedRawSha256: rawSha256,
    expectedRawSize: rawSize,
    expectedSha256: sha256(canonicalBytes),
    expectedSize: canonicalBytes.length,
  }
}

const db = new Database(resolve(dbPath), { readonly: true, fileMustExist: true })
const rows = db.prepare(`
  SELECT id, user_id AS userId, title, platform,
         file_name AS fileName, file_path AS filePath,
         file_size AS fileSize, is_public AS isPublic,
         parent_rom_id AS parentRomId, version_label AS versionLabel,
         status, created_at AS createdAt, updated_at AS updatedAt
  FROM roms ORDER BY id
`).all()
db.close()
if (rows.length === 0) throw new Error('legacy database contains no ROM rows')

const fbneoJs = contract(`${coreRoot}/fbneo.js`, 'lf-normalized-text')
const fbneoWasm = contract(`${coreRoot}/fbneo.wasm`, 'raw')
const dat = contract(datPath, 'raw')
const biosName = basename(biosPath)
const bios = contract(biosPath, 'raw')
const biosManifest = {
  schemaVersion: 1,
  kind: 'core-bios-manifest-v1',
  members: [{
    fileName: biosName,
    sha256: bios.expectedSha256,
    fileSize: bios.expectedSize,
    filePath: `sha256/${bios.expectedSha256.slice(0, 2)}/${bios.expectedSha256}`,
  }],
}
const biosManifestSha256 = hashCanonicalLibraryJson(biosManifest)
const coreIdentity = {
  schemaVersion: 1,
  kind: 'core-artifact-v1',
  coreName: 'fbneo',
  displayVersion: 'v1.0.0.03 2f41022',
  sourceCommit: '2f41022002337ed20186144bbddb2d53392fab85',
  jsSha256: fbneoJs.expectedSha256,
  wasmSha256: fbneoWasm.expectedSha256,
  datSha256: dat.expectedSha256,
  biosManifestSha256,
}
const coreId = 'fbneo-legacy-1.0.0.03-2f41022'
const core = {
  id: coreId,
  coreName: 'fbneo',
  displayVersion: coreIdentity.displayVersion,
  sourceCommit: coreIdentity.sourceCommit,
  runtimeValidationStatus: 'existing-core-not-revalidated-for-w165',
  enabled: true,
  artifacts: {
    js: fbneoJs,
    wasm: fbneoWasm,
    dat,
    bios: [{ fileName: biosName, ...bios }],
  },
  expectedBiosManifest: biosManifest,
  expectedBiosManifestSha256: biosManifestSha256,
  expectedArtifactFingerprint: computeCoreArtifactFingerprint(coreIdentity),
  provenance: {
    kind: 'production-legacy-backfill',
    sourceRepository: 'https://github.com/libretro/FBNeo',
    sourceCommit: coreIdentity.sourceCommit,
    datSha256: dat.expectedSha256,
  },
}

const roms = rows.map((row) => {
  const source = contract(row.filePath, 'raw')
  if (Number(row.fileSize) !== source.expectedRawSize) {
    throw new Error(`ROM ${row.id} database size does not match file: ${row.filePath}`)
  }
  const archiveName = row.fileName
  const setName = basename(archiveName).replace(/\.[^.]+$/, '').toLowerCase()
  if (!/^[a-z0-9_]+$/.test(setName)) {
    throw new Error(`ROM ${row.id} filename does not yield a safe set name: ${archiveName}`)
  }
  const contentManifest = {
    schemaVersion: 1,
    kind: 'legacy-opaque-v1',
    archiveName,
    archiveSize: source.expectedRawSize,
    archiveSha256: source.expectedRawSha256,
    runtimeParentBuildFingerprint: null,
  }
  const expectedLegacyRow = {
    fields: row,
    sha256: hashCanonicalLibraryJson(row),
  }
  return {
    romId: row.id,
    expectedLegacyRow,
    coreContractId: coreId,
    setNameNormalized: setName,
    variantKind: null,
    datParentSetName: null,
    familyRootSetName: setName,
    versionLabel: row.versionLabel ?? null,
    archiveLayout: 'standalone',
    runtimeParentRomId: null,
    source: {
      ...source,
      archiveName,
      expectedContentManifest: contentManifest,
      expectedContentManifestSha256: hashCanonicalLibraryJson(contentManifest),
    },
    thumbnail: null,
  }
})

const manifest = {
  schemaVersion: 1,
  kind: 'legacy-library-backfill-v1',
  allowedSourceRoots: ['/srv/childhood-arcade/shared'],
  platformCoreContracts: { arcade: coreId },
  cores: [core],
  roms,
}
writeFileSync(resolve(outputPath), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
console.log(JSON.stringify({
  romCount: roms.length,
  romIds: roms.map((rom) => rom.romId),
  coreArtifactFingerprint: core.expectedArtifactFingerprint,
  datSha256: dat.expectedSha256,
  manifestSha256: sha256(Buffer.from(canonicalizeLibraryJson(manifest), 'utf8')),
  outputPath: resolve(outputPath),
}, null, 2))
