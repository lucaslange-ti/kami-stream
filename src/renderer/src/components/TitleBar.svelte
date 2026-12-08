<script lang="ts">
  import Icon from './Icon.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'

  // Em telas estreitas a aba vira gaveta temporária; em telas largas a preferência fica salva.
  const narrowQuery = window.matchMedia('(max-width: 860px)')
  let narrow = $state(narrowQuery.matches)
  $effect(() => {
    const onChange = (e: MediaQueryListEvent): void => {
      narrow = e.matches
    }
    narrowQuery.addEventListener('change', onChange)
    return () => narrowQuery.removeEventListener('change', onChange)
  })
  const friendsVisible = $derived(narrow ? ui.friendsOpen : settings.value.app.showFriends)

  function toggleFriends(): void {
    if (narrow) ui.friendsOpen = !ui.friendsOpen
    else void settings.set({ app: { showFriends: !settings.value.app.showFriends } })
  }

  const status = $derived.by(() => {
    if (!session.serverConfigured) return { cls: '', text: 'Sem servidor' }
    const host = settings.value.server.mode === 'host'
    if (host && session.server?.state === 'starting') return { cls: 'warn', text: 'Iniciando servidor…' }
    if (host && session.server?.state === 'error') return { cls: 'err', text: 'Erro no servidor' }
    if (session.lobbyState === 'connected') {
      const n = session.friends.length
      return { cls: 'ok', text: host ? `Hospedando · ${n} ${n === 1 ? 'amigo' : 'amigos'}` : 'Conectado' }
    }
    if (session.lobbyState === 'connecting') return { cls: 'warn', text: 'Conectando…' }
    if (session.lobbyState === 'error') return { cls: 'err', text: 'Sem conexão' }
    return { cls: '', text: 'Desconectado' }
  })
</script>

<header class="titlebar">
  <button
    class="btn ghost icon sm menu"
    class:on={friendsVisible}
    aria-label={friendsVisible ? 'Esconder amigos' : 'Mostrar amigos'}
    title={friendsVisible ? 'Esconder amigos' : 'Mostrar amigos'}
    aria-pressed={friendsVisible}
    onclick={toggleFriends}
  >
    <Icon name="users" size={17} />
  </button>
  <div class="brand">
    <span class="mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="14" height="14"><path d="M8 5.5v13l10.5-6.5z" fill="white" /></svg>
    </span>
    <span class="name">Kami Stream</span>
  </div>

  {#if session.sharing}
    <span class="pill live"><span class="dot live"></span> Ao vivo</span>
  {/if}

  <div class="spacer"></div>

  <button class="pill status" title="Servidor" onclick={() => ui.openSettings('server')}>
    <span class="dot {status.cls}"></span>
    <span class="label">{status.text}</span>
  </button>
  <button class="btn ghost icon sm" aria-label="Configurações" title="Configurações" onclick={() => ui.openSettings()}>
    <Icon name="sliders" size={17} />
  </button>
</header>

<style>
  .titlebar {
    height: var(--titlebar);
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 12px;
    /* espaço para os botões nativos de janela (minimizar/maximizar/fechar) */
    padding-right: calc(100vw - env(titlebar-area-width, calc(100vw - 140px)) - env(titlebar-area-x, 0px) + 8px);
    -webkit-app-region: drag;
    border-bottom: 1px solid var(--border);
  }
  .titlebar :global(button) {
    -webkit-app-region: no-drag;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 14px;
    letter-spacing: 0.01em;
  }
  .mark {
    width: 24px;
    height: 24px;
    border-radius: 7px;
    display: grid;
    place-items: center;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    box-shadow: 0 2px 10px color-mix(in oklab, var(--accent) 45%, transparent);
  }
  .spacer {
    flex: 1;
  }
  .status {
    cursor: pointer;
    color: var(--text-2);
  }
  .status:hover {
    color: var(--text);
    background: var(--surface-3);
  }
  .menu {
    color: var(--text-2);
  }
  .menu.on {
    color: var(--accent-text);
    background: transparent;
    border-color: transparent;
  }
  .menu:hover {
    color: var(--text);
  }
  @media (max-width: 520px) {
    .name,
    .status .label {
      display: none;
    }
  }
</style>
