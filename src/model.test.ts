import { describe, expect, it } from 'vitest'
import { clamp, createDefaultProject, mapProperty, normalizeFeature, validateProject } from './model'

describe('audio mapping', () => {
  it('normalizes, clamps, and inverts feature values', () => {
    const row = {
      id: 'test',
      enabled: true,
      feature: 'rms' as const,
      property: 'size' as const,
      inputMin: 0,
      inputMax: 1,
      outputMin: 4,
      outputMax: 40,
      curve: 'linear' as const,
      smoothing: 0,
      weight: 1,
      invert: false,
    }
    expect(normalizeFeature(0.5, row)).toBe(0.5)
    expect(normalizeFeature(-1, row)).toBe(0)
    expect(normalizeFeature(2, row)).toBe(1)
    expect(normalizeFeature(0.25, { ...row, invert: true })).toBe(0.75)
  })

  it('uses defaults and clamps invalid property output', () => {
    expect(clamp(12, 0, 10)).toBe(10)
    expect(mapProperty({ rms: 0, centroid: 0, flatness: 0, zcr: 0 }, 'size', [], 'average')).toBe(12)
  })
})

describe('project validation', () => {
  it('accepts a default project and rejects malformed documents', () => {
    expect(validateProject(createDefaultProject())).toBe(true)
    expect(validateProject({ version: 2 })).toBe(false)
  })
})
