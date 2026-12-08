import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AudioApp,
  CaptureSource,
  ConnectInfo,
  ControlInput,
  DeepPartial,
  DrawConfig,
  DrawMessage,
  HotkeyAction,
  JoinLink,
  NearbyInvite,
  NearbyPeer,
  OverlayOptions,
  OverlayState,
  Region,
  ServerStatus,
  Settings,
  ShareTarget
} from '../shared/types'

type Unsubscribe = () => void

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): Unsubscribe {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
    set: (patch: DeepPartial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:set', patch),
    reset: (keepServer: boolean): Promise<Settings> => ipcRenderer.invoke('settings:reset', keepServer),
    onChanged: (cb: (s: Settings) => void) => on('settings:changed', cb)
  },
  sources: {
    list: (): Promise<CaptureSource[]> => ipcRenderer.invoke('sources:list'),
    select: (id: string): Promise<void> => ipcRenderer.invoke('sources:select', id)
  },
  audio: {
    start: (sourceId: string): Promise<void> => ipcRenderer.invoke('audio:start', { sourceId }),
    stop: (): Promise<void> => ipcRenderer.invoke('audio:stop'),
    onPcm: (cb: (pcm: Float32Array) => void) => on('audio:pcm', cb)
  },
  sys: {
    audioApps: (): Promise<AudioApp[]> => ipcRenderer.invoke('sys:audioApps'),
    processes: (): Promise<AudioApp[]> => ipcRenderer.invoke('sys:processes')
  },
  server: {
    status: (): Promise<ServerStatus> => ipcRenderer.invoke('server:status'),
    restart: (): Promise<void> => ipcRenderer.invoke('server:restart'),
    connect: (room: string): Promise<ConnectInfo> => ipcRenderer.invoke('server:connect', room),
    onStatus: (cb: (s: ServerStatus) => void) => on('server:status', cb)
  },
  share: {
    started: (t: ShareTarget): Promise<void> => ipcRenderer.invoke('share:started', t),
    stopped: (): Promise<void> => ipcRenderer.invoke('share:stopped'),
    onPrivacyAuto: (cb: (on: boolean) => void) => on('privacy:auto', cb),
    onHostClick: (cb: (p: { x: number; y: number }) => void) => on('share:hostClick', cb)
  },
  draw: {
    toLocalLayer: (msg: DrawMessage): void => ipcRenderer.send('draw:local', msg),
    onEvent: (cb: (msg: DrawMessage | DrawConfig) => void) => on('draw:event', cb)
  },
  discovery: {
    peers: (): Promise<NearbyPeer[]> => ipcRenderer.invoke('discovery:peers'),
    invite: (ip: string): Promise<boolean> => ipcRenderer.invoke('discovery:invite', ip),
    onPeers: (cb: (peers: NearbyPeer[]) => void) => on('discovery:peers', cb),
    onInvite: (cb: (inv: NearbyInvite) => void) => on('discovery:invite', cb)
  },
  region: {
    select: (displayId: string): Promise<Region | null> => ipcRenderer.invoke('region:select', displayId),
    done: (region: Region | null): void => ipcRenderer.send('region:done', region)
  },
  overlay: {
    update: (frame: string, opts: OverlayOptions): Promise<void> => ipcRenderer.invoke('overlay:update', frame, opts),
    state: (): Promise<OverlayState> => ipcRenderer.invoke('overlay:state'),
    onState: (cb: (s: OverlayState) => void) => on('overlay:state', cb)
  },
  hotkeys: {
    status: (): Promise<Partial<Record<HotkeyAction, string>>> => ipcRenderer.invoke('hotkeys:status'),
    suspend: (suspend: boolean): Promise<void> => ipcRenderer.invoke('hotkeys:suspend', suspend),
    onStatus: (cb: (s: Partial<Record<HotkeyAction, string>>) => void) => on('hotkeys:status', cb),
    onTrigger: (cb: (action: HotkeyAction) => void) => on('hotkey', cb)
  },
  control: {
    /** Quem transmite: aplica uma entrada do controle remoto (já validada pela interface). */
    input: (msg: ControlInput): void => ipcRenderer.send('control:input', msg),
    release: (): void => ipcRenderer.send('control:release'),
    /** Quem está controlando (para o aviso na tela e o Esc 3×); null = ninguém. */
    setActive: (who: string | null): void => ipcRenderer.send('control:active', who),
    onEscape: (cb: () => void) => on('control:escape', cb)
  },
  app: {
    info: (): Promise<{ version: string; pid: number }> => ipcRenderer.invoke('app:info'),
    show: (): Promise<void> => ipcRenderer.invoke('app:show'),
    notify: (title: string, body: string, data?: unknown): Promise<void> => ipcRenderer.invoke('app:notify', { title, body, data }),
    onNotifyClick: (cb: (data: unknown) => void) => on('notify:click', cb),
    onLink: (cb: (link: JoinLink) => void) => on('app:link', cb),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),
    openLogs: (): Promise<void> => ipcRenderer.invoke('app:openLogs'),
    setInRoom: (value: boolean): void => ipcRenderer.send('app:inRoom', value),
    updateReady: (): Promise<string | null> => ipcRenderer.invoke('app:updateReady'),
    onUpdateReady: (cb: (version: string) => void) => on('app:updateReady', cb)
  }
}

export type KamiApi = typeof api

contextBridge.exposeInMainWorld('kami', api)
