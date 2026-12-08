<script lang="ts" module>
  import type { Region } from '../../../shared/types'
  // Última área escolhida em cada tela (vale enquanto o app estiver aberto).
  const savedRegions = new Map<string, Region>()
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import Icon from './Icon.svelte'
  import Toggle from './Toggle.svelte'
  import { kami } from '../lib/api'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'
  import { QUALITY_PRESETS, type CaptureSource, type QualityPresetId } from '../../../shared/types'

  let tab = $state<'screen' | 'window' | 'region'>(session.shareSource?.region ? 'region' : 'screen')
  let sources = $state.raw<CaptureSource[]>([])
  let selectedId = $state<string | null>(session.shareSource?.id ?? null)
  let loading = $state(true)
  let selecting = $state(false)
  let regions = $state<Record<string, Region>>(Object.fromEntries(savedRegions))
  let timer: ReturnType<typeof setInterval> | null = null

  const visible = $derived(sources.filter((s) => s.kind === (tab === 'window' ? 'window' : 'screen')))
  const selected = $derived(sources.find((s) => s.id === selectedId) ?? null)
  const selectedRegion = $derived(selected && tab === 'region' ? (regions[selected.displayId] ?? null) : null)
  const canStart = $derived(!!selected && (tab !== 'region' || !!selectedRegion) && selected.kind === (tab === 'window' ? 'window' : 'screen'))

  async function pickRegion(src: CaptureSource): Promise<void> {
    selectedId = src.id
    selecting = true
    try {
      const r = await kami.region.select(src.displayId)
      if (r) {
        savedRegions.set(src.displayId, r)
        regions = { ...regions, [src.displayId]: r }
      }
    } finally {
      selecting = false
    }
  }

  function chooseTab(t: typeof tab): void {
    tab = t
    const kind = t === 'window' ? 'window' : 'screen'
    if (!selected || selected.kind !== kind) selectedId = sources.find((s) => s.kind === kind)?.id ?? null
  }
  const ignored = $derived(settings.value.audio.ignoreEnabled ? settings.value.audio.ignoreApps : [])

  async function refresh(): Promise<void> {
    try {
      sources = await kami.sources.list()
      if (!selectedId) {
        const first = sources.find((s) => s.kind === 'screen')
        if (first) selectedId = first.id
      }
    } finally {
      loading = false
    }
  }

  onMount(() => {
    void refresh()
    // Miniaturas "ao vivo": atualiza a cada 2 s enquanto o seletor está aberto.
    timer = setInterval(() => void refresh(), 2000)
    window.addEventListener('keydown', onKey)
  })
  onDestroy(() => {
    if (timer) clearInterval(timer)
    window.removeEventListener('keydown', onKey)
  })

  function onKey(e: KeyboardEvent): void {
    if (selecting) return
    if (e.key === 'Escape') close()
    if (e.key === 'Enter' && canStart) start()
  }

  function close(): void {
    ui.pickerOpen = false
  }

  function start(): void {
    if (!selected || !canStart) return
    const src: CaptureSource =
      tab === 'region' && selectedRegion
        ? { ...selected, name: `${selected.name} · área`, region: $state.snapshot(selectedRegion) }
        : { ...selected, region: undefined }
    close()
    void session.startShare(src)
  }

  function prettyApps(list: string[]): string {
    const names = [...new Set(list.map((a) => a.replace(/\.exe$/i, '').replace(/(PTB|Canary)$/i, '')))]
    return names.join(', ')
  }
</script>

