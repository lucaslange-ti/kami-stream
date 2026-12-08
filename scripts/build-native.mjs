// Compila o auxiliar nativo (C#, .NET Framework 4.8) para resources/bin/kami-native.exe.
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const project = join(root, 'native', 'KamiNative', 'KamiNative.csproj')
const out = join(root, 'resources', 'bin')

execFileSync('dotnet', ['build', project, '-c', 'Release', '-o', out, '--nologo', '-v', 'q'], { stdio: 'inherit' })
console.log('kami-native.exe compilado em resources/bin')
