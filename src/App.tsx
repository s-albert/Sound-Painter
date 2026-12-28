import { useEffect, useRef, useState } from 'react'
import { AudioEngine, type SourceStatus } from './audio'
import { advanceAutomaticProgress, automaticColor, automaticPositions, automaticSize, automaticStrokeLength, jumpPhase, smoothAutomaticMotion, updateJumpState, type AutomaticMotion, type JumpState } from './automatic'
import { clamp, createDefaultProject, mapProperty, validateProject, type Feature, type Point, type Project, type Stroke } from './model'
import { loadProject, saveProject } from './persistence'
import './App.css'

const featureLabels: Record<Feature, string> = {
  rms: 'RMS',
  centroid: 'Spectral centroid',
  flatness: 'Flatness',
  zcr: 'Zero crossings',
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const audioRef = useRef(new AudioEngine())
  const fileUrlRef = useRef<string | undefined>(undefined)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const projectInputRef = useRef<HTMLInputElement>(null)
  const sourcePanelButtonRef = useRef<HTMLButtonElement>(null)
  const editPanelButtonRef = useRef<HTMLButtonElement>(null)
  const automaticStrokeRef = useRef<Stroke | null>(null)
  const autoProgressRef = useRef<number | null>(null)
  const autoTimeRef = useRef<number | null>(null)
  const autoPhaseRef = useRef<number | null>(null)
  const autoMotionRef = useRef<AutomaticMotion | null>(null)
  const jumpStateRef = useRef<JumpState>({ armed: true, lastJump: -Infinity })
  const autoLengthRef = useRef(0)
  const microphoneTimeRef = useRef(0)
  const lastFrameRef = useRef(performance.now())
  const meterTimeRef = useRef(0)

  const [project, setProject] = useState<Project>(createDefaultProject)
  const projectRef = useRef(project)
  const [history, setHistory] = useState<Project[]>([])
  const [future, setFuture] = useState<Project[]>([])
  const [source, setSource] = useState<'mic' | 'file'>('mic')
  const [status, setStatus] = useState<SourceStatus>('stopped')
  const [statusMessage, setStatusMessage] = useState('')
  const [features, setFeatures] = useState<Record<Feature, number>>({ rms: 0, centroid: 0, flatness: 0, zcr: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [fileName, setFileName] = useState('')
  const [filePosition, setFilePosition] = useState(0)
  const [fileDuration, setFileDuration] = useState(0)
  const [notice, setNotice] = useState('')
  const [mobilePanel, setMobilePanel] = useState<'source' | 'edit' | null>(null)

  useEffect(() => { projectRef.current = project }, [project])

  useEffect(() => {
    void loadProject().then(saved => {
      if (saved && validateProject(saved)) setProject(saved)
    })
  }, [])

  useEffect(() => {
    setSaveState('saving')
    const timer = window.setTimeout(() => {
      void saveProject(project).then(() => setSaveState('saved')).catch(() => setSaveState('error'))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [project])

  useEffect(() => () => {
    void audioRef.current.close()
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current)
  }, [])

  function commit(next: Project) {
    setHistory(items => [...items.slice(-49), projectRef.current])
    setFuture([])
    projectRef.current = next
    setProject(next)
  }

  function undo() {
    if (!history.length) return
    const previous = history[history.length - 1]
    setFuture(items => [projectRef.current, ...items])
    setHistory(items => items.slice(0, -1))
    projectRef.current = previous
    setProject(previous)
  }

  function redo() {
    if (!future.length) return
    const next = future[0]
    setHistory(items => [...items, projectRef.current])
    setFuture(items => items.slice(1))
    projectRef.current = next
    setProject(next)
  }

  function makePoint(x: number, y: number, progress: number): Point {
    const p = projectRef.current
    const mapped = mapProperty(audioRef.current.features, 'size', p.mappings, p.blend)
    const opacity = clamp(mapProperty(audioRef.current.features, 'opacity', p.mappings, p.blend), 0.05, 1)
    const mappedHue = clamp(mapProperty(audioRef.current.features, 'hue', p.mappings, p.blend), 0, 360)
    const color = automaticColor(audioRef.current.features, audioRef.current.chroma, audioRef.current.mfcc, mappedHue)
    const size = automaticSize(p.width, p.height, progress, mapped)
    return { x, y, pressure: 1, size, opacity, ...color, seed: p.seed + p.strokes.length * 7919 }
  }

  function finishAutomaticStroke() {
    const stroke = automaticStrokeRef.current
    if (stroke?.points.length) commit({ ...projectRef.current, strokes: [...projectRef.current.strokes, stroke] })
    automaticStrokeRef.current = null
    autoProgressRef.current = null
    autoTimeRef.current = null
    autoLengthRef.current = 0
  }

  function splitAutomaticStroke(discontinuous = false) {
    const stroke = automaticStrokeRef.current
    if (!stroke?.points.length) return
    commit({ ...projectRef.current, strokes: [...projectRef.current.strokes, stroke] })
    automaticStrokeRef.current = {
      id: crypto.randomUUID(),
      kind: 'automatic',
      points: discontinuous ? [] : [stroke.points[stroke.points.length - 1]],
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      appearance: {},
    }
    autoLengthRef.current = 0
  }

  function appendAutomaticPoint(point: Point, maxLength: number) {
    let stroke = automaticStrokeRef.current!
    let previous = stroke.points[stroke.points.length - 1]
    if (!previous) {
      stroke.points.push(point)
      return
    }
    if (autoLengthRef.current >= maxLength || stroke.points.length >= 500) {
      splitAutomaticStroke()
      stroke = automaticStrokeRef.current!
      previous = stroke.points[0]
    }
    let distance = Math.hypot(point.x - previous.x, point.y - previous.y)
    while (distance > maxLength - autoLengthRef.current) {
      const ratio = (maxLength - autoLengthRef.current) / distance
      const split = { ...point, x: previous.x + (point.x - previous.x) * ratio, y: previous.y + (point.y - previous.y) * ratio }
      stroke.points.push(split)
      splitAutomaticStroke()
      stroke = automaticStrokeRef.current!
      previous = split
      distance = Math.hypot(point.x - previous.x, point.y - previous.y)
    }
    stroke.points.push(point)
    autoLengthRef.current += distance
  }

  function pointerToDocument(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const p = projectRef.current
    return {
      x: (event.clientX - rect.left) * p.width / rect.width,
      y: (event.clientY - rect.top) * p.height / rect.height,
    }
  }

  function hitTest(x: number, y: number): Stroke | undefined {
    const strokes = [...projectRef.current.strokes].reverse()
    return strokes.find(stroke => stroke.points.some(point => {
      const transform = stroke.transform
      const dx = x - point.x - transform.x
      const dy = y - point.y - transform.y
      const scale = transform.scale
      const radius = (point.size * (stroke.appearance.size ?? 1) * scale) / 2 + 8
      return Math.sqrt(dx * dx + dy * dy) <= radius
    }))
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const point = pointerToDocument(event)
    setSelectedId(hitTest(point.x, point.y)?.id ?? null)
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let frame = 0
    const render = (now: number) => {
      const p = projectRef.current
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetWidth = Math.round(rect.width * dpr)
      const targetHeight = Math.round(rect.height * dpr)
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth
        canvas.height = targetHeight
      }
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(targetWidth / p.width, 0, 0, targetHeight / p.height, 0, 0)
      ctx.fillStyle = p.background
      ctx.fillRect(0, 0, p.width, p.height)

      const all = [...p.strokes]
      if (automaticStrokeRef.current) all.push(automaticStrokeRef.current)
      for (const stroke of all) drawStroke(ctx, stroke, stroke.id === selectedId)

      if (now - meterTimeRef.current > 100) {
        meterTimeRef.current = now
        setFeatures({ ...audioRef.current.features })
      }

      if ((status === 'listening' || status === 'playing') && audioRef.current.features.rms >= p.silenceThreshold) {
        const dt = Math.min(32, now - lastFrameRef.current) / 1000
        const element = audioRef.current.element
        if (!element) microphoneTimeRef.current += dt
        const time = element && Number.isFinite(element.duration) && element.duration > 0
          ? clamp(element.currentTime / element.duration, 0, 1)
          : (microphoneTimeRef.current % 180) / 180
        if (autoTimeRef.current !== null && time < autoTimeRef.current) finishAutomaticStroke()
        const progress = autoProgressRef.current === null || autoTimeRef.current === null
          ? time
          : advanceAutomaticProgress(autoProgressRef.current, autoTimeRef.current, time, audioRef.current.features.rms)
        if (autoPhaseRef.current === null) autoPhaseRef.current = Math.random()
        autoMotionRef.current = smoothAutomaticMotion(autoMotionRef.current, audioRef.current.chroma, audioRef.current.pitch, audioRef.current.mfcc, dt)
        const jump = updateJumpState(jumpStateRef.current, audioRef.current.features.flatness, now / 1000)
        jumpStateRef.current = jump.state
        if (!automaticStrokeRef.current) {
          automaticStrokeRef.current = {
            id: crypto.randomUUID(),
            kind: 'automatic',
            points: [],
            transform: { x: 0, y: 0, scale: 1, rotation: 0 },
            appearance: {},
          }
        }
        let previousProgress = autoProgressRef.current
        const lastPoint = automaticStrokeRef.current.points[automaticStrokeRef.current.points.length - 1]
        if (jump.jump && lastPoint) {
          autoPhaseRef.current = jumpPhase(p.width, p.height, progress, autoMotionRef.current, lastPoint, Math.random())
          splitAutomaticStroke(true)
          previousProgress = null
        }
        for (const position of automaticPositions(p.width, p.height, previousProgress, progress, autoMotionRef.current, autoPhaseRef.current)) {
          appendAutomaticPoint(makePoint(position.x, position.y, time), automaticStrokeLength(p.width, p.height, audioRef.current.energy))
        }
        autoProgressRef.current = progress
        autoTimeRef.current = time
      } else if (automaticStrokeRef.current && automaticStrokeRef.current.points.length) {
        if (status === 'ended' && audioRef.current.element?.ended) {
          const points = automaticStrokeRef.current.points
          points.push({ ...points[points.length - 1], size: 1 })
        }
        finishAutomaticStroke()
      }
      lastFrameRef.current = now
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    return () => cancelAnimationFrame(frame)
  }, [status, selectedId])

  function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, selected: boolean) {
    if (!stroke.points.length) return
    ctx.save()
    ctx.translate(stroke.transform.x, stroke.transform.y)
    ctx.rotate(stroke.transform.rotation)
    ctx.scale(stroke.transform.scale, stroke.transform.scale)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (stroke.points.length === 1) {
      const point = stroke.points[0]
      ctx.fillStyle = `hsla(${stroke.appearance.hue ?? point.hue}, ${point.saturation ?? 85}%, ${point.lightness ?? 58}%, ${stroke.appearance.opacity ?? point.opacity})`
      ctx.beginPath()
      ctx.arc(point.x, point.y, (stroke.appearance.size ?? 1) * point.size / 2, 0, Math.PI * 2)
      ctx.fill()
    }
    for (let i = 1; i < stroke.points.length; i++) {
      const previous = stroke.points[i - 1]
      const point = stroke.points[i]
      const size = (stroke.appearance.size ?? 1) * point.size
      ctx.beginPath()
      ctx.moveTo(previous.x, previous.y)
      ctx.lineTo(point.x, point.y)
      ctx.strokeStyle = `hsla(${stroke.appearance.hue ?? point.hue}, ${point.saturation ?? 85}%, ${point.lightness ?? 58}%, ${stroke.appearance.opacity ?? point.opacity})`
      ctx.lineWidth = size
      ctx.stroke()
    }
    if (selected) {
      ctx.strokeStyle = '#ffffff'
      ctx.setLineDash([8, 8])
      ctx.lineWidth = 2
      ctx.beginPath()
      stroke.points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y)
        else ctx.lineTo(point.x, point.y)
      })
      ctx.stroke()
    }
    ctx.restore()
  }

  async function startMicrophone() {
    microphoneTimeRef.current = 0
    autoPhaseRef.current = null
    autoMotionRef.current = null
    jumpStateRef.current = { armed: true, lastJump: -Infinity }
    await audioRef.current.startMicrophone((nextStatus, message) => {
      setStatus(nextStatus)
      setStatusMessage(message ?? '')
    })
  }

  function stopSource() {
    void audioRef.current.stop()
    if (fileUrlRef.current) {
      URL.revokeObjectURL(fileUrlRef.current)
      fileUrlRef.current = undefined
    }
    setStatus('stopped')
    setStatusMessage('')
  }

  function chooseFile(file: File) {
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name)) {
      setStatus('error')
      setStatusMessage('Unsupported audio file')
      return
    }
    void audioRef.current.stop()
    finishAutomaticStroke()
    microphoneTimeRef.current = 0
    autoPhaseRef.current = null
    autoMotionRef.current = null
    jumpStateRef.current = { armed: true, lastJump: -Infinity }
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current)
    const url = URL.createObjectURL(file)
    fileUrlRef.current = url
    const element = new Audio(url)
    element.preload = 'metadata'
    setFileName(file.name)
    setFilePosition(0)
    setStatus('paused')
    element.onloadedmetadata = () => setFileDuration(Number.isFinite(element.duration) ? element.duration : 0)
    element.ontimeupdate = () => setFilePosition(element.currentTime)
    audioRef.current.startFile(element, (nextStatus, message) => {
      setStatus(nextStatus)
      setStatusMessage(message ?? '')
    })
  }

  async function toggleFile() {
    const element = audioRef.current.element
    if (!element) return
    await audioRef.current.ensureContext()
    if (element.paused) {
      if (element.ended) {
        autoPhaseRef.current = null
        autoMotionRef.current = null
        jumpStateRef.current = { armed: true, lastJump: -Infinity }
      }
      await element.play().catch(error => setStatusMessage(error instanceof Error ? error.message : 'Playback failed'))
    }
    else element.pause()
  }

  function seekFile(value: number) {
    const element = audioRef.current.element
    if (!element) return
    finishAutomaticStroke()
    element.currentTime = value
    setFilePosition(value)
  }

  function clearCanvas() {
    if ((projectRef.current.strokes.length || automaticStrokeRef.current?.points.length) && !window.confirm('Clear all strokes?')) return
    automaticStrokeRef.current = null
    autoProgressRef.current = null
    autoTimeRef.current = null
    autoLengthRef.current = 0
    autoPhaseRef.current = null
    autoMotionRef.current = null
    jumpStateRef.current = { armed: true, lastJump: -Infinity }
    commit({ ...projectRef.current, strokes: [] })
    setSelectedId(null)
  }

  function deleteSelected() {
    if (!selectedId) return
    commit({ ...projectRef.current, strokes: projectRef.current.strokes.filter(stroke => stroke.id !== selectedId) })
    setSelectedId(null)
  }

  function editSelected(patch: Partial<Stroke['appearance']>) {
    if (!selectedId) return
    commit({
      ...projectRef.current,
      strokes: projectRef.current.strokes.map(stroke => stroke.id === selectedId ? { ...stroke, appearance: { ...stroke.appearance, ...patch } } : stroke),
    })
  }

  function moveSelected(dx: number, dy: number) {
    if (!selectedId) return
    commit({
      ...projectRef.current,
      strokes: projectRef.current.strokes.map(stroke => stroke.id === selectedId ? { ...stroke, transform: { ...stroke.transform, x: stroke.transform.x + dx, y: stroke.transform.y + dy } } : stroke),
    })
  }

  function transformSelected(scaleDelta: number, rotationDelta: number) {
    if (!selectedId) return
    commit({
      ...projectRef.current,
      strokes: projectRef.current.strokes.map(stroke => stroke.id === selectedId ? {
        ...stroke,
        transform: {
          ...stroke.transform,
          scale: clamp(stroke.transform.scale + scaleDelta, 0.25, 4),
          rotation: stroke.transform.rotation + rotationDelta,
        },
      } : stroke),
    })
  }

  function exportPng() {
    const p = projectRef.current
    const output = document.createElement('canvas')
    output.width = p.width
    output.height = p.height
    const ctx = output.getContext('2d')
    if (!ctx) {
      setNotice('PNG export is not supported by this browser.')
      return
    }
    ctx.fillStyle = p.background
    ctx.fillRect(0, 0, p.width, p.height)
    for (const stroke of p.strokes) drawStroke(ctx, stroke, false)
    if (automaticStrokeRef.current) drawStroke(ctx, automaticStrokeRef.current, false)
    output.toBlob(blob => {
      if (!blob) {
        setNotice('PNG export failed.')
        return
      }
      downloadBlob(blob, 'sound-painter.png')
      setNotice('PNG exported.')
    }, 'image/png')
  }

  function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function exportProject() {
    const blob = new Blob([JSON.stringify(projectRef.current, null, 2)], { type: 'application/json' })
    downloadBlob(blob, 'sound-painter.spjson')
  }

  async function importProject(file: File) {
    if (file.size > 20 * 1024 * 1024) {
      setNotice('Project file is larger than the 20 MB limit.')
      return
    }
    try {
      const value: unknown = JSON.parse(await file.text())
      if (!validateProject(value)) throw new Error('Unsupported or malformed project')
      if (projectRef.current.strokes.length && !window.confirm('Replace the current unsaved work with this project?')) return
      commit(value)
      setSelectedId(null)
      setNotice('Project opened.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not open project')
    }
  }

  function switchSource(next: 'mic' | 'file') {
    if (next === source) return
    stopSource()
    setSource(next)
  }

  const selected = project.strokes.find(stroke => stroke.id === selectedId)

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">S</span><span>Sound Painter</span></div>
        <div className="save-state" aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved locally' : 'Storage unavailable'}</div>
        <div className="top-actions">
          <button onClick={undo} disabled={!history.length} title="Undo">Undo</button>
          <button onClick={redo} disabled={!future.length} title="Redo">Redo</button>
          <button onClick={exportPng}>Save PNG</button>
          <button onClick={exportProject}>Save project</button>
          <button onClick={() => projectInputRef.current?.click()}>Open project</button>
        </div>
      </header>

      <div className="workspace">
        <aside id="source-panel" className={`panel source-panel${mobilePanel === 'source' ? ' mobile-open' : ''}`}>
          <div className="mobile-panel-header">
            <strong>Audio</strong>
            <button onClick={() => { setMobilePanel(null); sourcePanelButtonRef.current?.focus() }} aria-label="Close audio controls">Close</button>
          </div>
          <section>
            <h2>Audio source</h2>
            <div className="segmented" role="radiogroup" aria-label="Audio source">
              <button role="radio" aria-checked={source === 'mic'} className={source === 'mic' ? 'active' : ''} onClick={() => switchSource('mic')}>Microphone</button>
              <button role="radio" aria-checked={source === 'file'} className={source === 'file' ? 'active' : ''} onClick={() => switchSource('file')}>Audio file</button>
            </div>
            {source === 'mic' ? (
              <div className="control-stack">
                <div className={`status status-${status}`}><span className="status-dot" />{statusMessage || (status === 'listening' ? 'Listening locally' : 'Microphone stopped')}</div>
                {status === 'listening' ? <button className="primary" onClick={stopSource}>Stop microphone</button> : <button className="primary" onClick={startMicrophone}>Start microphone</button>}
              </div>
            ) : (
              <div className="control-stack">
                <input ref={fileInputRef} className="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac" onChange={event => event.target.files?.[0] && chooseFile(event.target.files[0])} />
                <button className="primary" onClick={() => fileInputRef.current?.click()}>{fileName || 'Choose audio file'}</button>
                {audioRef.current.element && (
                  <>
                    <button onClick={toggleFile}>{status === 'playing' ? 'Pause' : 'Play'}</button>
                    <label className="seek">Position <input type="range" min={0} max={fileDuration || 1} step={0.01} value={filePosition} onChange={event => seekFile(Number(event.target.value))} /></label>
                    <div className="time">{formatTime(filePosition)} / {formatTime(fileDuration)}</div>
                  </>
                )}
                <div className={`status status-${status}`}><span className="status-dot" />{statusMessage || (status === 'playing' ? 'Playing' : 'File stopped')}</div>
              </div>
            )}
            <p className="privacy">Audio stays on this device. No recording is uploaded.</p>
          </section>

          <section>
            <h2>Automatic painting</h2>
            <p className="hint">Automatic painting starts at a random point, and strokes shrink to one pixel over the song. Chroma, spectral features, and MFCCs create colors from black to white; sudden spectral flatness triggers jumps without painting between points. RMS controls speed, energy controls stroke length, and MFCCs steer left or right. Microphone paths repeat every three minutes of sound.</p>
          </section>

          <section>
            <h2>Live features</h2>
            {FEATURES.map(feature => (
              <div className="meter" key={feature}>
                <div><span>{featureLabels[feature]}</span><strong>{formatFeature(feature, features[feature])}</strong></div>
                <meter min={0} max={feature === 'centroid' ? 5000 : feature === 'rms' ? 1 : 1} value={clamp(features[feature], 0, feature === 'centroid' ? 5000 : 1)} />
              </div>
            ))}
            <label>Silence gate <input type="range" min={0} max={0.1} step={0.001} value={project.silenceThreshold} onChange={event => commit({ ...project, silenceThreshold: Number(event.target.value) })} /></label>
          </section>
        </aside>

        <section className="canvas-area" aria-label="Painting canvas">
          <div className="canvas-toolbar">
            <span>{project.width} × {project.height}</span>
            <div>
              <button onClick={clearCanvas}>Clear</button>
              <input
                ref={projectInputRef}
                className="visually-hidden"
                type="file"
                accept=".spjson,.json,application/json"
                onChange={event => event.target.files?.[0] && void importProject(event.target.files[0])}
              />
            </div>
          </div>
          <div className="mobile-panel-controls">
            <button ref={sourcePanelButtonRef} aria-controls="source-panel" aria-expanded={mobilePanel === 'source'} onClick={() => setMobilePanel(mobilePanel === 'source' ? null : 'source')}>Audio</button>
            <button ref={editPanelButtonRef} aria-controls="edit-panel" aria-expanded={mobilePanel === 'edit'} onClick={() => setMobilePanel(mobilePanel === 'edit' ? null : 'edit')}>Mappings &amp; canvas</button>
          </div>
          <div className="canvas-frame">
            <canvas ref={canvasRef} aria-label="Painting canvas" onPointerDown={onPointerDown} />
          </div>
          {notice && <div className="notice" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}
        </section>

        <aside id="edit-panel" className={`panel edit-panel${mobilePanel === 'edit' ? ' mobile-open' : ''}`}>
          <div className="mobile-panel-header">
            <strong>Mappings and canvas</strong>
            <button onClick={() => { setMobilePanel(null); editPanelButtonRef.current?.focus() }} aria-label="Close mappings and canvas controls">Close</button>
          </div>
          <section>
            <h2>Mappings</h2>
            <div className="mapping-list">
              {project.mappings.map(row => (
                <label className="mapping-row" key={row.id}>
                  <span><input type="checkbox" checked={row.enabled} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, enabled: event.target.checked } : item) })} /> {row.feature} → {row.property}</span>
                  <input type="range" min={0} max={row.property === 'hue' ? 5000 : 1} step={0.01} value={clamp(row.outputMax, 0, row.property === 'hue' ? 5000 : 1)} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, outputMax: Number(event.target.value) } : item) })} />
                  <span>Input max <input type="range" min={0} max={row.property === 'hue' ? 5000 : 1} step={0.01} value={row.inputMax} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, inputMax: Number(event.target.value) } : item) })} /></span>
                  <span>Weight <input type="range" min={0} max={2} step={0.1} value={row.weight} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, weight: Number(event.target.value) } : item) })} /></span>
                  <select aria-label={`${row.feature} response curve`} value={row.curve} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, curve: event.target.value as 'linear' | 'square' | 'sqrt' } : item) })}>
                    <option value="linear">Linear</option>
                    <option value="square">Square</option>
                    <option value="sqrt">Square root</option>
                  </select>
                  <label><input type="checkbox" checked={row.invert} onChange={event => commit({ ...project, mappings: project.mappings.map(item => item.id === row.id ? { ...item, invert: event.target.checked } : item) })} /> Invert</label>
                </label>
              ))}
            </div>
          </section>

          <section>
            <h2>Canvas</h2>
            <label className="color-label">Background <input type="color" value={project.background} onChange={event => commit({ ...project, background: event.target.value })} /></label>
          </section>

          {selected ? (
            <section>
              <h2>Selected stroke</h2>
              <div className="selected-actions">
                <button onClick={() => moveSelected(-10, 0)} aria-label="Move left">←</button>
                <button onClick={() => moveSelected(0, -10)} aria-label="Move up">↑</button>
                <button onClick={() => moveSelected(0, 10)} aria-label="Move down">↓</button>
                <button onClick={() => moveSelected(10, 0)} aria-label="Move right">→</button>
                <button onClick={() => transformSelected(-0.1, 0)} aria-label="Scale down">−</button>
                <button onClick={() => transformSelected(0.1, 0)} aria-label="Scale up">+</button>
                <button onClick={() => transformSelected(0, -0.1)} aria-label="Rotate left">↶</button>
                <button onClick={() => transformSelected(0, 0.1)} aria-label="Rotate right">↷</button>
                <button className="danger" onClick={deleteSelected}>Delete</button>
              </div>
              <label>Size <input type="range" min={0.25} max={3} step={0.05} value={selected.appearance.size ?? 1} onChange={event => editSelected({ size: Number(event.target.value) })} /></label>
              <label>Opacity <input type="range" min={0.05} max={1} step={0.05} value={selected.appearance.opacity ?? 1} onChange={event => editSelected({ opacity: Number(event.target.value) })} /></label>
              <label>Hue <input type="range" min={0} max={360} step={1} value={selected.appearance.hue ?? 220} onChange={event => editSelected({ hue: Number(event.target.value) })} /></label>
            </section>
          ) : <p className="hint">Click a stroke to select it.</p>}
        </aside>
      </div>
    </main>
  )
}

function formatFeature(feature: Feature, value: number) {
  if (feature === 'centroid') return `${Math.round(value)} Hz`
  if (feature === 'zcr') return `${Math.round(value * 1000)} / 1k`
  return value.toFixed(3)
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return '0:00'
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`
}

const FEATURES: Feature[] = ['rms', 'centroid', 'flatness', 'zcr']

export default App
