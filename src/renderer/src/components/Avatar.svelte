<script lang="ts">
  let { name, seed, size = 34, live = false }: { name: string; seed: string; size?: number; live?: boolean } = $props()

  const hue = $derived([...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7))
  const initials = $derived(
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  )
</script>

<span
  class="avatar"
  class:live
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{size * 0.38}px"
  style:--h={hue}
>
  {initials}
</span>

<style>
  .avatar {
    display: inline-grid;
    place-items: center;
    flex: none;
    border-radius: 50%;
    font-weight: 700;
    color: white;
    background: linear-gradient(135deg, hsl(var(--h) 70% 55%), hsl(calc(var(--h) + 40) 70% 45%));
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.3);
  }
  .live {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--live);
  }
</style>
