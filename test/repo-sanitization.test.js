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
