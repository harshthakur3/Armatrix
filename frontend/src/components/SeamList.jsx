import { canMove, pinFor } from '../lib/constraints.js'
import { memo, useEffect, useMemo, useRef } from 'react'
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

function TravelSpeed({ speed, onSpeedChange }) {
  const invalid = speed !== '' && travelSeconds(0, Number(speed)) === null
  return (
    <>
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
    </>
  )
}

function TravelComparison({ comparison, speed, onSpeedChange }) {
  const { beforeMm, afterMm, savedPercent, reversals } = comparison
  const beforeSeconds = travelSeconds(beforeMm, Number(speed))
  const afterSeconds = travelSeconds(afterMm, Number(speed))
  const unavailable = beforeSeconds === null || afterSeconds === null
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
      <TravelSpeed speed={speed} onSpeedChange={onSpeedChange} />
    </section>
  )
}

function directionFeedback(result, canReverse, count) {
  if (count < 2) return 'Add a second seam to compare travel.'
  if (!canReverse) return 'Only unlocked, open seams can be reversed.'
  if (result?.mode !== 'directions') return null
  if (result.error) return 'Could not check directions. Check the clearance settings.'
  if (result.failed) return 'No verified route found. Directions unchanged.'
  if (!result.order) return 'No shorter route found. Directions unchanged.'

  const reversed = result.order.filter(item => item.reversed).map(item => item.id)
  const change = reversed.length ? `Reversed ${reversed.join(', ')}` : 'Updated order'
  const comparison = result.comparison
  if (!comparison) return `${change}. Found a verified route.`
  return `${change}. Saved ${formatMm(comparison.beforeMm - comparison.afterMm)} of travel.`
}

// The plan's seams in weld order. `scale` converts file units to millimetres.
function SeamList({
  seams, selectedId, scale, warnings, onSelect, onMove, onRemove,
  autoOrder, onAutoOrder, onOptimizeDirections, optimizingDirections, result, speed, setSpeed,
  constraints, onConstraint, constraintError,
}) {
  const list = useRef(null)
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

  const lockedIds = new Set(constraints.locked)
  const canReverse = seams.some(seam => !seam.closed && !lockedIds.has(seam.id))
  const invalidTrim = result?.moves.some(move => move.reason === 'trim')
  const feedback = directionFeedback(result, canReverse, seams.length)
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
            disabled={travel == null || invalidTrim || seams.length < 2 || !canReverse}
            aria-busy={optimizingDirections}
            title={canReverse ? 'Optimize order and unlocked directions once' : 'No unlocked open seams'}
            onClick={onOptimizeDirections}
          >
            <ActionIcon path="M2 5h12l-3-3M14 11H2l3 3" />
            {optimizingDirections ? 'Checking directions…' : 'Optimize directions'}
          </button>
        )}
        {autoOrder && feedback && !invalidTrim && (
          <span className={styles.feedback} role="status">{feedback}</span>
        )}
        {invalidTrim && (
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
        {autoOrder && seams.length > EXACT_LIMIT && <span className={styles.note}>Approximate order</span>}
      </div>
      {constraintError && <p role="alert" className={styles.conflict}>{constraintError}</p>}
      <ol ref={list} className={styles.list} aria-label="Weld sequence">
        {seams.map((seam, index) => {
          const pin = pinFor(constraints, seam.id)
          const locked = lockedIds.has(seam.id)
          const lockLabel = locked ? 'Unlock direction' : 'Lock direction'
          return (
            <li key={seam.id} className={styles.item} aria-current={seam.id === selectedId ? 'true' : undefined}>
              <button
                type="button"
                className={styles.select}
                aria-pressed={seam.id === selectedId}
                onClick={() => onSelect(seam.id)}
                onKeyDown={(event) => navigate(event, index)}
              >
                <span className={`label ${styles.order}`}>{String(index + 1).padStart(2, '0')}</span>
                <span className={styles.id}>
                  {seam.id}
                  {withWarnings.has(seam.id) && (
                    <span className={styles.warn} title="Has warnings: select it to see them">!</span>
                  )}
                </span>
                <span className={styles.meta}>
                  {formatMm(lengths[index])}
                  {seam.closed ? ' · loop' : ''}
                </span>
              </button>
              <div className={styles.actions}>
                <button
                  type="button"
                  title={lockLabel}
                  aria-label={`${lockLabel} for ${seam.id}`}
                  aria-pressed={locked}
                  onClick={() => onConstraint(seam.id, 'locked')}
                >
                  <ActionIcon path={locked
                    ? 'M5 7V5a3 3 0 0 1 6 0v2M3 7h10v7H3zM8 10v1'
                    : 'M5 7V4a3 3 0 0 1 6 0M3 7h10v7H3z'} />
                </button>
                <div className={styles.pin} data-active={Boolean(pin)}>
                  <select
                    aria-label={`Pin ${seam.id}`}
                    title={pin ? `Pinned ${pin}` : 'Pin first or last'}
                    value={pin}
                    onChange={event => onConstraint(seam.id, event.target.value)}
                  >
                    <option value="">{pin ? 'Unpin' : 'Pin'}</option>
                    <option value="first">First</option>
                    <option value="last">Last</option>
                  </select>
                  <ActionIcon path="m4 6 4 4 4-4" />
                </div>
                {!autoOrder && (
                  <div className={styles.moves}>
                    <button
                      type="button"
                      title="Move up"
                      aria-label={`Weld ${seam.id} earlier`}
                      disabled={!canMove(seams, constraints, index, -1)}
                      onClick={() => onMove(seam.id, -1)}
                    >
                      <ActionIcon path="m4 10 4-4 4 4" />
                    </button>
                    <button
                      type="button"
                      title="Move down"
                      aria-label={`Weld ${seam.id} later`}
                      disabled={!canMove(seams, constraints, index, 1)}
                      onClick={() => onMove(seam.id, 1)}
                    >
                      <ActionIcon path="m4 6 4 4 4-4" />
                    </button>
                  </div>
                )}
                <button type="button" title="Delete seam" aria-label={`Delete ${seam.id}`} onClick={() => onRemove(seam.id)}>
                  <ActionIcon path="m4 4 8 8m0-8-8 8" />
                </button>
              </div>
            </li>
          )
        })}
      </ol>
      {comparison ? (
        <TravelComparison comparison={comparison} speed={speed} onSpeedChange={setSpeed} />
      ) : seams.length > 1 && (
        <TravelSpeed speed={speed} onSpeedChange={setSpeed} />
      )}
    </>
  )
}

export default memo(SeamList)
