import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'

// window.api shim over Tauri (contract: src-tauri/PORT.md). Import first in every entry.

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Binary args can't go through JSON: wrap them as {__b64} for Rust's ipc::bytes_arg. */
export function encodeArg(a: unknown): unknown {
  if (a instanceof ArrayBuffer) return { __b64: toB64(new Uint8Array(a)) }
  if (ArrayBuffer.isView(a)) return { __b64: toB64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) }
  return a === undefined ? null : a
}

window.api = {
  invoke: (channel, ...args) => invoke('ipc_invoke', { channel, args: args.map(encodeArg) }),
  send: (channel, ...args) => {
    invoke('ipc_send', { channel, args: args.map(encodeArg) }).catch((e) => console.error(`send ${channel}:`, e))
  },
  on: (channel, cb) => {
    let off: (() => void) | null = null
    let gone = false
    getCurrentWebviewWindow()
      .listen(channel, (e) => cb(e.payload))
      .then((un) => (gone ? un() : (off = un)))
      .catch((e) => console.error(`listen ${channel}:`, e))
    // listen() is async: an unsubscribe called before it resolves drops the listener once it lands
    return () => {
      gone = true
      off?.()
    }
  }
}
