import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  LocalTrackPublication,
  LocalVideoTrack,
  RemoteAudioTrack,
  Room,
  RoomEvent,
  Track,
  VideoPreset,
  VideoQuality,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack
} from 'livekit-client'
import { kami } from './api'
import { settings } from './settings.svelte'
import { ui } from './ui.svelte'
import { PcmBridge } from './pcm-audio'
import { randomId } from './draw'
import { cropTrack } from './crop'
import { CameraProcessor } from './camera-fx'
import {
  displayName,
  LOBBY_ROOM,
  resolveQuality,
  ROOM_CODE_RE,
  type CaptureSource,
  type ControlKind,
  type ControlMessage,
  type DrawMessage,
  type HotkeyAction,
  type JoinLink,
  type NearbyInvite,
  type NearbyPeer,
  type ServerStatus
} from '../../../shared/types'

export interface Friend {
  identity: string
  name: string
  status: 'online' | 'live'
  room: string
}

export interface StreamView {
  key: string
  identity: string
  name: string
  kind: 'screen' | 'camera'
  mirror: boolean
  isLocal: boolean
  track: LocalVideoTrack | RemoteTrack
  muted: boolean
  allowDraw: boolean
  /** Quem transmite permite controle remoto do mouse / teclado. */
  allowMouse: boolean
  allowKeyboard: boolean
  hasAudio: boolean
  /** Quem transmite está com o envio limitado (pela CPU ou pela internet). */
  limit: SendLimit
}

export type NetQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown'
export type SendLimit = 'cpu' | 'bandwidth' | ''

/** Quem está controlando o meu computador (lado de quem transmite). */
export interface Controller {
  name: string
  mouse: boolean
  keyboard: boolean
}

/** O computador que eu estou controlando (lado de quem assiste). Só um por vez. */
export interface ControlTarget {
  identity: string
  name: string
  mouse: boolean
  keyboard: boolean
}

type ConnState = 'idle' | 'connecting' | 'connected' | 'error'
type DrawListener = (msg: DrawMessage) => void

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function newRoomCode(): string {
  let code = ''
  const rnd = crypto.getRandomValues(new Uint8Array(6))
  for (const b of rnd) code += CODE_CHARS[b % CODE_CHARS.length]
  return code
}

class Session {
  // servidor / lobby
  server = $state<ServerStatus | null>(null)
  lobbyState = $state<ConnState>('idle')
  lobbyError = $state('')
  friends = $state.raw<Friend[]>([])

  // sala
  roomCode = $state<string | null>(null)
  roomState = $state<ConnState>('idle')
  roomError = $state('')
  streams = $state.raw<StreamView[]>([])
  members = $state.raw<{ identity: string; name: string }[]>([])

  // transmissão
  sharing = $state(false)
  starting = $state(false)
  shareSource = $state.raw<CaptureSource | null>(null)
  privacyManual = $state(false)
  privacyAuto = $state(false)
  audioMuted = $state(false)
  audioActive = $state(false)
  cameraOn = $state(false)
  cameraStarting = $state(false)
  /** Câmera congelada (repete o último quadro para os amigos). */
  cameraFrozen = $state(false)
  volumes = $state<Record<string, number>>({})

  // descoberta na rede local / Radmin
  nearby = $state.raw<NearbyPeer[]>([])
  invites = $state.raw<NearbyInvite[]>([])
  overlays = $state<Record<string, boolean>>({})
  controllers = $state<Record<string, Controller>>({})
  control = $state<ControlTarget | null>(null)
  /** Transmissões abertas em janela separada. */
  popouts = $state<Record<string, boolean>>({})

  get privacy(): boolean {
    return this.privacyManual || this.privacyAuto
  }

  get me(): string {
    return settings.value.profile.clientId
  }

  private lobby: Room | null = null
  private room: Room | null = null
  private lobbyRetry: ReturnType<typeof setTimeout> | null = null
  /** Reconexão automática da sala (quando cai sem a pessoa ter saído). */
  private roomRetry: ReturnType<typeof setTimeout> | null = null
  private reconnectSince = 0
  reconnectAttempt = $state(0)
  /** Qualidade da conexão de cada pessoa na sala (inclusive a sua), medida pelo servidor. */
  netQuality = $state<Record<string, NetQuality>>({})
  /** Seu envio está limitado? (o mesmo aviso que seus amigos recebem). */
  myLimit = $state<{ screen: SendLimit; camera: SendLimit }>({ screen: '', camera: '' })
  private limitTimer: ReturnType<typeof setInterval> | null = null
  private videoPub: LocalTrackPublication | null = null
  private audioPub: LocalTrackPublication | null = null
  private camPub: LocalTrackPublication | null = null
  /** Faixas de mídia vivas (sobrevivem à troca de sala; as publicações não). */
  private shareRaw: MediaStreamTrack | null = null
  private shareTrack: MediaStreamTrack | null = null
  private shareCleanup: (() => void) | null = null
  private camTrack: MediaStreamTrack | null = null
  /** Efeitos da câmera (enquadramento, fundo, filtros, IA) entre a câmera e a transmissão. */
  private camFx: CameraProcessor | null = null
  private pcm: PcmBridge | null = null
  private lastSource: CaptureSource | null = null
  private audioEls = new Map<string, HTMLAudioElement>()
  private audioTracks = new Map<string, { identity: string; gain: GainNode; analyser: AnalyserNode }>()
  private audioCtx: AudioContext | null = null
  private drawListeners = new Set<DrawListener>()
  private knownLive = new Set<string>()
  private serverKey = ''
  private pendingRoom: string | null = null

