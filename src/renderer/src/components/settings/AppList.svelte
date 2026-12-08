<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from '../Icon.svelte'
  import type { AudioApp } from '../../../../shared/types'

  let {
    apps,
    onchange,
    load,
    suggestionLabel = 'Sugestões'
  }: {
    apps: string[]
    onchange: (list: string[]) => void
    load: () => Promise<AudioApp[]>
    suggestionLabel?: string
  } = $props()

  let text = $state('')
  let suggestions = $state.raw<AudioApp[]>([])
  const listId = `apps-${Math.random().toString(36).slice(2, 8)}`

  const lower = $derived(new Set(apps.map((a) => a.toLowerCase())))
  const quick = $derived(suggestions.filter((s) => !lower.has(s.exe.toLowerCase())).slice(0, 12))

  async function refresh(): Promise<void> {
    try {
      suggestions = await load()
    } catch {
      suggestions = []
    }
  }

  onMount(() => void refresh())

  function add(exe: string): void {
    let v = exe.trim()
    if (!v) return
    if (!/\.exe$/i.test(v)) v += '.exe'
    if (lower.has(v.toLowerCase())) return
    onchange([...apps, v])
    text = ''
  }

  function remove(exe: string): void {
    onchange(apps.filter((a) => a !== exe))
  }
</script>

<div class="applist">
  <div class="chips">
    {#each apps as a (a)}
      <span class="chip">
        {a.replace(/\.exe$/i, '')}
        <button aria-label="Remover {a}" onclick={() => remove(a)}><Icon name="x" size={12} /></button>
      </span>
    {:else}
      <span class="faint small">Nenhum app na lista.</span>
    {/each}
  </div>

  <form
    class="add"
    onsubmit={(e) => {
      e.preventDefault()
      add(text)
    }}
  >
    <input class="input grow" placeholder="Nome do executável, ex.: Spotify.exe" list={listId} bind:value={text} />
    <datalist id={listId}>
      {#each suggestions as s (s.exe)}<option value={s.exe}>{s.name ?? ''}</option>{/each}
    </datalist>
    <button class="btn" type="submit" disabled={!text.trim()}><Icon name="plus" size={15} /> Adicionar</button>
  </form>

  {#if quick.length}
    <div class="quick">
      <span class="faint small">{suggestionLabel}:</span>
      {#each quick as s (s.exe)}
        <button class="suggest" onclick={() => add(s.exe)} title={s.exe}>+ {s.name || s.exe.replace(/\.exe$/i, '')}</button>
      {/each}
      <button class="btn icon sm ghost" title="Atualizar" onclick={refresh}><Icon name="refresh" size={14} /></button>
    </div>
  {/if}
</div>

<style>
  .applist {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
  }
  .chips,
  .quick {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 4px 0 10px;
    border-radius: 999px;
    background: var(--accent-soft);
    border: 1px solid color-mix(in oklab, var(--accent) 40%, transparent);
    font-size: 13px;
    font-weight: 600;
  }
  .chip button {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 0;
    background: transparent;
    color: var(--text-2);
  }
  .chip button:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--text);
  }
  .add {
    display: flex;
    gap: 8px;
  }
  .grow {
    flex: 1;
  }
  .suggest {
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px dashed var(--border-strong);
    background: transparent;
    color: var(--text-2);
    font-size: 12px;
  }
  .suggest:hover {
    color: var(--text);
    border-style: solid;
  }
  .small {
    font-size: 12px;
  }
</style>
