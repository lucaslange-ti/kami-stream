<script lang="ts">
  let {
    checked,
    onchange,
    disabled = false,
    label = ''
  }: { checked: boolean; onchange: (v: boolean) => void; disabled?: boolean; label?: string } = $props()
</script>

<button
  class="toggle"
  class:on={checked}
  role="switch"
  aria-checked={checked}
  aria-label={label}
  {disabled}
  onclick={() => onchange(!checked)}
>
  <span class="knob"></span>
</button>

<style>
  .toggle {
    position: relative;
    width: 42px;
    height: 24px;
    flex: none;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: rgba(255, 255, 255, 0.08);
    padding: 0;
    transition:
      background 0.18s,
      border-color 0.18s;
  }
  .toggle.on {
    background: linear-gradient(135deg, var(--accent), var(--accent-2));
    border-color: transparent;
  }
  .toggle:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #d9d6ea;
    transition:
      transform 0.18s cubic-bezier(0.3, 1.4, 0.6, 1),
      background 0.18s;
  }
  .on .knob {
    transform: translateX(18px);
    background: white;
  }
</style>