  async init(): Promise<void> {
    this.limitTimer ??= setInterval(() => void this.sampleLimits(), 3000)
    this.server = await kami.server.status()
    kami.server.onStatus((s) => {
      const wasRunning = this.server?.state === 'running'
      this.server = s
      if (s.mode === 'host' && s.state === 'running' && !wasRunning) void this.connectLobby()
    })
    kami.share.onPrivacyAuto((on) => {
      this.privacyAuto = on
      void this.applyPrivacy()
    })
    kami.share.onHostClick(({ x, y }) => {
      // Ping no ponto onde o anfitrião clicou (nunca durante a privacidade).
      if (!this.sharing || this.privacy || !settings.value.drawing.hostClickPing) return
      this.sendDraw({ t: 'ping', id: randomId(), to: this.me, from: this.me, c: settings.value.drawing.color, x, y, name: '' })
    })
    kami.app.onLink((link) => void this.handleLink(link))
    this.nearby = await kami.discovery.peers()
    kami.discovery.onPeers((peers) => (this.nearby = peers))
    kami.discovery.onInvite((inv) => {
      this.invites = [...this.invites.filter((i) => i.id !== inv.id), inv]
      ui.toast(`${inv.name} convidou você — veja na lista de amigos`, 'info', 5000)
    })
    kami.app.onNotifyClick((data) => {
      const room = (data as { room?: string })?.room
      if (room) void this.joinRoom(room)
    })
    const onHotkey = (action: HotkeyAction): void => {
      switch (action) {
        case 'toggleShare':
          if (this.sharing) void this.stopShare()
          else if (this.lastSource) void this.startShare(this.lastSource)
          else ui.pickerOpen = true
          break
        case 'toggleCamera':
          void this.toggleCamera()
          break
        case 'togglePrivacy':
          void this.togglePrivacy()
          break
        case 'toggleAudio':
          void this.toggleAudio()
          break
        case 'toggleStats':
          void settings.set({ viewer: { showStats: !settings.value.viewer.showStats } })
          break
        case 'clearDrawings':
          this.clearDrawings()
          break
      }
    }
    kami.hotkeys.onTrigger(onHotkey)
    // O main chama isto via executeJavaScript(…, userGesture) para liberar a captura de tela pelo atalho.
    ;(window as unknown as { __kamiHotkey: (a: HotkeyAction) => void }).__kamiHotkey = onHotkey
    ;(window as unknown as { __kamiAudioLevels: () => unknown }).__kamiAudioLevels = () => this.audioLevels()
    // Diagnóstico: camadas que estão sendo enviadas (resolução, fps, codificador).
    ;(window as unknown as { __kamiSenderStats: () => Promise<unknown> }).__kamiSenderStats = async () => {
      const report = await this.videoPub?.track?.getRTCStatsReport()
      if (!report) return []
      return [...report.values()]
        .filter((s) => s.type === 'outbound-rtp' && s.kind === 'video')
        .map((s) => ({
          rid: s.rid ?? '-',
          res: `${s.frameWidth ?? 0}x${s.frameHeight ?? 0}`,
          fps: s.framesPerSecond ?? 0,
          impl: s.encoderImplementation,
          ativa: s.active,
          kbytes: Math.round((s.bytesSent ?? 0) / 1024)
        }))
    }
    // Diagnóstico: força a camada recebida das telas remotas (simula o servidor reduzindo a qualidade).
    ;(window as unknown as { __kamiForceLayer: (q: 'low' | 'medium' | 'high') => number }).__kamiForceLayer = (q) => {
      let n = 0
      for (const p of this.room?.remoteParticipants.values() ?? []) {
        for (const pub of p.trackPublications.values()) {
          if (pub.source !== Track.Source.ScreenShare) continue
          pub.setVideoQuality(q === 'low' ? VideoQuality.LOW : q === 'medium' ? VideoQuality.MEDIUM : VideoQuality.HIGH)
          n++
        }
      }
      return n
    }

    // Reconecta quando a configuração do servidor ou o nome mudam.
    this.serverKey = this.computeServerKey()
    let lastName = settings.value.profile.name
    let lastAllowDraw = settings.value.drawing.allowOnMyScreen
    let lastControl = { ...settings.value.control }
    let lastBuffer = settings.value.viewer.buffer
    kami.settings.onChanged((s) => {
      const key = this.computeServerKey()
      if (key !== this.serverKey) {
        this.serverKey = key
        void this.reconnectAll()
      }
      if (s.profile.name !== lastName) {
        lastName = s.profile.name
        void this.lobby?.localParticipant.setName(s.profile.name.trim()).catch(() => undefined)
        void this.room?.localParticipant.setName(s.profile.name.trim()).catch(() => undefined)
      }
      if (s.drawing.allowOnMyScreen !== lastAllowDraw) {
        lastAllowDraw = s.drawing.allowOnMyScreen
        void this.room?.localParticipant.setAttributes(this.myAttributes()).catch(() => undefined)
        this.rebuildStreams()
      }
      if (s.control.allowMouse !== lastControl.allowMouse || s.control.allowKeyboard !== lastControl.allowKeyboard) {
        lastControl = { ...s.control }
        void this.room?.localParticipant.setAttributes(this.myAttributes()).catch(() => undefined)
        // Desligou nas configurações: encerra na hora quem estiver controlando.
        if (!s.control.allowMouse) this.revokeControl(undefined, 'mouse', 'O controle do mouse foi desativado')
        if (!s.control.allowKeyboard) this.revokeControl(undefined, 'keyboard', 'O controle do teclado foi desativado')
      }
      if (s.viewer.buffer !== lastBuffer) {
        lastBuffer = s.viewer.buffer
        this.applyBufferToAll()
      }
      if (this.sharing || this.cameraOn) this.rebuildStreams()
    })

    const s = settings.value.server
    if (s.mode === 'client' && s.address) void this.connectLobby()
    else if (s.mode === 'host' && this.server.state === 'running') void this.connectLobby()
  }

  private computeServerKey(): string {
    const s = settings.value.server
    return s.mode === 'host' ? `host:${s.port}` : `client:${s.address}|${s.invite}`
  }

  get serverConfigured(): boolean {
    const s = settings.value.server
    return s.mode === 'host' || s.address.trim().length > 0
  }

  private async reconnectAll(): Promise<void> {
    const code = this.roomCode
    await this.leaveRoom()
    await this.disconnectLobby()
    if (!this.serverConfigured) return
    if (settings.value.server.mode === 'host' && this.server?.state !== 'running') {
      this.pendingRoom = code
      return // conecta quando o servidor local subir
    }
    await this.connectLobby()
    if (code) await this.joinRoom(code)
  }

  // ───────────── amigos na mesma rede ─────────────

  /** Entra no servidor de alguém encontrado na rede (sem precisar de link). */
  async connectToServer(address: string, invite: string, name: string): Promise<void> {
    const s = settings.value.server
    if (s.mode === 'client' && s.address === address && s.invite === invite) {
      void this.connectLobby()
      return
    }
    if (s.mode === 'host' && !confirm(`Você está hospedando um servidor. Para entrar no servidor de ${name}, o seu será desligado. Continuar?`)) {
      return
    }
    this.invites = this.invites.filter((i) => i.address !== address)
    await settings.set({ server: { mode: 'client', address, invite } })
    ui.toast(`Conectando ao servidor de ${name}…`, 'success')
  }

  async inviteNearby(peer: NearbyPeer): Promise<void> {
    const ok = await kami.discovery.invite(peer.ip)
    ui.toast(ok ? `Convite enviado para ${peer.name}` : 'Só dá para convidar quando você hospeda um servidor', ok ? 'success' : 'error')
  }

  dismissInvite(id: string): void {
    this.invites = this.invites.filter((i) => i.id !== id)
  }

  // ───────────── links de convite ─────────────

