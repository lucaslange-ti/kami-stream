<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import Icon, { type IconName } from '../Icon.svelte'
  import Toggle from '../Toggle.svelte'
  import Row from './Row.svelte'
  import AppList from './AppList.svelte'
  import HotkeyRow from './HotkeyRow.svelte'
  import CameraSettings from './CameraSettings.svelte'
  import { kami } from '../../lib/api'
  import { settings } from '../../lib/settings.svelte'
  import { session } from '../../lib/session.svelte'
  import { copyText, ui, type SettingsSection } from '../../lib/ui.svelte'
  import {
    DEFAULT_NAME,
    HOTKEY_LABELS,
    parseJoinLink,
    QUALITY_PRESETS,
    type HotkeyAction,
    type QualityPresetId,
    type QualitySpec
  } from '../../../../shared/types'

  const SECTIONS: { id: SettingsSection; label: string; icon: IconName }[] = [
    { id: 'profile', label: 'Perfil', icon: 'user' },
    { id: 'server', label: 'Servidor', icon: 'server' },
    { id: 'video', label: 'Vídeo', icon: 'video' },
    { id: 'audio', label: 'Áudio', icon: 'music' },
    { id: 'camera', label: 'Câmera', icon: 'video' },
    { id: 'privacy', label: 'Privacidade', icon: 'shield' },
    { id: 'overlay', label: 'Sobreposição', icon: 'pip' },
    { id: 'viewer', label: 'Visualização', icon: 'eye' },
    { id: 'drawing', label: 'Desenho', icon: 'pen' },
    { id: 'control', label: 'Controle remoto', icon: 'mouse' },
    { id: 'notifications', label: 'Notificações', icon: 'bell' },
    { id: 'hotkeys', label: 'Atalhos', icon: 'keyboard' },
    { id: 'app', label: 'Aplicativo', icon: 'app' }
  ]
  const ACCENTS = ['#8b5cf6', '#ec4899', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444']
  const DRAW_COLORS = ['#f472b6', '#facc15', '#4ade80', '#38bdf8', '#a78bfa', '#fb923c', '#ffffff']

  const s = $derived(settings.value)
  let hotkeyStatus = $state<Partial<Record<HotkeyAction, string>>>({})
  let version = $state('')
  let linkText = $state('')
  let confirmReset = $state(false)
  let keepServer = $state(true)

  async function doReset(): Promise<void> {
    await settings.reset(keepServer)
    confirmReset = false
    ui.toast('Configurações restauradas para o padrão', 'success')
  }
  let unsub: (() => void) | null = null

  onMount(async () => {
    hotkeyStatus = await kami.hotkeys.status()
    unsub = kami.hotkeys.onStatus((st) => (hotkeyStatus = st))
    version = (await kami.app.info()).version
    window.addEventListener('keydown', onKey)
  })
  onDestroy(() => {
    unsub?.()
    window.removeEventListener('keydown', onKey)
  })

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !(e.target instanceof HTMLButtonElement && e.target.classList.contains('keys'))) close()
  }

  function close(): void {
    ui.settingsOpen = false
  }

  function setCustom(patch: Partial<QualitySpec>): void {
    void settings.set({ quality: { preset: 'custom', custom: { ...s.quality.custom, ...patch } } })
  }

  function newInvite(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(9))
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }

  function applyLink(e: SubmitEvent): void {
    e.preventDefault()
    const link = parseJoinLink(linkText)
    if (!link?.address) {
      ui.toast('Link inválido', 'error')
      return
    }
    linkText = ''
    void settings.set({ server: { mode: 'client', address: link.address, invite: link.invite ?? '' } })
    ui.toast('Servidor configurado!', 'success')
  }

  const fmtMbps = (kbps: number): string => `${(kbps / 1000).toFixed(kbps % 1000 ? 1 : 0)} Mb/s`
</script>

