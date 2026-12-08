<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    label,
    desc = '',
    stacked = false,
    disabled = false,
    children
  }: { label: string; desc?: string; stacked?: boolean; disabled?: boolean; children: Snippet } = $props()
</script>

<div class="row" class:stacked class:disabled>
  <div class="text">
    <span class="label">{label}</span>
    {#if desc}<span class="desc">{desc}</span>{/if}
  </div>
  <div class="control">
    {@render children()}
  </div>
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 14px 0;
    border-bottom: 1px solid var(--border);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .row.stacked {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .row.disabled {
    opacity: 0.5;
    pointer-events: none;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .label {
    font-weight: 600;
  }
  .desc {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--text-2);
  }
  .control {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .stacked .control {
    width: 100%;
  }
  @media (max-width: 520px) {
    .row:not(.stacked) {
      flex-wrap: wrap;
    }
  }
</style>
