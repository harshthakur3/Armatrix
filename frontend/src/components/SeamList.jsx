import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { formatMm, formatMmValue } from '../lib/format.js'
import { EXACT_LIMIT, travelSeconds } from '../lib/seamOrder.js'
import { seamStats } from '../lib/weld.js'
import Segmented from './Segmented.jsx'
import styles from './SeamList.module.css'

const MODES = [
  { id: true, label: 'Auto' },
  { id: false, label: 'Manual' },
]

function ActionIcon({ path }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

const secondsFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function formatTime(seconds) {
  return seconds > 0 && seconds < 0.01 ? '<0.01 s' : `${secondsFormat.format(seconds)} s`
}

function TravelComparison({ comparison, speed, onSpeedChange }) {
  const { beforeMm, afterMm, savedPercent, reversals } = comparison
  const beforeSeconds = travelSeconds(beforeMm, Number(speed))
  const afterSeconds = travelSeconds(afterMm, Number(speed))
  const unavailable = beforeSeconds === null || afterSeconds === null
  const invalid = speed !== '' && unavailable
  return (
    <section className={styles.comparison} aria-label="Optimization result">
      <div aria-live="polite" aria-atomic="true">
        <div className={styles.summary}>
          <strong>{savedPercent.toFixed(1)}% saved</strong>
          <span>{reversals} {reversals === 1 ? 'reversal' : 'reversals'}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Travel</th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Distance</th>
              <td>{formatMm(beforeMm)}</td>
              <td>{formatMm(afterMm)}</td>
            </tr>
            <tr>
              <th scope="row">Est. time</th>
              {unavailable ? (
                <td colSpan={2}>Unavailable</td>
              ) : (
                <>
                  <td>{formatTime(beforeSeconds)}</td>
                  <td>{formatTime(afterSeconds)}</td>
                </>
              )}
            </tr>
          </tbody>
        </table>
      </div>
      <label className={styles.speed}>
        Non-welding speed
        <input
          type="number"
          step="any"
          min="0"
          placeholder="Set"
          value={speed}
          aria-invalid={invalid}
          onChange={(event) => onSpeedChange(event.target.value)}
        />
        mm/s
      </label>
      {invalid && <span role="alert">Enter a speed greater than zero.</span>}
    </section>
  )
}

// The plan's seams in weld order. `scale` converts file units to millimetres.
function SeamList({
  seams, selectedId, scale, warnings, onSelect, onMove, onRemove,
  autoOrder, onAutoOrder, onOptimizeDirections, result,
}) {
  const list = useRef(null)
  const [speed, setSpeed] = useState('')
  const selectedIndex = seams.findIndex((seam) => seam.id === selectedId)

  // Follow selections from the 3D view and reordering within this list only.
  useEffect(() => {
    const row = list.current?.children[selectedIndex]
    if (!row) return
    const bounds = list.current.getBoundingClientRect()
    const { top, bottom } = row.getBoundingClientRect()
    if (top < bounds.top) list.current.scrollTop += top - bounds.top
    else if (bottom > bounds.bottom) list.current.scrollTop += bottom - bounds.bottom
  }, [selectedIndex, selectedId])

  function navigate(event, index) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const targets = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: seams.length - 1 }
    const next = targets[event.key]
    if (!Number.isInteger(next)) return
    event.preventDefault()
    if (!seams[next]) return
    list.current.children[next].querySelector('button').focus({ preventScroll: true })
    onSelect(seams[next].id)
  }

  const comparison = result?.comparison
  const travel = result?.total
  const { lengths, total } = useMemo(() => {
    const lengths = seams.map((seam) => seamStats(seam, scale).weldLength)
    return {
      lengths,
      total: lengths.reduce((sum, length) => sum + length, 0),
    }
  }, [seams, scale])

  if (seams.length === 0) {
    return <p className={styles.empty}>Hover an edge on the model, then click to add it as a seam.</p>
  }

  const withWarnings = new Set(warnings.map((warning) => warning.seam))

  return (
    <>
      <div className={styles.controls}>
        <div className={styles.orderBar}>
          <span>Weld order</span>
          <Segmented className={styles.mode} label="Weld order" options={MODES} value={autoOrder} onChange={onAutoOrder} />
        </div>
        {autoOrder && (
          <button
            type="button"
            className={`btn btn-outline btn-sm ${styles.optimize}`}
            disabled={travel == null || seams.length < 2 || seams.every((seam) => seam.closed)}
            title="Optimize weld directions and order once. You can still reverse individual seams."
            onClick={onOptimizeDirections}
          >
            <ActionIcon path="M2 5h12l-3-3M14 11H2l3 3" />
            Optimize directions
          </button>
        )}
        {result?.moves.some((move) => move.reason === 'trim') && (
          <p className="callout">Check seam trims to calculate travel.</p>
        )}
        <dl className={styles.metrics} aria-live="polite">
            <div>
              <dt className="label">Weld length</dt>
              <dd>{formatMmValue(total)} <span>mm</span></dd>
            </div>
            <div title="Verified travel between welds on the loaded STL, excluding home travel">
              <dt className="label">Travel</dt>
              <dd>{!result ? 'Checking…' : Number.isFinite(travel) ? <>{formatMmValue(travel)} <span>mm</span></> : 'Unavailable'}</dd>
            </div>
        </dl>
        {comparison && <TravelComparison comparison={comparison} speed={speed} onSpeedChange={setSpeed} />}
        {autoOrder && seams.length > EXACT_LIMIT && <span className={styles.note}>Approximate order</span>}
      </div>
      <ol ref={list} className={styles.list} aria-label="Weld sequence">
        {seams.map((seam, index) => (
          <li key={seam.id} className={styles.item} aria-current={seam.id === selectedId ? 'true' : undefined}>
            <button
              type="button"
              className={styles.select}
              aria-pressed={seam.id === selectedId}
              onClick={() => onSelect(seam.id)}
              onKeyDown={(event) => navigate(event, index)}
            >
              <span className={`label ${styles.order}`}>{String(index + 1).padStart(2, '0')}</span>
              <span className={styles.id}>{seam.id}</span>
              {withWarnings.has(seam.id) ? (
                <span className={styles.warn} title="Has warnings: select it to see them">
                  !
                </span>
              ) : null}
              <span className={styles.meta}>
                {formatMm(lengths[index])}
                {seam.closed ? ' · loop' : ''}
              </span>
            </button>
            <div className={styles.actions}>
              {!autoOrder && (
                <>
                  <button
                    type="button"
                    title="Move up"
                    aria-label={`Weld ${seam.id} earlier`}
                    disabled={index === 0}
                    onClick={() => onMove(seam.id, -1)}
                  >
                    <ActionIcon path="m4 10 4-4 4 4" />
                  </button>
                  <button
                    type="button"
                    title="Move down"
                    aria-label={`Weld ${seam.id} later`}
                    disabled={index === seams.length - 1}
                    onClick={() => onMove(seam.id, 1)}
                  >
                    <ActionIcon path="m4 6 4 4 4-4" />
                  </button>
                </>
              )}
              <button type="button" title="Delete seam" aria-label={`Delete ${seam.id}`} onClick={() => onRemove(seam.id)}>
                <ActionIcon path="m4 4 8 8m0-8-8 8" />
              </button>
            </div>
          </li>
        ))}
      </ol>
    </>
  )
}

export default memo(SeamList)
