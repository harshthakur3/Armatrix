import { useEffect, useRef } from 'react'
import styles from './Simulation.module.css'

function clock(seconds) {
  const ticks = Math.round(seconds * 10)
  return Math.floor(ticks / 600) + ':' + String(Math.floor(ticks / 10) % 60).padStart(2, '0') + '.' + (ticks % 10)
}

export function Transport({ player }) {
  const { time, playing, rate, setRate, seek, restart, toggle, timeline, frame } = player
  const { duration, steps } = timeline
  const progress = (time / duration) * 100
  return (
    <section className={styles.dock} aria-label="Playback controls">
      <div className={styles.readout}>
        <strong data-kind={frame.step.kind}>
          {!frame.done && (
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path
                d={
                  frame.step.kind === 'weld'
                    ? 'M8 0v5m0 6v5M0 8h5m6 0h5M2 2l4 4m4 4 4 4M2 14l4-4m4-4 4-4'
                    : 'M1 8h13m-6-6 6 6-6 6'
                }
              />
            </svg>
          )}
          {frame.done ? 'Complete' : (frame.step.kind === 'travel' ? 'Travel · ' : 'Welding · ') + frame.step.id}
        </strong>
        <span>
          {Math.floor(progress + 1e-8)}% · {clock((duration - time) / rate)} remaining
        </span>
      </div>
      <div className={styles.track}>
        {steps.map((step, i) => (
          <span key={i} data-kind={step.kind} style={{ flex: step.end - step.start }} />
        ))}
        <div className={styles.shade} style={{ left: progress + '%' }} />
        <input
          type="range"
          min="0"
          max="10000"
          step="1"
          value={Math.round(progress * 100)}
          aria-label="Simulation position"
          aria-valuetext={clock(time)}
          onChange={(e) => seek((Number(e.target.value) / 10000) * duration)}
        />
      </div>
      <div className={styles.buttons}>
        <button onClick={toggle} className={styles.play} aria-label={playing ? 'Pause' : 'Play'}>
          <svg viewBox="0 0 20 20" width="18" fill="currentColor" aria-hidden="true">
            <path d={playing ? 'M4 3h4v14H4zM12 3h4v14h-4z' : 'M5 2l13 8-13 8z'} />
          </svg>
        </button>
        <button onClick={restart} aria-label="Restart" title="Restart">
          <svg width="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3 3v5h5M3 8a7 7 0 1 1 .5 5" />
          </svg>
        </button>
        <span title="Planned time">
          {clock(time)} / {clock(duration)}
        </span>
        <select aria-label="Playback speed" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
          {[0.25, 0.5, 1, 2, 4, 8, 16].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
    </section>
  )
}

export function SimulationPanel({ name, player, exit, speed }) {
  const { timeline, frame, seek } = player
  const active = useRef(null)
  useEffect(() => {
    const row = active.current
    if (!row) return
    const list = row.parentElement
    const bounds = row.getBoundingClientRect()
    const area = list.getBoundingClientRect()
    if (bounds.top < area.top) list.scrollTop += bounds.top - area.top
    else if (bounds.bottom > area.bottom) list.scrollTop += bounds.bottom - area.bottom
  }, [frame.step])
  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className="label marked">Geometric preview</span>
        <h2>{name}</h2>
        <button className="btn btn-outline btn-sm" onClick={exit}>
          Exit simulation
        </button>
      </div>
      <div className={styles.stats}>
        <div>
          <span className="label">Welding</span>
          <strong>{clock(timeline.welding)}</strong>
        </div>
        <div>
          <span className="label">Travel</span>
          <strong>{clock(timeline.duration - timeline.welding)}</strong>
        </div>
      </div>
      <div className={styles.summary}>Non-welding speed · {speed} mm/s</div>
      <h3 className="label">Sequence</h3>
      <div className={styles.steps}>
        {timeline.steps.map((step, i) => (
          <button
            key={i}
            ref={frame.step === step ? active : null}
            aria-current={frame.step === step ? 'step' : undefined}
            data-kind={step.kind}
            onClick={() => seek(step.start)}
          >
            <div>
              <strong>
                {step.kind === 'weld' ? 'Weld ' : 'Travel '}
                {step.id}
              </strong>
              <small>
                {Number(step.length.toFixed(2))} mm · {step.speed} mm/s
              </small>
            </div>
            <span>{clock(step.end - step.start)}</span>
          </button>
        ))}
      </div>
      <p>
        Read-only playback. If the nozzle cannot fit, only the tip is shown. Verify robot reach and orientation
        separately.
      </p>
    </div>
  )
}
