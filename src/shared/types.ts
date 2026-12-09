// Tipos e valores padrão compartilhados entre o processo principal e a interface.

export type HotkeyAction =
  | 'toggleShare'
  | 'toggleCamera'
  | 'togglePrivacy'
  | 'toggleAudio'
  | 'overlayLock'
  | 'overlayVisible'
  | 'toggleStats'
  | 'clearDrawings'

export interface Hotkey {
  enabled: boolean
  accelerator: string
}

export const HOTKEY_LABELS: Record<HotkeyAction, string> = {
  toggleShare: 'Iniciar / parar transmissão',
  toggleCamera: 'Ligar / desligar câmera',
  togglePrivacy: 'Ativar / desativar privacidade',
  toggleAudio: 'Silenciar / ativar áudio da transmissão',
  overlayLock: 'Travar / destravar sobreposições',
  overlayVisible: 'Mostrar / esconder sobreposições',
  toggleStats: 'Mostrar / esconder estatísticas',
  clearDrawings: 'Limpar desenhos'
}

export type VideoCodecId = 'h264' | 'h265' | 'vp9' | 'av1' | 'vp8'
export type QualityPresetId = 'latency' | 'balanced' | 'quality' | 'sharp' | 'custom'

export interface QualitySpec {
  /** Altura máxima em pixels; 0 = resolução nativa. */
  height: number
  fps: number
  bitrateKbps: number
  codec: VideoCodecId
  /** motion = prioriza fluidez, detail = prioriza nitidez. */
  priority: 'motion' | 'detail'
}

