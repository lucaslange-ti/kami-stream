import { app } from 'electron'
import { EventEmitter } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultSettings, type DeepPartial, type Settings } from '../shared/types'

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Mescla `patch` sobre `base`, só aceitando chaves e tipos que existem em `base`. */
function merge<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return base
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in base)) {
      // Mapas livres (ex.: hotkeys) aceitam chaves novas apenas se forem objetos.
      continue
    }
    const current = (base as Record<string, unknown>)[key]
    if (isObject(current) && isObject(value)) out[key] = merge(current, value)
    else if (current === null || value === null || typeof current === typeof value) out[key] = value
  }
  return out as T
}

class SettingsStore extends EventEmitter {
  private file = ''
  private data: Settings = defaultSettings()

  load(): void {
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'settings.json')
    if (existsSync(this.file)) {
      try {
        this.data = merge(defaultSettings(), JSON.parse(readFileSync(this.file, 'utf8')))
      } catch {
        this.data = defaultSettings()
      }
    }
    // Identidade e segredos são gerados uma única vez por instalação.
    let changed = false
    if (!this.data.profile.clientId) {
      this.data.profile.clientId = randomUUID()
      changed = true
    }
    if (!this.data.server.apiKey) {
      this.data.server.apiKey = 'kami_' + randomBytes(6).toString('hex')
      this.data.server.apiSecret = randomBytes(32).toString('base64url')
      changed = true
    }
    if (!this.data.server.hostInvite) {
      this.data.server.hostInvite = newInvite()
      changed = true
    }
    if (changed) this.save()
  }

  get(): Settings {
    return this.data
  }

  update(patch: DeepPartial<Settings>): Settings {
    const before = this.data
    this.data = merge(this.data, patch)
    this.save()
    this.emit('changed', this.data, before)
    return this.data
  }

  /**
   * Volta tudo ao padrão. Sempre preserva a identidade e as chaves/convite do servidor
   * (senão os links que os amigos já têm deixam de funcionar); `keepServer` preserva também
   * o modo, endereço e portas do servidor.
   */
  reset(keepServer: boolean): Settings {
    const before = this.data
    const fresh = defaultSettings()
    fresh.profile.clientId = before.profile.clientId
    fresh.server.apiKey = before.server.apiKey
    fresh.server.apiSecret = before.server.apiSecret
    fresh.server.hostInvite = before.server.hostInvite
    if (keepServer) fresh.server = { ...before.server }
    this.data = fresh
    this.save()
    this.emit('changed', this.data, before)
    return this.data
  }

  private save(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    renameSync(tmp, this.file)
  }
}

export function newInvite(): string {
  return randomBytes(9).toString('base64url')
}

export const settings = new SettingsStore()
