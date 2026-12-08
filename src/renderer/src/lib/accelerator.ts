/** Converte um KeyboardEvent em um "accelerator" do Electron (ex.: "Ctrl+Shift+S"). */
export function acceleratorFromEvent(e: KeyboardEvent): string | null {
  const key = keyName(e.code)
  if (!key) return null
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  // Teclas comuns sozinhas atrapalhariam o uso normal do PC; F-keys e afins podem ficar sem modificador.
  const standalone = /^F\d{1,2}$/.test(key) || ['Pause', 'Scrolllock', 'Insert', 'PrintScreen'].includes(key)
  if (mods.length === 0 && !standalone) return null
  return [...mods, key].join('+')
}

function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit\d$/.test(code)) return code.slice(5)
  if (/^F\d{1,2}$/.test(code)) return code
  if (/^Numpad\d$/.test(code)) return 'num' + code.slice(6)
  const map: Record<string, string> = {
    Space: 'Space',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backquote: '`',
    NumpadAdd: 'numadd',
    NumpadSubtract: 'numsub',
    NumpadMultiply: 'nummult',
    NumpadDivide: 'numdiv',
    NumpadDecimal: 'numdec',
    Pause: 'Pause',
    ScrollLock: 'Scrolllock',
    PrintScreen: 'PrintScreen'
  }
  return map[code] ?? null
}

export function prettyAccelerator(acc: string): string[] {
  return acc ? acc.split('+').map((k) => (k === 'Super' ? 'Win' : k)) : []
}
