<script lang="ts">
  import { untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import Avatar from './Avatar.svelte'
  import StreamTile from './StreamTile.svelte'
  import ShareBar from './ShareBar.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { copyText, ui } from '../lib/ui.svelte'
  import { forgetFloating, syncFloating } from '../lib/floating'
  import { buildJoinLink } from '../../../shared/types'

  let focusedKey = $state<string | null>(null)

  const streams = $derived(session.streams)
  const focused = $derived(streams.find((s) => s.key === focusedKey) ?? null)
  const others = $derived(focused ? streams.filter((s) => s.key !== focused.key) : streams)

  $effect(() => {
    const list = streams
    // Fecha/reabre sobreposições e janelas separadas conforme as transmissões somem/voltam
    // (só reage à lista de transmissões, não às próprias janelas).
    untrack(() => syncFloating(list))
    if (focusedKey && !list.some((s) => s.key === focusedKey)) focusedKey = null
  })

  // Saiu da sala de propósito: fecha as janelas flutuantes e esquece.
  $effect(() => () => {
    forgetFloating()
  })

  function roomLink(): string {
    const s = settings.value.server
    const host = s.mode === 'host'
    return buildJoinLink({
      address: host ? session.server?.publicAddress || undefined : s.address,
      invite: host ? s.hostInvite : s.invite,
      room: session.roomCode ?? undefined
    })
  }

  function toggleFocus(key: string): void {
    focusedKey = focusedKey === key ? null : key
  }
</script>

<div class="stage">
  <header class="bar">
    <div class="room">
      <span class="faint">Sala</span>
      <button class="code" title="Copiar código" onclick={() => copyText(session.roomCode ?? '', 'Código copiado!')}>
        {session.roomCode}
        <Icon name="copy" size={14} />
      </button>
      {#if session.roomState === 'connecting'}
        <span class="pill"><span class="dot warn"></span> {session.reconnectAttempt ? `Reconectando… (tentativa ${session.reconnectAttempt})` : 'Conectando…'}</span>
      {:else if session.roomState === 'error'}
        <span class="pill"><span class="dot err"></span> {session.roomError}</span>
        <button class="btn sm" onclick={() => session.joinRoom(session.roomCode ?? '')}>Tentar de novo</button>
      {/if}
    </div>

    <div class="members">
      {#each session.members.slice(0, 6) as m (m.identity)}
        <span title={m.name}><Avatar name={m.name} seed={m.identity} size={26} /></span>
      {/each}
      {#if session.members.length > 6}<span class="more">+{session.members.length - 6}</span>{/if}
    </div>

    <div class="actions">
      <button class="btn sm" onclick={() => copyText(roomLink(), 'Link da sala copiado!')}>
        <Icon name="link" size={15} /> <span class="hide-sm">Convidar</span>
      </button>
      <button class="btn sm ghost" onclick={() => session.leaveRoom()}>
        <Icon name="logout" size={15} /> <span class="hide-sm">Sair</span>
      </button>
    </div>
  </header>

  <div class="content">
    {#if streams.length === 0}
      <div class="empty">
        <div class="glow"><Icon name="monitor" size={34} stroke={1.5} /></div>
        <h2>Ninguém está transmitindo ainda</h2>
        <p class="muted">Compartilhe sua tela ou espere um amigo começar. O código da sala é <b>{session.roomCode}</b>.</p>
        <div class="empty-actions">
          <button class="btn primary lg" onclick={() => (ui.pickerOpen = true)}>
            <Icon name="monitor" /> Compartilhar tela
          </button>
          <button class="btn lg" disabled={session.cameraStarting} onclick={() => session.startCamera()}>
            <Icon name="video" /> Ligar câmera
          </button>
        </div>
      </div>
    {:else if focused}
      <div class="focus-layout">
        <div class="main-tile">
          <StreamTile view={focused} focused onfocus={() => toggleFocus(focused.key)} />
        </div>
        {#if others.length}
          <div class="strip">
            {#each others as v (v.key)}
              <StreamTile view={v} compact onfocus={() => toggleFocus(v.key)} />
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <div class="grid" class:single={streams.length === 1} class:two={streams.length === 2}>
        {#each streams as v (v.key)}
          <StreamTile view={v} onfocus={() => toggleFocus(v.key)} />
        {/each}
      </div>
    {/if}
  </div>

  <ShareBar />
</div>

<style>
  .stage {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    flex-wrap: wrap;
  }
  .room {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .code {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: var(--r-sm);
    border: 1px solid var(--border);
    background: var(--surface-2);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-weight: 700;
    font-size: 15px;
    letter-spacing: 0.12em;
  }
  .code:hover {
    background: var(--surface-3);
  }
  .members {
    display: flex;
    align-items: center;
    margin-left: auto;
  }
  .members > span {
    margin-left: -6px;
  }
  .more {
    margin-left: 4px !important;
    font-size: 12px;
    color: var(--text-2);
  }
  .actions {
    display: flex;
    gap: 6px;
  }
  .content {
    flex: 1;
    min-height: 0;
    padding: 0 16px 12px;
    display: flex;
  }
  .grid {
    flex: 1;
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
    grid-auto-rows: minmax(200px, 1fr);
    overflow-y: auto;
  }
  .grid.single {
    grid-template-columns: 1fr;
  }
  .focus-layout {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 12px;
  }
  .main-tile {
    flex: 1;
    min-width: 0;
    display: flex;
  }
  .strip {
    width: 240px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }
  .strip > :global(*) {
    aspect-ratio: 16 / 9;
    flex: none;
  }
  .empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 12px;
    padding: 24px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-lg);
  }
  .empty h2 {
    margin: 6px 0 0;
    font-family: var(--font-display);
    font-size: 20px;
  }
  .empty p {
    margin: 0 0 8px;
    max-width: 420px;
    line-height: 1.5;
  }
  .empty-actions {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
  }
  .glow {
    width: 72px;
    height: 72px;
    border-radius: 22px;
    display: grid;
    place-items: center;
    color: var(--accent-text);
    background: var(--accent-soft);
    box-shadow: 0 0 60px color-mix(in oklab, var(--accent) 35%, transparent);
  }
  @media (max-width: 760px) {
    .focus-layout {
      flex-direction: column;
    }
    .strip {
      width: auto;
      flex-direction: row;
      overflow-x: auto;
    }
    .strip > :global(*) {
      width: 200px;
    }
  }
  @media (max-width: 560px) {
    .hide-sm {
      display: none;
    }
    .members {
      display: none;
    }
  }
</style>
