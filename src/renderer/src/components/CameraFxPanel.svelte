<script lang="ts">
  import Icon from './Icon.svelte'
  import Toggle from './Toggle.svelte'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { ui } from '../lib/ui.svelte'
  import {
    CAMERA_BACKGROUNDS,
    CAMERA_FILTERS,
    fillCss,
    loadCustomBackground,
    saveCustomBackground,
    type CameraFilter
  } from '../lib/camera-filters'
  import { defaultCameraFx, defaultCameraMakeup, type CameraFx, type CameraMakeup, type DeepPartial } from '../../../shared/types'
  import { ZOOM_MIN } from '../lib/camera-fx'
  import { BLUSH_COLORS, BROW_COLORS, LINER_COLORS, LIP_COLORS, MAKEUP_PRESETS, SHADOW_COLORS } from '../lib/face-makeup'

  type Tab = 'enquadrar' | 'fundo' | 'filtros' | 'ajustes' | 'rosto' | 'ia'
  let tab = $state<Tab>('enquadrar')
  const fx = $derived(settings.value.camera.fx)
  let snapshot = $state<string | null>(null)
  let customBg = $state<string | null>(loadCustomBackground())

  function set(patch: DeepPartial<CameraFx>): void {
    void settings.set({ camera: { fx: patch } })
  }

  const num = (e: Event): number => Number((e.target as HTMLInputElement).value)

  // Miniaturas dos filtros: foto atual da câmera, renovada enquanto a aba está aberta.
  $effect(() => {
    if (tab !== 'filtros' || !session.cameraOn) return
    let alive = true
    const tick = async (): Promise<void> => {
      const s = await session.cameraSnapshot()
      if (alive && s) snapshot = s
    }
    void tick()
    const id = setInterval(tick, 2500)
    return () => {
      alive = false
      clearInterval(id)
    }
  })

  async function pickImage(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      customBg = await saveCustomBackground(file)
      set({ background: 'image', bgImage: 'custom' })
    } catch {
      ui.toast('Não foi possível abrir essa imagem', 'error')
    }
  }

  function rotate(delta: number): void {
    set({ rotate: (((fx.rotate + delta) % 360) + 360) % 360 as CameraFx['rotate'] })
  }

  async function setWide(on: boolean): Promise<void> {
    await settings.set({ camera: { fx: { wide: on } } })
    // Trocar o formato exige reabrir a câmera.
    if (session.cameraOn) await session.restartCamera()
  }

  function setMakeup(patch: Partial<CameraMakeup>): void {
    void settings.set({ camera: { fx: { makeup: patch } } })
  }

  /** Combinação pronta que bate com os valores atuais (para destacar o botão). */
  const activePreset = $derived(
    MAKEUP_PRESETS.find((p) =>
      Object.entries(p.value).every(([k, v]) => fx.makeup[k as keyof CameraMakeup] === v)
    )?.id ?? null
  )

  function reset(): void {
    void settings.set({ camera: { fx: defaultCameraFx() } })
  }

  const thumbStyle = (f: CameraFilter): string => (f.css ? `filter: ${f.css}` : '')
</script>

