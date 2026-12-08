import type { KamiApi } from './index'

declare global {
  interface Window {
    kami: KamiApi
  }
}

export {}
