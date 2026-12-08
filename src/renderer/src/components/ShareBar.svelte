<script lang="ts">
  import Icon from './Icon.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'
  import { QUALITY_PRESETS, resolveQuality, type QualityPresetId } from '../../../shared/types'

  const q = $derived(resolveQuality(settings.value))
  const presetLabel = $derived(
    settings.value.quality.preset === 'custom'
      ? `Personalizado · ${q.height ? q.height + 'p' : 'nativa'} ${q.fps} fps`
      : QUALITY_PRESETS[settings.value.quality.preset].label
  )
  const hk = $derived(settings.value.hotkeys)

  async function changePreset(e: Event): Promise<void> {
    await settings.set({ quality: { preset: (e.target as HTMLSelectElement).value as QualityPresetId } })
    if (session.sharing) {
      await session.restartShare()
      ui.toast('Qualidade atualizada', 'success', 2000)
    }
  }

  const controllers = $derived(Object.entries(session.controllers))
  const what = (c: { mouse: boolean; keyboard: boolean }): string =>
    c.mouse && c.keyboard ? 'seu mouse e teclado' : c.mouse ? 'seu mouse' : 'seu teclado'

  const tip = (label: string, action: keyof typeof hk): string =>
    hk[action].enabled && hk[action].accelerator ? `${label} (${hk[action].accelerator})` : label
</script>

{#snippet cameraButton(large: boolean)}
  <button
    class="btn"
    class:lg={large}
    class:icon={!large}
    class:on={session.cameraOn}
    disabled={session.cameraStarting}
    title={tip(session.cameraOn ? 'Desligar câmera' : 'Ligar câmera', 'toggleCamera')}
    aria-pressed={session.cameraOn}
    onclick={() => session.toggleCamera()}
  >
    <Icon name="video" size={large ? 18 : 16} />
    {#if large}<span class="hide-sm">{session.cameraOn ? 'Câmera ligada' : 'Câmera'}</span>{/if}
  </button>
  <button
    class="btn"
    class:lg={large}
    class:icon={true}
    class:on={ui.cameraFxOpen}
    title="Efeitos da câmera (zoom, fundo, filtros, ajustes, IA)"
    onclick={() => (ui.cameraFxOpen = !ui.cameraFxOpen)}
  >
    <Icon name="sparkles" size={large ? 18 : 16} />
  </button>
{/snippet}

{#if controllers.length}
  <div class="controlbar" role="status">
    <Icon name="alert" size={16} />
    <span class="who">
      {#each controllers as [id, c], i (id)}{i ? ' · ' : ''}<b>{c.name}</b> está controlando {what(c)}{/each}
    </span>
    <div class="grow"></div>
    <button class="btn sm danger" onclick={() => session.revokeControl(undefined, undefined, 'Quem transmite encerrou o controle')}>
      <Icon name="x" size={14} /> Parar controle
    </button>
  </div>
{/if}

<footer class="sharebar">
  {#if session.sharing}
    <div class="live">
      <span class="dot live"></span>
      <div class="what">
        <b>Ao vivo</b>
        <span class="faint src">{session.shareSource?.name}</span>
      </div>
    </div>
    <div class="grow"></div>
    <select class="input quality" value={settings.value.quality.preset} onchange={changePreset} title="Qualidade">
      {#each Object.entries(QUALITY_PRESETS) as [id, p] (id)}
        <option value={id}>{p.label} · {p.hint}</option>
      {/each}
      <option value="custom">Personalizado</option>
    </select>
    <button class="btn" class:on={session.privacy} title={tip('Privacidade', 'togglePrivacy')} onclick={() => session.togglePrivacy()}>
      <Icon name={session.privacy ? 'eyeOff' : 'eye'} size={16} />
      <span class="hide-sm">{session.privacyAuto ? 'Privacidade (auto)' : 'Privacidade'}</span>
    </button>
    {#if session.audioActive}
      <button class="btn icon" class:on={session.audioMuted} title={tip('Áudio da transmissão', 'toggleAudio')} onclick={() => session.toggleAudio()}>
        <Icon name={session.audioMuted ? 'volumeOff' : 'volume'} size={16} />
      </button>
    {/if}
    <button class="btn icon" title="Trocar tela/janela" onclick={() => (ui.pickerOpen = true)}>
      <Icon name="refresh" size={16} />
    </button>
    {@render cameraButton(false)}
    <button class="btn danger" title={tip('Parar transmissão', 'toggleShare')} onclick={() => session.stopShare()}>
      <Icon name="stop" size={15} /> <span class="hide-sm">Parar</span>
    </button>
  {:else}
    <button class="btn primary lg" disabled={session.starting} onclick={() => (ui.pickerOpen = true)}>
      <Icon name="monitor" />
      {session.starting ? 'Iniciando…' : 'Compartilhar tela'}
    </button>
    {@render cameraButton(true)}
    <span class="faint hint hide-sm">{presetLabel}{settings.value.audio.share ? ' · com áudio' : ' · sem áudio'}</span>
    <div class="grow"></div>
    {#if hk.toggleShare.enabled}
      <span class="faint hint hide-sm">Atalho: <kbd>{hk.toggleShare.accelerator}</kbd></span>
    {/if}
  {/if}
</footer>

<style>
  .controlbar {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 16px 8px;
    padding: 8px 8px 8px 14px;
    border-radius: var(--r);
    font-size: 13px;
    color: #fde68a;
    background: color-mix(in oklab, var(--warn) 16%, rgba(10, 10, 16, 0.8));
    border: 1px solid color-mix(in oklab, var(--warn) 45%, transparent);
    animation: fade-in 0.2s ease;
  }
  .who {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sharebar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 16px 14px;
    padding: 10px;
    border-radius: var(--r-lg);
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid var(--border);
    backdrop-filter: blur(16px);
    flex-wrap: wrap;
  }
  .live {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-left: 6px;
    min-width: 0;
  }
  .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .src {
    font-size: 12px;
    max-width: 260px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .grow {
    flex: 1;
  }
  .quality {
    max-width: 230px;
  }
  .hint {
    font-size: 12px;
  }
  @media (max-width: 640px) {
    .hide-sm {
      display: none;
    }
    .quality {
      max-width: 130px;
    }
  }
</style>
