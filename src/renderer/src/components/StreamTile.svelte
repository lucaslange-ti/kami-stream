<script lang="ts">
  import Icon from './Icon.svelte'
  import DrawCanvas from './DrawCanvas.svelte'
  import StatsBadge from './StatsBadge.svelte'
  import ControlLayer from './ControlLayer.svelte'
  import EmojiPicker from './EmojiPicker.svelte'
  import { EMOJI_BY_ID, emojiUrl } from '../../../shared/emojis'
  import { sortEmojis } from '../lib/emojis'
  import { session, type StreamView } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'
  import { closeOverlay, openOverlay, setOverlayPrivacy } from '../lib/overlay'
  import { closePopout, focusPopout, openPopout } from '../lib/popout'

  let {
    view,
    focused = false,
    compact = false,
    popout = false,
    onfocus
  }: {
    view: StreamView
    focused?: boolean
    compact?: boolean
    /** true quando este tile é o conteúdo de uma janela separada. */
    popout?: boolean
    onfocus: () => void
  } = $props()

  let tileEl = $state<HTMLDivElement>()
  let videoEl = $state<HTMLVideoElement>()
  let drawing = $state(false)
  // Emojis: escolhe no seletor e clica na tela para colar.
  let placing = $state(false)
  let pickerOpen = $state(false)
  let selectedEmoji = $state<string | null>(null)
  const selectedInfo = $derived(selectedEmoji ? (EMOJI_BY_ID.get(selectedEmoji) ?? null) : null)
  /** Algum modo que usa o mouse sobre o vídeo: a barra sai de cima do vídeo. */
  const busyPointer = $derived(drawing || placing)

  function pickEmoji(id: string): void {
    selectedEmoji = id
    pickerOpen = false
    placing = true
    drawing = false
    if (ctl?.mouse) session.stopControl('mouse')
  }

  function toggleEmojiTool(): void {
    if (placing) {
      placing = false
      pickerOpen = false
      return
    }
    if (!pickerOpen && !selectedEmoji) {
      const s = sortEmojis(settings.value.drawing.emojiFavorites, settings.value.drawing.emojiUsage)
      selectedEmoji = (s.favorites[0] ?? s.others[0])?.id ?? null
    }
    pickerOpen = !pickerOpen
  }
  // null = segue a configuração "Mostrar estatísticas"; o botão sobrepõe a configuração neste tile.
  let statsOverride = $state<boolean | null>(null)

  const inOverlay = $derived(!!session.overlays[view.key])
  /** A transmissão foi para uma janela separada (e este é o tile que ficou no app). */
  const inPopout = $derived(!popout && !!session.popouts[view.key])
  const elsewhere = $derived(inOverlay || inPopout)
  const showStats = $derived(statsOverride ?? settings.value.viewer.showStats)
  const canDraw = $derived(settings.value.drawing.enabled && view.allowDraw)
  const volume = $derived(session.volumes[view.identity] ?? 1)

  // ───── controle remoto (eu controlando quem transmite) ─────
  const canControl = $derived(!view.isLocal && view.kind === 'screen' && !view.muted && !elsewhere)
  const ctl = $derived(session.control?.identity === view.identity ? session.control : null)
  const controllingMouse = $derived(!!ctl?.mouse && canControl)
  const controllingKeyboard = $derived(!!ctl?.keyboard && canControl)

  /** Modo jogo: cursor preso no vídeo (Pointer Lock). */
  let mouseLocked = $state(false)
  const gameMode = $derived(settings.value.control.gameMode)

  function toggleControl(kind: 'mouse' | 'keyboard'): void {
    if (ctl?.[kind]) session.stopControl(kind)
    else {
      if (kind === 'mouse') {
        drawing = false
        placing = false
      }
      session.startControl(view.identity, view.name, kind)
    }
  }

  // Teclado: enquanto eu controlo, as teclas vão para quem transmite. Esc 3× seguidos encerra tudo
  // (também vale só com o mouse), para ninguém ficar "preso" na tela do outro.
  $effect(() => {
    if (!ctl || !canControl || !tileEl) return
    const win = tileEl.ownerDocument.defaultView
    if (!win) return
    const heldKeys = new Set<string>()
    let escTimes: number[] = []
    const releaseKeys = (): void => {
      for (const code of heldKeys) session.sendControlInput({ t: 'key', code, down: false })
      heldKeys.clear()
    }
    const onKey = (e: KeyboardEvent, down: boolean): void => {
      if (down && e.code === 'Escape' && !e.repeat) {
        const now = performance.now()
        escTimes = [...escTimes.filter((t) => now - t < 1500), now]
        if (escTimes.length >= 3) {
          e.preventDefault()
          e.stopPropagation()
          releaseKeys()
          session.stopControl()
          ui.toast('Controle remoto encerrado (Esc 3×)', 'info', 3000)
          return
        }
      }
      if (!session.control?.keyboard) return
      e.preventDefault()
      e.stopPropagation()
      if (down) heldKeys.add(e.code)
      else if (!heldKeys.delete(e.code)) return
      session.sendControlInput({ t: 'key', code: e.code, down })
    }
    const keydown = (e: KeyboardEvent): void => onKey(e, true)
    const keyup = (e: KeyboardEvent): void => onKey(e, false)
    win.addEventListener('keydown', keydown, true)
    win.addEventListener('keyup', keyup, true)
    win.addEventListener('blur', releaseKeys)
    return () => {
      releaseKeys()
      win.removeEventListener('keydown', keydown, true)
      win.removeEventListener('keyup', keyup, true)
      win.removeEventListener('blur', releaseKeys)
    }
  })

  $effect(() => {
    const el = videoEl
    const track = view.track
    if (!el || elsewhere) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
  })

  $effect(() => {
    setOverlayPrivacy(view.key, view.muted)
  })

  $effect(() => {
    if (!canDraw) {
      drawing = false
      placing = false
      pickerOpen = false
    }
  })

  function toggleOverlay(): void {
    if (inOverlay) {
      closeOverlay(view.key)
      return
    }
    const ok = openOverlay(
      view.key,
      view.track.mediaStreamTrack,
      view.name,
      () => {
        session.overlays = { ...session.overlays, [view.key]: false }
      },
      view.mirror
    )
    if (ok) {
      session.overlays = { ...session.overlays, [view.key]: true }
      setOverlayPrivacy(view.key, view.muted)
    } else ui.toast('Não foi possível abrir a sobreposição', 'error')
  }

  function togglePopout(): void {
    if (popout || inPopout) {
      closePopout(view.key)
      return
    }
    if (inOverlay) closeOverlay(view.key)
    const ok = openPopout(view.key, () => {
      session.popouts = { ...session.popouts, [view.key]: false }
    })
    if (ok) session.popouts = { ...session.popouts, [view.key]: true }
    else ui.toast('Não foi possível abrir a janela separada', 'error')
  }

  let lastVolume = 1
  function toggleMute(): void {
    if (volume > 0) {
      lastVolume = volume
      session.setVolume(view.identity, 0)
    } else session.setVolume(view.identity, lastVolume || 1)
  }

  function fullscreen(): void {
    // O tile pode estar numa janela separada: usa o documento dele, não o da janela principal.
    const doc = tileEl?.ownerDocument ?? document
    if (doc.fullscreenElement) void doc.exitFullscreen()
    else void tileEl?.requestFullscreen()
  }

  // A barra aparece quando o mouse se mexe e some depois de um tempo parado
  // (em tela cheia o mouse está sempre "em cima" do vídeo, então :hover não serve).
  const IDLE_MS = 2500
  let pointerActive = $state(false)
  let overControls = $state(false)
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  function wake(): void {
    pointerActive = true
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => (pointerActive = false), IDLE_MS)
  }

  function sleep(): void {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    pointerActive = false
  }

  $effect(() => () => {
    if (idleTimer) clearTimeout(idleTimer)
  })