export const QUALITY_PRESETS: Record<Exclude<QualityPresetId, 'custom'>, QualitySpec & { label: string; hint: string }> = {
  latency: { label: 'Baixa latência', hint: '720p · 60 fps', height: 720, fps: 60, bitrateKbps: 6000, codec: 'h264', priority: 'motion' },
  balanced: { label: 'Equilibrado', hint: '1080p · 60 fps', height: 1080, fps: 60, bitrateKbps: 12000, codec: 'h264', priority: 'motion' },
  quality: { label: 'Alta qualidade', hint: '1440p · 60 fps', height: 1440, fps: 60, bitrateKbps: 22000, codec: 'h264', priority: 'motion' },
  sharp: { label: 'Nitidez máxima', hint: 'Nativa · 30 fps', height: 0, fps: 30, bitrateKbps: 25000, codec: 'h264', priority: 'detail' }
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export type CameraBackground = 'none' | 'blur' | 'image'

/** Maquiagem virtual (pontos do rosto por IA). Intensidades de 0 a 1; 0 = desligado. */
export interface CameraMakeup {
  lips: number
  lipColor: string
  lipFinish: 'matte' | 'gloss'
  blush: number
  blushColor: string
  shadow: number
  shadowColor: string
  liner: number
  linerColor: string
  brows: number
  browColor: string
  /** Disfarçar olheiras. */
  concealer: number
}

export function defaultCameraMakeup(): CameraMakeup {
  return {
    lips: 0,
    lipColor: '#c2185b',
    lipFinish: 'gloss',
    blush: 0,
    blushColor: '#f06292',
    shadow: 0,
    shadowColor: '#8d6e63',
    liner: 0,
    linerColor: '#1a1a1a',
    brows: 0,
    browColor: '#3e2723',
    concealer: 0
  }
}

export interface CameraFx {
  // enquadramento
  zoom: number
  panX: number
  panY: number
  rotate: 0 | 90 | 180 | 270
  flipH: boolean
  flipV: boolean
  /** Recorte de cada borda (0 a 0,4 da imagem). */
  crop: { top: number; bottom: number; left: number; right: number }
  // fundo
  background: CameraBackground
  blur: number
  /** Id de um fundo pronto (CAMERA_BACKGROUNDS) ou 'custom' (imagem escolhida pela pessoa). */
  bgImage: string
  // filtro
  filter: string
  filterStrength: number
  // ajustes (1 = neutro para multiplicadores, 0 para os demais)
  brightness: number
  contrast: number
  saturation: number
  hue: number
  warmth: number
  sharpness: number
  vignette: number
  grain: number
  smoothSkin: number
  /** Redutor de chuvisco (ruído de câmeras simples/pouca luz), 0 a 1. */
  denoise: number
  /** Modo pouca luz: clareia, aprimora e reduz o chuvisco. */
  lowLight: boolean
  /** Campo de visão amplo: usa o modo 4:3 nativo da câmera (mostra mais em cima e embaixo). */
  wide: boolean
  // IA
  autoEnhance: boolean
  autoFrame: boolean
  /** Compensar a luz do monitor: corrige em tempo real o brilho/cor do rosto quando a tela clareia ou escurece. */
  screenLight: boolean
  makeup: CameraMakeup
}

export function defaultCameraFx(): CameraFx {
  return {
    zoom: 1,
    panX: 0,
    panY: 0,
    rotate: 0,
    flipH: false,
    flipV: false,
    crop: { top: 0, bottom: 0, left: 0, right: 0 },
    background: 'none',
    blur: 12,
    bgImage: 'aurora',
    filter: 'none',
    filterStrength: 1,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    hue: 0,
    warmth: 0,
    sharpness: 0,
    vignette: 0,
    grain: 0,
    smoothSkin: 0,
    denoise: 0,
    lowLight: false,
    wide: false,
    autoEnhance: false,
    autoFrame: false,
    screenLight: false,
    makeup: defaultCameraMakeup()
  }
}

export interface Settings {
  profile: {
    name: string
    clientId: string
    accent: string
  }
  server: {
    mode: 'host' | 'client'
    /** Modo cliente: endereço do anfitrião (ip:porta) e código de convite. */
    address: string
    invite: string
    /** Modo anfitrião. */
    port: number
    rtcTcpPort: number
    rtcUdpPort: number
    upnp: boolean
    publicAddress: string
    hostInvite: string
    apiKey: string
    apiSecret: string
  }
  quality: {
    preset: QualityPresetId
    custom: QualitySpec
    /** Simulcast: envia versões menores para o servidor adaptar a qualidade de cada amigo. */
    adaptive: boolean
  }
  audio: {
    share: boolean
    bitrateKbps: number
    windowAppOnly: boolean
    ignoreEnabled: boolean
    ignoreApps: string[]
  }
  camera: {
    deviceId: string
    height: number
    fps: number
    mirror: boolean
    /** Efeitos aplicados à câmera antes de transmitir (o que os amigos veem). */
    fx: CameraFx
  }
  privacy: {
    autoEnabled: boolean
    apps: string[]
    muteAudio: boolean
  }
  overlay: {
    opacity: number
    keepAspect: boolean
    startLocked: boolean
    clickOpensApp: boolean
    showName: boolean
    bounds: Bounds | null
  }
  viewer: {
    /** smooth = buffer maior (nunca engasga), balanced = automático do navegador, low = mínimo atraso. */
    buffer: 'smooth' | 'balanced' | 'low'
    showStats: boolean
    showOwnPreview: boolean
  }
  drawing: {
    enabled: boolean
    allowOnMyScreen: boolean
    hostClickPing: boolean
    color: string
    fadeSeconds: number
    /** Emojis: tamanho (fração da altura do vídeo), opacidade, favoritos e contagem de uso. */
    emojiSize: number
    emojiOpacity: number
    emojiFavorites: string[]
    emojiUsage: [string, number][]
  }
  /** Controle remoto: amigos podem mexer no mouse/teclado de quem transmite. */
  control: {
    allowMouse: boolean
    allowKeyboard: boolean
    /** Quem controla: modo jogo (cursor preso, movimento relativo) e sensibilidade. */
    gameMode: boolean
    gameSensitivity: number
  }
  notifications: {
    friendOnline: boolean
    friendLive: boolean
  }
  app: {
    mica: boolean
    showFriends: boolean
    /** Anunciar-se e procurar amigos na rede local / Radmin. */
    lanDiscovery: boolean
    hideFromCapture: boolean
    closeToTray: boolean
    startWithWindows: boolean
  }
  hotkeys: Record<HotkeyAction, Hotkey>
}

export const DEFAULT_HOTKEYS: Record<HotkeyAction, Hotkey> = {
  toggleShare: { enabled: true, accelerator: 'Alt+Shift+S' },
  toggleCamera: { enabled: true, accelerator: 'Alt+Shift+W' },
  togglePrivacy: { enabled: true, accelerator: 'Alt+Shift+P' },
  toggleAudio: { enabled: true, accelerator: 'Alt+Shift+M' },
  overlayLock: { enabled: true, accelerator: 'Alt+Shift+L' },
  overlayVisible: { enabled: true, accelerator: 'Alt+Shift+O' },
  toggleStats: { enabled: true, accelerator: 'Alt+Shift+I' },
  clearDrawings: { enabled: true, accelerator: 'Alt+Shift+C' }
}

export function defaultSettings(): Settings {
  return {
    profile: { name: '', clientId: '', accent: '#8b5cf6' },
    server: {
      mode: 'client',
      address: '',
      invite: '',
      port: 7880,
      rtcTcpPort: 7881,
      rtcUdpPort: 7882,
      upnp: true,
      publicAddress: '',
      hostInvite: '',
      apiKey: '',
      apiSecret: ''
    },
    quality: {
      preset: 'quality',
      custom: { height: 1080, fps: 60, bitrateKbps: 15000, codec: 'h264', priority: 'motion' },
      adaptive: true
    },
    audio: {
      share: true,
      bitrateKbps: 192,
      windowAppOnly: true,
      ignoreEnabled: true,
      ignoreApps: ['Discord.exe', 'DiscordPTB.exe', 'DiscordCanary.exe']
    },
    camera: { deviceId: '', height: 720, fps: 30, mirror: true, fx: defaultCameraFx() },
    privacy: { autoEnabled: true, apps: [], muteAudio: true },
    overlay: {
      opacity: 1,
      keepAspect: true,
      startLocked: false,
      clickOpensApp: true,
      showName: true,
      bounds: null
    },
    viewer: { buffer: 'smooth', showStats: false, showOwnPreview: true },
    drawing: { enabled: true, allowOnMyScreen: true, hostClickPing: false, color: '#f472b6', fadeSeconds: 4, emojiSize: 0.1, emojiOpacity: 0.75, emojiFavorites: [], emojiUsage: [] },
    control: { allowMouse: false, allowKeyboard: false, gameMode: false, gameSensitivity: 1 },
    notifications: { friendOnline: false, friendLive: true },
    app: { mica: true, showFriends: true, lanDiscovery: true, hideFromCapture: false, closeToTray: true, startWithWindows: false },
    hotkeys: structuredClone(DEFAULT_HOTKEYS)
  }
}

export const DEFAULT_NAME = 'Anônimo'

export function displayName(name: string | undefined | null): string {
  const n = (name ?? '').trim()
  return n.length > 0 ? n : DEFAULT_NAME
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] }

