import Meyda from 'meyda'
import type { MeydaAnalyzer } from 'meyda/dist/esm/meyda-wa'
import type { Feature } from './model'

export type SourceStatus = 'stopped' | 'requesting' | 'listening' | 'playing' | 'paused' | 'ended' | 'error'

export class AudioEngine {
  context: AudioContext | null = null
  analyser: MeydaAnalyzer | null = null
  source: MediaStreamAudioSourceNode | MediaElementAudioSourceNode | null = null
  stream: MediaStream | null = null
  element: HTMLAudioElement | null = null
  features: Record<Feature, number> = { rms: 0, centroid: 0, flatness: 0, zcr: 0 }

  async ensureContext(): Promise<AudioContext> {
    if (!this.context) this.context = new AudioContext()
    if (this.context.state === 'suspended') await this.context.resume()
    return this.context
  }

  async startMicrophone(onStatus: (status: SourceStatus, message?: string) => void) {
    await this.stop()
    onStatus('requesting')
    try {
      const context = await this.ensureContext()
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false }, video: false })
      this.source = context.createMediaStreamSource(this.stream)
      this.startAnalyzer(context, this.source)
      onStatus('listening')
    } catch (error) {
      onStatus('error', error instanceof Error ? error.message : 'Microphone access failed')
    }
  }

  startFile(element: HTMLAudioElement, onStatus: (status: SourceStatus, message?: string) => void) {
    void this.stop()
    this.element = element
    void this.attachFile(element, onStatus)
  }

  private async attachFile(element: HTMLAudioElement, onStatus: (status: SourceStatus, message?: string) => void) {
    try {
      const context = await this.ensureContext()
      this.source = context.createMediaElementSource(element)
      this.startAnalyzer(context, this.source)
      element.onplay = () => onStatus('playing')
      element.onpause = () => onStatus(element.ended ? 'ended' : 'paused')
      element.onended = () => onStatus('ended')
      element.onerror = () => onStatus('error', 'This audio format could not be decoded')
    } catch (error) {
      onStatus('error', error instanceof Error ? error.message : 'Could not open audio file')
    }
  }

  private startAnalyzer(context: AudioContext, source: AudioNode) {
    this.analyser?.stop()
    const fftSize = 1024
    this.analyser = Meyda.createMeydaAnalyzer({
      audioContext: context,
      source,
      bufferSize: fftSize,
      featureExtractors: ['rms', 'spectralCentroid', 'spectralFlatness', 'zcr'],
      callback: (values: Record<string, number>) => {
        this.features.rms = finite(values.rms)
        this.features.centroid = finite(values.spectralCentroid)
        this.features.flatness = finite(values.spectralFlatness)
        this.features.zcr = finite(values.zcr)
      },
    })
    this.analyser.start()
  }

  async stop() {
    this.analyser?.stop()
    this.analyser = null
    this.stream?.getTracks().forEach(track => track.stop())
    this.stream = null
    this.source?.disconnect()
    this.source = null
    if (this.element) {
      this.element.pause()
      this.element.onplay = null
      this.element.onpause = null
      this.element.onended = null
      this.element.onerror = null
      this.element = null
    }
    this.features = { rms: 0, centroid: 0, flatness: 0, zcr: 0 }
  }

  async close() {
    await this.stop()
    await this.context?.close()
    this.context = null
  }
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}
