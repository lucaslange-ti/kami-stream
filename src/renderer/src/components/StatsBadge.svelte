<script lang="ts">
  import { StatsSampler, type StreamStats } from '../lib/stats'

  interface StatsTrack {
    getRTCStatsReport(): Promise<RTCStatsReport | undefined>
  }

  let { track, local }: { track: StatsTrack; local: boolean } = $props()
  let stats = $state<StreamStats | null>(null)

  $effect(() => {
    const sampler = new StatsSampler(track, local)
    let alive = true
    const tick = async (): Promise<void> => {
      const s = await sampler.sample()
      if (alive) stats = s
    }
    void tick()
    const id = setInterval(tick, 1000)
    return () => {
      alive = false
      clearInterval(id)
    }
  })

  const mbps = (kbps: number): string => (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${kbps} kb/s`)
</script>

{#if stats}
  <div class="stats">
    <span><b>{stats.width}×{stats.height}</b> · {stats.fps} fps</span>
    <span>{mbps(stats.bitrateKbps)}</span>
    <span>{stats.codec}{stats.engine ? ` · ${stats.engine}` : ''}</span>
    {#if stats.rttMs !== null}<span>ping {Math.round(stats.rttMs)} ms</span>{/if}
    {#if stats.lossPct !== null}<span class:bad={stats.lossPct > 2}>perda {stats.lossPct.toFixed(1)}%</span>{/if}
    {#if stats.jitterMs !== null}<span>jitter {Math.round(stats.jitterMs)} ms</span>{/if}
    {#if stats.limitation}<span class="bad">limitado por {stats.limitation}</span>{/if}
  </div>
{/if}

<style>
  .stats {
    position: absolute;
    z-index: 4;
    top: 44px;
    left: 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: var(--r-sm);
    background: rgba(5, 5, 10, 0.72);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 11px;
    line-height: 1.5;
    color: #d6d3e8;
    pointer-events: none;
  }
  .bad {
    color: #fca5a5;
  }
</style>
