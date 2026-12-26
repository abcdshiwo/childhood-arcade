import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { createContentStore } from './content-store.js'
import {
  canonicalizeLibraryJson,
  computeCoreArtifactFingerprint,
  ensureAssetRecord,
  hashCanonicalLibraryJson,
} from './library-service.js'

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
