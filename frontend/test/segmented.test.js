import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('Segmented exposes the selected option and distinguishes plain actions', async (t) => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } })
  t.after(() => vite.close())
  const { default: Segmented } = await vite.ssrLoadModule('/src/components/Segmented.jsx')
  const options = [
    { id: 'mm', label: 'Millimetres' },
    { id: 'cm', label: 'Centimetres' },
  ]
  const render = (value) => renderToStaticMarkup(createElement(Segmented, { label: 'Units', options, value }))
  const selected = render('cm')
  assert.match(selected, /aria-pressed="true"[^>]*>Centimetres/)
  assert.match(selected, /aria-pressed="false"[^>]*>Millimetres/)
  assert.doesNotMatch(render(undefined), /aria-pressed/)
})
