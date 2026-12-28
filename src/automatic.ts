import { clamp, type Feature } from './model'

export interface AutomaticMotion {
  chromaPhase: number
  pitch: number
  horizontal: number
}

export interface JumpState {
  armed: boolean
  lastJump: number
}

export function updateJumpState(state: JumpState, flatness: number, now: number): { state: JumpState; jump: boolean } {
  if (!Number.isFinite(flatness)) return { state, jump: false }
  if (flatness < 0.2) return { state: { ...state, armed: true }, jump: false }
  if (!state.armed || flatness < 0.35) return { state, jump: false }
  const jump = now - state.lastJump >= 2
  return { state: { armed: false, lastJump: jump ? now : state.lastJump }, jump }
}

export function chromaHue(chroma: number[]): number | undefined {
  let strongest = 0
  let pitch = -1
  for (let i = 0; i < Math.min(chroma.length, 12); i++) {
    if (Number.isFinite(chroma[i]) && chroma[i] > strongest) {
      strongest = chroma[i]
      pitch = i
    }
  }
  return pitch < 0 ? undefined : pitch * 30
}

export function automaticColor(
  features: Record<Feature, number>,
  chroma: number[],
  mfcc: number[],
  fallbackHue: number,
): { hue: number; saturation: number; lightness: number } {
  const centroid = Number.isFinite(features.centroid) ? clamp(features.centroid / 100, 0, 1) : 0
  const crossings = Number.isFinite(features.zcr) ? clamp(features.zcr / 160, 0, 1) : 0
  const flatness = Number.isFinite(features.flatness) ? clamp(features.flatness, 0, 1) : 0
  const timbre = Number.isFinite(mfcc[1]) ? Math.tanh(mfcc[1] / 30) : 0
  const baseHue = chromaHue(chroma) ?? fallbackHue
  const hue = ((baseHue + centroid * 100 + crossings * 80 + timbre * 75) % 360 + 360) % 360
  const lightness = Number.isFinite(mfcc[3]) ? clamp(50 + mfcc[3] * 2.5, 0, 100) : 58
  return { hue, saturation: 100 * (1 - flatness), lightness }
}

export function chromaPitch(chroma: number[], spectrum: ArrayLike<number>, sampleRate: number, fftSize: number): number | undefined {
  const hue = chromaHue(chroma)
  if (hue === undefined || !Number.isFinite(sampleRate) || sampleRate <= 0 || fftSize <= 0) return undefined
  let peak = 0
  let peakBin = 0
  for (let bin = 1; bin < spectrum.length; bin++) {
    const frequency = bin * sampleRate / fftSize
    if (frequency < 55 || frequency > 3520) continue
    const magnitude = spectrum[bin]
    if (Number.isFinite(magnitude) && magnitude > peak) {
      peak = magnitude
      peakBin = bin
    }
  }
  if (peakBin === 0) return undefined
  const frequency = peakBin * sampleRate / fftSize
  const midi = 69 + 12 * Math.log2(frequency / 440)
  const pitchClass = hue / 30
  const adjustment = ((pitchClass - midi + 6) % 12 + 12) % 12 - 6
  return midi + adjustment
}

export function automaticStrokeLength(width: number, height: number, energy: number): number {
  return Math.min(width, height) * (0.6 - 0.5 * clamp(Number.isFinite(energy) ? energy / 60 : 0, 0, 1))
}

export function advanceAutomaticProgress(previous: number, previousTime: number, time: number, rms: number): number {
  const speed = 0.15 + 3.85 * clamp(Number.isFinite(rms) ? rms / 0.35 : 0, 0, 1)
  const margin = 0.35 * (1 - time)
  const lower = Math.max(previous, time - margin)
  const upper = Math.max(lower, Math.min(1, time + margin))
  return clamp(previous + Math.max(0, time - previousTime) * speed, lower, upper)
}

export function smoothAutomaticMotion(
  previous: AutomaticMotion | null,
  chroma: number[],
  pitch: number | undefined,
  mfcc: number[],
  dt: number,
): AutomaticMotion {
  const hue = chromaHue(chroma)
  const targetPhase = hue === undefined ? previous?.chromaPhase ?? 0 : hue * Math.PI / 180
  const targetPitch = pitch !== undefined && Number.isFinite(pitch) ? clamp(pitch, 36, 96) : previous?.pitch ?? 66
  const targetHorizontal = Number.isFinite(mfcc[2]) ? Math.tanh(mfcc[2] / 20) : 0
  if (!previous) return { chromaPhase: targetPhase, pitch: targetPitch, horizontal: targetHorizontal }
  const alpha = 1 - Math.exp(-clamp(dt, 0, 0.1) / 0.4)
  const delta = ((targetPhase - previous.chromaPhase + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
  return {
    chromaPhase: previous.chromaPhase + delta * alpha,
    pitch: previous.pitch + (targetPitch - previous.pitch) * alpha,
    horizontal: previous.horizontal + (targetHorizontal - previous.horizontal) * alpha,
  }
}

export function automaticSize(width: number, height: number, progress: number, mappedSize: number): number {
  const scale = clamp(mappedSize / 42, 0.9, 1.1)
  const start = Math.min(width, height) * 0.48 * scale
  return 1 + (start - 1) * (1 - clamp(progress, 0, 1)) ** 1.3
}

export function jumpPhase(
  width: number,
  height: number,
  progress: number,
  motion: AutomaticMotion,
  current: { x: number; y: number },
  random: number,
): number {
  let chosen = 0
  let farthest = -1
  for (let i = 0; i < 11; i++) {
    const phase = (random + i / 11) % 1
    const point = automaticPositions(width, height, null, progress, motion, phase)[0]
    const distance = Math.hypot(point.x - current.x, point.y - current.y)
    if (distance > farthest) {
      farthest = distance
      chosen = phase
    }
  }
  return chosen
}

export function automaticPositions(
  width: number,
  height: number,
  previousProgress: number | null,
  progress: number,
  motion: AutomaticMotion,
  phase = 0,
): { x: number; y: number }[] {
  const end = clamp(progress, 0, 1)
  const start = previousProgress === null ? end : clamp(previousProgress, 0, 1)
  const offset = clamp(phase, 0, 1)
  const pitchExponent = Math.exp((clamp((motion.pitch - 36) / 60, 0, 1) - 0.5) * 1.3)
  const horizontalExponent = Math.exp(-clamp(motion.horizontal, -1, 1) * 0.7)
  const steps = Math.max(1, Math.ceil(Math.max(0, end - start) * 800))
  const positions: { x: number; y: number }[] = []
  for (let i = 1; i <= steps; i++) {
    const t = start + (end - start) * i / steps + offset
    // Co-prime cycles make a continuous, closed path across the canvas.
    const x = 0.5 + 0.5 * Math.sin(2 * Math.PI * 7 * t + motion.chromaPhase)
    const y = 0.5 + 0.5 * Math.sin(2 * Math.PI * 8 * t)
    positions.push({
      x: width * Math.pow(clamp(x, 0, 1), horizontalExponent),
      y: height * Math.pow(clamp(y, 0, 1), pitchExponent),
    })
  }
  return positions
}
