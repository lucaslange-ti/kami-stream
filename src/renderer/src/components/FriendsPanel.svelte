<script lang="ts">
  import Icon from './Icon.svelte'
  import Avatar from './Avatar.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { copyText, ui } from '../lib/ui.svelte'
  import { displayName } from '../../../shared/types'

  const myName = $derived(displayName(settings.value.profile.name))
  const live = $derived(session.friends.filter((f) => f.status === 'live').length)

  type NearbyAction = 'connect' | 'join' | 'invite' | null
  const nearby = $derived.by(() => {
    const s = settings.value.server
    const hosting = s.mode === 'host' && session.server?.state === 'running'
    const myAddress = s.mode === 'client' ? s.address : null
    const inLobby = new Set(session.friends.map((f) => f.identity))
    return session.nearby
      .filter((p) => !inLobby.has(p.id))
      .map((p) => {
        let action: NearbyAction = null
        let detail: string
        if (p.host && p.address) {
          detail = 'Hospeda um servidor'
          if (myAddress !== p.address) action = 'connect'
        } else if (p.server) {
          detail = myAddress === p.server.address ? 'Conectando ao mesmo servidor…' : 'Em outro servidor'
          if (hosting) action = 'invite'
          else if (myAddress !== p.server.address) action = 'join'
        } else {
          detail = 'Sem servidor'
          if (hosting) action = 'invite'
        }
        return { peer: p, action, detail }
      })
  })

  function act(item: (typeof nearby)[number]): void {
    const p = item.peer
    if (item.action === 'connect' && p.address) void session.connectToServer(p.address, p.invite ?? '', p.name)
    else if (item.action === 'join' && p.server) void session.connectToServer(p.server.address, p.server.invite, p.name)
    else if (item.action === 'invite') void session.inviteNearby(p)
  }

  const ACTION_LABEL: Record<Exclude<NearbyAction, null>, string> = { connect: 'Conectar', join: 'Entrar junto', invite: 'Convidar' }

  function join(room: string): void {
    ui.friendsOpen = false
    void session.joinRoom(room)
  }
</script>

<div class="panel">
  <div class="head">
    <h2>Amigos</h2>
    <span class="count">{session.friends.length} online{live ? ` · ${live} ao vivo` : ''}</span>
  </div>

  <div class="list">
    {#each session.friends as f (f.identity)}
      <div class="friend" class:is-live={f.status === 'live'}>
        <Avatar name={f.name} seed={f.identity} live={f.status === 'live'} />
        <div class="info">
          <span class="fname">{f.name}</span>
          <span class="fstatus">
            {#if f.status === 'live'}
              <span class="dot live"></span> Ao vivo · sala {f.room}
            {:else if f.room}
              <span class="dot ok"></span> Na sala {f.room}
            {:else}
              <span class="dot ok"></span> Online
            {/if}
          </span>
        </div>
        {#if f.room && f.room !== session.roomCode}
          <button class="btn sm" class:primary={f.status === 'live'} onclick={() => join(f.room)}>
            {f.status === 'live' ? 'Assistir' : 'Entrar'}
          </button>
        {/if}
      </div>
    {:else}
      <div class="empty">
        <Icon name="users" size={28} stroke={1.5} />
        {#if session.lobbyState === 'connected'}
          <p>Nenhum amigo online agora.</p>
          {#if settings.value.server.mode === 'host' && session.server?.inviteLink}
            <button class="btn sm" onclick={() => copyText(session.server!.inviteLink, 'Link de convite copiado!')}>
              <Icon name="link" size={15} /> Copiar convite
            </button>
          {/if}
        {:else if !session.serverConfigured}
          <p>Configure um servidor para ver seus amigos.</p>
        {:else}
          <p>Conectando ao servidor…</p>
        {/if}
      </div>
    {/each}

    {#if settings.value.app.lanDiscovery && (nearby.length || session.invites.length)}
      <div class="nearby-head">
        <Icon name="radio" size={14} />
        <span>Na sua rede</span>
        <span class="faint">casa · Radmin</span>
      </div>
      {#each session.invites as inv (inv.id)}
        <div class="friend invite">
          <Avatar name={inv.name} seed={inv.id} />
          <div class="info">
            <span class="fname">{inv.name}</span>
            <span class="fstatus">convidou você</span>
          </div>
          <button class="btn sm primary" onclick={() => session.connectToServer(inv.address, inv.invite, inv.name)}>Entrar</button>
          <button class="btn icon sm ghost" aria-label="Ignorar convite" onclick={() => session.dismissInvite(inv.id)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      {/each}
      {#each nearby as item (item.peer.id)}
        <div class="friend near">
          <Avatar name={item.peer.name} seed={item.peer.id} />
          <div class="info">
            <span class="fname">{item.peer.name}</span>
            <span class="fstatus" title={item.peer.ip}>
              {#if item.peer.host}<Icon name="server" size={11} />{/if}
              {item.detail}
            </span>
          </div>
          {#if item.action}
            <button class="btn sm" class:primary={item.action !== 'invite'} onclick={() => act(item)}>{ACTION_LABEL[item.action]}</button>
          {/if}
        </div>
      {/each}
    {/if}
  </div>

  <button class="me" onclick={() => ui.openSettings('profile')} title="Editar perfil">
    <Avatar name={myName} seed={settings.value.profile.clientId} size={32} live={session.sharing} />
    <div class="info">
      <span class="fname">{myName}</span>
      <span class="fstatus">{session.sharing ? 'Transmitindo' : session.roomCode ? `Na sala ${session.roomCode}` : 'Você'}</span>
    </div>
    <Icon name="pen" size={14} />
  </button>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .head {
    padding: 18px 16px 10px;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 16px;
  }
  .count {
    font-size: 12px;
    color: var(--text-3);
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 4px 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .friend {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px;
    border-radius: var(--r);
    animation: fade-in 0.2s ease;
  }
  .friend:hover {
    background: var(--surface);
  }
  .friend.is-live {
    background: color-mix(in oklab, var(--live) 8%, transparent);
  }
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
  }
  .fname {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .fstatus {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
  }
  .fstatus .dot {
    width: 6px;
    height: 6px;
  }
  .nearby-head {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 14px 8px 4px;
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-2);
  }
  .nearby-head .faint {
    margin-left: auto;
    font-weight: 500;
    text-transform: none;
    letter-spacing: 0;
  }
  .friend.near {
    border: 1px dashed var(--border-strong);
  }
  .friend.invite {
    background: var(--accent-soft);
    border: 1px solid color-mix(in oklab, var(--accent) 45%, transparent);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 36px 16px;
    color: var(--text-3);
    text-align: center;
  }
  .empty p {
    margin: 0;
    font-size: 13px;
  }
  .me {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 8px;
    padding: 10px;
    border-radius: var(--r);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text-2);
  }
  .me:hover {
    background: var(--surface-2);
  }
  .me .fname {
    color: var(--text);
  }
</style>
