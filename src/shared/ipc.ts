/**
 * IPC contract between the Rust backend (src-tauri/src/ipc.rs) and renderers. Renderers use `window.api` (src/renderer/src/api.ts):
 *   api.invoke(channel, ...args) -> Promise   (ipcMain.handle in main)
 *   api.send(channel, ...args)                (ipcMain.on in main)
 *   api.on(channel, cb) -> unsubscribe        (webContents.send from main)
 *
 * invoke (renderer -> main, returns a value)
 *   'settings:get'            () => Settings
 *   'settings:save'           (patch: Partial<Settings>) => Settings      broadcasts 'settings:changed'
 *   'settings:setKey'         (id: string, key: string) => Settings        id = provider id | 'tavily' | 'brave'; '' deletes
 *   'settings:hasKeys'        () => Record<string, boolean>                which key ids are stored
 *   'ollama:status'           () => { running: boolean; models: string[] }
 *   'skin:list'               () => { id: string; name: string }[]
 *   'skin:get'                (id?: string) => LoadedSkin                 default = settings.appearance.skin
 *   'skin:importFolder'       () => { id: string } | null                 opens a folder dialog, validates skin.json
 *   'skin:importPngs'         () => { id: string } | null                 opens a file dialog for idle/talking/happy/alert PNGs
 *   'persona:preview'         (persona: Persona) => Verdict               sample verdict in that voice
 *   'listen:audio'            (wav: ArrayBuffer) => string                cloud STT transcription
 *   'snip:image'              () => string                                screenshot data URL for the snip window
 *   'modes:get'               () => Modes
 *   'ollama:missing'          () => string[]                              routed Ollama models not downloaded (starts Ollama if needed)
 *   'ollama:pull'             (models: string[]) => null                  downloads; progress via 'ollama:pullProgress'
 *
 * send (renderer -> main, fire and forget)
 *   'pet:action'              (name: 'check' | 'aicheck' | 'listen' | 'autopilot' | 'settings' | 'quit')
 *   'pet:hitRects'            (rects: Box[])                              clickable areas (CSS px); elsewhere is click-through
 *   'pet:moveBy'              (dx: number, dy: number)                    drag the pet window
 *   'pet:bubbleClosed'        ()
 *   'pet:resting'             (asleep: boolean)                           a sleeping cat wanders less
 *   'openExternal'            (url: string)                               http(s) only
 *   'snip:done'               (rect: Box | null)                          DIP, relative to the snip window
 *   'listen:text'             (text: string)                              transcribed chunk
 *   'detect:done'             (score: number | null)                     AI-image detector result, 0-1; null = failed
 *   'listen:status'           (msg: string)                               e.g. model download progress / errors
 *
 * on (main -> renderer)
 *   pet:       'pet:state' (PetState), 'pet:bubble' (Bubble | null), 'modes:changed' (Modes),
 *              'pet:status' (string | null)                               what the AI is doing (status pill)
 *              'pet:facing' ('left' | 'right')                             walk direction, sent at the start of a walk
 *   all:       'settings:changed' (Settings), 'ollama:connected' (null),
 *              'ollama:pullProgress' ({ model, status, completed?, total? })
 *   overlay:   'overlay:boxes' (Box[])                                     empty array clears
 *   listen:    'listen:start' ({ mic, system, local: boolean, model: string }), 'listen:stop' (),
 *              'detect:run' (dataUrl: string)                              384x384 picture for the AI-image detector
 */
export {}