export function resolveQuality(s: Settings): QualitySpec {
  return s.quality.preset === 'custom' ? s.quality.custom : QUALITY_PRESETS[s.quality.preset]
}

// ───────────── controle remoto ─────────────

export type ControlKind = 'mouse' | 'keyboard'

/**
 * Mensagens do controle remoto (canal de dados "control", sempre endereçadas a uma pessoa só).
 * Coordenadas normalizadas de 0 a 1 dentro do vídeo transmitido.
 */
export type ControlMessage =
  | { t: 'start'; kind: ControlKind }
  | { t: 'stop'; kind?: ControlKind }
  | { t: 'move'; x: number; y: number }
  /** rel = modo jogo: clique/roda sem mover o cursor para uma posição. */
  | { t: 'button'; x: number; y: number; b: 'left' | 'right' | 'middle'; down: boolean; rel?: boolean }
  | { t: 'wheel'; x: number; y: number; dy: number; dx: number; rel?: boolean }
  /** Modo jogo: deslocamento relativo do mouse (como um mouse físico), em pixels. */
  | { t: 'rel'; dx: number; dy: number }
  | { t: 'key'; code: string; down: boolean }
  /** Quem transmite → quem controla: controle aceito, recusado ou encerrado. */
  | { t: 'granted'; kind: ControlKind }
  | { t: 'revoked'; kind?: ControlKind; reason?: string }

