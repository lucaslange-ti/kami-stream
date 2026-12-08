<script lang="ts">
  import { onDestroy } from 'svelte'
  import Toggle from '../Toggle.svelte'
  import Icon from '../Icon.svelte'
  import { kami } from '../../lib/api'
  import { settings } from '../../lib/settings.svelte'
  import { acceleratorFromEvent, prettyAccelerator } from '../../lib/accelerator'
  import { DEFAULT_HOTKEYS, HOTKEY_LABELS, type HotkeyAction } from '../../../../shared/types'

  let { action, status }: { action: HotkeyAction; status: string | undefined } = $props()

  let recording = $state(false)
  const hk = $derived(settings.value.hotkeys[action])

  function onKey(e: KeyboardEvent): void {
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      stop()
      return
    }
    const acc = acceleratorFromEvent(e)
    if (!acc) return // ainda só modificadores
    void settings.set({ hotkeys: { [action]: { accelerator: acc, enabled: true } } })
    stop()
  }

  function start(): void {
    recording = true
    void kami.hotkeys.suspend(true)
    window.addEventListener('keydown', onKey, true)
  }

  function stop(): void {
    if (!recording) return
    recording = false
    window.removeEventListener('keydown', onKey, true)
    void kami.hotkeys.suspend(false)
  }

  onDestroy(stop)
</script>

<div class="hk">
  <Toggle
    checked={hk.enabled}
    label="Ativar atalho"
    onchange={(v) => settings.set({ hotkeys: { [action]: { enabled: v } } })}
  />
  <span class="label">{HOTKEY_LABELS[action]}</span>
  {#if hk.enabled && status === 'conflict'}
    <span class="conflict" title="Outro programa (ou outro atalho) já usa essa combinação">
      <Icon name="alert" size={14} /> em uso
    </span>
  {/if}
  <button class="keys" class:recording onclick={() => (recording ? stop() : start())} onblur={stop} disabled={!hk.enabled}>
    {#if recording}
      <span class="rec">Pressione as teclas… (Esc cancela)</span>
    {:else if hk.accelerator}
      {#each prettyAccelerator(hk.accelerator) as k, i (i)}<kbd>{k}</kbd>{/each}
    {:else}
      <span class="faint">Definir</span>
    {/if}
  </button>
  <button
    class="btn icon sm ghost"
    title="Restaurar padrão"
    disabled={hk.accelerator === DEFAULT_HOTKEYS[action].accelerator}
    onclick={() => settings.set({ hotkeys: { [action]: { accelerator: DEFAULT_HOTKEYS[action].accelerator } } })}
  >
    <Icon name="refresh" size={14} />
  </button>
</div>

<style>
  .hk {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .label {
    flex: 1;
    min-width: 160px;
    font-weight: 600;
  }
  .keys {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 150px;
    min-height: 34px;
    justify-content: center;
    padding: 4px 10px;
    border-radius: var(--r-sm);
    border: 1px solid var(--border);
    background: rgba(0, 0, 0, 0.25);
  }
  .keys:hover {
    border-color: var(--border-strong);
  }
  .keys.recording {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .keys:disabled {
    opacity: 0.45;
  }
  .rec {
    font-size: 12px;
    color: var(--accent-text);
  }
  .conflict {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--warn);
  }
</style>