<div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && close()}>
  <div class="panel" role="dialog" aria-modal="true" aria-label="Configurações">
    <nav>
      <h2>Configurações</h2>
      <div class="nav-list">
        {#each SECTIONS as sec (sec.id)}
          <button class:active={ui.settingsSection === sec.id} onclick={() => (ui.settingsSection = sec.id)}>
            <Icon name={sec.icon} size={16} />
            <span>{sec.label}</span>
          </button>
        {/each}
      </div>
    </nav>

    <section class="content">
      <header>
        <h3>{SECTIONS.find((x) => x.id === ui.settingsSection)?.label}</h3>
        <button class="btn icon ghost" aria-label="Fechar" onclick={close}><Icon name="x" /></button>
      </header>

      <div class="scroll">
        {#if ui.settingsSection === 'profile'}
          <Row label="Seu nome" desc="Como seus amigos veem você. Se ficar vazio, aparece como “{DEFAULT_NAME}”.">
            <input
              class="input"
              maxlength="32"
              placeholder={DEFAULT_NAME}
              value={s.profile.name}
              onchange={(e) => settings.set({ profile: { name: (e.target as HTMLInputElement).value.trim() } })}
            />
          </Row>
          <Row label="Cor de destaque" desc="Usada em botões, seleção e realces.">
            {#each ACCENTS as c (c)}
              <button
                class="swatch"
                class:sel={s.profile.accent === c}
                style:background={c}
                aria-label="Cor {c}"
                onclick={() => settings.set({ profile: { accent: c } })}
              ></button>
            {/each}
            <input
              class="color"
              type="color"
              value={s.profile.accent}
              onchange={(e) => settings.set({ profile: { accent: (e.target as HTMLInputElement).value } })}
            />
          </Row>
        {:else if ui.settingsSection === 'server'}
          <Row label="Modo" desc="Um de vocês hospeda (o PC fica sendo o servidor) e os outros se conectam a ele.">
            <div class="seg">
              <button class:active={s.server.mode === 'host'} onclick={() => settings.set({ server: { mode: 'host' } })}>
                Hospedar neste PC
              </button>
              <button class:active={s.server.mode === 'client'} onclick={() => settings.set({ server: { mode: 'client' } })}>
                Conectar a um amigo
              </button>
            </div>
          </Row>

          {#if s.server.mode === 'host'}
            <Row label="Status" desc={session.server?.message || 'Parado'}>
              <span class="pill">
                <span
                  class="dot"
                  class:ok={session.server?.state === 'running'}
                  class:warn={session.server?.state === 'starting'}
                  class:err={session.server?.state === 'error'}
                ></span>
                {session.server?.state === 'running'
                  ? 'Ativo'
                  : session.server?.state === 'starting'
                    ? 'Iniciando'
                    : session.server?.state === 'error'
                      ? 'Erro'
                      : 'Parado'}
              </span>
              <button class="btn sm" onclick={() => kami.server.restart()}><Icon name="refresh" size={14} /> Reiniciar</button>
              <button class="btn sm ghost" onclick={() => kami.app.openLogs()}><Icon name="folder" size={14} /> Logs</button>
            </Row>
            <Row label="Link de convite" desc="Envie para os amigos. Quem tiver o link consegue entrar no seu servidor." stacked>
              <div class="inline">
                <code class="grow">{session.server?.inviteLink || 'Aguardando o servidor descobrir seu IP público…'}</code>
                <button
                  class="btn sm primary"
                  disabled={!session.server?.inviteLink}
                  onclick={() => copyText(session.server?.inviteLink ?? '', 'Link copiado!')}
                >
                  <Icon name="copy" size={14} /> Copiar
                </button>
                <button class="btn sm" title="Gera um convite novo; o antigo deixa de funcionar" onclick={() => settings.set({ server: { hostInvite: newInvite() } })}>
                  Gerar novo
                </button>
              </div>
            </Row>
            <Row label="Abrir portas automaticamente (UPnP)" desc="Pede ao roteador para liberar as portas do Kami Stream enquanto o app estiver aberto.">
              <Toggle checked={s.server.upnp} label="UPnP" onchange={(v) => settings.set({ server: { upnp: v } })} />
            </Row>
            <Row
              label="Endereço público manual"
              desc="Deixe vazio para detectar sozinho. Use para IP de VPN (Radmin/ZeroTier/Tailscale) ou DNS dinâmico."
            >
              <input
                class="input"
                placeholder="automático"
                value={s.server.publicAddress}
                onchange={(e) => settings.set({ server: { publicAddress: (e.target as HTMLInputElement).value.trim() } })}
              />
            </Row>
            <Row label="Portas" desc="Sinalização (TCP), mídia TCP e mídia UDP. Só mude se alguma estiver ocupada.">
              <input
                class="input port"
                type="number"
                min="1024"
                max="65535"
                value={s.server.port}
                onchange={(e) => settings.set({ server: { port: Number((e.target as HTMLInputElement).value) } })}
              />
              <input
                class="input port"
                type="number"
                min="1024"
                max="65535"
                value={s.server.rtcTcpPort}
                onchange={(e) => settings.set({ server: { rtcTcpPort: Number((e.target as HTMLInputElement).value) } })}
              />
              <input
                class="input port"
                type="number"
                min="1024"
                max="65535"
                value={s.server.rtcUdpPort}
                onchange={(e) => settings.set({ server: { rtcUdpPort: Number((e.target as HTMLInputElement).value) } })}
              />
            </Row>
          {:else}
            <Row label="Colar link de convite" desc="O jeito mais fácil: cole o link kamistream:// que seu amigo mandou." stacked>
              <form class="inline" onsubmit={applyLink}>
                <input class="input mono grow" placeholder="kamistream://join?…" bind:value={linkText} />
                <button class="btn primary" type="submit" disabled={!linkText.trim()}>Usar link</button>
              </form>
            </Row>
            <Row label="Endereço do servidor" desc="IP ou domínio e porta de quem hospeda (ex.: 189.10.20.30:7880).">
              <input
                class="input mono"
                placeholder="ip:porta"
                value={s.server.address}
                onchange={(e) => settings.set({ server: { address: (e.target as HTMLInputElement).value.trim() } })}
              />
            </Row>
            <Row label="Código de convite">
              <input
                class="input mono"
                type="password"
                value={s.server.invite}
                onchange={(e) => settings.set({ server: { invite: (e.target as HTMLInputElement).value.trim() } })}
              />
            </Row>
            <Row label="Conexão" desc={session.lobbyState === 'error' ? session.lobbyError : ''}>
              <span class="pill">
                <span class="dot" class:ok={session.lobbyState === 'connected'} class:warn={session.lobbyState === 'connecting'} class:err={session.lobbyState === 'error'}></span>
                {session.lobbyState === 'connected' ? 'Conectado' : session.lobbyState === 'connecting' ? 'Conectando…' : 'Desconectado'}
              </span>
              <button class="btn sm" onclick={() => session.connectLobby()}><Icon name="refresh" size={14} /> Reconectar</button>
            </Row>
          {/if}
        {:else if ui.settingsSection === 'video'}
          <div class="presets">
            {#each Object.entries(QUALITY_PRESETS) as [id, p] (id)}
              <button
                class="preset"
                class:sel={s.quality.preset === id}
                onclick={() => settings.set({ quality: { preset: id as QualityPresetId } })}
              >
                <b>{p.label}</b>
                <span>{p.hint}</span>
                <span class="faint">{fmtMbps(p.bitrateKbps)} · {p.codec.toUpperCase()}</span>
              </button>
            {/each}
            <button class="preset" class:sel={s.quality.preset === 'custom'} onclick={() => settings.set({ quality: { preset: 'custom' } })}>
              <b>Personalizado</b>
              <span>Você escolhe tudo</span>
              <span class="faint">{s.quality.custom.height ? s.quality.custom.height + 'p' : 'nativa'} · {s.quality.custom.fps} fps</span>
            </button>
          </div>

          <Row
            label="Qualidade automática para cada amigo"
            desc="Envia também versões menores (720p e 360p). Se a internet de alguém oscilar, o servidor troca para uma versão menor só para essa pessoa, em vez de travar; quando melhora, volta para a qualidade máxima."
          >
            <Toggle checked={s.quality.adaptive} label="Qualidade automática" onchange={(v) => settings.set({ quality: { adaptive: v } })} />
          </Row>

          {#if s.quality.preset === 'custom'}
            <Row label="Resolução máxima" desc="A imagem é reduzida só se a tela/janela for maior que isso.">
              <select class="input" value={s.quality.custom.height} onchange={(e) => setCustom({ height: Number((e.target as HTMLSelectElement).value) })}>
                <option value={720}>720p</option>
                <option value={1080}>1080p</option>
                <option value={1440}>1440p</option>
                <option value={2160}>4K (2160p)</option>
                <option value={0}>Nativa</option>
              </select>
            </Row>
            <Row label="Quadros por segundo" desc="Acima de 60 fps exige monitor com taxa igual ou maior.">
              <select class="input" value={s.quality.custom.fps} onchange={(e) => setCustom({ fps: Number((e.target as HTMLSelectElement).value) })}>
                {#each [30, 60, 90, 120, 144] as f (f)}<option value={f}>{f} fps</option>{/each}
              </select>
            </Row>
            <Row label="Taxa de bits máxima: {fmtMbps(s.quality.custom.bitrateKbps)}" desc="Mais = mais nítido. Seu upload precisa aguentar isso para cada amigo assistindo." stacked>
              <input
                class="range"
                type="range"
                min="2000"
                max="60000"
                step="500"
                value={s.quality.custom.bitrateKbps}
                onchange={(e) => setCustom({ bitrateKbps: Number((e.target as HTMLInputElement).value) })}
              />
            </Row>
            <Row
              label="Codec"
              desc="H.264 usa a placa de vídeo em quase todo PC. H.265 dá mais qualidade por Mb/s, também na GPU, mas quem assiste precisa de GPU com decodificação HEVC (GTX 10xx/RX 400 ou mais novas). AV1 e VP9 rodam na CPU."
            >
              <select class="input" value={s.quality.custom.codec} onchange={(e) => setCustom({ codec: (e.target as HTMLSelectElement).value as QualitySpec['codec'] })}>
                <option value="h264">H.264 (recomendado)</option>
                <option value="h265">H.265 / HEVC</option>
                <option value="av1">AV1</option>
                <option value="vp9">VP9</option>
                <option value="vp8">VP8</option>
              </select>
            </Row>
            <Row label="Prioridade" desc="Fluidez mantém o FPS em jogos e vídeos; Nitidez preserva texto e detalhes.">
              <div class="seg">
                <button class:active={s.quality.custom.priority === 'motion'} onclick={() => setCustom({ priority: 'motion' })}>Fluidez</button>
                <button class:active={s.quality.custom.priority === 'detail'} onclick={() => setCustom({ priority: 'detail' })}>Nitidez</button>
              </div>
            </Row>
          {/if}
          {#if session.sharing}
            <Row label="Você está transmitindo" desc="As mudanças valem na próxima transmissão, ou aplique agora (reinicia o vídeo por um instante).">
              <button class="btn primary sm" onclick={() => session.restartShare()}>Aplicar agora</button>
            </Row>
          {/if}
        {:else if ui.settingsSection === 'audio'}
          <Row label="Compartilhar áudio" desc="Transmite o som do PC (ou só do app, ao compartilhar uma janela).">
            <Toggle checked={s.audio.share} label="Compartilhar áudio" onchange={(v) => settings.set({ audio: { share: v } })} />
          </Row>
          <Row label="Qualidade do áudio" disabled={!s.audio.share}>
            <select class="input" value={s.audio.bitrateKbps} onchange={(e) => settings.set({ audio: { bitrateKbps: Number((e.target as HTMLSelectElement).value) } })}>
              <option value={96}>96 kb/s</option>
              <option value={128}>128 kb/s</option>
              <option value={192}>192 kb/s (recomendado)</option>
              <option value={256}>256 kb/s</option>
              <option value={320}>320 kb/s</option>
            </select>
          </Row>
          <Row
            label="Em janelas, só o som do app"
            desc="Ao compartilhar uma janela, transmite apenas o áudio daquele programa."
            disabled={!s.audio.share}
          >
            <Toggle checked={s.audio.windowAppOnly} label="Só o app" onchange={(v) => settings.set({ audio: { windowAppOnly: v } })} />
          </Row>
          <Row
            label="Ignorar o áudio destes apps"
            desc="Seus amigos não ouvem esses programas (ex.: Discord, para não ouvirem a própria voz). O som do próprio Kami Stream nunca é transmitido."
            disabled={!s.audio.share}
          >
            <Toggle checked={s.audio.ignoreEnabled} label="Ignorar apps" onchange={(v) => settings.set({ audio: { ignoreEnabled: v } })} />
          </Row>
          {#if s.audio.ignoreEnabled && s.audio.share}
            <div class="block">
              <AppList
                apps={s.audio.ignoreApps}
                onchange={(list) => settings.set({ audio: { ignoreApps: list } })}
                load={kami.sys.audioApps}
                suggestionLabel="Tocando som agora"
              />
            </div>
          {/if}
        {:else if ui.settingsSection === 'camera'}
          <CameraSettings />
        {:else if ui.settingsSection === 'privacy'}
          <Row
            label="Privacidade automática"
            desc="Ao transmitir a tela inteira, pausa o vídeo sozinho quando um destes apps estiver em foco (ex.: WhatsApp, banco, gerenciador de senhas)."
          >
            <Toggle checked={s.privacy.autoEnabled} label="Privacidade automática" onchange={(v) => settings.set({ privacy: { autoEnabled: v } })} />
          </Row>
          {#if s.privacy.autoEnabled}
            <div class="block">
              <AppList apps={s.privacy.apps} onchange={(list) => settings.set({ privacy: { apps: list } })} load={kami.sys.processes} suggestionLabel="Abertos agora" />
            </div>
          {/if}
          <Row label="Silenciar o áudio durante a privacidade" desc="Além de esconder a imagem, corta o som enquanto a privacidade estiver ativa.">
            <Toggle checked={s.privacy.muteAudio} label="Silenciar áudio" onchange={(v) => settings.set({ privacy: { muteAudio: v } })} />
          </Row>
          <p class="note">
            Dica: use <kbd>{s.hotkeys.togglePrivacy.accelerator}</kbd> para ativar/desativar a privacidade na hora, de qualquer lugar.
          </p>
        {:else if ui.settingsSection === 'overlay'}
          <Row label="Opacidade padrão: {Math.round(s.overlay.opacity * 100)}%" desc="Também dá para ajustar direto na janela flutuante." stacked>
            <input
              class="range"
              type="range"
              min="0.15"
              max="1"
              step="0.05"
              value={s.overlay.opacity}
              onchange={(e) => settings.set({ overlay: { opacity: Number((e.target as HTMLInputElement).value) } })}
            />
          </Row>
          <Row label="Manter proporção do vídeo" desc="Ao redimensionar, a janela segue o formato da transmissão (sem barras pretas).">
            <Toggle checked={s.overlay.keepAspect} label="Manter proporção" onchange={(v) => settings.set({ overlay: { keepAspect: v } })} />
          </Row>
          <Row label="Abrir já travada" desc="Cliques atravessam a sobreposição (ótimo em jogos). Destrave pelo atalho.">
            <Toggle checked={s.overlay.startLocked} label="Abrir travada" onchange={(v) => settings.set({ overlay: { startLocked: v } })} />
          </Row>
          <Row label="Clique abre o Kami Stream" desc="Um clique na sobreposição (sem arrastar) traz a janela principal de volta.">
            <Toggle checked={s.overlay.clickOpensApp} label="Clique abre o app" onchange={(v) => settings.set({ overlay: { clickOpensApp: v } })} />
          </Row>
          <Row label="Mostrar nome de quem transmite">
            <Toggle checked={s.overlay.showName} label="Mostrar nome" onchange={(v) => settings.set({ overlay: { showName: v } })} />
          </Row>
          {#if s.overlay.bounds}
            <Row label="Posição salva" desc="A sobreposição abre onde você deixou da última vez.">
              <button class="btn sm" onclick={() => settings.set({ overlay: { bounds: null } })}>Redefinir posição</button>
            </Row>
          {/if}
        {:else if ui.settingsSection === 'viewer'}
          <Row
            label="Prioridade ao assistir"
            desc="Fluidez guarda ~150 ms de vídeo para absorver oscilações da internet (recomendado). Baixa latência reduz o atraso, mas pode engasgar em redes instáveis."
            stacked
          >
            <div class="seg">
              <button class:active={s.viewer.buffer === 'smooth'} onclick={() => settings.set({ viewer: { buffer: 'smooth' } })}>Fluidez</button>
              <button class:active={s.viewer.buffer === 'balanced'} onclick={() => settings.set({ viewer: { buffer: 'balanced' } })}>
                Automático
              </button>
              <button class:active={s.viewer.buffer === 'low'} onclick={() => settings.set({ viewer: { buffer: 'low' } })}>Baixa latência</button>
            </div>
          </Row>
          <Row label="Mostrar estatísticas" desc="Resolução, FPS, taxa de bits, codec, GPU/CPU, ping e perda de pacotes sobre cada transmissão.">
            <Toggle checked={s.viewer.showStats} label="Estatísticas" onchange={(v) => settings.set({ viewer: { showStats: v } })} />
          </Row>
          <Row label="Mostrar prévia da minha transmissão">
            <Toggle checked={s.viewer.showOwnPreview} label="Prévia" onchange={(v) => settings.set({ viewer: { showOwnPreview: v } })} />
          </Row>
        {:else if ui.settingsSection === 'drawing'}
          <Row label="Ferramenta de desenho" desc="Permite que você desenhe, marque pontos e cole emojis nas transmissões dos amigos. Os emojis (os 300 mais baixados de anime do emoji.gg) são baixados na primeira vez que o app abre.">
            <Toggle checked={s.drawing.enabled} label="Desenho" onchange={(v) => settings.set({ drawing: { enabled: v } })} />
          </Row>
          <Row label="Permitir desenhos na minha tela" desc="Os desenhos dos amigos aparecem por cima da sua tela real enquanto você transmite (só você vê).">
            <Toggle checked={s.drawing.allowOnMyScreen} label="Permitir desenhos" onchange={(v) => settings.set({ drawing: { allowOnMyScreen: v } })} />
          </Row>
          <Row
            label="Efeito de ping quando eu clicar"
            desc="Enquanto você transmite, cada clique do mouse aparece como uma onda na tela dos seus amigos — ótimo para mostrar onde clicar. Pausa junto com a privacidade."
          >
            <Toggle checked={s.drawing.hostClickPing} label="Ping ao clicar" onchange={(v) => settings.set({ drawing: { hostClickPing: v } })} />
          </Row>
          <Row label="Sua cor" desc="Usada nos seus desenhos e nos pings de clique.">
            {#each DRAW_COLORS as c (c)}
              <button class="swatch" class:sel={s.drawing.color === c} style:background={c} aria-label="Cor {c}" onclick={() => settings.set({ drawing: { color: c } })}></button>
            {/each}
          </Row>
          <Row label="Desenhos somem após {s.drawing.fadeSeconds} s" stacked>
            <input
              class="range"
              type="range"
              min="1"
              max="20"
              step="1"
              value={s.drawing.fadeSeconds}
              onchange={(e) => settings.set({ drawing: { fadeSeconds: Number((e.target as HTMLInputElement).value) } })}
            />
          </Row>
        {:else if ui.settingsSection === 'control'}
          <Row
            label="Permitir que controlem meu mouse"
            desc="Enquanto você transmite a tela, quem assiste pode mover e clicar com o seu mouse pelo botão do mouse na transmissão."
          >
            <Toggle checked={s.control.allowMouse} label="Controle do mouse" onchange={(v) => settings.set({ control: { allowMouse: v } })} />
          </Row>
          <Row
            label="Permitir que controlem meu teclado"
            desc="Quem assiste pode digitar e usar atalhos no seu computador pelo botão do teclado na transmissão."
          >
            <Toggle checked={s.control.allowKeyboard} label="Controle do teclado" onchange={(v) => settings.set({ control: { allowKeyboard: v } })} />
          </Row>
          <p class="note">
            Sempre que alguém começar a controlar, aparece um aviso acima da barra de transmissão com o botão <b>Parar controle</b>.
            Quem está controlando sai apertando <b>Esc 3 vezes seguidas</b>. O controle para sozinho quando a transmissão termina ou
            a privacidade é ativada. Programas abertos como administrador não aceitam o controle remoto (limitação do Windows).
          </p>
        {:else if ui.settingsSection === 'notifications'}
          <Row label="Quando um amigo começar a transmitir" desc="Clique na notificação para assistir na hora.">
            <Toggle checked={s.notifications.friendLive} label="Amigo ao vivo" onchange={(v) => settings.set({ notifications: { friendLive: v } })} />
          </Row>
          <Row label="Quando um amigo ficar online">
            <Toggle checked={s.notifications.friendOnline} label="Amigo online" onchange={(v) => settings.set({ notifications: { friendOnline: v } })} />
          </Row>
        {:else if ui.settingsSection === 'hotkeys'}
          <p class="note">Atalhos globais funcionam mesmo com o Kami Stream minimizado ou dentro de um jogo. Clique na combinação para gravar outra.</p>
          {#each Object.keys(HOTKEY_LABELS) as action (action)}
            <HotkeyRow action={action as HotkeyAction} status={hotkeyStatus[action as HotkeyAction]} />
          {/each}
        {:else if ui.settingsSection === 'app'}
          <Row label="Efeito Mica" desc="Fundo translúcido do Windows 11.">
            <Toggle checked={s.app.mica} label="Mica" onchange={(v) => settings.set({ app: { mica: v } })} />
          </Row>
          <Row
            label="Encontrar amigos na rede"
            desc="Mostra automaticamente quem está com o Kami Stream aberto na sua casa ou na mesma rede do Radmin (ou ZeroTier), para conectar sem enviar link. Quem hospeda anuncia o convite do servidor nessa rede."
          >
            <Toggle checked={s.app.lanDiscovery} label="Encontrar amigos na rede" onchange={(v) => settings.set({ app: { lanDiscovery: v } })} />
          </Row>
          <Row label="Mostrar aba de amigos" desc="Também dá para esconder/mostrar pelo botão de amigos no canto superior esquerdo.">
            <Toggle checked={s.app.showFriends} label="Aba de amigos" onchange={(v) => settings.set({ app: { showFriends: v } })} />
          </Row>
          <Row
            label="Proteção de captura"
            desc="Esconde o Kami Stream e as sobreposições de gravadores e de acesso remoto (OBS, Parsec, Discord…). Útil para evitar o “espelho infinito” ao transmitir a tela inteira; deixe desligado para gravar tutoriais."
          >
            <Toggle checked={s.app.hideFromCapture} label="Proteção de captura" onchange={(v) => settings.set({ app: { hideFromCapture: v } })} />
          </Row>
          <Row label="Fechar para a bandeja" desc="O X esconde a janela; o app continua rodando perto do relógio.">
            <Toggle checked={s.app.closeToTray} label="Bandeja" onchange={(v) => settings.set({ app: { closeToTray: v } })} />
          </Row>
          <Row label="Iniciar com o Windows" desc="Abre minimizado na bandeja ao ligar o PC (útil para quem hospeda).">
            <Toggle checked={s.app.startWithWindows} label="Iniciar com o Windows" onchange={(v) => settings.set({ app: { startWithWindows: v } })} />
          </Row>
          <div class="reset" class:confirming={confirmReset}>
            <div class="reset-text">
              <span class="label">Resetar configurações</span>
              <span class="desc">Volta todas as opções ao padrão do app. Sua identidade e o convite do seu servidor são mantidos.</span>
            </div>
            {#if !confirmReset}
              <button class="btn danger-outline" onclick={() => (confirmReset = true)}>
                <Icon name="refresh" size={15} /> Resetar configurações
              </button>
            {:else}
              <label class="keep">
                <input type="checkbox" bind:checked={keepServer} />
                Manter configurações do servidor (modo, endereço e portas)
              </label>
              <div class="reset-actions">
                <button class="btn" onclick={() => (confirmReset = false)}>Cancelar</button>
                <button class="btn danger" onclick={doReset}>Sim, resetar</button>
              </div>
            {/if}
          </div>
          <p class="note faint">Kami Stream v{version}</p>
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    animation: fade-in 0.15s ease;
  }
  .panel {
    width: min(980px, 100%);
    height: min(720px, 100%);
    display: flex;
    border-radius: 20px;
    background: var(--solid);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  nav {
    width: 220px;
    flex: none;
    padding: 18px 10px;
    background: rgba(0, 0, 0, 0.18);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  nav h2 {
    margin: 0 10px;
    font-family: var(--font-display);
    font-size: 17px;
  }
  .nav-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
  }
  .nav-list button {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 10px;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--text-2);
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }
  .nav-list button:hover {
    background: var(--surface);
    color: var(--text);
  }
  .nav-list button.active {
    background: var(--accent-soft);
    color: var(--text);
  }
  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .content header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 22px 6px;
  }
  .content h3 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 19px;
  }
  .scroll {
    flex: 1;
    overflow-y: auto;
    padding: 4px 22px 22px;
  }
  .seg {
    display: inline-flex;
    padding: 3px;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .seg button {
    padding: 6px 12px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--text-2);
    font-weight: 600;
  }
  .seg button.active {
    background: var(--accent-soft);
    color: var(--text);
    box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 50%, transparent);
  }
  .swatch {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid transparent;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.25);
    padding: 0;
  }
  .swatch.sel {
    border-color: white;
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .color {
    width: 32px;
    height: 28px;
    padding: 0;
    border: 0;
    background: transparent;
  }
  .inline {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
    min-width: 200px;
  }
  code {
    padding: 8px 10px;
    border-radius: var(--r-sm);
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .port {
    width: 92px;
  }
  .range {
    width: 100%;
    accent-color: var(--accent);
  }
  .presets {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 10px;
    padding: 12px 0 8px;
  }
  .preset {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 12px;
    border-radius: var(--r);
    border: 2px solid var(--border);
    background: var(--surface);
    text-align: left;
    font-size: 12.5px;
    color: var(--text-2);
  }
  .preset b {
    color: var(--text);
    font-size: 14px;
  }
  .preset:hover {
    background: var(--surface-2);
  }
  .preset.sel {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .block {
    padding: 4px 0 14px;
    border-bottom: 1px solid var(--border);
  }
  .reset {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    margin-top: 18px;
    padding: 14px;
    border-radius: var(--r);
    border: 1px solid color-mix(in oklab, var(--danger) 30%, transparent);
    background: color-mix(in oklab, var(--danger) 6%, transparent);
  }
  .reset.confirming {
    border-color: color-mix(in oklab, var(--danger) 55%, transparent);
  }
  .reset-text {
    flex: 1;
    min-width: 220px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .reset-text .label {
    font-weight: 600;
  }
  .reset-text .desc {
    font-size: 12.5px;
    color: var(--text-2);
  }
  .keep {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    font-size: 13px;
    color: var(--text-2);
  }
  .keep input {
    accent-color: var(--accent);
  }
  .reset-actions {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .danger-outline {
    color: #fca5a5;
    border-color: color-mix(in oklab, var(--danger) 45%, transparent);
    background: transparent;
  }
  .danger-outline:hover {
    background: color-mix(in oklab, var(--danger) 14%, transparent);
  }
  .note {
    font-size: 13px;
    color: var(--text-2);
    line-height: 1.6;
  }

  @media (max-width: 720px) {
    .panel {
      flex-direction: column;
      height: 100%;
    }
    nav {
      width: auto;
      padding: 12px 10px 8px;
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    .nav-list {
      flex-direction: row;
      overflow-x: auto;
    }
    .nav-list button span {
      display: none;
    }
    .nav-list button.active span {
      display: inline;
    }
  }
</style>
