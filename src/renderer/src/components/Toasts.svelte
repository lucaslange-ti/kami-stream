<script lang="ts">
  import Icon from './Icon.svelte'
  import { ui } from '../lib/ui.svelte'
</script>

<div class="toasts" aria-live="polite">
  {#each ui.toasts as t (t.id)}
    <div class="toast {t.kind}">
      <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'success' ? 'check' : 'info'} size={16} />
      <span>{t.text}</span>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    z-index: 100;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
    width: min(520px, calc(100vw - 32px));
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    border-radius: 12px;
    background: var(--solid-2);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow);
    font-weight: 500;
    animation: fade-in 0.2s ease;
  }
  .success :global(svg) {
    color: var(--ok);
  }
  .error {
    border-color: color-mix(in oklab, var(--danger) 45%, transparent);
  }
  .error :global(svg) {
    color: var(--danger);
  }
  .info :global(svg) {
    color: var(--accent-text);
  }
</style>
