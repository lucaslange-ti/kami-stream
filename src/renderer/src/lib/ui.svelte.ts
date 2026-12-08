export type SettingsSection =
  | 'profile'
  | 'server'
  | 'video'
  | 'audio'
  | 'camera'
  | 'privacy'
  | 'overlay'
  | 'viewer'
  | 'drawing'
  | 'control'
  | 'notifications'
  | 'hotkeys'
  | 'app'

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'success' | 'error'
}

class UiState {
  pickerOpen = $state(false)
  settingsOpen = $state(false)
  settingsSection = $state<SettingsSection>('profile')
  friendsOpen = $state(false)
  cameraFxOpen = $state(false)
  toasts = $state<Toast[]>([])
  private nextId = 1

  openSettings(section: SettingsSection = 'profile'): void {
    this.settingsSection = section
    this.settingsOpen = true
  }

  toast(text: string, kind: Toast['kind'] = 'info', ms = 3500): void {
    const id = this.nextId++
    this.toasts = [...this.toasts, { id, text, kind }]
    setTimeout(() => (this.toasts = this.toasts.filter((t) => t.id !== id)), ms)
  }
}

export const ui = new UiState()

export async function copyText(text: string, label = 'Copiado!'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    ui.toast(label, 'success', 2000)
  } catch {
    ui.toast('Não foi possível copiar', 'error')
  }
}