{#snippet makeupRow(label: string, key: keyof CameraMakeup, colorKey: keyof CameraMakeup | null, colors: string[])}
  {@const v = fx.makeup[key] as number}
  <div class="mk" class:off={v <= 0}>
    <label class="slider">
      <span class="row">
        <span>{label}</span>
        <span class="val">{v > 0 ? `${Math.round(v * 100)}%` : 'desligado'}</span>
      </span>
      <input type="range" min="0" max="1" step="0.02" value={v} oninput={(e) => setMakeup({ [key]: num(e) })} />
    </label>
    {#if colorKey}
      <div class="swatches">
        {#each colors as c (c)}
          <button
            class="sw"
            class:sel={fx.makeup[colorKey] === c}
            style:background={c}
            title={c}
            aria-label={`Cor ${c}`}
            onclick={() => setMakeup({ [colorKey]: c, ...(v <= 0 ? { [key]: 0.5 } : {}) })}
          ></button>
        {/each}
        <label class="sw custom" title="Outra cor">
          <input type="color" value={fx.makeup[colorKey] as string} oninput={(e) => setMakeup({ [colorKey]: (e.target as HTMLInputElement).value })} />
        </label>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet slider(label: string, key: keyof CameraFx, min: number, max: number, step: number, fmt: (v: number) => string, neutral: number)}
  {@const v = fx[key] as number}
  <label class="slider">
    <span class="row">
      <span>{label}</span>
      <span class="val">{fmt(v)}</span>
      {#if v !== neutral}
        <button class="mini" title="Voltar ao padrão" onclick={() => set({ [key]: neutral } as DeepPartial<CameraFx>)}>
          <Icon name="refresh" size={11} />
        </button>
      {/if}
    </span>
    <input type="range" {min} {max} {step} value={v} oninput={(e) => set({ [key]: num(e) } as DeepPartial<CameraFx>)} />
  </label>
{/snippet}

<aside class="panel" aria-label="Efeitos da câmera">
  <header>
    <Icon name="sparkles" size={16} />
    <b>Efeitos da câmera</b>
    <div class="grow"></div>
    <button class="btn icon sm ghost" title="Restaurar tudo" onclick={reset}><Icon name="refresh" size={15} /></button>
    <button class="btn icon sm ghost" title="Fechar" onclick={() => (ui.cameraFxOpen = false)}><Icon name="x" size={16} /></button>
  </header>

  {#if !session.cameraOn}
    <p class="hint">Ligue a câmera para ver os efeitos na sua prévia. As escolhas ficam salvas.</p>
  {/if}

  <nav class="tabs">
    {#each [['enquadrar', 'Enquadrar'], ['fundo', 'Fundo'], ['filtros', 'Filtros'], ['ajustes', 'Ajustes'], ['rosto', 'Rosto'], ['ia', 'IA']] as [id, label] (id)}
      <button class:active={tab === id} onclick={() => (tab = id as Tab)}>{label}</button>
    {/each}
  </nav>

  <div class="body">
    {#if tab === 'enquadrar'}
      {@render slider('Zoom', 'zoom', ZOOM_MIN, 4, 0.05, (v) => `${v.toFixed(2).replace(/0$/, '')}×`, 1)}
      <p class="note">Abaixo de 1× afasta a imagem e preenche as bordas com a cena desfocada (ou com o fundo escolhido).</p>
      <div class="ai-row">
        <div>
          <b>Campo de visão amplo</b>
          <p>Usa o formato 4:3 nativo da câmera, que em muitas webcams mostra mais em cima e embaixo (afasta de verdade, com um pouco menos de resolução).</p>
        </div>
        <Toggle checked={fx.wide} label="Campo de visão amplo" onchange={(v) => void setWide(v)} />
      </div>
      {@render slider('Posição horizontal', 'panX', -1, 1, 0.02, (v) => `${Math.round(v * 100)}`, 0)}
      {@render slider('Posição vertical', 'panY', -1, 1, 0.02, (v) => `${Math.round(v * 100)}`, 0)}
      <div class="buttons">
        <button class="btn sm" onclick={() => rotate(-90)}><Icon name="refresh" size={14} /> Girar ↺</button>
        <button class="btn sm" onclick={() => rotate(90)}>Girar ↻</button>
        <button class="btn sm" class:on={fx.flipH} onclick={() => set({ flipH: !fx.flipH })}>Espelhar</button>
        <button class="btn sm" class:on={fx.flipV} onclick={() => set({ flipV: !fx.flipV })}>Virar ↕</button>
      </div>
      {#if session.cameraOn}
        <div class="ai-row">
          <div>
            <b>Reabrir câmera</b>
            <p>Apareceu uma faixa cortada/duplicada numa lateral? Isso é um defeito de algumas câmeras ao abrir; reabrir resolve (o app tenta sozinho nos primeiros segundos).</p>
          </div>
          <button class="btn sm" onclick={() => session.reopenCamera()}><Icon name="refresh" size={14} /> Reabrir</button>
        </div>
      {/if}
      <h4>Recortar bordas</h4>
      {#each [['top', 'Cima'], ['bottom', 'Baixo'], ['left', 'Esquerda'], ['right', 'Direita']] as [side, label] (side)}
        {@const v = fx.crop[side as keyof CameraFx['crop']]}
        <label class="slider">
          <span class="row"><span>{label}</span><span class="val">{Math.round(v * 100)}%</span></span>
          <input type="range" min="0" max="0.4" step="0.01" value={v} oninput={(e) => set({ crop: { [side]: num(e) } })} />
        </label>
      {/each}
      <p class="note">"Espelhar" muda o que os amigos veem. A sua prévia pode continuar espelhada (Configurações → Câmera).</p>
    {:else if tab === 'fundo'}
      <div class="seg">
        <button class:active={fx.background === 'none'} onclick={() => set({ background: 'none' })}>Normal</button>
        <button class:active={fx.background === 'blur'} onclick={() => set({ background: 'blur' })}>Desfocar</button>
        <button class:active={fx.background === 'image'} onclick={() => set({ background: 'image' })}>Imagem</button>
      </div>
      {#if fx.background === 'blur'}
        {@render slider('Intensidade do desfoque', 'blur', 2, 40, 1, (v) => `${v}`, 12)}
      {:else if fx.background === 'image'}
        <div class="bg-grid">
          {#each CAMERA_BACKGROUNDS as b (b.id)}
            <button
              class="bg"
              class:sel={fx.bgImage === b.id}
              title={b.name}
              style:background={b.extra ? `${fillCss(b.extra)}, ${fillCss(b.fill)}` : fillCss(b.fill)}
              onclick={() => set({ bgImage: b.id })}
            ><span>{b.name}</span></button>
          {/each}
          {#if customBg}
            <button class="bg" class:sel={fx.bgImage === 'custom'} style:background-image="url({customBg})" onclick={() => set({ bgImage: 'custom' })}>
              <span>Minha imagem</span>
            </button>
          {/if}
        </div>
        <label class="btn sm file">
          <Icon name="folder" size={14} /> Escolher imagem do computador…
          <input type="file" accept="image/*" onchange={pickImage} />
        </label>
      {/if}
      <p class="note">O recorte da pessoa é feito por IA (MediaPipe), direto no seu computador.</p>
    {:else if tab === 'filtros'}
      {@render slider('Intensidade', 'filterStrength', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, 1)}
      <div class="filters">
        {#each CAMERA_FILTERS as f (f.id)}
          <button class="filter" class:sel={fx.filter === f.id} onclick={() => set({ filter: f.id })}>
            <span class="thumb">
              {#if snapshot}<img src={snapshot} alt="" style={thumbStyle(f)} />{:else}<span class="ph" style={thumbStyle(f)}></span>{/if}
              {#each f.layers ?? [] as l, i (i)}
                <span class="layer" style:background={fillCss(l.fill)} style:mix-blend-mode={l.blend} style:opacity={l.opacity ?? 1}></span>
              {/each}
            </span>
            <span class="fname">{f.name}</span>
          </button>
        {/each}
      </div>
      <p class="note">15 filtros do CSSgram (MIT) + 10 do Kami Stream.</p>
    {:else if tab === 'ajustes'}
      {@render slider('Brilho', 'brightness', 0.4, 1.8, 0.01, (v) => `${Math.round(v * 100)}%`, 1)}
      {@render slider('Contraste', 'contrast', 0.4, 1.8, 0.01, (v) => `${Math.round(v * 100)}%`, 1)}
      {@render slider('Saturação', 'saturation', 0, 2.5, 0.01, (v) => `${Math.round(v * 100)}%`, 1)}
      {@render slider('Matiz (cor)', 'hue', -180, 180, 1, (v) => `${v}°`, 0)}
      {@render slider('Temperatura', 'warmth', -1, 1, 0.02, (v) => (v > 0 ? `+${Math.round(v * 100)} quente` : v < 0 ? `${Math.round(v * 100)} frio` : '0'), 0)}
      {@render slider('Reduzir chuvisco', 'denoise', 0, 1, 0.02, (v) => `${Math.round(v * 100)}%`, 0)}
      {@render slider('Nitidez', 'sharpness', 0, 1, 0.02, (v) => `${Math.round(v * 100)}%`, 0)}
      {@render slider('Suavizar pele', 'smoothSkin', 0, 1, 0.02, (v) => `${Math.round(v * 100)}%`, 0)}
      {@render slider('Vinheta', 'vignette', 0, 1, 0.02, (v) => `${Math.round(v * 100)}%`, 0)}
      {@render slider('Granulado', 'grain', 0, 1, 0.02, (v) => `${Math.round(v * 100)}%`, 0)}
      <div class="ai-row">
        <div>
          <b>Modo pouca luz</b>
          <p>Clareia, corrige a exposição sozinho e reduz bastante o chuvisco. Desligue para voltar ao normal.</p>
        </div>
        <Toggle checked={fx.lowLight} label="Modo pouca luz" onchange={(v) => set({ lowLight: v })} />
      </div>
    {:else if tab === 'rosto'}
      <h4>Combinações prontas</h4>
      <div class="presets">
        {#each MAKEUP_PRESETS as p (p.id)}
          <button class="btn sm" class:on={activePreset === p.id} onclick={() => setMakeup({ ...defaultCameraMakeup(), ...p.value })}>{p.name}</button>
        {/each}
        <button class="btn sm" onclick={() => setMakeup(defaultCameraMakeup())}>Sem maquiagem</button>
      </div>
      <h4>Batom</h4>
      {@render makeupRow('Intensidade', 'lips', 'lipColor', LIP_COLORS)}
      <div class="seg">
        <button class:active={fx.makeup.lipFinish === 'gloss'} onclick={() => setMakeup({ lipFinish: 'gloss' })}>Brilho</button>
        <button class:active={fx.makeup.lipFinish === 'matte'} onclick={() => setMakeup({ lipFinish: 'matte' })}>Fosco</button>
      </div>
      <h4>Blush</h4>
      {@render makeupRow('Intensidade', 'blush', 'blushColor', BLUSH_COLORS)}
      <h4>Sombra</h4>
      {@render makeupRow('Intensidade', 'shadow', 'shadowColor', SHADOW_COLORS)}
      <h4>Delineado</h4>
      {@render makeupRow('Intensidade', 'liner', 'linerColor', LINER_COLORS)}
      <h4>Sobrancelhas</h4>
      {@render makeupRow('Intensidade', 'brows', 'browColor', BROW_COLORS)}
      <h4>Olheiras</h4>
      {@render makeupRow('Disfarçar olheiras', 'concealer', null, [])}
      <p class="note">A IA marca 478 pontos do seu rosto em cada quadro (MediaPipe, no seu computador) e a maquiagem acompanha seus movimentos.</p>
    {:else}
      <div class="ai-row">
        <div>
          <b>Compensar luz da tela</b>
          <p>Para quarto escuro com o monitor iluminando o rosto: quando a tela fica branca ou escura, a IA corrige na hora o brilho e a cor do seu rosto, mantendo a imagem estável.</p>
        </div>
        <Toggle checked={fx.screenLight} label="Compensar luz da tela" onchange={(v) => set({ screenLight: v })} />
      </div>
      <div class="ai-row">
        <div>
          <b>Aprimoramento automático</b>
          <p>Detecta seu rosto e corrige sozinho, em tempo real, a exposição (medida no rosto), o balanço de branco, o contraste e a nitidez.</p>
        </div>
        <Toggle checked={fx.autoEnhance} label="Aprimoramento automático" onchange={(v) => set({ autoEnhance: v })} />
      </div>
      <div class="ai-row">
        <div>
          <b>Enquadramento automático</b>
          <p>A câmera segue seu rosto, com zoom e movimento suaves, mantendo você no centro.</p>
        </div>
        <Toggle checked={fx.autoFrame} label="Enquadramento automático" onchange={(v) => set({ autoFrame: v })} />
      </div>
      <div class="ai-row">
        <div>
          <b>Congelar imagem</b>
          <p>Seus amigos veem o último quadro parado até você descongelar (ótimo para sair rapidinho).</p>
        </div>
        <Toggle
          checked={session.cameraFrozen}
          label="Congelar imagem"
          onchange={(v) => session.setCameraFrozen(v)}
        />
      </div>
      <p class="note">A IA roda no seu computador (MediaPipe, do Google). Nada é enviado para fora.</p>
    {/if}
  </div>
</aside>

<style>
  .panel {
    position: fixed;
    z-index: 40;
    top: calc(var(--titlebar) + 8px);
    right: 8px;
    bottom: 8px;
    width: min(340px, calc(100vw - 16px));
    display: flex;
    flex-direction: column;
    border-radius: var(--r-lg);
    background: color-mix(in oklab, var(--solid) 94%, transparent);
    backdrop-filter: blur(18px);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow);
    animation: fade-in 0.18s ease;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 10px 8px 14px;
  }
  .grow {
    flex: 1;
  }
  .hint {
    margin: 0 14px 6px;
    font-size: 12px;
    color: var(--warn);
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    flex: 1;
    padding: 8px 4px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
  }
  .tabs button.active {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h4 {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--text-2);
  }
  .slider {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12.5px;
  }
  .slider .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .slider .row > span:first-child {
    flex: 1;
  }
  .val {
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
  }
  .mini {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    display: grid;
    place-items: center;
    background: transparent;
    color: var(--text-3);
  }
  .mini:hover {
    background: var(--surface-3);
    color: var(--text);
  }
  .slider input {
    width: 100%;
    accent-color: var(--accent);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .btn.on {
    background: var(--accent-soft);
    border-color: color-mix(in oklab, var(--accent) 50%, transparent);
  }
  .seg {
    display: flex;
    gap: 4px;
    padding: 3px;
    border-radius: var(--r-sm);
    background: var(--surface-2);
  }
  .seg button {
    flex: 1;
    padding: 6px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-2);
  }
  .seg button.active {
    background: var(--accent-soft);
    color: var(--text);
  }
  .bg-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .bg {
    aspect-ratio: 16 / 10;
    border-radius: var(--r-sm);
    border: 2px solid transparent;
    background-size: cover;
    background-position: center;
    display: flex;
    align-items: flex-end;
    padding: 3px 5px;
  }
  .bg span {
    font-size: 10.5px;
    font-weight: 600;
    color: #fff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
  }
  .bg.sel {
    border-color: var(--accent);
  }
  .file {
    position: relative;
    justify-content: center;
    cursor: pointer;
  }
  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .filters {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .filter {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 3px;
    border: 2px solid transparent;
    border-radius: var(--r-sm);
    background: transparent;
  }
  .filter.sel {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .thumb {
    position: relative;
    display: block;
    aspect-ratio: 4 / 3;
    border-radius: 6px;
    overflow: hidden;
    background: #222;
  }
  .thumb img,
  .thumb .ph {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .thumb .ph {
    background: linear-gradient(135deg, #e8b49a, #7a6a9e 60%, #2d4f6c);
  }
  .layer {
    position: absolute;
    inset: 0;
  }
  .fname {
    font-size: 11px;
    color: var(--text-2);
  }
  .ai-row {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 10px;
    border-radius: var(--r);
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .ai-row b {
    font-size: 13px;
  }
  .ai-row p {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--text-2);
    line-height: 1.45;
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .mk {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mk.off .swatches {
    opacity: 0.6;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sw {
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid var(--border-strong);
    cursor: pointer;
  }
  .sw.sel {
    border-color: var(--text);
    box-shadow: 0 0 0 2px var(--accent);
  }
  .sw.custom {
    position: relative;
    background: conic-gradient(#f44336, #ffeb3b, #4caf50, #03a9f4, #9c27b0, #f44336);
  }
  .sw.custom input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .note {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--text-3);
    line-height: 1.45;
  }
</style>
