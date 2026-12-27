import test from 'node:test'
import assert from 'node:assert/strict'
import { remember, restore } from '../src/lib/planHistory.js'

test('history keeps the last 50 edits and drops the abandoned redo branch', () => {
  let state = { plan: 0, past: [], future: [] }
  for (let plan = 1; plan <= 55; plan++) state = { ...remember(state), plan }
  for (let i = 0; i < 50; i++) state = restore(state, 'undo')
  assert.equal(state.plan, 5)
  assert.equal(restore(state, 'undo'), state)
  state = restore(state, 'redo')
  assert.equal(state.plan, 6)
  assert.deepEqual(remember(state).future, [])
})
