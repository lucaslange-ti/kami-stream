# Kami Stream

Compartilhamento de tela entre amigos, **hospedado no seu próprio PC** (sem servidores externos).
Windows 10 (2004+) / Windows 11.

## Para os amigos (instalar e usar)

1. Mande o arquivo `dist/KamiStream-Setup-x.y.z.exe`.
2. Eles executam → instala sozinho → o app abre.
   - Como o instalador não é assinado, o Windows pode mostrar “O Windows protegeu o computador”:
     clique em **Mais informações → Executar assim mesmo**.
3. Você manda o **link de convite** (`kamistream://join?...`). Ao clicar, o app deles se conecta ao seu servidor.

## Para quem hospeda (você)

- Configurações → Servidor → **Hospedar neste PC** (fica salvo).
- O app abre as portas no roteador por **UPnP** automaticamente. Se não der, libere manualmente para o seu PC:
  - TCP **7880** (sinalização), TCP **7881** e UDP **7882** (mídia).
- Na primeira vez o Windows pergunta sobre o **Firewall**: permita em redes privadas e públicas.
- **CGNAT** (comum em operadoras no Brasil): o app avisa quando detecta. Amigos de fora não conseguem entrar
  diretamente; soluções: pedir IP público à operadora, ou usar Radmin VPN / ZeroTier / Tailscale e colocar o IP
  da VPN em Configurações → Servidor → Endereço público manual.

## Recursos

- Tela inteira ou janela de app, com miniaturas ao vivo.
- Qualidade: presets (720p60 → 1440p60 → nativa) ou personalizado (resolução, FPS até 144, taxa de bits até 60 Mb/s,
  codec H.264 / H.265 / AV1 / VP9, prioridade fluidez × nitidez). H.264 e H.265 usam a GPU (NVENC/AMF/QuickSync).
- Áudio do PC ou só do app compartilhado, **ignorando apps escolhidos** (Discord já vem na lista).
  O som do próprio Kami Stream nunca vai para a transmissão.
- **Webcam**: sozinha ou junto com a tela (dispositivo, 480p–1080p, 30/60 fps, prévia espelhada).
- Salas com código, link de convite, lista de amigos com status (online / ao vivo) e notificações.
- Várias pessoas transmitindo ao mesmo tempo (grade, destaque, tela cheia).
- **Sobreposição**: janela flutuante sempre no topo, redimensionável e arrastável, com opacidade, travamento
  (cliques atravessam) e proporção fixa. Um clique nela reabre o app. Aparece em gravações (OBS, Parsec).
- **Proteção de captura** (opcional, desligada por padrão): esconde o app e as sobreposições de gravadores.
- **Ping ao clicar** (opcional): cada clique de quem transmite vira uma onda na tela dos amigos.
- Estatísticas (resolução, FPS, Mb/s, codec, GPU/CPU, ping, perda, jitter).
- Privacidade: atalho para pausar a imagem + modo automático quando apps sensíveis ficam em foco.
- Desenho/ping na tela de quem transmite (aparece por cima da tela real dele, fora da captura).
- Atalhos globais configuráveis, bandeja, iniciar com o Windows, efeito Mica, cor de destaque.

## Desenvolvimento

Requisitos: Node.js **22.12+** (recomendado 22 LTS mais recente), .NET SDK 8+ (para compilar o auxiliar nativo).

```bash
npm install
npm run setup     # baixa o livekit-server.exe, compila o kami-native.exe e gera os ícones
npm run dev       # app em modo desenvolvimento
npm run check     # checagem de tipos
npm run dist      # gera dist/KamiStream-Setup-x.y.z.exe
```

> Com Node 22.8 (abaixo de 22.12) o download do Electron falha no `npm install`. Contorno:
> `node --experimental-require-module node_modules/electron/install.js` — ou atualize o Node.

## Arquitetura

```
src/main/        processo principal (Electron)
  host.ts        servidor: LiveKit (SFU) + gateway HTTP (tokens/convite + proxy WS) + UPnP/STUN
  native.ts      ponte com o auxiliar nativo (captura de áudio e consultas ao sistema)
  overlays.ts    janelas de sobreposição e camada de desenho sobre a tela
  hotkeys.ts     atalhos globais
src/renderer/    interface (Svelte 5)
  lib/session    conexão LiveKit, presença, transmissão, privacidade, desenho
  lib/pcm-audio  PCM nativo → AudioWorklet → faixa WebRTC
  lib/codec-pref força H.264 High (codificação na GPU)
native/KamiNative  auxiliar em C# (.NET Framework 4.8, já incluso no Windows)
                   WASAPI Process Loopback: captura por processo, exclusão de apps e mixagem
```
