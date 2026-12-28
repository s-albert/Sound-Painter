import { describe, expect, it } from 'vitest'
import { advanceAutomaticProgress, automaticColor, automaticPositions, automaticSize, automaticStrokeLength, chromaHue, chromaPitch, jumpPhase, smoothAutomaticMotion, updateJumpState, type AutomaticMotion, type JumpState } from './automatic'

const neutral: AutomaticMotion = { chromaPhase: 0, pitch: 66, horizontal: 0 }

describe('automatic painting', () => {
  it('moves faster at higher RMS while staying on track to finish the song', () => {
    const quiet = advanceAutomaticProgress(0.5, 0.5, 0.51, 0.04)
    const loud = advanceAutomaticProgress(0.5, 0.5, 0.51, 0.3)
    expect(loud - 0.5).toBeGreaterThan(4 * (quiet - 0.5))
    expect(advanceAutomaticProgress(0.8, 0.9, 1, 0)).toBe(1)
    expect(advanceAutomaticProgress(0.7, 0.5, 0.51, 0)).toBe(0.7)
  })

  it('makes higher energy strokes shorter and bounds the result', () => {
    expect(automaticStrokeLength(1200, 800, 0)).toBe(480)
    expect(automaticStrokeLength(1200, 800, 30)).toBe(280)
    expect(automaticStrokeLength(1200, 800, 60)).toBeCloseTo(80)
    expect(automaticStrokeLength(1200, 800, 120)).toBeCloseTo(80)
  })

  it('maps the strongest chroma pitch class to a hue', () => {
    expect(chromaHue([1, 0, 0])).toBe(0)
    expect(chromaHue([0, 0.2, 0.9])).toBe(60)
    expect(chromaHue([0, 0, 0])).toBeUndefined()
    expect(chromaHue([Number.NaN, 0.5])).toBe(30)
  })

  it('varies hue with centroid, zero crossings, and MFCCs as well as chroma', () => {
    const features = { rms: 0.1, centroid: 0, flatness: 0, zcr: 0 }
    const chroma = [1, 0, 0]
    const base = automaticColor(features, chroma, [0, 0], 220).hue
    expect(automaticColor({ ...features, centroid: 50 }, chroma, [0, 0], 220).hue).not.toBe(base)
    expect(automaticColor({ ...features, zcr: 80 }, chroma, [0, 0], 220).hue).not.toBe(base)
    expect(automaticColor(features, chroma, [0, 30], 220).hue).not.toBe(base)
    expect(automaticColor(features, [0, 1, 0], [0, 0], 220).hue).not.toBe(base)
  })

  it('produces black, white, and intermediate shades from sound', () => {
    const features = { rms: 0.1, centroid: 10, flatness: 1, zcr: 5 }
    const colors = [-20, -10, 0, 10, 20].map(value => automaticColor(features, [1], [0, 0, 0, value], 220))
    expect(colors.map(color => color.lightness)).toEqual([0, 25, 50, 75, 100])
    expect(colors.every(color => color.saturation === 0)).toBe(true)
    expect(automaticColor({ ...features, flatness: 0 }, [1], [0, 0, 0, 0], 220).saturation).toBe(100)
  })

  it('starts bold and gets smaller over the song', () => {
    expect(automaticSize(1200, 800, 0, 42)).toBeGreaterThan(300)
    expect(automaticSize(1200, 800, 1, 42)).toBe(1)
    expect(automaticSize(1200, 800, 1, 4)).toBe(1)
    expect(automaticSize(1200, 800, 0.5, 42)).toBeLessThan(automaticSize(1200, 800, 0, 42) * 0.42)
    expect(automaticSize(1200, 800, 0.5, 42)).toBeGreaterThan(automaticSize(1200, 800, 1, 42))
    expect(automaticSize(1200, 800, 0.99, 42)).toBeGreaterThan(1)
  })

  it('jumps only on a fresh flatness rise, with a cooldown', () => {
    let state: JumpState = { armed: true, lastJump: -Infinity }
    let result = updateJumpState(state, 0.4, 1)
    expect(result.jump).toBe(true)
    state = result.state
    result = updateJumpState(state, 0.8, 4)
    expect(result.jump).toBe(false)
    state = updateJumpState(result.state, 0.1, 4).state
    result = updateJumpState(state, 0.4, 4)
    expect(result.jump).toBe(true)
    state = updateJumpState(result.state, 0.1, 4.1).state
    result = updateJumpState(state, 0.4, 4.2)
    expect(result.jump).toBe(false)
    expect(updateJumpState(result.state, 0.8, 7).jump).toBe(false)
  })

  it('chooses a distant jump destination', () => {
    const start = automaticPositions(1200, 800, null, 0.4, neutral, 0.2)[0]
    const phase = jumpPhase(1200, 800, 0.4, neutral, start, 0.3)
    const destination = automaticPositions(1200, 800, null, 0.4, neutral, phase)[0]
    expect(Math.hypot(destination.x - start.x, destination.y - start.y)).toBeGreaterThan(400)
    expect(Math.abs(destination.y - start.y)).toBeGreaterThan(400)
  })

  it('uses chroma and spectrum to distinguish octaves and steer pitch upwards', () => {
    const chroma = Array.from({ length: 12 }, (_, i) => i === 9 ? 1 : 0)
    const lowSpectrum = new Float32Array(1024)
    const highSpectrum = new Float32Array(1024)
    lowSpectrum[20] = 1
    highSpectrum[41] = 1
    const low = chromaPitch(chroma, lowSpectrum, 44100, 2048)
    const high = chromaPitch(chroma, highSpectrum, 44100, 2048)
    expect(low).toBeCloseTo(69)
    expect(high).toBeCloseTo(81)
    expect(automaticPositions(1200, 800, null, 0.1, { ...neutral, pitch: high! })[0].y)
      .toBeLessThan(automaticPositions(1200, 800, null, 0.1, { ...neutral, pitch: low! })[0].y)
    expect(chromaPitch([], lowSpectrum, 44100, 2048)).toBeUndefined()
    expect(chromaPitch(chroma, new Float32Array(1024), 44100, 2048)).toBeUndefined()
  })

  it('steers left and right with the third MFCC', () => {
    const left = automaticPositions(1200, 800, null, 0.08, smoothAutomaticMotion(null, [], 60, [0, 0, -20], 0))[0]
    const center = automaticPositions(1200, 800, null, 0.08, smoothAutomaticMotion(null, [], 60, [], 0))[0]
    const right = automaticPositions(1200, 800, null, 0.08, smoothAutomaticMotion(null, [], 60, [0, 0, 20], 0))[0]
    expect(left.x).toBeLessThan(center.x)
    expect(right.x).toBeGreaterThan(center.x)
  })

  it('uses chroma to position the brush across the full width', () => {
    const positions = Array.from({ length: 12 }, (_, pitch) => {
      const chroma = Array.from({ length: 12 }, (_, index) => index === pitch ? 1 : 0)
      return automaticPositions(1200, 800, null, 0.1, smoothAutomaticMotion(null, chroma, 66, [], 0))[0].x
    })
    expect(Math.min(...positions)).toBeLessThan(120)
    expect(Math.max(...positions)).toBeGreaterThan(1080)
  })

  it('smooths pitch changes and follows the shortest chroma transition', () => {
    const b = Array.from({ length: 12 }, (_, i) => i === 11 ? 1 : 0)
    const c = Array.from({ length: 12 }, (_, i) => i === 0 ? 1 : 0)
    const initial = smoothAutomaticMotion(null, b, 48, [], 0)
    const next = smoothAutomaticMotion(initial, c, 84, [], 1 / 60)
    expect(next.chromaPhase).toBeGreaterThan(initial.chromaPhase)
    expect(next.chromaPhase - initial.chromaPhase).toBeLessThan(Math.PI / 6)
    expect(next.pitch).toBeGreaterThan(48)
    expect(next.pitch).toBeLessThan(84)
  })

  it('samples curved paths continuously across a random-phase wrap', () => {
    const first = automaticPositions(1200, 800, null, 0, neutral, 0.1)[0]
    const second = automaticPositions(1200, 800, null, 0, neutral, 0.31)[0]
    expect(first.x).not.toBeCloseTo(second.x)
    expect(first.y).not.toBeCloseTo(second.y)
    const points = automaticPositions(1200, 800, 0.7, 0.8, neutral, 0.25)
    expect(points.length).toBeGreaterThan(2)
    const direction = (a: typeof first, b: typeof first, c: typeof first) =>
      (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    expect(Math.abs(direction(points[0], points[10], points[20]))).toBeGreaterThan(1)
    expect(Math.max(...points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y)))).toBeLessThan(100)
  })

  it.each([0, 0.13, 0.57, 0.98])('covers at least 95%% of the canvas from phase %s', phase => {
    const width = 1200
    const height = 800
    const covered = new Set<number>()
    let previous: { x: number; y: number } | undefined
    let previousProgress: number | null = null
    let motion: AutomaticMotion | null = null
    let currentPhase = phase
    let jumpState: JumpState = { armed: true, lastJump: -Infinity }
    let jumps = 0
    for (let frame = 0; frame <= 1800; frame++) {
      const time = frame / 1800
      const rms = 0.04 + 0.26 * (0.5 + 0.5 * Math.sin(frame / 150))
      const progress: number = previousProgress === null ? 0 : advanceAutomaticProgress(previousProgress, (frame - 1) / 1800, time, rms)
      const size = automaticSize(width, height, time, 20)
      const pitchClass = Math.floor(frame / 200) % 12
      const chroma = Array.from({ length: 12 }, (_, index) => index === pitchClass ? 1 : 0)
      const pitch = 66 + 25 * Math.sin(frame / 230)
      motion = smoothAutomaticMotion(motion, chroma, pitch, [0, 0, 40 * Math.sin(frame / 170)], 1 / 60)
      const jump = updateJumpState(jumpState, frame % 480 === 240 ? 0.8 : 0.05, frame / 60)
      jumpState = jump.state
      let start = previousProgress
      if (jump.jump && previous) {
        currentPhase = jumpPhase(width, height, progress, motion, previous, 0.4)
        previous = undefined
        start = null
        jumps++
      }
      for (const point of automaticPositions(width, height, start, progress, motion, currentPhase)) {
        if (previous) {
          for (let y = 0; y < 40; y++) {
            for (let x = 0; x < 60; x++) {
              const px = (x + 0.5) * width / 60
              const py = (y + 0.5) * height / 40
              const dx = point.x - previous.x
              const dy = point.y - previous.y
              const length = dx * dx + dy * dy
              const t = length ? Math.max(0, Math.min(1, ((px - previous.x) * dx + (py - previous.y) * dy) / length)) : 0
              if (Math.hypot(px - previous.x - t * dx, py - previous.y - t * dy) <= size / 2) covered.add(y * 60 + x)
            }
          }
        }
        previous = point
      }
      previousProgress = progress
    }
    expect(jumps).toBeGreaterThan(0)
    expect(covered.size / 2400).toBeGreaterThanOrEqual(0.95)
  })
})