  async handleLink(link: JoinLink): Promise<void> {
    const s = settings.value.server
    const ownAddress = this.server?.publicAddress
    const isOwnServer = s.mode === 'host' && (!link.address || link.address === ownAddress)
    if (link.address && !isOwnServer && (link.address !== s.address || link.invite !== s.invite || s.mode !== 'client')) {
      await settings.set({ server: { mode: 'client', address: link.address, invite: link.invite ?? '' } })
      ui.toast(`Servidor configurado: ${link.address}`, 'success')
      // A reconexão acontece pelo onChanged; entra na sala logo depois.
      if (link.room) this.pendingRoom = link.room
      return
    }
    if (link.room) await this.joinRoom(link.room)
  }

  // ───────────── lobby (presença dos amigos) ─────────────

  async connectLobby(): Promise<void> {
    if (this.lobbyRetry) clearTimeout(this.lobbyRetry)
    this.lobbyRetry = null
    if (!this.serverConfigured || this.lobbyState === 'connecting') return
    await this.disconnectLobby()
    this.lobbyState = 'connecting'
    this.lobbyError = ''
    try {
      const info = await kami.server.connect(LOBBY_ROOM)
      const room = new Room({ adaptiveStream: false, dynacast: false })
      const refresh = (): void => this.refreshFriends()
      room
        .on(RoomEvent.ParticipantConnected, (p) => {
          refresh()
          if (settings.value.notifications.friendOnline) {
            void kami.app.notify('Kami Stream', `${displayName(p.name)} ficou online`)
          }
        })
        .on(RoomEvent.ParticipantDisconnected, refresh)
        .on(RoomEvent.ParticipantNameChanged, refresh)
        .on(RoomEvent.ParticipantAttributesChanged, (_changed, p) => {
          refresh()
          this.checkLive(p)
        })
        .on(RoomEvent.Disconnected, () => {
          if (this.lobby !== room) return
          this.lobby = null
          this.lobbyState = 'error'
          this.lobbyError = 'Conexão com o servidor perdida'
          this.friends = []
          this.scheduleLobbyRetry()
        })
      await room.connect(info.url, info.token, { autoSubscribe: false })
      this.lobby = room
      this.lobbyState = 'connected'
      for (const p of room.remoteParticipants.values()) if (p.attributes.status === 'live') this.knownLive.add(p.identity)
      await this.publishPresence()
      refresh()
      if (this.pendingRoom) {
        const code = this.pendingRoom
        this.pendingRoom = null
        await this.joinRoom(code)
      } else if (this.roomCode && this.roomState === 'error') {
        // O servidor voltou: entra de novo na sala em que você estava.
        await this.joinRoom(this.roomCode)
      }
    } catch (e) {
      this.lobbyState = 'error'
      this.lobbyError = (e as Error).message
      this.scheduleLobbyRetry()
    }
  }

  private scheduleLobbyRetry(): void {
    if (this.lobbyRetry) clearTimeout(this.lobbyRetry)
    this.lobbyRetry = setTimeout(() => void this.connectLobby(), 5000)
  }

  private async disconnectLobby(): Promise<void> {
    if (this.lobbyRetry) clearTimeout(this.lobbyRetry)
    this.lobbyRetry = null
    const lobby = this.lobby
    this.lobby = null
    this.friends = []
    this.lobbyState = 'idle'
    await lobby?.disconnect()
  }

