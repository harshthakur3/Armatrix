import { useEffect, useState } from 'react'
import { sampleTimeline } from '../lib/simulation.js'

export function usePlayback(timeline) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const duration = timeline?.duration ?? 0
  const done = time >= duration
  useEffect(() => {
    if (!playing || done) return
    let previous = performance.now()
    function pauseWhenHidden() {
      if (document.hidden) setPlaying(false)
    }
    document.addEventListener('visibilitychange', pauseWhenHidden)
    let handle
    function advance(now) {
      const delta = (Math.max(0, now - previous) * rate) / 1000
      previous = now
      setTime((t) => Math.min(duration, t + delta))
      handle = requestAnimationFrame(advance)
    }
    handle = requestAnimationFrame(advance)
    return () => {
      cancelAnimationFrame(handle)
      document.removeEventListener('visibilitychange', pauseWhenHidden)
    }
  }, [playing, rate, duration, done])

  function seek(seconds) {
    setPlaying(false)
    setTime(seconds)
  }
  function restart() {
    setTime(0)
    setPlaying(true)
  }
  function toggle() {
    if (done) restart()
    else setPlaying((value) => !value)
  }
  return {
    time,
    playing: playing && !done,
    rate,
    setRate,
    seek,
    restart,
    toggle,
    timeline,
    frame: duration ? sampleTimeline(timeline, time) : null,
  }
}
