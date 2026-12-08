<script lang="ts">
  import Icon from './Icon.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { copyText, ui } from '../lib/ui.svelte'

  const host = $derived(settings.value.server.mode === 'host')
  const st = $derived(session.server)
</script>

<section class="card server">
  <div class="top">
    <span class="badge"><Icon name="server" /></span>
    <div class="grow">
      <h3>{host ? 'Seu servidor' : 'Servidor do amigo'}</h3>
      <p class="muted">
        {#if host}
          {st?.message || 'Parado'}
        {:else}
          {settings.value.server.address} · {session.lobbyState === 'connected'
            ? 'conectado'
            : session.lobbyState === 'connecting'
              ? 'conectando…'
              : session.lobbyError || 'desconectado'}
        {/if}
      </p>
    </div>
    <button class="btn sm ghost" onclick={() => ui.openSettings('server')}>Configurar</button>
  </div>

  {#if host && st?.state === 'running'}
    {#if st.inviteLink}
      <div class="invite">
        <span class="label">Link de convite</span>
        <div class="row">
          <code class="grow">{st.inviteLink}</code>
          <button class="btn sm primary" onclick={() => copyText(st.inviteLink, 'Link de convite copiado!')}>
            <Icon name="copy" size={15} /> Copiar
          </button>
        </div>
        <span class="faint small">Mande para seus amigos: ao clicar, o Kami Stream deles se conecta ao seu servidor.</span>
      </div>
    {/if}
    {#if st.cgnat}
      <div class="warn">
        <Icon name="alert" size={16} />
        <span>
          Sua internet parece usar <b>CGNAT</b> (comum em operadoras no Brasil). Amigos de fora talvez não consigam entrar. Soluções: pedir
          IP público/fixo à operadora, ou usar uma VPN de jogos (Radmin VPN, ZeroTier) e colocar o IP da VPN em Configurações → Servidor.
        </span>
      </div>
    {:else if st.upnp === 'failed'}
      <div class="warn">
        <Icon name="alert" size={16} />
        <span>
          Não consegui abrir as portas automaticamente (UPnP). Libere no roteador: TCP {settings.value.server.port}, TCP
          {settings.value.server.rtcTcpPort} e UDP {settings.value.server.rtcUdpPort} para este PC ({st.localAddress.split(':')[0]}).
        </span>
      </div>
    {/if}
  {/if}
</section>

<style>
  .server {
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: 15px;
  }
  p {
    margin: 2px 0 0;
    font-size: 13px;
  }
  .badge {
    width: 38px;
    height: 38px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--surface-2);
    color: var(--accent-text);
    flex: none;
  }
  .invite {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-2);
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  code {
    display: block;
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
  .small {
    font-size: 12px;
  }
  .warn {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 10px 12px;
    border-radius: var(--r);
    background: color-mix(in oklab, var(--warn) 10%, transparent);
    border: 1px solid color-mix(in oklab, var(--warn) 30%, transparent);
    color: #fde68a;
    font-size: 13px;
    line-height: 1.5;
  }
  .warn :global(svg) {
    margin-top: 2px;
  }
</style>
