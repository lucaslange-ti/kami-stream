<script lang="ts">
  import { session, type NetQuality, type StreamView } from '../lib/session.svelte'

  /**
   * Qualidade da conexão de uma transmissão, com o motivo quando piora:
   * a sua internet, a internet de quem transmite, ou o PC/internet de quem transmite no limite.
   */
  let { view }: { view: StreamView } = $props()

  const RANK: Record<NetQuality, number> = { excellent: 0, good: 1, unknown: 1, poor: 2, lost: 3 }
  const LABEL: Record<NetQuality, string> = { excellent: 'Ótima', good: 'Boa', unknown: '…', poor: 'Ruim', lost: 'Sem sinal' }

  const owner = $derived(view.name.replace(/ \(.*\)$| · câmera$/, ''))
  const mine = $derived(session.netQuality[session.me] ?? 'unknown')
  const theirs = $derived(view.isLocal ? mine : (session.netQuality[view.identity] ?? 'unknown'))

  const info = $derived.by((): { level: NetQuality; reason: string } => {
    let level: NetQuality = RANK[mine] > RANK[theirs] ? mine : theirs
    let reason = ''
    if (view.isLocal) {
      if (RANK[mine] >= 2) reason = 'sua internet está instável'
      else if (view.limit === 'cpu') reason = 'seu PC está no limite'
      else if (view.limit === 'bandwidth') reason = 'sua internet está no limite de envio'
    } else if (theirs === 'lost') reason = `sem sinal de ${owner}`
    else if (RANK[mine] >= 2 && RANK[mine] >= RANK[theirs]) reason = 'sua internet está instável'
    else if (RANK[theirs] >= 2) reason = `internet de ${owner} instável`
    else if (view.limit === 'cpu') reason = `PC de ${owner} sobrecarregado`
    else if (view.limit === 'bandwidth') reason = `internet de ${owner} no limite de envio`
    // Envio limitado nunca aparece como "Ótima".
    if (view.limit && RANK[level] < 1) level = 'good'
    return { level, reason }
  })
</script>

<span class="q {info.level}" title={info.reason ? `Conexão ${LABEL[info.level].toLowerCase()}: ${info.reason}` : `Conexão ${LABEL[info.level].toLowerCase()}`}>
  <span class="qdot"></span>
  <span class="qtext">{LABEL[info.level]}{#if info.reason}<span class="why">&nbsp;· {info.reason}</span>{/if}</span>
</span>

<style>
  .q {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: 4px;
    padding-left: 8px;
    border-left: 1px solid rgba(255, 255, 255, 0.15);
    font-weight: 500;
    color: var(--text-2);
    white-space: nowrap;
    min-width: 0;
    overflow: hidden;
  }
  .qdot {
    width: 7px;
    height: 7px;
    flex: none;
    border-radius: 50%;
    background: var(--text-3);
  }
  .excellent .qdot {
    background: var(--ok);
  }
  .good .qdot {
    background: #a3e635;
  }
  .poor .qdot {
    background: var(--warn);
    box-shadow: 0 0 6px var(--warn);
  }
  .lost .qdot {
    background: var(--danger);
    box-shadow: 0 0 6px var(--danger);
  }
  .poor .qtext,
  .lost .qtext {
    color: #fde68a;
  }
  .qtext {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .why {
    font-weight: 400;
  }
</style>