  private refreshFriends(): void {
    if (!this.lobby) return
    const list: Friend[] = []
    for (const p of this.lobby.remoteParticipants.values()) {
      list.push({
        identity: p.identity,
        name: displayName(p.name),
        status: p.attributes.status === 'live' ? 'live' : 'online',
        room: p.attributes.room ?? ''
      })
    }
    list.sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'live' ? -1 : 1))
    this.friends = list
  }

  private checkLive(p: Participant): void {
    const live = p.attributes.status === 'live'
    const was = this.knownLive.has(p.identity)
    if (live && !was) {
      this.knownLive.add(p.identity)
      if (settings.value.notifications.friendLive && p.attributes.room !== this.roomCode) {
        void kami.app.notify(
          `${displayName(p.name)} está ao vivo!`,
          `Transmitindo na sala ${p.attributes.room}. Clique para assistir.`,
          { room: p.attributes.room }
        )
      }
    } else if (!live && was) this.knownLive.delete(p.identity)
  }

  private async publishPresence(): Promise<void> {
    if (!this.lobby) return
    await this.lobby.localParticipant
      .setAttributes({ status: this.sharing || this.cameraOn ? 'live' : 'online', room: this.roomCode ?? '' })
      .catch(() => undefined)
  }

  // ───────────── sala ─────────────

  async createRoom(): Promise<void> {
    await this.joinRoom(newRoomCode())
  }

  async joinRoom(rawCode: string, opts: { carry?: boolean; reconnect?: boolean } = {}): Promise<void> {
    const code = rawCode.trim().toUpperCase()
    if (!ROOM_CODE_RE.test(code)) {
      ui.toast('Código de sala inválido', 'error')
      return
    }
    if (this.roomCode === code && this.roomState === 'connected') return
    // Trocar de sala não derruba sua transmissão/câmera: elas são republicadas na sala nova.
    const carry = opts.carry ?? (!!this.room && (this.sharing || this.cameraOn))
    await this.leaveRoom({ keepMedia: carry, soft: opts.reconnect })
    this.roomCode = code
    this.roomState = 'connecting'
    this.roomError = ''
    try {
      const info = await kami.server.connect(code)
      // webAudioMix: o áudio passa pelo Web Audio, o que permite amplificar acima de 100%.
      const room = new Room({
        adaptiveStream: false,
        // Dynacast: pausa camadas do simulcast que nenhum amigo está recebendo (economiza GPU e upload).
        dynacast: true,
        disconnectOnPageLeave: true,
        // Se a conexão cair, a tela/câmera continuam vivas para serem republicadas na reconexão
        // (quando a pessoa para de propósito, o app mesmo encerra as faixas).
        stopLocalTrackOnUnpublish: false,
        webAudioMix: { audioContext: this.audioContext() }
      })
      const rebuild = (): void => this.rebuildStreams()
      room
        .on(RoomEvent.TrackSubscribed, (track, pub, participant) => this.onTrackSubscribed(track, pub.source, participant))
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          this.detachAudio(track)
          rebuild()
        })
        .on(RoomEvent.TrackMuted, rebuild)
        .on(RoomEvent.TrackUnmuted, rebuild)
        .on(RoomEvent.TrackPublished, rebuild)
        .on(RoomEvent.TrackUnpublished, rebuild)
        .on(RoomEvent.ParticipantConnected, rebuild)
        .on(RoomEvent.ParticipantDisconnected, rebuild)
        .on(RoomEvent.ParticipantNameChanged, rebuild)
        .on(RoomEvent.ParticipantAttributesChanged, rebuild)
        .on(RoomEvent.ConnectionQualityChanged, (q: ConnectionQuality, participant: Participant) => {
          const map: Record<string, NetQuality> = {
            [ConnectionQuality.Excellent]: 'excellent',
            [ConnectionQuality.Good]: 'good',
            [ConnectionQuality.Poor]: 'poor',
            [ConnectionQuality.Lost]: 'lost'
          }
          this.netQuality = { ...this.netQuality, [participant.identity]: map[q] ?? 'unknown' }
        })
        .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
          if (topic === 'control') {
            if (!participant) return
            try {
              this.receiveControl(JSON.parse(decoder.decode(payload)) as ControlMessage, participant)
            } catch {
              /* mensagem inválida */
            }
            return
          }
          if (topic !== 'draw') return
          try {
            this.receiveDraw(JSON.parse(decoder.decode(payload)) as DrawMessage)
          } catch {
            /* mensagem inválida */
          }
        })
        .on(RoomEvent.Reconnecting, () => (this.roomState = 'connecting'))
        .on(RoomEvent.Reconnected, () => (this.roomState = 'connected'))
        .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (this.room !== room) return
          this.room = null
          this.streams = []
          this.members = []
          // Tirado de propósito (mesma conta em outro lugar / removido): não insiste.
          if (reason === DisconnectReason.DUPLICATE_IDENTITY || reason === DisconnectReason.PARTICIPANT_REMOVED) {
            void this.stopShare()
            void this.stopCamera()
            this.roomState = 'error'
            this.roomError = 'Você foi desconectado da sala'
            return
          }
          // Caiu: a transmissão/câmera continuam vivas e voltam sozinhas quando reconectar.
          this.videoPub = null
          this.audioPub = null
          this.camPub = null
          this.roomState = 'connecting'
          this.roomError = ''
          this.scheduleRoomRetry()
        })
      await room.connect(info.url, info.token, { autoSubscribe: true })
      this.room = room
      this.roomState = room.state === ConnectionState.Connected ? 'connected' : 'connecting'
      await room.localParticipant.setAttributes(this.myAttributes()).catch(() => undefined)
      if (carry) await this.republish(room, !!opts.reconnect)
      this.rebuildStreams()
      await this.publishPresence()
      if (opts.reconnect) {
        if (!carry) ui.toast('Reconectado à sala', 'success', 2500)
        this.reconnectAttempt = 0
        this.reconnectSince = 0
      }
    } catch (e) {
      if (opts.reconnect && this.roomCode === code) {
        // Ainda sem conexão: tenta de novo mais tarde, sem derrubar a transmissão.
        this.room = null
        this.roomState = 'connecting'
        this.scheduleRoomRetry()
        return
      }
      this.roomState = 'error'
      this.roomError = (e as Error).message
      ui.toast(`Não foi possível entrar na sala: ${(e as Error).message}`, 'error', 6000)
      if (carry) {
        await this.stopShare()
        await this.stopCamera()
      }
    }
  }

  /** Publica de novo, numa sala nova, as faixas que já estavam sendo capturadas. */
  /** Lê se o envio da tela/câmera está limitado pela CPU ou pela internet e avisa a sala. */
  private async sampleLimits(): Promise<void> {
    const room = this.room
    if (!room) return
    const reason = async (pub: LocalTrackPublication | null): Promise<SendLimit> => {
      const track = pub?.videoTrack
      if (!track) return ''
      const report = await track.getRTCStatsReport().catch(() => undefined)
      if (!report) return ''
      // Camada que mais está enviando (no simulcast há várias).
      let best: { w: number; r: string } | null = null
      report.forEach((s: Record<string, unknown>) => {
        if (s.type !== 'outbound-rtp' || s.kind !== 'video') return
        const w = Number(s.frameWidth ?? 0)
        if (!best || w > best.w) best = { w, r: String(s.qualityLimitationReason ?? 'none') }
      })
      const r = (best as { w: number; r: string } | null)?.r
      return r === 'cpu' || r === 'bandwidth' ? r : ''
    }
    const screen = await reason(this.videoPub)
    const camera = await reason(this.camPub)
    if (screen === this.myLimit.screen && camera === this.myLimit.camera) return
    this.myLimit = { screen, camera }
    await room.localParticipant.setAttributes({ limit: screen, camLimit: camera }).catch(() => undefined)
    this.rebuildStreams()
  }

  private scheduleRoomRetry(): void {
    if (this.roomRetry) clearTimeout(this.roomRetry)
    const code = this.roomCode
    if (!code) return
    const now = Date.now()
    if (!this.reconnectSince) this.reconnectSince = now
    // Desiste depois de 10 minutos sem conseguir.
    if (now - this.reconnectSince > 10 * 60 * 1000) {
      this.reconnectAttempt = 0
      this.reconnectSince = 0
      void this.stopShare()
      void this.stopCamera()
      this.roomState = 'error'
      this.roomError = 'Não foi possível reconectar à sala'
      return
    }
    const delays = [1000, 2000, 4000, 8000, 15000]
    const delay = delays[this.reconnectAttempt] ?? 30000
    this.reconnectAttempt++
    this.roomRetry = setTimeout(() => {
      this.roomRetry = null
      if (this.roomCode !== code || this.room) return
      void this.joinRoom(code, { carry: this.sharing || this.cameraOn, reconnect: true })
    }, delay)
  }

  private async republish(room: Room, reconnected = false): Promise<void> {
    try {
      if (this.sharing && this.shareTrack) {
        this.videoPub = await this.publishScreenTrack(room, this.shareTrack)
        if (this.pcm) this.audioPub = await this.publishAudioTrack(room, this.pcm.track)
        await this.applyPrivacy()
      }
      if (this.cameraOn && this.camTrack) this.camPub = await this.publishCameraTrack(room, this.camTrack)
      ui.toast(reconnected ? 'Reconectado — sua transmissão voltou' : `Sua transmissão continua aqui na sala ${this.roomCode}`, 'success')
    } catch (e) {
      ui.toast(`Não foi possível levar sua transmissão: ${(e as Error).message}`, 'error', 6000)
    }
  }

  /** soft = troca interna (reconexão): mantém a tela da sala e as janelas flutuantes. */
  async leaveRoom(opts: { keepMedia?: boolean; soft?: boolean } = {}): Promise<void> {
    if (!opts.soft) {
      if (this.roomRetry) clearTimeout(this.roomRetry)
      this.roomRetry = null
      this.reconnectAttempt = 0
      this.reconnectSince = 0
    }
    if (opts.keepMedia) {
      // As publicações pertencem à sala antiga; as faixas de mídia continuam vivas.
      this.videoPub = null
      this.audioPub = null
      this.camPub = null
    } else {
      await this.stopShare()
      await this.stopCamera()
    }
    const room = this.room
    this.room = null
    for (const el of this.audioEls.values()) el.remove()
    this.audioEls.clear()
    this.audioTracks.clear()
    this.streams = []
    this.members = []
    if (!opts.soft) {
      this.roomCode = null
      this.roomState = 'idle'
      this.overlays = {}
      this.popouts = {}
    }
    if (Object.keys(this.controllers).length) kami.control.release()
    this.controllers = {}
    this.control = null
    await room?.disconnect(!opts.keepMedia)
    await this.publishPresence()
  }

  /**
   * Buffer de recepção: "smooth" segura ~150 ms de vídeo para absorver oscilações da rede
   * (a imagem não engasga), "low" reduz o atraso ao mínimo e "balanced" deixa o navegador decidir.
   */
  private applyBuffer(track: RemoteTrack): void {
    const r = track.receiver as (RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number | null }) | undefined
    if (!r) return
    const mode = settings.value.viewer.buffer
    try {
      r.jitterBufferTarget = mode === 'smooth' ? 150 : mode === 'low' ? 0 : null
      r.playoutDelayHint = mode === 'smooth' ? 0.15 : mode === 'low' ? 0 : null
    } catch {
      /* não suportado */
    }
  }

  private applyBufferToAll(): void {
    for (const p of this.room?.remoteParticipants.values() ?? []) {
      for (const pub of p.trackPublications.values()) if (pub.track) this.applyBuffer(pub.track)
    }
  }

  private onTrackSubscribed(track: RemoteTrack, source: Track.Source, participant: RemoteParticipant): void {
    this.applyBuffer(track)
    if (track instanceof RemoteAudioTrack && source === Track.Source.ScreenShareAudio) {
      // Cadeia: fonte → ganho (0–200%) → limitador (evita estourar acima de 100%) → saída.
      const ctx = this.audioContext()
      const gain = ctx.createGain()
      gain.gain.value = this.volumes[participant.identity] ?? 1
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -1
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.002
      limiter.release.value = 0.15
      const analyser = ctx.createAnalyser() // só observa (usado no diagnóstico de nível)
      analyser.fftSize = 2048
      track.setWebAudioPlugins([gain, limiter, analyser])
      const el = track.attach() as HTMLAudioElement
      el.style.display = 'none'
      document.body.appendChild(el)
      const key = track.sid ?? participant.identity
      this.audioEls.set(key, el)
      this.audioTracks.set(key, { identity: participant.identity, gain, analyser })
    }
    this.rebuildStreams()
  }

  private detachAudio(track: RemoteTrack): void {
    if (track.kind !== Track.Kind.Audio) return
    track.detach().forEach((el) => el.remove())
    if (track.sid) {
      this.audioEls.delete(track.sid)
      this.audioTracks.delete(track.sid)
    }
  }

  /** Volume de 0 a 2 (0% a 200%). Acima de 100% o som é amplificado via Web Audio. */
  setVolume(identity: string, volume: number): void {
    const v = Math.min(2, Math.max(0, volume))
    this.volumes[identity] = v
    const ctx = this.audioCtx
    for (const a of this.audioTracks.values()) {
      if (a.identity === identity && ctx) a.gain.gain.setTargetAtTime(v, ctx.currentTime, 0.03)
    }
  }

  /** Diagnóstico: nível RMS e pico (0..1) do áudio que está saindo de cada transmissão. */
  audioLevels(): { identity: string; rms: number; peak: number; gain: number }[] {
    const buf = new Float32Array(2048)
    return [...this.audioTracks.values()].map((a) => {
      a.analyser.getFloatTimeDomainData(buf)
      let sum = 0
      let peak = 0
      for (const v of buf) {
        sum += v * v
        peak = Math.max(peak, Math.abs(v))
      }
      return { identity: a.identity, rms: Math.sqrt(sum / buf.length), peak, gain: a.gain.gain.value }
    })
  }

  private audioContext(): AudioContext {
    this.audioCtx ??= new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })
    void this.audioCtx.resume()
    return this.audioCtx
  }

  rebuildStreams(): void {
    const room = this.room
    if (!room) {
      this.streams = []
      this.members = []
      return
    }
    const list: StreamView[] = []
    const myName = displayName(settings.value.profile.name)
    const showOwn = settings.value.viewer.showOwnPreview
    if (this.sharing && this.videoPub?.videoTrack && showOwn) {
      list.push({
        key: 'local',
        identity: room.localParticipant.identity,
        name: `${myName} (você)`,
        kind: 'screen',
        mirror: false,
        isLocal: true,
        track: this.videoPub.videoTrack,
        muted: this.privacy,
        allowDraw: settings.value.drawing.allowOnMyScreen,
        allowMouse: false,
        allowKeyboard: false,
        hasAudio: !!this.audioPub,
        limit: this.myLimit.screen
      })
    }
    if (this.cameraOn && this.camPub?.videoTrack && showOwn) {
      list.push({
        key: 'local-camera',
        identity: room.localParticipant.identity,
        name: `${myName} (sua câmera)`,
        kind: 'camera',
        mirror: settings.value.camera.mirror,
        isLocal: true,
        track: this.camPub.videoTrack,
        muted: false,
        allowDraw: false,
        allowMouse: false,
        allowKeyboard: false,
        hasAudio: false,
        limit: this.myLimit.camera
      })
    }
    const members: { identity: string; name: string }[] = [{ identity: room.localParticipant.identity, name: myName }]
    for (const p of room.remoteParticipants.values()) {
      members.push({ identity: p.identity, name: displayName(p.name) })
      const hasAudio = [...p.trackPublications.values()].some((pub) => pub.source === Track.Source.ScreenShareAudio)
      for (const pub of p.trackPublications.values()) {
        if (!pub.track) continue
        const isScreen = pub.source === Track.Source.ScreenShare
        const isCamera = pub.source === Track.Source.Camera
        if (!isScreen && !isCamera) continue
        list.push({
          key: `${p.identity}:${pub.trackSid}`,
          identity: p.identity,
          name: isCamera ? `${displayName(p.name)} · câmera` : displayName(p.name),
          kind: isCamera ? 'camera' : 'screen',
          mirror: false,
          isLocal: false,
          track: pub.track,
          muted: pub.isMuted,
          allowDraw: isScreen && p.attributes.allowDraw === '1',
          allowMouse: isScreen && p.attributes.allowMouse === '1',
          allowKeyboard: isScreen && p.attributes.allowKeyboard === '1',
          limit: ((isScreen ? p.attributes.limit : p.attributes.camLimit) ?? '') as SendLimit,
          hasAudio: isScreen && hasAudio
        })
      }
    }
    // Telas primeiro, câmeras depois.
    list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'screen' ? -1 : 1))
    this.streams = list
    this.members = members
    this.pruneControl(room)
  }

  // ───────────── transmissão ─────────────

  async startShare(source: CaptureSource): Promise<void> {
    if (this.starting) return
    this.starting = true
    let cleanup: (() => void) | null = null
    try {
      if (this.sharing) await this.stopShare()
      const q = resolveQuality(settings.value)

      // A captura precisa acontecer logo após o gesto do usuário (clique/atalho), antes de qualquer espera de rede.
      await kami.sources.select(source.id)
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: q.fps, max: q.fps } },
        audio: false
      })
      const raw = stream.getVideoTracks()[0]
      raw.contentHint = q.priority === 'motion' ? 'motion' : 'detail'
      let published = raw
      cleanup = () => raw.stop()
      if (source.region) {
        // Área da tela: captura em resolução nativa e recorta cada quadro.
        const cropped = cropTrack(raw, source.region)
        published = cropped.track
        cleanup = cropped.stop
      } else {
        const native = raw.getSettings()
        if (q.height > 0 && native.height && native.width && native.height > q.height) {
          const ratio = native.width / native.height
          await raw
            .applyConstraints({ width: { max: Math.round(q.height * ratio) }, height: { max: q.height }, frameRate: { max: q.fps } })
            .catch(() => undefined)
        }
      }

      if (!this.room) await this.createRoom()
      if (!this.room) {
        cleanup()
        return
      }
      const room = this.room as Room

      this.shareRaw = raw
      this.shareTrack = published
      this.shareCleanup = cleanup
      cleanup = null
      this.videoPub = await this.publishScreenTrack(room, published)
      raw.addEventListener('ended', () => {
        if (this.shareRaw === raw) void this.stopShare()
      })

      this.sharing = true
      this.shareSource = source
      // Controle remoto só vale para tela inteira: trocou para uma janela → encerra quem estiver controlando.
      if (source.kind !== 'screen') this.revokeControl(undefined, undefined, 'Só é possível controlar quando a tela inteira é compartilhada')
      void room.localParticipant.setAttributes(this.myAttributes()).catch(() => undefined)
      this.lastSource = source
      this.privacyManual = false
      this.audioMuted = false

      const region = source.region ? { x: source.region.x, y: source.region.y, w: source.region.w, h: source.region.h } : undefined
      await kami.share.started({ sourceId: source.id, kind: source.kind, displayId: source.displayId, region })
      if (settings.value.audio.share) await this.startAudio(source)
      this.rebuildStreams()
      await this.publishPresence()
      ui.toast('Você está ao vivo!', 'success')
    } catch (e) {
      const msg = (e as Error).message
      ui.toast(`Não foi possível transmitir: ${msg}`, 'error', 6000)
      cleanup?.()
      await this.stopShare()
    } finally {
      this.starting = false
    }
  }

  /**
   * Camadas extras (simulcast) para o servidor adaptar a qualidade de cada amigo à conexão dele.
   * Ordem: da menor para a maior. A camada principal é a do preset escolhido.
   */
  private simulcastLayers(track: MediaStreamTrack): VideoPreset[] {
    const q = resolveQuality(settings.value)
    if (!settings.value.quality.adaptive) return []
    const sourceH = track.getSettings().height || q.height || 1080
    const topH = q.height > 0 ? Math.min(q.height, sourceH) : sourceH
    const top = q.bitrateKbps * 1000
    const layers: VideoPreset[] = []
    // Camada "de emergência": leve, segura conexões ruins.
    if (topH >= 600) layers.push(new VideoPreset(640, 360, Math.min(1_200_000, top * 0.12), Math.min(q.fps, 30)))
    // Camada intermediária: 720p (ou 540p em capturas menores), mantendo o FPS para continuar fluido.
    if (topH >= 1000) layers.push(new VideoPreset(1280, 720, Math.min(5_000_000, top * 0.35), q.fps))
    else if (topH >= 760) layers.push(new VideoPreset(960, 540, Math.min(3_000_000, top * 0.25), q.fps))
    return layers
  }

  private publishScreenTrack(room: Room, track: MediaStreamTrack): Promise<LocalTrackPublication> {
    const q = resolveQuality(settings.value)
    const layers = this.simulcastLayers(track)
    const svc = q.codec === 'vp9' || q.codec === 'av1'
    return room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShare,
      name: 'screen',
      // H.264/H.265/VP8: versões separadas (simulcast). VP9/AV1: camadas dentro do mesmo fluxo (SVC).
      simulcast: !svc && layers.length > 0,
      screenShareSimulcastLayers: layers,
      videoCodec: q.codec,
      backupCodec: false,
      scalabilityMode: svc && settings.value.quality.adaptive ? 'L3T3_KEY' : 'L1T3',
      screenShareEncoding: { maxBitrate: q.bitrateKbps * 1000, maxFramerate: q.fps, priority: 'high' },
      degradationPreference: q.priority === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
    })
  }

  private publishAudioTrack(room: Room, track: MediaStreamTrack): Promise<LocalTrackPublication> {
    return room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShareAudio,
      name: 'screen-audio',
      audioPreset: { maxBitrate: settings.value.audio.bitrateKbps * 1000 },
      dtx: false,
      // Redundância: cada pacote leva uma cópia do anterior, então perdas isoladas não picotam o som.
      red: true,
      forceStereo: true
    })
  }

  private publishCameraTrack(room: Room, track: MediaStreamTrack): Promise<LocalTrackPublication> {
    const c = settings.value.camera
    return room.localParticipant.publishTrack(track, {
      source: Track.Source.Camera,
      name: 'camera',
      simulcast: false,
      videoCodec: 'h264',
      backupCodec: false,
      videoEncoding: { maxBitrate: c.height >= 1080 ? 6_000_000 : 3_000_000, maxFramerate: c.fps },
      degradationPreference: 'balanced'
    })
  }

  private async startAudio(source: CaptureSource): Promise<void> {
    const room = this.room
    if (!room) return
    try {
      this.pcm = await PcmBridge.create()
      await kami.audio.start(source.id)
      this.audioPub = await this.publishAudioTrack(room, this.pcm.track)
      this.audioActive = true
    } catch (e) {
      ui.toast(`Áudio indisponível: ${(e as Error).message}`, 'error', 6000)
      await this.stopAudio()
    }
  }

  private async stopAudio(): Promise<void> {
    const pub = this.audioPub
    this.audioPub = null
    this.audioActive = false
    if (pub?.track && this.room) await this.room.localParticipant.unpublishTrack(pub.track, true).catch(() => undefined)
    await kami.audio.stop()
    await this.pcm?.close()
    this.pcm = null
  }

  async stopShare(): Promise<void> {
    if (!this.sharing && !this.videoPub && !this.audioPub && !this.shareTrack) return
    const pub = this.videoPub
    this.videoPub = null
    this.sharing = false
    this.shareSource = null
    this.privacyManual = false
    this.privacyAuto = false
    await this.stopAudio()
    if (pub?.track && this.room) await this.room.localParticipant.unpublishTrack(pub.track, true).catch(() => undefined)
    pub?.track?.stop()
    this.shareCleanup?.()
    this.shareCleanup = null
    this.shareRaw = null
    this.shareTrack = null
    this.revokeControl(undefined, undefined, 'A transmissão terminou')
    void this.room?.localParticipant.setAttributes(this.myAttributes()).catch(() => undefined)
    await kami.share.stopped()
    this.rebuildStreams()
    await this.publishPresence()
  }

  // ───────────── câmera ─────────────

  private async openCamera(): Promise<MediaStreamTrack> {
    const c = settings.value.camera
    // Campo de visão amplo: modo 4:3 nativo (em câmeras simples o 16:9 é um corte do sensor).
    const wide = !!c.fx?.wide
    const video = (deviceId?: string): MediaTrackConstraints =>
      wide
        ? ({
            deviceId: deviceId ? { exact: deviceId } : undefined,
            width: { ideal: 640 },
            height: { ideal: 480 },
            aspectRatio: { ideal: 4 / 3 },
            frameRate: { ideal: c.fps, max: c.fps },
            resizeMode: 'none'
          } as MediaTrackConstraints)
        : {
            deviceId: deviceId ? { exact: deviceId } : undefined,
            width: { ideal: Math.round((c.height * 16) / 9) },
            height: { ideal: c.height },
            frameRate: { ideal: c.fps, max: c.fps }
          }
    try {
      return (await navigator.mediaDevices.getUserMedia({ audio: false, video: video(c.deviceId || undefined) })).getVideoTracks()[0]
    } catch (e) {
      // A câmera escolhida sumiu (desconectada): usa a padrão.
      if (c.deviceId && (e as Error).name === 'OverconstrainedError') {
        return (await navigator.mediaDevices.getUserMedia({ audio: false, video: video() })).getVideoTracks()[0]
      }
      throw e
    }
  }

  async startCamera(): Promise<void> {
    if (this.cameraOn || this.cameraStarting) return
    this.cameraStarting = true
    let mst: MediaStreamTrack | null = null
    try {
      mst = await this.openCamera()
      if (!this.room) await this.createRoom()
      if (!this.room) {
        mst.stop()
        return
      }
      const raw = mst
      const fxProc = new CameraProcessor(
        raw,
        () => settings.value.camera.fx,
        (msg) => ui.toast(msg, 'error', 6000)
      )
      // Faixa cortada/duplicada na lateral ao abrir (defeito de algumas câmeras): reabre sozinho.
      fxProc.onGlitch = () => {
        ui.toast('A câmera abriu com uma faixa bugada na lateral — reabrindo…', 'info', 4000)
        void fxProc.reopen(() => this.openCamera()).catch(() => undefined)
      }
      this.camFx = fxProc
      this.cameraFrozen = false
      const track = fxProc.track
      this.camTrack = track
      this.camPub = await this.publishCameraTrack(this.room, track)
      raw.addEventListener('ended', () => {
        if (this.camTrack === track) void this.stopCamera()
      })
      this.cameraOn = true
      this.rebuildStreams()
      await this.publishPresence()
    } catch (e) {
      const err = e as Error
      const msg =
        err.name === 'NotFoundError'
          ? 'nenhuma câmera encontrada'
          : err.name === 'NotReadableError'
            ? 'a câmera está em uso por outro programa'
            : err.message
      ui.toast(`Não foi possível ligar a câmera: ${msg}`, 'error', 6000)
      if (!this.camPub) {
        this.camFx?.stop()
        this.camFx = null
        mst?.stop()
        this.camTrack = null
      }
    } finally {
      this.cameraStarting = false
    }
  }

  async stopCamera(): Promise<void> {
    const pub = this.camPub
    const track = this.camTrack
    const fxProc = this.camFx
    this.camPub = null
    this.camTrack = null
    this.camFx = null
    this.cameraFrozen = false
    fxProc?.stop()
    if (!pub && !this.cameraOn && !track) return
    this.cameraOn = false
    if (pub?.track && this.room) await this.room.localParticipant.unpublishTrack(pub.track, true).catch(() => undefined)
    pub?.track?.stop()
    track?.stop()
    this.rebuildStreams()
    await this.publishPresence()
  }

  /** Fecha e abre a câmera de novo sem tirar a transmissão do ar (corrige imagem bugada). */
  async reopenCamera(): Promise<void> {
    if (!this.camFx) return
    try {
      await this.camFx.reopen(() => this.openCamera())
      ui.toast('Câmera reaberta', 'success', 2000)
    } catch (e) {
      ui.toast(`Não foi possível reabrir a câmera: ${(e as Error).message}`, 'error', 5000)
    }
  }

  /** Congela/descongela a imagem da câmera (os amigos veem o último quadro parado). */
  setCameraFrozen(on: boolean): void {
    this.camFx?.setFrozen(on)
    this.cameraFrozen = !!this.camFx && on
  }

  /** Foto do quadro atual da câmera (já enquadrado), para as miniaturas de filtro. */
  async cameraSnapshot(): Promise<string | null> {
    return (await this.camFx?.snapshot()) ?? null
  }

  async toggleCamera(): Promise<void> {
    if (this.cameraOn) await this.stopCamera()
    else await this.startCamera()
  }

  /** Reaplica dispositivo/resolução da câmera reabrindo-a. */
  async restartCamera(): Promise<void> {
    if (!this.cameraOn) return
    await this.stopCamera()
    await this.startCamera()
  }

  /** Troca qualidade/codec ao vivo republicando a fonte atual. */
  async restartShare(): Promise<void> {
    if (this.sharing && this.shareSource) await this.startShare(this.shareSource)
  }

  async togglePrivacy(): Promise<void> {
    if (!this.sharing) return
    this.privacyManual = !this.privacyManual
    await this.applyPrivacy()
    ui.toast(this.privacy ? 'Privacidade ativada: seus amigos não veem sua tela' : 'Privacidade desativada', 'info', 2500)
  }

  private async applyPrivacy(): Promise<void> {
    if (!this.videoPub) return
    if (this.privacy) await this.videoPub.mute()
    else await this.videoPub.unmute()
    await this.applyAudioMute()
    this.rebuildStreams()
  }

  async toggleAudio(): Promise<void> {
    if (!this.sharing) return
    this.audioMuted = !this.audioMuted
    await this.applyAudioMute()
    ui.toast(this.audioMuted ? 'Áudio da transmissão silenciado' : 'Áudio da transmissão ativado', 'info', 2000)
  }

  private async applyAudioMute(): Promise<void> {
    if (!this.audioPub) return
    const mute = this.audioMuted || (this.privacy && settings.value.privacy.muteAudio)
    if (mute) await this.audioPub.mute()
    else await this.audioPub.unmute()
  }

  // ───────────── desenho ─────────────

  onDraw(cb: DrawListener): () => void {
    this.drawListeners.add(cb)
    return () => this.drawListeners.delete(cb)
  }

  private receiveDraw(msg: DrawMessage): void {
    for (const cb of this.drawListeners) cb(msg)
    const forMe = msg.to === this.me || msg.to === '*'
    if (forMe && this.sharing && settings.value.drawing.allowOnMyScreen) kami.draw.toLocalLayer(msg)
  }

  sendDraw(msg: DrawMessage): void {
    this.receiveDraw(msg)
    void this.room?.localParticipant
      .publishData(encoder.encode(JSON.stringify(msg)), { reliable: true, topic: 'draw' })
      .catch(() => undefined)
  }

  clearDrawings(): void {
    this.sendDraw({ t: 'clear', to: '*', from: this.me })
    if (this.sharing) this.sendDraw({ t: 'clear', to: this.me, from: this.me })
  }

  newDrawId(): string {
    return randomId()
  }

  // ───────────── controle remoto ─────────────

  /** O controle remoto só é oferecido quando a tela inteira está sendo transmitida (nunca uma janela/app). */
  private get controlScreen(): boolean {
    return this.sharing && this.shareSource?.kind === 'screen'
  }

  private myAttributes(): Record<string, string> {
    const c = settings.value.control
    return {
      allowDraw: settings.value.drawing.allowOnMyScreen ? '1' : '0',
      allowMouse: c.allowMouse && this.controlScreen ? '1' : '0',
      allowKeyboard: c.allowKeyboard && this.controlScreen ? '1' : '0'
    }
  }

  private sendControl(to: string, msg: ControlMessage, reliable = true): void {
    void this.room?.localParticipant
      .publishData(encoder.encode(JSON.stringify(msg)), { reliable, topic: 'control', destinationIdentities: [to] })
      .catch(() => undefined)
  }

  /** Quem assiste: pede para controlar o mouse ou o teclado de quem transmite. */
  startControl(identity: string, name: string, kind: ControlKind): void {
    if (this.control && this.control.identity !== identity) this.stopControl()
    const cur = this.control ?? { identity, name, mouse: false, keyboard: false }
    this.control = { ...cur, [kind]: true }
    this.sendControl(identity, { t: 'start', kind })
  }

  /** Quem assiste: larga o controle (de um tipo ou de tudo). */
  stopControl(kind?: ControlKind): void {
    const c = this.control
    if (!c) return
    this.sendControl(c.identity, { t: 'stop', kind })
    const next = kind ? { ...c, [kind]: false } : { ...c, mouse: false, keyboard: false }
    this.control = next.mouse || next.keyboard ? next : null
  }

  /** Quem assiste: envia um movimento/clique/tecla. Movimentos vão pelo canal rápido (sem reenvio). */
  sendControlInput(msg: Extract<ControlMessage, { t: 'move' | 'button' | 'wheel' | 'key' | 'rel' }>): void {
    const c = this.control
    if (!c) return
    if (msg.t === 'key' ? !c.keyboard : !c.mouse) return
    this.sendControl(c.identity, msg, msg.t !== 'move' && msg.t !== 'rel')
  }

  /** Quem transmite: encerra o controle de alguém (ou de todos). */
  revokeControl(identity?: string, kind?: ControlKind, reason?: string): void {
    const next = { ...this.controllers }
    let changed = false
    for (const [id, c] of Object.entries(this.controllers)) {
      if (identity && id !== identity) continue
      const after = kind ? { ...c, [kind]: false } : { ...c, mouse: false, keyboard: false }
      if (after.mouse === c.mouse && after.keyboard === c.keyboard) continue
      changed = true
      this.sendControl(id, { t: 'revoked', kind, reason })
      if (after.mouse || after.keyboard) next[id] = after
      else delete next[id]
    }
    if (!changed) return
    this.controllers = next
    kami.control.release()
  }

  private receiveControl(msg: ControlMessage, from: RemoteParticipant): void {
    const id = from.identity
    const name = displayName(from.name)
    const c = settings.value.control
    switch (msg.t) {
      // ── lado de quem transmite ──
      case 'start': {
        const kind: ControlKind = msg.kind === 'keyboard' ? 'keyboard' : 'mouse'
        const allowed = kind === 'mouse' ? c.allowMouse : c.allowKeyboard
        if (!this.controlScreen || !allowed) {
          this.sendControl(id, {
            t: 'revoked',
            kind,
            reason: !this.sharing
              ? 'Não há tela sendo transmitida'
              : !this.controlScreen
                ? 'Só é possível controlar quando a tela inteira é compartilhada'
                : `O controle do ${kind === 'mouse' ? 'mouse' : 'teclado'} está desativado`
          })
          return
        }
        const prev = this.controllers[id] ?? { name, mouse: false, keyboard: false }
        this.controllers = { ...this.controllers, [id]: { ...prev, name, [kind]: true } }
        this.sendControl(id, { t: 'granted', kind })
        if (!prev[kind]) ui.toast(`${name} está controlando seu ${kind === 'mouse' ? 'mouse' : 'teclado'}`, 'info', 5000)
        return
      }
      case 'stop': {
        const prev = this.controllers[id]
        if (!prev) return
        const after = msg.kind ? { ...prev, [msg.kind]: false } : { ...prev, mouse: false, keyboard: false }
        const next = { ...this.controllers }
        if (after.mouse || after.keyboard) next[id] = after
        else delete next[id]
        this.controllers = next
        kami.control.release()
        return
      }
      case 'move':
      case 'rel':
      case 'button':
      case 'wheel':
      case 'key': {
        const ctl = this.controllers[id]
        if (!ctl || !this.controlScreen || this.privacy) return
        if (msg.t === 'key' ? !ctl.keyboard || !c.allowKeyboard : !ctl.mouse || !c.allowMouse) return
        kami.control.input(msg)
        return
      }
      // ── lado de quem controla ──
      case 'granted':
        if (this.control?.identity === id) {
          ui.toast(`Controlando o ${msg.kind === 'mouse' ? 'mouse' : 'teclado'} de ${name} — aperte Esc 3× para sair`, 'success', 5000)
        }
        return
      case 'revoked': {
        const cur = this.control
        if (!cur || cur.identity !== id) return
        const next = msg.kind ? { ...cur, [msg.kind]: false } : { ...cur, mouse: false, keyboard: false }
        this.control = next.mouse || next.keyboard ? next : null
        ui.toast(msg.reason ?? `${name} encerrou o controle`, 'info', 5000)
        return
      }
    }
  }

  /** Remove controles de quem saiu da sala / parou de transmitir. */
  private pruneControl(room: Room): void {
    const gone = Object.keys(this.controllers).filter((id) => !room.remoteParticipants.has(id))
    if (gone.length) {
      const next = { ...this.controllers }
      for (const id of gone) delete next[id]
      this.controllers = next
      kami.control.release()
    }
    const c = this.control
    if (c && !this.streams.some((s) => s.identity === c.identity && s.kind === 'screen' && !s.isLocal)) {
      this.control = null
      ui.toast(`A transmissão de ${c.name} terminou — controle remoto encerrado`, 'info', 4000)
    }
  }
}

export const session = new Session()
