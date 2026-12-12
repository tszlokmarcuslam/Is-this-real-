import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({ getCurrentWebviewWindow: vi.fn() }))
;(globalThis as any).window = globalThis

const { encodeArg } = await import('./api.ts')

describe('encodeArg', () => {
  it('wraps binary as base64', () => {
    expect(encodeArg(new Uint8Array([104, 105]).buffer)).toEqual({ __b64: 'aGk=' })
    expect(encodeArg(new Uint8Array([0, 104, 105, 0]).subarray(1, 3))).toEqual({ __b64: 'aGk=' })
  })
  it('passes JSON through and maps undefined to null', () => {
    expect(encodeArg({ a: 1 })).toEqual({ a: 1 })
    expect(encodeArg(undefined)).toBeNull()
  })
})
