import { describe, expect, it } from 'vitest'
import { encodeWav } from './wav'

const ascii = (buf: ArrayBuffer, o: number): string => String.fromCharCode(...new Uint8Array(buf, o, 4))

describe('encodeWav', () => {
  it('writes a RIFF/WAVE header and 2 bytes per sample', () => {
    const buf = encodeWav(new Float32Array(10), 16000)
    expect(ascii(buf, 0)).toBe('RIFF')
    expect(ascii(buf, 8)).toBe('WAVE')
    expect(ascii(buf, 36)).toBe('data')
    expect(buf.byteLength).toBe(44 + 2 * 10)
    expect(new DataView(buf).getUint32(24, true)).toBe(16000)
  })

  it('clips values beyond ±1', () => {
    const v = new DataView(encodeWav(new Float32Array([2, -2, 0.5]), 16000))
    expect(v.getInt16(44, true)).toBe(32767)
    expect(v.getInt16(46, true)).toBe(-32768)
    expect(v.getInt16(48, true)).toBe(Math.trunc(0.5 * 32767))
  })
})