/** Entrada já validada que a interface de quem transmite repassa ao processo principal. */
export type ControlInput =
  | { t: 'move'; x: number; y: number }
  /** rel = modo jogo: clique/roda sem mover o cursor para uma posição. */
  | { t: 'button'; x: number; y: number; b: 'left' | 'right' | 'middle'; down: boolean; rel?: boolean }
  | { t: 'wheel'; x: number; y: number; dy: number; dx: number; rel?: boolean }
  /** Modo jogo: deslocamento relativo do mouse (como um mouse físico), em pixels. */
  | { t: 'rel'; dx: number; dy: number }
  | { t: 'key'; code: string; down: boolean }

// ───────────── IPC ─────────────

/** Área de uma tela, normalizada de 0 a 1 em relação à tela inteira. */
export interface Region {
  x: number
  y: number
  w: number
  h: number
}

export interface CaptureSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  thumbnail: string
  icon: string | null
  displayId: string
  exe?: string
  /** Quando definido, só esta parte da tela é transmitida. */
  region?: Region
}

export type DrawConfig = { t: 'config'; fadeSeconds?: number; border?: boolean }

export type ServerState = 'off' | 'starting' | 'running' | 'error'

export interface ServerStatus {
  mode: 'host' | 'client'
  state: ServerState
  message: string
  /** Endereço público (ip:porta) que os amigos usam. */
  publicAddress: string
  localAddress: string
  upnp: 'off' | 'trying' | 'ok' | 'failed'
  /** Detectado CGNAT/duplo NAT: amigos de fora não conseguem entrar sem VPN. */
  cgnat: boolean
  inviteLink: string
}

export interface ConnectInfo {
  url: string
  token: string
}

export interface ShareTarget {
  sourceId: string
  kind: 'screen' | 'window'
  displayId: string
  region?: Region
}

export interface AudioApp {
  pid: number
  exe: string
  name?: string
}

export interface OverlayOptions {
  opacity?: number
  locked?: boolean
  aspect?: number | null
  position?: [number, number]
}

export interface OverlayState {
  locked: boolean
  visible: boolean
}

/** Alguém com o Kami Stream aberto na mesma rede (casa ou VPN como o Radmin). */
export interface NearbyPeer {
  id: string
  name: string
  ip: string
  host: boolean
  /** Endereço do servidor que essa pessoa hospeda (ip:porta). */
  address?: string
  invite?: string
  /** Servidor em que essa pessoa está conectada. */
  server?: { address: string; invite: string }
  lastSeen: number
}

export interface NearbyInvite {
  id: string
  name: string
  address: string
  invite: string
}

export interface JoinLink {
  address?: string
  invite?: string
  room?: string
}

/** Mensagens de desenho trocadas pelo canal de dados (coordenadas normalizadas 0..1). */
export type DrawMessage =
  | { t: 'stroke'; id: string; to: string; from: string; c: string; w: number; p: [number, number][]; end?: boolean }
  | { t: 'ping'; id: string; to: string; from: string; c: string; x: number; y: number; name: string }
  | { t: 'clear'; to: string; from: string }
  /** Emoji colado na tela: e = id do emoji (src/shared/emojis.ts), s = altura relativa ao vídeo, o = opacidade. */
  | { t: 'emoji'; id: string; to: string; from: string; e: string; x: number; y: number; s: number; o?: number }

export function buildJoinLink(link: JoinLink): string {
  const enc = (v: string): string => encodeURIComponent(v).replace(/%3A/gi, ':')
  const parts: string[] = []
  if (link.address) parts.push(`s=${enc(link.address)}`)
  if (link.invite) parts.push(`k=${enc(link.invite)}`)
  if (link.room) parts.push(`r=${enc(link.room)}`)
  return `kamistream://join?${parts.join('&')}`
}

export function parseJoinLink(raw: string): JoinLink | null {
  try {
    const text = raw.trim()
    if (!text.toLowerCase().startsWith('kamistream://')) return null
    const url = new URL(text.replace(/^kamistream:\/\//i, 'http://kami/'))
    const q = url.searchParams
    return {
      address: q.get('s') ?? undefined,
      invite: q.get('k') ?? undefined,
      room: q.get('r')?.toUpperCase() ?? undefined
    }
  } catch {
    return null
  }
}

export const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/
export const LOBBY_ROOM = 'kami-lobby'
export const roomName = (code: string): string => `sala-${code}`