<div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && close()}>
  <div class="modal" role="dialog" aria-modal="true" aria-label="Escolher o que compartilhar">
    <header>
      <h2>O que você quer compartilhar?</h2>
      <button class="btn icon ghost" aria-label="Fechar" onclick={close}><Icon name="x" /></button>
    </header>

    <div class="tabs" role="tablist">
      <button role="tab" aria-selected={tab === 'screen'} class:active={tab === 'screen'} onclick={() => chooseTab('screen')}>
        <Icon name="monitor" size={16} /> Tela inteira
      </button>
      <button role="tab" aria-selected={tab === 'window'} class:active={tab === 'window'} onclick={() => chooseTab('window')}>
        <Icon name="window" size={16} /> Janela de app
      </button>
      <button role="tab" aria-selected={tab === 'region'} class:active={tab === 'region'} onclick={() => chooseTab('region')}>
        <Icon name="crop" size={16} /> Área da tela
      </button>
    </div>

    {#if tab === 'region'}
      <p class="region-hint faint">
        Escolha a tela e clique em <b>Selecionar área</b> para arrastar o retângulo que será transmitido. Enquanto transmite, uma moldura
        vermelha mostra a área (ela não aparece para os amigos).
      </p>
    {/if}

    <div class="grid">
      {#if loading}
        {#each Array(4) as _, i (i)}<div class="thumb skeleton"></div>{/each}
      {:else}
        {#each visible as s (s.id)}
          {@const r = tab === 'region' ? regions[s.displayId] : undefined}
          <div class="source-wrap">
            <button
              class="source"
              class:selected={s.id === selectedId}
              onclick={() => (selectedId = s.id)}
              ondblclick={() => (tab === 'region' ? pickRegion(s) : start())}
            >
              <div class="thumb">
                {#if s.thumbnail}<img src={s.thumbnail} alt="" />{/if}
                {#if r}
                  <span
                    class="region-box"
                    style:left="{r.x * 100}%"
                    style:top="{r.y * 100}%"
                    style:width="{r.w * 100}%"
                    style:height="{r.h * 100}%"
                  ></span>
                {/if}
              </div>
              <div class="meta">
                {#if s.icon}<img class="icon" src={s.icon} alt="" />{:else}<Icon name={s.kind === 'screen' ? 'monitor' : 'window'} size={14} />{/if}
                <span>{s.name}</span>
              </div>
            </button>
            {#if tab === 'region'}
              <button class="btn sm pick" disabled={selecting} onclick={() => pickRegion(s)}>
                <Icon name="crop" size={14} />
                {r ? 'Mudar área' : 'Selecionar área'}
              </button>
            {/if}
          </div>
        {:else}
          <p class="faint empty">Nenhuma {tab === 'window' ? 'janela' : 'tela'} encontrada.</p>
        {/each}
      {/if}
    </div>

    <footer>
      <div class="opts">
        <label class="opt">
          <span class="opt-label">Qualidade</span>
          <select
            class="input"
            value={settings.value.quality.preset}
            onchange={(e) => settings.set({ quality: { preset: (e.target as HTMLSelectElement).value as QualityPresetId } })}
          >
            {#each Object.entries(QUALITY_PRESETS) as [id, p] (id)}
              <option value={id}>{p.label} · {p.hint}</option>
            {/each}
            <option value="custom">Personalizado</option>
          </select>
        </label>
        <div class="opt audio">
          <Toggle checked={settings.value.audio.share} label="Compartilhar áudio" onchange={(v) => settings.set({ audio: { share: v } })} />
          <div>
            <span class="opt-label">Compartilhar áudio</span>
            <span class="faint small">
              {#if !settings.value.audio.share}
                Seus amigos não vão ouvir nada.
              {:else if selected?.kind === 'window' && settings.value.audio.windowAppOnly}
                Só o som de {selected.exe?.replace(/\.exe$/i, '') ?? 'deste app'}.
              {:else if ignored.length}
                Todo o som do PC, menos: {prettyApps(ignored)}.
              {:else}
                Todo o som do PC.
              {/if}
            </span>
          </div>
        </div>
      </div>
      <div class="buttons">
        <button class="btn" onclick={close}>Cancelar</button>
        <button class="btn primary" disabled={!canStart || selecting} onclick={start}>
          <Icon name="play" size={15} />
          {tab === 'region' && !selectedRegion ? 'Selecione uma área' : session.sharing ? 'Trocar' : 'Transmitir'}
        </button>
      </div>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    animation: fade-in 0.15s ease;
  }
  .modal {
    width: min(920px, 100%);
    max-height: min(780px, 100%);
    display: flex;
    flex-direction: column;
    border-radius: 20px;
    background: var(--solid);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 20px 8px;
  }
  h2 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 19px;
  }
  .tabs {
    display: flex;
    gap: 6px;
    padding: 6px 20px 12px;
  }
  .tabs button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-2);
    font-weight: 600;
  }
  .tabs button.active {
    background: var(--accent-soft);
    border-color: color-mix(in oklab, var(--accent) 50%, transparent);
    color: var(--text);
  }
  .grid {
    flex: 1;
    overflow-y: auto;
    padding: 4px 20px 16px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 12px;
    align-content: start;
  }
  .source {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    border-radius: 14px;
    border: 2px solid transparent;
    background: var(--surface);
    text-align: left;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .source:hover {
    background: var(--surface-2);
  }
  .source.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .thumb {
    aspect-ratio: 16 / 9;
    border-radius: 9px;
    background: #07070b;
    overflow: hidden;
    display: grid;
    place-items: center;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .thumb {
    position: relative;
  }
  .region-box {
    position: absolute;
    border: 2px solid #f43f5e;
    border-radius: 2px;
    box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.45);
  }
  .source-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pick {
    align-self: flex-start;
  }
  .region-hint {
    margin: 0;
    padding: 0 20px 10px;
    font-size: 13px;
    line-height: 1.5;
  }
  .skeleton {
    background: linear-gradient(90deg, var(--surface), var(--surface-3), var(--surface));
    background-size: 200% 100%;
    animation: shimmer 1.2s infinite linear;
  }
  @keyframes shimmer {
    to {
      background-position: -200% 0;
    }
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    font-weight: 600;
    min-width: 0;
    padding: 0 2px;
  }
  .meta span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .icon {
    width: 16px;
    height: 16px;
  }
  .empty {
    grid-column: 1 / -1;
    text-align: center;
    padding: 30px;
  }
  footer {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 20px 18px;
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .opts {
    display: flex;
    gap: 20px;
    flex-wrap: wrap;
    align-items: flex-end;
  }
  .opt {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .opt.audio {
    flex-direction: row;
    align-items: center;
    gap: 10px;
    max-width: 360px;
  }
  .opt.audio > div {
    display: flex;
    flex-direction: column;
  }
  .opt-label {
    font-size: 13px;
    font-weight: 600;
  }
  .small {
    font-size: 12px;
  }
  .buttons {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
</style>
