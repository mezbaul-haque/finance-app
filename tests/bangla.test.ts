import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

test('every interface text has a Bangla translation', () => {
  const result = spawnSync(process.execPath, [path.resolve(import.meta.dirname, '..', 'scripts', 'check-bangla.ts')], { encoding: 'utf8' })
  assert.equal(result.status, 0, `Missing from src/app/bn.ts:\n${result.stdout}`)
})
