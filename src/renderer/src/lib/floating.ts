import { session, type StreamView } from './session.svelte'
import { closeOverlay, openOverlay, pruneOverlays, setOverlayPrivacy, updateOverlayTrack } from './overlay'
import { closePopout, openPopout, prunePopouts } from './popout'

/**
 * Janelas flutuantes de transmissões (sobreposição e janela separada).
 * São identificadas pela pessoa + tipo ("fulano:screen", "fulano:camera") e não pela faixa de vídeo:
 * quando alguém desliga e liga a transmissão (ou a conexão cai e volta), a faixa muda, mas a
 * janela reabre sozinha no mesmo lugar.
 */

export const streamSlot = (v: { identity: string; kind: string }): string => `${v.identity}:${v.kind}`

/** Quanto tempo esperamos a transmissão voltar para reabrir a janela. */
const RESTORE_MS = 30 * 60 * 1000

const pending = new Map<string, { overlay: boolean; popout: boolean; until: number }>()
const overlayTrack = new Map<string, string>()

export function openStreamOverlay(view: StreamView): boolean {
  const slot = streamSlot(view)
  const track = view.track.mediaStreamTrack
  const ok = openOverlay(
    slot,
    track,
    view.name,
    () => {
      session.overlays = { ...session.overlays, [slot]: false }
      overlayTrack.delete(slot)
    },
    view.mirror
  )
  if (ok) {
    session.overlays = { ...session.overlays, [slot]: true }
    overlayTrack.set(slot, track.id)
    setOverlayPrivacy(slot, view.muted)
  }
  return ok
}

export function closeStreamOverlay(view: StreamView): void {
  closeOverlay(streamSlot(view))
}

export function openStreamPopout(view: StreamView): boolean {
  const slot = streamSlot(view)
  const ok = openPopout(slot, () => {
    session.popouts = { ...session.popouts, [slot]: false }
  })
  if (ok) session.popouts = { ...session.popouts, [slot]: true }
  return ok
}

export function closeStreamPopout(view: StreamView): void {
  closePopout(streamSlot(view))
}

/** Chamado sempre que a lista de transmissões muda. */
export function syncFloating(streams: StreamView[]): void {
  const now = Date.now()
  const slots = new Set(streams.map(streamSlot))

  // Sumiu (parou a transmissão / caiu a conexão): lembra que estava aberta e fecha.
  for (const [slot, on] of Object.entries(session.overlays)) {
    if (on && !slots.has(slot)) remember(slot, 'overlay', now)
  }
  for (const [slot, on] of Object.entries(session.popouts)) {
    if (on && !slots.has(slot)) remember(slot, 'popout', now)
  }
  pruneOverlays(slots)
  prunePopouts(slots)

  for (const v of streams) {
    const slot = streamSlot(v)
    // Mesma pessoa, faixa nova (sem ter sumido da lista): troca o vídeo da sobreposição.
    if (session.overlays[slot] && overlayTrack.get(slot) !== v.track.mediaStreamTrack.id) {
      updateOverlayTrack(slot, v.track.mediaStreamTrack, v.mirror)
      overlayTrack.set(slot, v.track.mediaStreamTrack.id)
    }
    // Voltou: reabre como estava.
    const p = pending.get(slot)
    if (!p) continue
    pending.delete(slot)
    if (p.until < now) continue
    if (p.overlay && !session.overlays[slot]) openStreamOverlay(v)
    if (p.popout && !session.popouts[slot]) openStreamPopout(v)
  }
}

function remember(slot: string, kind: 'overlay' | 'popout', now: number): void {
  const p = pending.get(slot) ?? { overlay: false, popout: false, until: 0 }
  p[kind] = true
  p.until = now + RESTORE_MS
  pending.set(slot, p)
}

/** Saiu da sala de propósito: fecha tudo e esquece. */
export function forgetFloating(): void {
  pending.clear()
  overlayTrack.clear()
  pruneOverlays(new Set())
  prunePopouts(new Set())
}
