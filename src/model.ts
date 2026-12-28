export type Feature = 'rms' | 'centroid' | 'flatness' | 'zcr'
export type Property = 'size' | 'opacity' | 'hue' | 'speed' | 'turn'
export type Curve = 'linear' | 'square' | 'sqrt'
export type BlendMode = 'average' | 'add'

export interface Point {
  x: number
  y: number
  pressure?: number
  size: number
  opacity: number
  hue: number
  saturation?: number
  lightness?: number
  seed: number
}

export interface Stroke {
  id: string
  kind: 'manual' | 'automatic'
  points: Point[]
  transform: { x: number; y: number; scale: number; rotation: number }
  appearance: { hue?: number; size?: number; opacity?: number }
  closed?: boolean
}

export interface MappingRow {
  id: string
  enabled: boolean
  feature: Feature
  property: Property
  inputMin: number
  inputMax: number
  outputMin: number
  outputMax: number
  curve: Curve
  smoothing: number
  weight: number
  invert: boolean
}

export interface MappingPreset {
  name: string
  rows: MappingRow[]
  blend: BlendMode
  silenceThreshold: number
}

export interface Project {
  version: 1
  width: number
  height: number
  background: string
  strokes: Stroke[]
  mappings: MappingRow[]
  blend: BlendMode
  silenceThreshold: number
  seed: number
  renderingVersion: '1'
}

export const FEATURES: Feature[] = ['rms', 'centroid', 'flatness', 'zcr']

export function createDefaultProject(): Project {
  return {
    version: 1,
    width: 1200,
    height: 800,
    background: '#0b1020',
    strokes: [],
    mappings: [
      { id: 'rms-size', enabled: true, feature: 'rms', property: 'size', inputMin: 0, inputMax: 0.35, outputMin: 4, outputMax: 42, curve: 'sqrt', smoothing: 0.8, weight: 1, invert: false },
      { id: 'centroid-hue', enabled: true, feature: 'centroid', property: 'hue', inputMin: 0, inputMax: 5000, outputMin: 180, outputMax: 330, curve: 'linear', smoothing: 0.75, weight: 1, invert: false },
      { id: 'flatness-opacity', enabled: true, feature: 'flatness', property: 'opacity', inputMin: 0, inputMax: 1, outputMin: 0.25, outputMax: 1, curve: 'linear', smoothing: 0.7, weight: 1, invert: false },
    ],
    blend: 'average',
    silenceThreshold: 0.015,
    seed: 123456789,
    renderingVersion: '1',
  }
}

export function normalizeFeature(raw: number, row: MappingRow): number {
  if (!Number.isFinite(raw) || row.inputMax <= row.inputMin) return 0
  let value = (raw - row.inputMin) / (row.inputMax - row.inputMin)
  value = Math.min(1, Math.max(0, value))
  if (row.invert) value = 1 - value
  if (row.curve === 'square') value *= value
  if (row.curve === 'sqrt') value = Math.sqrt(value)
  return value
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function mapProperty(features: Record<Feature, number>, property: Property, mappings: MappingRow[], blend: BlendMode): number {
  const matching = mappings.filter(row => row.enabled && row.property === property)
  if (!matching.length) {
    return property === 'size' ? 12 : property === 'opacity' ? 0.8 : property === 'hue' ? 220 : property === 'speed' ? 180 : 0.3
  }
  let totalWeight = 0
  let sum = 0
  let count = 0
  let weightedOutput = 0
  for (const row of matching) {
    const weight = Number.isFinite(row.weight) ? Math.max(0, row.weight) : 0
    if (weight === 0) continue
    const normalized = normalizeFeature(features[row.feature] ?? 0, row)
    const output = row.outputMin + normalized * (row.outputMax - row.outputMin)
    const safeOutput = Number.isFinite(output) ? output : row.outputMin
    weightedOutput += safeOutput * weight
    sum += safeOutput
    totalWeight += weight
    count++
  }
  if (blend === 'add') {
    return clamp(weightedOutput, Math.min(...matching.map(r => r.outputMin)), Math.max(...matching.map(r => r.outputMax)))
  }
  if (totalWeight === 0 || count === 0) return matching[0].outputMin
  return sum / count
}

export function validateProject(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<Project>
  return p.version === 1 && typeof p.width === 'number' && p.width >= 320 && p.width <= 4096 &&
    typeof p.height === 'number' && p.height >= 240 && p.height <= 4096 &&
    typeof p.background === 'string' && Array.isArray(p.strokes) && p.strokes.length <= 5000 &&
    Array.isArray(p.mappings) && p.renderingVersion === '1'
}
