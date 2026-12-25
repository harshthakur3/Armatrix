import styles from '../pages/Part/PartWorkspace.module.css'

const reasons = {
  intersection: 'Crosses the STL',
  clearance: 'Insufficient clearance',
  trim: 'Check seam trims',
}

export default function Clearance({ settings, onChange, moves, ready, pending, failed }) {
  const required = Number(settings.radius) + Number(settings.margin)
  const warnings = moves.filter((move) => move.reason)
  return (
    <section className={styles.block} aria-label="Torch clearance">
      <h2 className="label marked">Torch clearance</h2>
      <label className={styles.field}>
        <span className="label">Robot side (STL axis)</span>
        <select value={settings.side} onChange={(event) => onChange({ ...settings, side: event.target.value })}>
          <option value="">Unrestricted</option>
          {['+x', '-x', '+y', '-y', '+z', '-z'].map((side) => (
            <option key={side} value={side}>
              {side.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      {settings.side && (
        <p className={styles.muted}>
          Stay on the {settings.side.toUpperCase()} side of the farther endpoint. Horizontal approaches also stay at or
          above the lower endpoint.
        </p>
      )}
      {Object.entries({ radius: 'Torch radius', margin: 'Safety margin' }).map(([key, label]) => (
        <label className={styles.field} key={key}>
          <span className="label">{label} (mm)</span>
          <input
            type="number"
            min="0"
            step="any"
            value={settings[key]}
            onChange={(event) => onChange({ ...settings, [key]: event.target.value })}
          />
        </label>
      ))}
      <div aria-live="polite" className={styles.clearance}>
        {failed && <p className="callout">No complete route found. Kept the current order and directions.</p>}
        {pending ? (
          <p>Checking travel…</p>
        ) : !ready ? (
          <p className="callout">Travel unchecked. Check the engine and enter non-negative values.</p>
        ) : (
          <>
            <p>
              {required === 0 ? 'Intersection checks only' : `${Number(required.toPrecision(8))} mm required`} · STL
              only
            </p>
            {warnings.length === 0 && moves.length > 0 && <p>No blocked moves detected.</p>}
            {warnings.map(({ fromId, toId, reason, length }) => (
              <p className="callout" key={fromId}>
                {fromId} → {toId} · {reasons[reason]} ·{' '}
                {Number.isFinite(length) ? `Detour ${length.toFixed(2)} mm` : 'Travel unavailable'}
              </p>
            ))}
          </>
        )}
      </div>
      <p className={styles.muted}>
        Settings reset on exit. Travel is excluded from weld export. Validate robot motion separately.
      </p>
    </section>
  )
}
