<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import Toggle from '../Toggle.svelte'
  import Icon from '../Icon.svelte'
  import Row from './Row.svelte'
  import { settings } from '../../lib/settings.svelte'
  import { session } from '../../lib/session.svelte'

  const c = $derived(settings.value.camera)
  let devices = $state.raw<MediaDeviceInfo[]>([])
  let previewEl = $state<HTMLVideoElement>()
  let previewStream: MediaStream | null = null
  let previewing = $state(false)
  let previewError = $state('')

  async function loadDevices(): Promise<void> {
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
  }

  function stopPreview(): void {
    previewStream?.getTracks().forEach((t) => t.stop())
    previewStream = null
    previewing = false
  }

  async function startPreview(): Promise<void> {
    stopPreview()
    previewError = ''
    // Com a câmera já transmitindo, não abre uma segunda captura (muitas webcams não permitem).
    if (session.cameraOn) return
    try {
      previewStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: c.deviceId ? { exact: c.deviceId } : undefined,
          width: { ideal: Math.round((c.height * 16) / 9) },
          height: { ideal: c.height },
          frameRate: { ideal: c.fps }
        }
      })
      if (previewEl) previewEl.srcObject = previewStream
      previewing = true
      await loadDevices() // os nomes das câmeras só aparecem depois da permissão
    } catch (e) {
      previewError = (e as Error).name === 'NotReadableError' ? 'A câmera está em uso por outro programa.' : (e as Error).message
    }
  }

  async function update(patch: Partial<typeof c>): Promise<void> {
    await settings.set({ camera: patch })
    if (previewing) await startPreview()
    if (session.cameraOn) await session.restartCamera()
  }

  onMount(() => {
    void loadDevices()
    navigator.mediaDevices.addEventListener('devicechange', loadDevices)
  })
  onDestroy(() => {
    stopPreview()
    navigator.mediaDevices.removeEventListener('devicechange', loadDevices)
  })
</script>

<div class="preview">
  {#if session.cameraOn}
    <div class="msg"><Icon name="video" size={22} stroke={1.5} /> A câmera está ligada na transmissão — mudanças são aplicadas na hora.</div>
  {:else}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={previewEl} class:mirror={c.mirror} class:hidden={!previewing} autoplay playsinline muted></video>
    {#if !previewing}
      <div class="msg">
        {#if previewError}<span class="err">{previewError}</span>{/if}
        <button class="btn sm" onclick={startPreview}><Icon name="video" size={15} /> Testar câmera</button>
      </div>
    {:else}
      <button class="btn sm stop" onclick={stopPreview}><Icon name="x" size={14} /> Fechar prévia</button>
    {/if}
  {/if}
</div>

<Row label="Câmera">
  <select class="input" value={c.deviceId} onchange={(e) => update({ deviceId: (e.target as HTMLSelectElement).value })}>
    <option value="">Padrão do Windows</option>
    {#each devices as d, i (d.deviceId || i)}
      <option value={d.deviceId}>{d.label || `Câmera ${i + 1}`}</option>
    {/each}
  </select>
</Row>
<Row label="Resolução">
  <select class="input" value={c.height} onchange={(e) => update({ height: Number((e.target as HTMLSelectElement).value) })}>
    <option value={480}>480p</option>
    <option value={720}>720p</option>
    <option value={1080}>1080p</option>
  </select>
</Row>
<Row label="Quadros por segundo" desc="Muitas webcams só fazem 60 fps em 720p ou menos.">
  <select class="input" value={c.fps} onchange={(e) => update({ fps: Number((e.target as HTMLSelectElement).value) })}>
    <option value={30}>30 fps</option>
    <option value={60}>60 fps</option>
  </select>
</Row>
<Row label="Espelhar minha prévia" desc="Só muda o que você vê; seus amigos recebem a imagem normal.">
  <Toggle checked={c.mirror} label="Espelhar" onchange={(v) => settings.set({ camera: { mirror: v } })} />
</Row>

<style>
  .preview {
    position: relative;
    aspect-ratio: 16 / 9;
    max-height: 260px;
    margin: 12px 0 4px;
    border-radius: var(--r-lg);
    overflow: hidden;
    background: #07070b;
    border: 1px solid var(--border);
    display: grid;
    place-items: center;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  video.hidden {
    display: none;
  }
  .mirror {
    transform: scaleX(-1);
  }
  .msg {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 16px;
    text-align: center;
    color: var(--text-2);
    font-size: 13px;
  }
  .err {
    color: var(--danger);
  }
  .stop {
    position: absolute;
    top: 10px;
    right: 10px;
    background: rgba(10, 10, 16, 0.7);
  }
</style>