</script>

<div
  class="tile"
  class:compact
  class:focused
  class:popout
  class:docked={busyPointer || controllingMouse}
  class:idle={!pointerActive && !overControls && !busyPointer && !controllingMouse && !pickerOpen}
  bind:this={tileEl}
  ondblclick={() => !busyPointer && !controllingMouse && fullscreen()}
  onpointermove={wake}
  onpointerdown={wake}
  onpointerleave={sleep}
  role="group"
  aria-label={view.name}
>
  <div class="screen">
  {#if inPopout}
    <div class="placeholder">
      <Icon name="external" size={28} stroke={1.5} />
      <span>Em janela separada</span>
      <div class="placeholder-actions">
        <button class="btn sm" onclick={() => focusPopout(view.key)}>Mostrar janela</button>
        <button class="btn sm" onclick={togglePopout}>Trazer de volta</button>
      </div>
    </div>
  {:else if inOverlay}
    <div class="placeholder">
      <Icon name="pip" size={28} stroke={1.5} />
      <span>Em sobreposição</span>
      <button class="btn sm" onclick={toggleOverlay}>Trazer de volta</button>
    </div>
  {:else}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={videoEl} class:mirror={view.mirror} autoplay playsinline muted></video>
    {#if !view.muted && view.kind === 'screen'}
      <DrawCanvas video={videoEl} target={view.identity} active={busyPointer} emoji={placing ? selectedEmoji : null} />
    {/if}
    {#if controllingMouse}
      <ControlLayer video={videoEl} game={settings.value.control.gameMode} onlock={(l) => (mouseLocked = l)} />
    {/if}
  {/if}

  {#if view.muted}
    <div class="placeholder privacy">
      <Icon name="eyeOff" size={28} stroke={1.5} />
      <span>{view.isLocal ? 'Privacidade ativada — seus amigos não veem sua tela' : 'Transmissão pausada'}</span>
    </div>
  {/if}

  <div class="label">
    {#if view.kind === 'camera'}<Icon name="video" size={13} />{:else if !view.isLocal}<span class="dot live"></span>{/if}
    <span class="name">{view.name}</span>
  </div>

  {#if ctl && canControl}
    <div class="control-badge" aria-live="polite">
      Controlando {ctl.mouse && ctl.keyboard ? 'mouse e teclado' : ctl.mouse ? 'o mouse' : 'o teclado'} de {view.name} · aperte
      <b>Esc 3×</b> para parar
    </div>
  {/if}

  {#if showStats && !compact && !elsewhere}
    <StatsBadge track={view.track} local={view.isLocal} />
  {/if}
  </div>

  <div
    class="controls"
    class:show={pointerActive || overControls || pickerOpen}
    role="toolbar"
    tabindex="-1"
    onpointerenter={() => (overControls = true)}
    onpointerleave={() => (overControls = false)}
  >
    {#if !view.isLocal && view.hasAudio && !compact}
      <div class="volume">
        <button class="btn icon sm ghost" title={volume > 0 ? 'Silenciar' : 'Ativar som'} onclick={toggleMute}>
          <Icon name={volume > 0 ? 'volume' : 'volumeOff'} size={16} />
        </button>
        <input
          type="range"
          min="0"
          max="2"
          step="0.05"
          list="volume-ticks"
          value={volume}
          class:boost={volume > 1}
          oninput={(e) => session.setVolume(view.identity, Number((e.target as HTMLInputElement).value))}
          aria-label="Volume"
          title="Volume (duplo clique volta para 100%)"
          ondblclick={() => session.setVolume(view.identity, 1)}
        />
        <datalist id="volume-ticks"><option value="1"></option></datalist>
        <span class="pct" class:boost={volume > 1}>{Math.round(volume * 100)}%</span>
      </div>
    {/if}
    {#if drawing}
      <!-- Com o pincel ativo a barra fica encaixada embaixo do vídeo, sem cobrir a área de desenho. -->
      <span class="drawing-hint" title="Arraste para riscar, clique para marcar um ponto">
        <Icon name="pen" size={13} /> <span class="hint-text">Desenhando — arraste para riscar, clique para marcar</span>
      </span>
    {/if}
    {#if placing && selectedInfo}
      <button class="btn sm emoji-current" data-emoji-toggle title="Trocar emoji" onclick={() => (pickerOpen = !pickerOpen)}>
        <img src={emojiUrl(selectedInfo)} alt={selectedInfo.name} draggable="false" />
      </button>
      <span class="drawing-hint" title="Clique na tela para colar o emoji (some em 3 s)">
        <span class="hint-text">Clique na tela para colar · some em 3 s</span>
      </span>
    {/if}
    {#if busyPointer}
      <button
        class="btn sm"
        title="Apagar os seus desenhos e emojis"
        onclick={() => session.sendDraw({ t: 'clear', to: '*', from: session.me })}
      >
        <Icon name="eraser" size={14} /> <span class="hint-text">Limpar meus</span>
      </button>
    {/if}
    {#if ctl && canControl && !busyPointer}
      <span class="drawing-hint" title="Aperte Esc 3 vezes seguidas para sair do controle">
        <Icon name={ctl.keyboard ? 'keyboard' : 'mouse'} size={13} />
        <span class="hint-text">
          {#if controllingMouse && gameMode}
            {mouseLocked ? 'Modo jogo — Esc solta o mouse' : 'Modo jogo — clique no vídeo para prender o mouse'}
          {:else}
            Controlando {ctl.mouse && ctl.keyboard ? 'mouse e teclado' : ctl.mouse ? 'o mouse' : 'o teclado'} — Esc 3× para sair
          {/if}
        </span>
      </span>
      {#if controllingMouse}
        <button
          class="btn sm"
          class:on={gameMode}
          title="Modo jogo: para jogos em que o mouse controla a câmera (o cursor fica preso no vídeo e só o movimento é enviado)"
          onclick={() => settings.set({ control: { gameMode: !gameMode } })}
        >
          <Icon name="gamepad" size={15} /> <span class="hint-text">Modo jogo</span>
        </button>
        {#if gameMode}
          <label class="sens" title="Sensibilidade do mouse no modo jogo">
            <span class="hint-text">Sensib.</span>
            <input
              type="range"
              min="0.1"
              max="5"
              step="0.05"
              value={settings.value.control.gameSensitivity}
              oninput={(e) => settings.set({ control: { gameSensitivity: Number((e.target as HTMLInputElement).value) } })}
              ondblclick={() => settings.set({ control: { gameSensitivity: 1 } })}
            />
            <span class="pct">{settings.value.control.gameSensitivity.toFixed(2)}×</span>
          </label>
        {/if}
      {/if}
    {/if}
    <div class="spacer"></div>
    {#if canControl && !compact && view.allowMouse}
      <button
        class="btn icon sm"
        class:on={controllingMouse}
        title={controllingMouse ? 'Parar de controlar o mouse' : 'Controlar o mouse de ' + view.name}
        onclick={() => toggleControl('mouse')}
      >
        <Icon name="mouse" size={15} />
      </button>
    {/if}
    {#if canControl && !compact && view.allowKeyboard}
      <button
        class="btn icon sm"
        class:on={controllingKeyboard}
        title={controllingKeyboard ? 'Parar de controlar o teclado' : 'Controlar o teclado de ' + view.name}
        onclick={() => toggleControl('keyboard')}
      >
        <Icon name="keyboard" size={15} />
      </button>
    {/if}
    {#if canDraw && !compact && !elsewhere && !view.muted}
      <button
        class="btn icon sm"
        class:on={drawing}
        title="Desenhar na tela"
        onclick={() => {
          drawing = !drawing
          if (drawing) {
            placing = false
            pickerOpen = false
            if (ctl?.mouse) session.stopControl('mouse')
          }
        }}
      >
        <Icon name="pen" size={15} />
      </button>
      <button
        class="btn icon sm"
        class:on={placing || pickerOpen}
        data-emoji-toggle
        title={placing ? 'Parar de colar emojis' : 'Emojis'}
        onclick={toggleEmojiTool}
      >
        <Icon name="smile" size={15} />
      </button>
    {/if}
    {#if view.isLocal && view.kind === 'camera'}
      <button class="btn icon sm" class:on={ui.cameraFxOpen} title="Efeitos da câmera" onclick={() => (ui.cameraFxOpen = !ui.cameraFxOpen)}>
        <Icon name="sparkles" size={15} />
      </button>
    {/if}
    {#if !compact}
      <button class="btn icon sm" class:on={showStats} title="Estatísticas" onclick={() => (statsOverride = !showStats)}>
        <Icon name="activity" size={15} />
      </button>
    {/if}
    {#if !popout && !inPopout}
      <button class="btn icon sm" class:on={inOverlay} title="Sobreposição (janela flutuante)" onclick={toggleOverlay}>
        <Icon name="pip" size={15} />
      </button>
    {/if}
    <button
        class="btn icon sm"
        class:on={inPopout}
        title={popout ? 'Devolver ao app (fecha esta janela)' : inPopout ? 'Trazer de volta ao app' : 'Abrir em janela separada'}
        onclick={togglePopout}
      >
        <Icon name="external" size={15} />
      </button>
    {#if !popout}
      <button class="btn icon sm" title={focused ? 'Voltar à grade' : 'Destacar'} onclick={onfocus}>
        <Icon name={focused ? 'shrink' : 'expand'} size={15} />
      </button>
    {/if}
    {#if !compact}
      <button class="btn icon sm" title="Tela cheia" onclick={fullscreen}>
        <Icon name="maximize" size={15} />
      </button>
    {/if}
  </div>
  {#if pickerOpen && canDraw && !elsewhere}
    <EmojiPicker selected={selectedEmoji} onpick={pickEmoji} onclose={() => (pickerOpen = false)} />
  {/if}
</div>

<style>
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    border-radius: var(--r-lg);
    overflow: hidden;
    background: #050508;
    border: 1px solid var(--border);
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.35);
    animation: fade-in 0.25s ease;
  }
  .tile.compact {
    border-radius: var(--r);
  }
  .tile:fullscreen,
  .tile.popout {
    border-radius: 0;
    border: 0;
    box-shadow: none;
  }
  .screen {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #000;
  }
  video.mirror {
    transform: scaleX(-1);
  }
  .placeholder {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-2);
    background: radial-gradient(circle at 50% 40%, color-mix(in oklab, var(--accent) 14%, #0a0a10), #07070b);
    text-align: center;
    padding: 16px;
    z-index: 2;
  }
  /* Aviso discreto, quase transparente, enquanto controlo o computador de quem transmite. */
  .control-badge {
    position: absolute;
    z-index: 4;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 220px);
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 11.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: rgba(255, 255, 255, 0.85);
    background: rgba(8, 8, 14, 0.32);
    border: 1px solid rgba(255, 255, 255, 0.1);
    opacity: 0.75;
    pointer-events: none;
  }
  .control-badge b {
    color: #fde68a;
  }
  .placeholder-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: center;
  }
  .placeholder.privacy {
    z-index: 3;
  }
  .label {
    position: absolute;
    z-index: 4;
    top: 10px;
    left: 10px;
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: calc(100% - 20px);
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(8, 8, 14, 0.62);
    backdrop-filter: blur(10px);
    border: 1px solid rgba(255, 255, 255, 0.1);
    font-size: 12px;
    font-weight: 600;
    /* não atrapalha o pincel */
    pointer-events: none;
  }
  .label .dot {
    width: 7px;
    height: 7px;
  }
  .name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .controls {
    position: absolute;
    z-index: 5;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px;
    border-radius: var(--r);
    background: rgba(10, 10, 16, 0.7);
    backdrop-filter: blur(14px);
    border: 1px solid rgba(255, 255, 255, 0.1);
    opacity: 0;
    transform: translateY(6px);
    transition:
      opacity 0.16s,
      transform 0.16s;
  }
  /* Foco só conta quando vem do teclado: depois de um clique o botão
     continua focado e a barra ficaria presa na tela. */
  .controls.show,
  .tile:has(:focus-visible) .controls {
    opacity: 1;
    transform: none;
  }
  .controls:not(.show) {
    pointer-events: none;
  }
  .tile:has(:focus-visible) .controls {
    pointer-events: auto;
  }
  /* Desenhando: a barra sai de cima do vídeo e vira uma faixa fixa logo abaixo dele. */
  .tile.docked .controls {
    position: static;
    flex: none;
    margin: 6px;
    opacity: 1;
    transform: none;
    pointer-events: auto;
    background: var(--solid);
    backdrop-filter: none;
  }
  .tile.idle:fullscreen {
    cursor: none;
  }
  .compact .controls {
    left: 4px;
    right: 4px;
    bottom: 4px;
  }
  .controls .btn {
    background: transparent;
    border-color: transparent;
  }
  .controls .btn:hover {
    background: rgba(255, 255, 255, 0.1);
  }
  .controls .btn.on {
    background: var(--accent-soft);
  }
  .spacer {
    flex: 1;
  }
  .volume {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .volume input {
    width: 110px;
    accent-color: var(--accent);
  }
  .volume input.boost {
    accent-color: var(--warn);
  }
  .pct {
    min-width: 38px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--text-2);
  }
  .pct.boost {
    color: var(--warn);
    font-weight: 600;
  }
  .sens {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-2);
  }
  .sens input {
    width: 100px;
    accent-color: var(--accent);
  }
  .emoji-current {
    padding: 2px 6px;
  }
  .emoji-current img {
    height: 22px;
    width: auto;
    display: block;
  }
  .drawing-hint {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 0 8px;
    font-size: 12px;
    color: var(--accent-text);
    white-space: nowrap;
    overflow: hidden;
  }
  .hint-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile.docked .controls .btn.sm:not(.icon) {
    background: var(--surface-2);
  }
  @media (max-width: 700px) {
    .hint-text {
      display: none;
    }
  }
</style>
