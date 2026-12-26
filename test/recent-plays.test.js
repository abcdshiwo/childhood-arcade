import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MAX_RECENT_PLAYS,
  normalizeRecentEntries,
  upsertRecentEntry,
} from '../src/composables/useRecentPlays.js'

test('upsertRecentEntry deduplicates ROM IDs, moves replayed game to front, and caps at MAX_RECENT_PLAYS', () => {
  let list = []
  list = upsertRecentEntry(list, 10, 1000)
  list = upsertRecentEntry(list, 20, 2000)
  list = upsertRecentEntry(list, 10, 3000)

  assert.deepEqual(list, [
    { romId: 10, playedAt: 3000 },
    { romId: 20, playedAt: 2000 },
  ])

  let large = []
  for (let i = 1; i <= MAX_RECENT_PLAYS + 5; i += 1) {
    large = upsertRecentEntry(large, i, i * 100)
  }
  assert.equal(large.length, MAX_RECENT_PLAYS)
  assert.equal(large[0].romId, MAX_RECENT_PLAYS + 5)
})

test('normalizeRecentEntries discards malformed entries and preserves descending playedAt order', () => {
  const cleaned = normalizeRecentEntries([
    null,
    'corrupt',
    { romId: -1, playedAt: 100 },
    { romId: '7', playedAt: 500 },
    { romId: 12, playedAt: 900 },
    { romId: 7, playedAt: 200 },
  ])

  assert.deepEqual(cleaned, [
    { romId: 12, playedAt: 900 },
    { romId: 7, playedAt: 500 },
  ])
})
