import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import engineUrl from '../../lib/armvector.wasm?url'
import Clearance from '../../components/Clearance.jsx'
import { usePlayback } from '../../hooks/usePlayback.js'
import { SimulationPanel, Transport } from '../../components/Simulation.jsx'
import { buildTimeline } from '../../lib/simulation.js'
import ExportButton from '../../components/ExportButton.jsx'
import SeamEditor from '../../components/SeamEditor.jsx'
import SeamList from '../../components/SeamList.jsx'
import Segmented from '../../components/Segmented.jsx'
import { usePlan } from '../../hooks/usePlan.js'
import { useStl } from '../../hooks/useStl.js'
import { formatBytes, formatDate, formatMm } from '../../lib/format.js'
import { fetchPresets } from '../../lib/parts.js'
import {
  buildEdgeGraph,
  createEdgePicker,
  MAX_EDGE_TRIANGLES,
  nextSeamId,
  seamLength,
  snapPoint,
} from '../../lib/seams.js'
import { UNITS } from '../../lib/seamOrder.js'
import { describeGeometry } from '../../lib/stl.js'
import { loadViewer } from '../loaders.js'
import styles from './PartWorkspace.module.css'

// three.js downloads in parallel with the STL file instead of after it.
const Viewer = lazy(loadViewer)
const engine = await fetch(engineUrl).then((response) => response.arrayBuffer()).then((bytes) => WebAssembly.compile(bytes)).catch(() => null)

const VIEWS = [
  { id: 'fit', label: 'Fit', key: 'f' },
  { id: 'iso', label: 'Iso', key: '1' },
  { id: 'top', label: 'Top', key: '2' },
  { id: 'front', label: 'Front', key: '3' },
  { id: 'right', label: 'Right', key: '4' },
]
const VIEW_BY_KEY = Object.fromEntries(VIEWS.map((view) => [view.key, view.id]))

const MODES = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'edges', label: 'Edges' },
  { id: 'wire', label: 'Wire' },
]

const UP_AXES = [
  { id: 'z', label: 'Z up' },
  { id: 'y', label: 'Y up' },
]

const AXES = ['x', 'y', 'z']

const SAVE_LABELS = { saved: 'Saved', saving: 'Saving…', error: 'Not saved', conflict: 'Not saved' }

// Pick edge: click a highlighted joint. Draw path: click points by hand, for joints with no clean edge.
const TOOLS = [
  { id: 'pick', label: 'Pick edge', key: 'e' },
  { id: 'draw', label: 'Draw path', key: 'd' },
]
const TOOL_BY_KEY = Object.fromEntries(TOOLS.map((tool) => [tool.key, tool.id]))

// How far from the cursor (in screen pixels) an edge or corner can be picked or snapped to.
const PICK_PIXELS = 12

const SHORTCUTS = [
  ...VIEWS.map((view) => [view.key.toUpperCase(), view.id === 'fit' ? 'Fit part to view' : `${view.label} view`]),
  ['E', 'Pick edge: click a highlighted joint'],
  ['D', 'Draw path: click points, snaps to corners and edges'],
  ['Enter', 'Finish the drawn path (or double-click)'],
  ['Bksp', 'Remove the last drawn point'],
  ['↑ ↓', 'Select previous or next seam in the list'],
  ['Del', 'Delete the selected seam'],
  ['Esc', 'Cancel drawing · clear selection'],
  ['Drag', 'Orbit · right-drag to pan · scroll to zoom'],
]

const isSamePoint = (a, b) => a !== undefined && a.every((value, i) => value === b[i])

