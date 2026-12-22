const test = require('node:test')
const assert = require('node:assert/strict')
const { PRESETS, validatePlan, buildWeldJob } = require('../src/weld')

const seam = {
  id: 'S1',
  points: [
    [0, 0, 0],
    [2, 0, 0],
  ],
  params: PRESETS[0].params,
}
const plan = { units: 'cm', upAxis: 'z', seams: [seam] }

test('exports centimetres in millimetres with both trims applied', () => {
  const trimmed = { ...seam, trim: { start_mm: 2, end_mm: 3 } }
  const { job } = buildWeldJob({}, { ...plan, seams: [trimmed] })
  assert.deepEqual(job.seams[0].path_mm, [
    [2, 0, 0],
    [17, 0, 0],
  ])
})

test('duplicate identifiers cannot be saved', () => {
  const { errors } = validatePlan({ ...plan, seams: [seam, seam] })
  assert.equal(errors[0].path, 'seams[1].id')
})

test('an incomplete draft can be saved but cannot be exported', () => {
  const draft = { ...plan, seams: [{ ...seam, params: null }] }
  assert.deepEqual(validatePlan(draft).errors, [])
  assert.equal(buildWeldJob({}, draft).problems[0].seam, seam.id)
})
