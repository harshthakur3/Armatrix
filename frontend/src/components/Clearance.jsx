import styles from '../pages/Part/PartWorkspace.module.css'

const reasons = {
  intersection: 'Crosses the STL',
  clearance: 'Insufficient clearance',
  trim: 'Check seam trims',
}

export default function Clearance({ settings, onChange, moves, ready }) {
  const required = Number(settings.radius) + Number(settings.margin)
  const warnings = moves.filter((move) => move.reason)
  return (
    <section className={styles.block} aria-label="Torch clearance">
      <h2 className="label marked">Torch clearance</h2>
      {Object.entries({ radius: 'Torch radius', margin: 'Safety margin' }).map(([key, label]) => (
        <label className={styles.field} key={key}>
          <span className="label">{label} (mm)</span>
          <input type="number" min="0" step="any" value={settings[key]}
            onChange={(event) => onChange({ ...settings, [key]: event.target.value })} />
        </label>
      ))}
      <div aria-live="polite" className={styles.clearance}>
        {!ready ? <p className="callout">Travel unchecked. Check the engine and enter non-negative values.</p> : (
          <>
            <p>{Number(required.toFixed(6))} mm required · STL only</p>
            {warnings.length === 0 && moves.length > 0 && <p>No blocked moves detected.</p>}
            {warnings.map(({ fromId, toId, reason, length }) => (
              <p className="callout" key={fromId}>{fromId} → {toId} · {reasons[reason]} · {Number.isFinite(length)
                ? `Detour ${length.toFixed(2)} mm`
                : 'Travel unavailable'}</p>
            ))}
          </>
        )}
      </div>
      <p className={styles.muted}>Session settings. Robot motion requires separate validation.</p>
    </section>
  )
}
