const test = require('node:test')
const assert = require('node:assert/strict')
const request = require('supertest')

process.env.SUPABASE_URL = 'https://example.supabase.co'
process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test'
process.env.FRONTEND_ORIGIN = 'http://localhost:3000'
const app = require('../src')
const endpoint = '/api/parts/sample/plan'

test('protected routes require a token', async () => {
  await request(app).put(endpoint).send({}).expect(401)
  await request(app).delete('/api/parts/sample').expect(401)
  await request(app).get('/api/parts/sample/weld-job').expect(401)
})

test('a rejected Supabase session cannot save a plan', async (t) => {
  const auth = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: 'Invalid token' }, { status: 401 }),
  )
  const { body } = await request(app).put(endpoint).set('Authorization', 'Bearer expired').send({}).expect(401)
  assert.equal(auth.mock.callCount(), 1)
  assert.equal(body.error.code, 'unauthorized')
})

test('invalid plan is rejected before writing to the database', async (t) => {
  const auth = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'owner' }))
  const { body } = await request(app).put(endpoint).set('Authorization', 'Bearer sample').send({}).expect(400)
  assert.equal(auth.mock.callCount(), 1)
  assert.equal(body.error.code, 'invalid_plan')
})

test('malformed JSON returns a structured client error', async () => {
  const { body } = await request(app).post('/api/plans/validate').type('json').send('{').expect(400)
  assert.equal(body.error.code, 'invalid_json')
})

test('validation reports invalid geometry and units', async () => {
  const { body } = await request(app)
    .post('/api/plans/validate')
    .send({ units: 'unknown', upAxis: 'z', seams: [{ id: 'S1', points: [] }] })
    .expect(200)
  assert.deepEqual(
    body.errors.map((error) => error.path),
    ['units', 'seams[0].points'],
  )
})
