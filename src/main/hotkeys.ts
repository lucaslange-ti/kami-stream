import { globalShortcut } from 'electron'
import type { HotkeyAction, Settings } from '../shared/types'

export type HotkeyStatus = Partial<Record<HotkeyAction, 'ok' | 'conflict' | 'off'>>

/** (Re)registra todos os atalhos globais e devolve o resultado de cada um. */
export function registerHotkeys(s: Settings, onTrigger: (action: HotkeyAction) => void): HotkeyStatus {
  globalShortcut.unregisterAll()
  const status: HotkeyStatus = {}
  const used = new Set<string>()
  for (const [action, hk] of Object.entries(s.hotkeys) as [HotkeyAction, Settings['hotkeys'][HotkeyAction]][]) {
    if (!hk.enabled || !hk.accelerator) {
      status[action] = 'off'
      continue
    }
    const key = hk.accelerator.toLowerCase()
    if (used.has(key)) {
      status[action] = 'conflict'
      continue
    }
    let ok = false
    try {
      ok = globalShortcut.register(hk.accelerator, () => onTrigger(action))
    } catch {
      ok = false
    }
    status[action] = ok ? 'ok' : 'conflict'
    if (ok) used.add(key)
  }
  return status
}