export default function PartWorkspace({ part }) {
  const stl = useStl(part.file_path)
  const {
    plan,
    result,
    settings,
    setSettings,
    saveState,
    saveError,
    warnings,
    constraintError,
    setConstraint,
    setUnits,
    setUpAxis,
    addSeams,
    removeSeam,
    updateSeam,
    applyParamsToAll,
    moveSeam,
    setAutoOrder,
    canUndo,
    canRedo,
    navigateHistory,
    optimizeDirections,
    optimizingDirections,
  } = usePlan(part, stl.geometry, engine)
  const info = useMemo(() => (stl.geometry ? describeGeometry(stl.geometry) : null), [stl.geometry])

  // Feature edges as a graph: what the viewer draws and what seams are traced along.
  const graph = useMemo(
    () => (info && info.triangles <= MAX_EDGE_TRIANGLES ? buildEdgeGraph(stl.geometry) : null),
    [stl.geometry, info],
  )

  const [mode, setMode] = useState('edges')
  const [speed, setSpeed] = useState('50')
  const [simulation, setSimulation] = useState(null)
  const player = usePlayback(simulation)
  function exitSimulation() {
    player.seek(0)
    setSimulation(null)
  }
  const [showRoute, setShowRoute] = useState(false)
  const routeCanvas = useRef(null)
  const routeVisible = showRoute && plan.seams.length > 0
  const [tool, setTool] = useState('pick')
  const [selectedId, setSelectedId] = useState(null)
  // Pick tool: a saved seam (with id) or a traced preview (without id).
  const [hover, setHover] = useState(null)
  // Draw tool: points placed so far, and the snapped point under the cursor.
  const [draft, setDraft] = useState([])
  const [cursor, setCursor] = useState(null)
  // Parameter presets from the API; the first one is what new seams start with.
  const [presets, setPresets] = useState([])

  useEffect(() => {
    fetchPresets().then(setPresets, () => {})
  }, [])

  // New seams start weld-ready with the default preset instead of empty parameters.
  const withDefaults = (seam) => (presets[0] ? { ...seam, params: { ...presets[0].params } } : seam)
  const selectedSeam = plan.seams.find((seam) => seam.id === selectedId) ?? null
  const deleteSeam = useCallback((id) => {
    removeSeam(id)
    setSelectedId((current) => current === id ? null : current)
  }, [removeSeam])

  // A counter makes repeated clicks on the same view re-fit the camera.
  const [command, setCommand] = useState({ view: 'iso', n: 0 })
  const setView = (view) => setCommand((current) => ({ view, n: current.n + 1 }))

  const pickEdge = useMemo(
    () => (graph ? createEdgePicker(graph, info.maxDim * 0.001) : null),
    [graph, info],
  )

  const locate = (sample) =>
    sample && pickEdge ? pickEdge(plan.seams, sample.point, sample.pixel * PICK_PIXELS) : null
  const snap = (sample) => snapPoint(graph, sample.point, sample.pixel * PICK_PIXELS)

  function handleHover(sample) {
    if (simulation) return
    if (tool === 'draw') return setCursor(sample ? snap(sample) : null)
    setHover(locate(sample))
  }

  function handlePick(sample) {
    if (simulation) return
    if (tool === 'draw') {
      const { point } = snap(sample)
      // A double-click lands two clicks on the same spot; keep only one point.
      return setDraft((points) => (isSamePoint(points.at(-1), point) ? points : [...points, point]))
    }

    const target = locate(sample)
    if (!target) return setSelectedId(null)
    if (target.id) return setSelectedId(target.id)

    const id = nextSeamId(plan.seams)
    addSeams([withDefaults({ id, ...target })])
    setHover(null)
    setSelectedId(id)
  }

  // Turns the drawn points into a seam (needs at least two points).
  function finishDraft() {
    if (simulation) return
    if (draft.length < 2) return
    const id = nextSeamId(plan.seams)
    addSeams([withDefaults({ id, points: draft, closed: false })])
    setDraft([])
    setSelectedId(id)
  }

  function switchTool(next) {
    setTool(next)
    setDraft([])
    setCursor(null)
    setHover(null)
  }

  function changeHistory(direction) {
    if (direction === 'undo' ? !canUndo : !canRedo) return
    navigateHistory(direction)
    setSelectedId(null)
    setHover(null)
    setCursor(null)
  }

  // The listener reads the latest plan and selection without reattaching.
  const onKeyDown = useEffectEvent((event) => {
    if (simulation) {
      if (event.key === 'Escape') exitSimulation()
      if (event.code === 'Space' && !(event.target instanceof Element && event.target.closest('button, input, select, a'))) {
        event.preventDefault()
        if (!event.repeat) player.toggle()
      }
      return
    }
    if (event.defaultPrevented || event.altKey) return
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase()
      if (key === 'z' || (key === 'y' && event.ctrlKey && !event.shiftKey)) {
        event.preventDefault()
        changeHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo')
      }
      return
    }
    const key = event.key

    if (draft.length > 0) {
      if (key === 'Enter') return finishDraft()
      if (key === 'Backspace') return setDraft((points) => points.slice(0, -1))
      if (key === 'Escape') return setDraft([])
    }
    if ((key === 'Delete' || key === 'Backspace') && selectedId) {
      return deleteSeam(selectedId)
    }
    if (key === 'Escape') return setSelectedId(null)

    const nextTool = TOOL_BY_KEY[key.toLowerCase()]
    if (nextTool) return switchTool(nextTool)
    const view = VIEW_BY_KEY[key.toLowerCase()]
    if (view) setCommand((current) => ({ view, n: current.n + 1 }))
  })

  useEffect(() => {
    const listener = (event) => onKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const scale = UNITS[plan.units]
  const moves = result?.moves ?? []
  const timeline = useMemo(() => buildTimeline(plan.seams, scale, result?.moves, Number(speed)), [plan.seams, scale, result, speed])
  const [showSimulationError, setShowSimulationError] = useState(false)
  function simulate() {
    if (timeline.error) return setShowSimulationError(true)
    setHover(null)
    setShowSimulationError(false)
    if (window.matchMedia('(max-width: 900px)').matches) window.scrollTo(0, 0)
    setSimulation(timeline)
    player.restart()
  }
  const looksTooSmall = info !== null && plan.units === 'mm' && info.maxDim < 10

  let status = info ? `${info.triangles.toLocaleString()} triangles · Grid ${formatMm(info.gridCell * scale)}` : ''
  const hoveredId = hover?.id && plan.seams.some((seam) => seam.id === hover.id) ? hover.id : null
  const preview = hover?.id ? null : hover
  if (hoveredId) status = `Click to select ${hoveredId}`
  if (preview) {
    const total = seamLength(preview) * scale
    status = `Click to add seam · ${formatMm(total)}${preview.closed ? ' · closed loop' : ''}`
  }
  if (tool === 'draw') {
    const length = seamLength({ points: cursor ? [...draft, cursor.point] : draft, closed: false }) * scale
    const snapped = cursor && cursor.kind !== 'surface' ? ` · on ${cursor.kind}` : ''
    status =
      draft.length === 0
        ? `Draw path · click the first point${snapped}`
        : `Point ${draft.length} · ${formatMm(length)}${snapped} · Enter to finish · Bksp undo · Esc cancel`
  }

  return (
    <div className={styles.workspace}>
      <section
        className={styles.viewport}
        data-playing={simulation ? 'true' : undefined}
        aria-label="3D viewport"
        data-picking={!simulation && (tool === 'draw' || hoveredId || preview) ? 'true' : undefined}
      >
        <div className={styles.stage}>
        {stl.status === 'ready' ? (
          <Suspense fallback={<p className={`label ${styles.overlay}`}>[ Preparing viewer ]</p>}>
            <Viewer
              geometry={stl.geometry}
              info={info}
              graph={graph}
              mode={mode}
              upAxis={plan.upAxis}
              command={command}
              seams={plan.seams}
              moves={moves}
              routeCanvas={routeVisible ? routeCanvas : null}
              scale={scale}
              frame={player.frame}
              selectedId={simulation ? player.frame.step.id : selectedId}
              preview={preview}
              drawing={!simulation && tool === 'draw' ? { points: draft, cursor } : null}
              onHover={handleHover}
              onPick={handlePick}
              onFinish={finishDraft}
              onMiss={() => !simulation && setSelectedId(null)}
            />
          </Suspense>
        ) : null}

        {stl.status === 'loading' ? (
          <div className={styles.overlay}>
            <p className="label">[ Loading part · {stl.progress}% ]</p>
            <div className={styles.progress}>
              <span style={{ width: `${stl.progress}%` }} />
            </div>
          </div>
        ) : null}

        {stl.status === 'error' ? (
          <div className={styles.overlay} role="alert">
            <p className={`label ${styles.errorTitle}`}>[ Could not open this part ]</p>
            <p className="body-copy">{stl.error}</p>
            <Link to="/parts" className="btn btn-outline btn-sm">
              Back to parts
            </Link>
          </div>
        ) : null}

        {info ? (
          <>
            {routeVisible && <canvas ref={routeCanvas} className={styles.routeCanvas} aria-hidden="true" />}
            <div className={styles.toolbar}>
              <div className={styles.toolGroup}>
                {!simulation && <Segmented label="Seam tool" options={TOOLS} value={tool} onChange={switchTool} />}
                {!simulation && (
                  <div className={styles.history} role="group" aria-label="Weld plan history">
                    <button type="button" aria-label="Undo" title="Undo (Ctrl / ⌘ Z)" disabled={!canUndo}
                      onClick={() => changeHistory('undo')}>↶</button>
                    <button type="button" aria-label="Redo" title="Redo (Ctrl Y or Ctrl / ⌘ Shift Z)" disabled={!canRedo}
                      onClick={() => changeHistory('redo')}>↷</button>
                  </div>
                )}
                <Segmented label="Camera view" options={VIEWS} onChange={setView} />
              </div>
              <div className={styles.toolGroup}>
                <Segmented label="Display mode" options={MODES} value={mode} onChange={setMode} />
                <div className={styles.routeActions}>
                  <button
                    type="button"
                    className={`label ${styles.routeButton}`}
                    aria-pressed={showRoute}
                    title={simulation ? 'Toggle route overlay' : 'Weld route · circle starts, square ends, teal direct travel, amber detour, red unavailable'}
                    onClick={() => setShowRoute((visible) => !visible)}
                  >
                    <svg width="28" height="14" viewBox="0 0 28 14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <circle cx="4" cy="10" r="2.5" />
                      <path d="M7 10h5l4-6h5M13 3l3 1 1 3" />
                      <rect x="22" y="1.5" width="5" height="5" />
                    </svg>
                    Route
                  </button>
                  {routeVisible && !simulation && (
                    <button type="button" className={`label ${styles.simulate}`} disabled={!result} onClick={simulate}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 1l11 7-11 7z"/></svg>
                      Simulate
                    </button>
                  )}
                </div>
                {routeVisible && showSimulationError && timeline.error && (
                  <p role="alert" className="callout">{timeline.error}</p>
                )}
              </div>
            </div>
            {!simulation && <>
            <p className={`label ${styles.status}`}>{status}</p>
            <ul className={`label ${styles.legend}`} aria-label="Axis colours">
              {AXES.map((axis) => (
                <li key={axis} data-axis={axis}>
                  {axis}
                </li>
              ))}
            </ul>
            </>}
          </>
        ) : null}
        </div>
        {simulation && <Transport player={player}/>}
      </section>

      <aside key={simulation ? 'preview' : 'edit'} className={styles.inspector}>
        {simulation ? <SimulationPanel name={part.name} player={player} exit={exitSimulation} speed={speed}/> : <>
        <div className={styles.block}>
          <Link to="/parts" className={`label ${styles.back}`}>
            ← All parts
          </Link>
          <div className={styles.fileInfo}>
            <h1 className={styles.name}>{part.name}</h1>
            <div className={styles.metadata}>
              <span>{formatBytes(part.size_bytes)}</span>
              <time dateTime={part.created_at} title="Uploaded">{formatDate(part.created_at)}</time>
            </div>
          </div>
          <ExportButton part={part} saved={saveState === 'saved'} />
        </div>

        <div className={`${styles.block} ${styles.sequence}`}>
          <div className={styles.blockHead}>
            <h2 className="label marked">
              Seams <span className={styles.count}>{plan.seams.length}</span>
            </h2>
            <span className={styles.save} role="status" data-state={saveState} title={saveError ?? undefined}>
              {SAVE_LABELS[saveState]}
            </span>
          </div>
          {saveError ? (
            <div className="callout" role="alert">
              <p>{saveError}</p>
              {saveState === 'conflict' ? (
                <button type="button" className={`btn btn-outline btn-sm ${styles.reload}`} onClick={() => window.location.reload()}>
                  Reload latest
                </button>
              ) : null}
            </div>
          ) : null}
          {info && !graph ? (
            <p className="callout">This mesh is too dense for edge picking (over {MAX_EDGE_TRIANGLES.toLocaleString()} triangles).</p>
          ) : null}
          <SeamList
            speed={speed}
            setSpeed={setSpeed}
            seams={plan.seams}
            selectedId={selectedId}
            scale={scale}
            warnings={warnings}
            onSelect={setSelectedId}
            autoOrder={plan.autoOrder}
            onAutoOrder={setAutoOrder}
            onOptimizeDirections={optimizeDirections}
            optimizingDirections={optimizingDirections}
            result={result}
            constraints={plan.constraints}
            onConstraint={setConstraint}
            constraintError={constraintError}
            onMove={moveSeam}
            onRemove={deleteSeam}
          />
        </div>

        {info && <Clearance settings={settings} onChange={setSettings} moves={moves} ready={!result?.error} pending={!result} failed={result?.failed} />}

        {selectedSeam ? (
          <div className={styles.block}>
            <SeamEditor
              seam={selectedSeam}
              directionLocked={plan.constraints.locked.includes(selectedSeam.id)}
              seamCount={plan.seams.length}
              scale={scale}
              presets={presets}
              warnings={warnings.filter((w) => w.seam === selectedSeam.id).map((w) => w.message)}
              onChange={(changes) => updateSeam(selectedSeam.id, changes)}
              onApplyToAll={applyParamsToAll}
            />
          </div>
        ) : null}

        <div className={styles.block}>
          <h2 className="label marked">Geometry</h2>
          {info ? (
            <>
              <dl className={styles.facts}>
                <div className={styles.factRow}>
                  <dt className="label">Triangles</dt>
                  <dd>{info.triangles.toLocaleString()}</dd>
                </div>
                {AXES.map((axis, i) => (
                  <div key={axis} className={styles.factRow}>
                    <dt className="label" data-axis={axis}>
                      {axis}
                    </dt>
                    <dd>{formatMm(info.size[i] * scale)}</dd>
                  </div>
                ))}
              </dl>

              <label className={styles.field}>
                <span className="label">File units</span>
                <select value={plan.units} onChange={(event) => setUnits(event.target.value)}>
                  <option value="mm">Millimetres</option>
                  <option value="cm">Centimetres</option>
                  <option value="m">Metres</option>
                  <option value="in">Inches</option>
                </select>
              </label>
              {looksTooSmall ? (
                <p className="callout">
                  Under 10 mm across. If this file was exported in metres or inches, change the units.
                </p>
              ) : null}

              <div className={styles.field}>
                <span className="label">Up axis</span>
                <Segmented label="Up axis" options={UP_AXES} value={plan.upAxis} onChange={setUpAxis} />
              </div>
            </>
          ) : (
            <p className={`label ${styles.muted}`}>{stl.status === 'error' ? 'Unavailable' : 'Measuring…'}</p>
          )}
        </div>

        <div className={`${styles.block} ${styles.shortcuts}`}>
          <h2 className="label marked">Shortcuts</h2>
          <dl className={styles.facts}>
            {SHORTCUTS.map(([key, action]) => (
              <div key={key} className={styles.factRow}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </div>
        </>}
      </aside>
    </div>
  )
}
