<script lang="ts">
  import Icon from './Icon.svelte'
  import ServerCard from './ServerCard.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'
  import { displayName, parseJoinLink } from '../../../shared/types'

  let code = $state('')
  let linkText = $state('')
  const name = $derived(displayName(settings.value.profile.name))
  const liveFriends = $derived(session.friends.filter((f) => f.status === 'live'))
  const nearbyHosts = $derived(session.nearby.filter((p) => p.host && p.address))

  function joinByCode(e: SubmitEvent): void {
    e.preventDefault()
    if (code.trim()) void session.joinRoom(code)
  }

  function useLink(e: SubmitEvent): void {
    e.preventDefault()
    const link = parseJoinLink(linkText)
    if (!link?.address) {
      ui.toast('Link inválido. Ele começa com kamistream://', 'error')
      return
    }
    linkText = ''
    void session.handleLink(link)
  }
</script>

<div class="home">
  <section class="hero">
    <h1>Olá, {name}!</h1>
    <p class="muted">Compartilhe uma tela ou um app com seus amigos — em alta qualidade, direto do seu PC.</p>
  </section>

  {#if !session.serverConfigured}
    <section class="setup">
      <div class="card option">
        <span class="badge"><Icon name="server" /></span>
        <h3>Hospedar neste PC</h3>
        <p class="muted">Seu PC vira o servidor. Você manda o link de convite e seus amigos entram direto.</p>
        <button class="btn primary" onclick={() => settings.set({ server: { mode: 'host' } })}>
          <Icon name="server" size={16} /> Hospedar aqui
        </button>
      </div>
      <div class="card option">
        <span class="badge"><Icon name="link" /></span>
        <h3>Entrar no servidor de um amigo</h3>
        {#if nearbyHosts.length}
          <p class="muted">Encontramos na sua rede (casa ou Radmin):</p>
          <div class="near-list">
            {#each nearbyHosts as p (p.id)}
              <button class="near" onclick={() => session.connectToServer(p.address!, p.invite ?? '', p.name)}>
                <Icon name="server" size={15} />
                <span>Servidor de <b>{p.name}</b></span>
                <span class="go">Conectar →</span>
              </button>
            {/each}
          </div>
          <p class="muted small">Ou cole um link de convite (kamistream://…):</p>
        {:else}
          <p class="muted">Cole o link de convite que você recebeu (kamistream://…).</p>
        {/if}
        <form onsubmit={useLink} class="row">
          <input class="input mono grow" placeholder="kamistream://join?…" bind:value={linkText} />
          <button class="btn primary" type="submit" disabled={!linkText.trim()}>Entrar</button>
        </form>
      </div>
    </section>
  {:else}
    {#if liveFriends.length}
      <section class="live-now">
        <h4 class="section-title"><span class="dot live"></span> Ao vivo agora</h4>
        <div class="live-list">
          {#each liveFriends as f (f.identity)}
            <button class="card live-card" onclick={() => session.joinRoom(f.room)}>
              <Icon name="radio" />
              <span><b>{f.name}</b> está transmitindo</span>
              <span class="go">Assistir →</span>
            </button>
          {/each}
        </div>
      </section>
    {/if}

    <section class="actions">
      <button class="card action primary-action" onclick={() => (ui.pickerOpen = true)}>
        <span class="badge big"><Icon name="monitor" size={22} /></span>
        <span class="title">Transmitir agora</span>
        <span class="muted">Escolha uma tela ou janela. Uma sala é criada automaticamente.</span>
      </button>

      <button class="card action" disabled={session.cameraStarting} onclick={() => session.startCamera()}>
        <span class="badge"><Icon name="video" /></span>
        <span class="title">Ligar câmera</span>
        <span class="muted">Mostre sua webcam — sozinha ou junto com a tela.</span>
      </button>

      <button class="card action" onclick={() => session.createRoom()}>
        <span class="badge"><Icon name="plus" /></span>
        <span class="title">Criar sala</span>
        <span class="muted">Abra uma sala e chame os amigos com o código.</span>
      </button>

      <form class="card action" onsubmit={joinByCode}>
        <span class="badge"><Icon name="login" /></span>
        <span class="title">Entrar com código</span>
        <div class="row">
          <input
            class="input mono grow code"
            placeholder="ABC123"
            maxlength="8"
            bind:value={code}
            oninput={() => (code = code.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          />
          <button class="btn" type="submit" disabled={code.length < 4}>Entrar</button>
        </div>
      </form>
    </section>

    <ServerCard />
  {/if}
</div>

<style>
  .home {
    flex: 1;
    overflow-y: auto;
    padding: clamp(20px, 5vw, 48px);
    display: flex;
    flex-direction: column;
    gap: 28px;
    max-width: 1100px;
    width: 100%;
    margin: 0 auto;
  }
  .hero h1 {
    margin: 0 0 6px;
    font-family: var(--font-display);
    font-size: clamp(26px, 4vw, 36px);
    font-weight: 700;
    letter-spacing: -0.01em;
    background: linear-gradient(90deg, var(--text), var(--accent-text));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .hero p {
    margin: 0;
    font-size: 15px;
  }
  .setup,
  .actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 14px;
  }
  .option,
  .action {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 20px;
    text-align: left;
    animation: fade-in 0.25s ease;
  }
  .option h3 {
    margin: 4px 0 0;
    font-size: 16px;
  }
  .option p {
    margin: 0 0 6px;
    font-size: 13px;
    line-height: 1.5;
  }
  button.action {
    transition:
      background 0.15s,
      border-color 0.15s,
      transform 0.15s;
  }
  button.action:hover {
    background: var(--surface-2);
    border-color: var(--border-strong);
    transform: translateY(-2px);
  }
  .action .title {
    font-size: 16px;
    font-weight: 700;
    margin-top: 6px;
  }
  .action .muted {
    font-size: 13px;
    line-height: 1.45;
  }
  .primary-action {
    background: linear-gradient(140deg, color-mix(in oklab, var(--accent) 26%, transparent), color-mix(in oklab, var(--accent-2) 12%, transparent));
    border-color: color-mix(in oklab, var(--accent) 40%, transparent);
  }
  .badge {
    width: 38px;
    height: 38px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--surface-2);
    color: var(--accent-text);
  }
  .badge.big {
    width: 44px;
    height: 44px;
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    color: white;
  }
  .row {
    display: flex;
    gap: 8px;
    width: 100%;
    margin-top: auto;
  }
  .grow {
    flex: 1;
  }
  .code {
    text-transform: uppercase;
    font-size: 15px;
  }
  .section-title {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 13px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-2);
  }
  .near-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }
  .near {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--r);
    border: 1px solid color-mix(in oklab, var(--accent) 40%, transparent);
    background: var(--accent-soft);
    text-align: left;
  }
  .near:hover {
    background: color-mix(in oklab, var(--accent) 30%, transparent);
  }
  .near .go {
    margin-left: auto;
    font-weight: 600;
    color: var(--accent-text);
  }
  .small {
    font-size: 12px !important;
  }
  .live-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .live-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 16px;
    text-align: left;
    border-color: color-mix(in oklab, var(--live) 35%, transparent);
    background: color-mix(in oklab, var(--live) 10%, transparent);
    color: var(--text);
  }
  .live-card:hover {
    background: color-mix(in oklab, var(--live) 16%, transparent);
  }
  .live-card .go {
    margin-left: auto;
    font-weight: 600;
    color: #fecdd3;
  }
</style>
