import { kami } from './api'
import { defaultSettings, type DeepPartial, type Settings } from '../../../shared/types'

class SettingsState {
  value = $state<Settings>(defaultSettings())
  ready = $state(false)

  async init(): Promise<void> {
    this.value = await kami.settings.get()
    this.ready = true
    kami.settings.onChanged((s) => (this.value = s))
  }

  async reset(keepServer: boolean): Promise<void> {
    this.value = await kami.settings.reset(keepServer)
  }

  async set(patch: DeepPartial<Settings>): Promise<void> {
    this.value = await kami.settings.set($state.snapshot(patch) as DeepPartial<Settings>)
  }
}

export const settings = new SettingsState()
