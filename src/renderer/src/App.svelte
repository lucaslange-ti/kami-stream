<script lang="ts">
  import { onMount } from 'svelte'
  import { settings } from './lib/settings.svelte'
  import { session } from './lib/session.svelte'
  import { ui } from './lib/ui.svelte'
  import TitleBar from './components/TitleBar.svelte'
  import FriendsPanel from './components/FriendsPanel.svelte'
  import Home from './components/Home.svelte'
  import Stage from './components/Stage.svelte'
  import SourcePicker from './components/SourcePicker.svelte'
  import SettingsPanel from './components/settings/SettingsPanel.svelte'
  import Toasts from './components/Toasts.svelte'
  import CameraFxPanel from './components/CameraFxPanel.svelte'
  import { kami } from './lib/api'

  let ready = $state(false)

  onMount(async () => {
    await settings.init()
    // 0.5.0 aplicava o "Pouca luz" mexendo nos controles; agora é um liga/desliga próprio.
    const fx = settings.value.camera.fx
    if (fx.brightness === 1.2 && fx.contrast === 1.08 && fx.sharpness === 0.3 && fx.autoEnhance) {
      await settings.set({ camera: { fx: { lowLight: true, brightness: 1, contrast: 1, sharpness: 0, autoEnhance: false } } })
    }
    await session.init()
    ready = true
    const announce = (version: string): void =>
      ui.toast(`Versão ${version} baixada — será instalada quando você fechar o Kami Stream`, 'success', 8000)
    kami.app.onUpdateReady(announce)
    // Quem transmite apertou (ou recebeu) Esc 3×: encerra o controle remoto de todos.
    kami.control.onEscape(() => {
      if (!Object.keys(session.controllers).length) return
      session.revokeControl(undefined, undefined, 'O controle foi encerrado com Esc 3×')
      ui.toast('Controle remoto encerrado (Esc 3×)', 'info', 3000)
    })
    const pending = await kami.app.updateReady()
    if (pending) announce(pending)
  })

  // O processo principal só instala a atualização ao fechar se não estivermos numa sala.
  $effect(() => {
    kami.app.setInRoom(!!session.roomCode)
  })

  // Aviso na tela + Esc 3× enquanto alguém controla este computador.
  $effect(() => {
    const names = Object.values(session.controllers).map((c) => c.name)
    kami.control.setActive(names.length ? names.join(', ') : null)
  })

  $effect(() => {
    document.body.classList.toggle('mica', settings.value.app.mica)
    document.documentElement.style.setProperty('--accent', settings.value.profile.accent)
  })
</script>

{#if ready}
  <div class="shell">
    <TitleBar />
    <div class="body">
      <aside class="side" class:open={ui.friendsOpen} class:collapsed={!settings.value.app.showFriends}>
        <div class="side-inner">
          <FriendsPanel />
        </div>
      </aside>
      {#if ui.friendsOpen}
        <button class="scrim" aria-label="Fechar lista de amigos" onclick={() => (ui.friendsOpen = false)}></button>
      {/if}
      <main>
        {#if session.roomCode}
          <Stage />
        {:else}
          <Home />
        {/if}
      </main>
    </div>
  </div>

  {#if ui.pickerOpen}
    <SourcePicker />
  {/if}
  {#if ui.settingsOpen}
    <SettingsPanel />
  {/if}
  {#if ui.cameraFxOpen}
    <CameraFxPanel />
  {/if}
  <Toasts />
{/if}

<style>
  .shell {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
  }
  .side {
    width: 280px;
    flex: none;
    border-right: 1px solid var(--border);
    background: rgba(0, 0, 0, 0.12);
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    transition:
      width 0.22s ease,
      border-color 0.22s ease;
  }
  .side-inner {
    width: 280px;
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  main {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .scrim {
    display: none;
  }

  @media (min-width: 861px) {
    .side.collapsed {
      width: 0;
      border-right-width: 0;
    }
  }

  @media (max-width: 860px) {
    .side-inner {
      width: 100%;
    }
    .side {
      position: absolute;
      z-index: 30;
      top: 0;
      bottom: 0;
      left: 0;
      width: min(300px, 86vw);
      background: var(--solid);
      box-shadow: var(--shadow);
      transform: translateX(-102%);
      transition: transform 0.22s ease;
    }
    .side.open {
      transform: none;
    }
    .scrim {
      display: block;
      position: absolute;
      inset: 0;
      z-index: 25;
      border: 0;
      background: rgba(0, 0, 0, 0.45);
    }
  }
</style>
