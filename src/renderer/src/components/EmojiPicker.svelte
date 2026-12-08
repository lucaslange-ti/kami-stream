<script lang="ts">
  import Icon from './Icon.svelte'
  import { settings } from '../lib/settings.svelte'
  import { sortEmojis, toggledFavorite } from '../lib/emojis'
  import { EMOJI_OPACITY_MIN, EMOJI_SIZE_MAX, EMOJI_SIZE_MIN, emojiUrl, type EmojiInfo } from '../../../shared/emojis'

  let {
    selected = null,
    onpick,
    onclose
  }: { selected?: string | null; onpick: (id: string) => void; onclose: () => void } = $props()

  let query = $state('')
  let rootEl = $state<HTMLDivElement>()
  const d = $derived(settings.value.drawing)
  const sorted = $derived(sortEmojis(d.emojiFavorites, d.emojiUsage))
  const match = (e: EmojiInfo): boolean => !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase())
  const favs = $derived(sorted.favorites.filter(match))
  const others = $derived(sorted.others.filter(match))
  const favSet = $derived(new Set(d.emojiFavorites))

  function toggleFav(e: MouseEvent, id: string): void {
    e.stopPropagation()
    void settings.set({ drawing: { emojiFavorites: toggledFavorite(d.emojiFavorites, id) } })
  }

  // Fecha com Esc ou clicando fora (o seletor pode estar numa janela separada: usa o documento dele).
  $effect(() => {
    const el = rootEl
    if (!el) return
    const doc = el.ownerDocument
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onclose()
      }
    }
    const outside = (e: PointerEvent): void => {
      const t = e.target as Node
      if (!el.contains(t) && !(t instanceof Element && t.closest('[data-emoji-toggle]'))) onclose()
    }
    doc.addEventListener('keydown', key, true)
    doc.addEventListener('pointerdown', outside, true)
    el.querySelector('input')?.focus()
    return () => {
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('pointerdown', outside, true)
    }
  })
</script>

{#snippet cell(e: EmojiInfo)}
  <div class="cell" class:sel={selected === e.id}>
    <button class="pick" title={e.name} onclick={() => onpick(e.id)}>
      <img src={emojiUrl(e)} alt={e.name} loading="lazy" draggable="false" />
    </button>
    <button
      class="star"
      class:on={favSet.has(e.id)}
      title={favSet.has(e.id) ? 'Tirar dos favoritos' : 'Favoritar'}
      onclick={(ev) => toggleFav(ev, e.id)}
    >
      <Icon name="star" size={12} />
    </button>
  </div>
{/snippet}

<div class="picker" bind:this={rootEl} role="dialog" aria-label="Escolher emoji">
  <div class="head">
    <input class="input search" placeholder="Buscar emoji…" bind:value={query} />
    <label class="size" title="Tamanho do emoji">
      <span>Tamanho</span>
      <input
        type="range"
        min={EMOJI_SIZE_MIN}
        max={EMOJI_SIZE_MAX}
        step="0.01"
        value={d.emojiSize}
        oninput={(e) => settings.set({ drawing: { emojiSize: Number((e.target as HTMLInputElement).value) } })}
      />
    </label>
    <label class="size" title="Opacidade do emoji na tela (quanto menor, mais transparente)">
      <span>Opacidade {Math.round(d.emojiOpacity * 100)}%</span>
      <input
        type="range"
        min={EMOJI_OPACITY_MIN}
        max="1"
        step="0.05"
        value={d.emojiOpacity}
        oninput={(e) => settings.set({ drawing: { emojiOpacity: Number((e.target as HTMLInputElement).value) } })}
      />
    </label>
  </div>
  <div class="scroll">
    {#if favs.length}
      <div class="section">Favoritos</div>
      <div class="grid">
        {#each favs as e (e.id)}{@render cell(e)}{/each}
      </div>
    {/if}
    <div class="section">{d.emojiFavorites.length ? 'Demais' : 'Emojis'} · mais usados primeiro</div>
    <div class="grid">
      {#each others as e (e.id)}{@render cell(e)}{/each}
    </div>
    {#if !favs.length && !others.length}
      <p class="empty">Nenhum emoji encontrado</p>
    {/if}
  </div>
  <div class="foot">Passe o mouse e clique na ★ para favoritar · emojis de emoji.gg</div>
</div>

<style>
  .picker {
    position: absolute;
    z-index: 8;
    right: 8px;
    bottom: 56px;
    width: min(420px, calc(100% - 16px));
    max-height: min(420px, calc(100% - 70px));
    display: flex;
    flex-direction: column;
    border-radius: var(--r);
    background: rgba(16, 16, 24, 0.94);
    backdrop-filter: blur(16px);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow);
    animation: fade-in 0.15s ease;
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 8px;
    border-bottom: 1px solid var(--border);
  }
  .search {
    flex: 1;
    min-width: 0;
    height: 30px;
  }
  .size {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10.5px;
    color: var(--text-2);
  }
  .size input {
    width: 84px;
    accent-color: var(--accent);
  }
  .scroll {
    overflow-y: auto;
    padding: 4px 8px 8px;
  }
  .section {
    margin: 8px 2px 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(46px, 1fr));
    gap: 4px;
  }
  .cell {
    position: relative;
  }
  .pick {
    width: 100%;
    aspect-ratio: 1;
    padding: 5px;
    border: 1px solid transparent;
    border-radius: var(--r-sm);
    background: transparent;
    display: grid;
    place-items: center;
  }
  .pick:hover {
    background: var(--surface-3);
  }
  .cell.sel .pick {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .pick img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  .star {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 18px;
    height: 18px;
    padding: 0;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 0;
    background: rgba(10, 10, 16, 0.85);
    color: var(--text-3);
    opacity: 0;
    transition: opacity 0.12s;
  }
  .cell:hover .star,
  .star.on,
  .star:focus-visible {
    opacity: 1;
  }
  .star.on {
    color: #fbbf24;
  }
  .star.on :global(svg) {
    fill: currentColor;
  }
  .empty,
  .foot {
    font-size: 11px;
    color: var(--text-3);
    text-align: center;
  }
  .foot {
    padding: 6px 8px;
    border-top: 1px solid var(--border);
  }
</style>
