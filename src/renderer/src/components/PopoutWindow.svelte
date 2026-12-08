<script lang="ts">
  import Icon from './Icon.svelte'
  import StreamTile from './StreamTile.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { streamSlot } from '../lib/floating'

  let { key, doc, onclose }: { key: string; doc: Document; onclose: () => void } = $props()

  // key = pessoa + tipo: se a transmissão for religada, a janela continua mostrando a nova.
  const view = $derived(session.streams.find((s) => streamSlot(s) === key) ?? null)

  $effect(() => {
    doc.documentElement.style.setProperty('--accent', settings.value.profile.accent)
  })

  $effect(() => {
    doc.title = view ? `${view.name} — Kami Stream` : 'Kami Stream'
  })
</script>

<div class="popout">
  {#if view}
    <StreamTile {view} popout onfocus={onclose} />
  {:else}
    <div class="ended">
      <Icon name="monitor" size={28} stroke={1.5} />
      <span>A transmissão terminou</span>
      <button class="btn sm" onclick={onclose}>Fechar janela</button>
    </div>
  {/if}
</div>

<style>
  .popout {
    height: 100%;
    display: flex;
    background: #000;
  }
  .ended {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-2);
  }
</style>
