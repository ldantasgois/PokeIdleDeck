# Pesquisa — PokeIdleDeck

Levantado entre 12 e 17/10/2026 (cliente do jogo v1.271.0).

**Escopo decidido:** só o deck (4 contas) + a extensão /hunt. Nenhuma automação além das que o jogo já tem.

## Termos de Uso (https://pokeidle.io/terms)
- Seção 5: automações são permitidas (inclusive a extensão oficial do jogo, no Discord, canal #how-to-play).
- Seção 7: o jogo limita contas por rede e reconhece contas no mesmo navegador. A moderação pode liberar
  redes/grupos de contas. **Pedir liberação das 4 contas antes de usar.**
- Uma sessão por conta: abrir a mesma conta em outro lugar "toma" a sessão (`sessaoTomada` no app.js).

## Fechar ou recarregar (app.js, mudança de 14/10/2026)
- Cair do ar não derruba mais o time: o servidor segura o jogador por 90 s e, sem volta, o manda ao Centro,
  sem nocaute e sem cobrar XP.
- O risco está em boss, Arena Mística e Safari (a entrada se perde). Nesses casos o próprio jogo pede
  confirmação no `beforeunload`, que o WebView2 mostra no ⟳. Ao fechar o deck, há uma confirmação própria.

## Protocolo do jogo (para referência)
- Toda a comunicação é feita por WebSocket no mesmo host, com mensagens JSON `{ t: '<tipo>', ... }`.
- Servidor → cliente: `welcome` (estado completo), `estado` (delta), `campo.init`, `campo`. Os deltas são
  mesclados pelo módulo público `/shared/estado-delta.mjs`.

## Desempenho
- O jogo tem um **Modo Economia** próprio (configurações → `cfg-economia`, em `campo.mjs`): para o
  `requestAnimationFrame` da cena e solta o canvas do mapa e as folhas de sprite. O jogo continua rodando,
  e ao religar o servidor reenvia o `campo.init`.
- O deck esconde o WebView2 (a página para de desenhar) e usa `MemoryUsageTargetLevel.Low`. Os flags
  `--disable-background-timer-throttling --disable-renderer-backgrounding` impedem o Chromium de
  estrangular os timers de páginas ocultas.

- A cena do jogo desenha na taxa do monitor: **165 quadros/s por conta** num monitor de 165 Hz (medido
  em 17/10/2026). O deck limita o ritmo do `requestAnimationFrame` (padrão 30 FPS; economia = 1 quadro a
  cada 2 s) sem tocar no jogo: o WebSocket e os timers seguem iguais.
- A tela de entrada tem ~65 animações CSS e 2 vídeos: espaçar o `requestAnimationFrame` não reduz a CPU
  dela (31% → 33% no teste). Por isso a economia esconde o WebView2 e mostra uma foto
  (`CapturePreviewAsync`) a cada 2 s, em vez de só espaçar os quadros.
- Minimizar a janela **não** deixa a página oculta no WebView2 (seguia "visible" a 165 FPS e ~34% de CPU).
  O deck esconde as contas explicitamente ao minimizar ou ir para a bandeja.
- **Maior consumo de CPU: animações CSS decorativas infinitas da interface** (brilhos, pulsos). Elas não
  passam pelo `requestAnimationFrame` e rodam na taxa do monitor: estilo + layout ~165 vezes/s por conta, e a
  thread principal de cada conta ficava de 39% a 88% ocupada (quase tudo desenho). Com o Modo Economia do jogo
  ligado nas 4 contas (17/10/2026): 31% de CPU no total; com elas pausadas, 2,7% a 5%. O JavaScript do jogo e
  do /hunt somados não passam de ~0,5%. O deck pausa só as infinitas (as finitas podem ter `animationend`).
- Conexão com a página oculta: o jogo não fecha o socket no `visibilitychange`. Ele tem um vigia (timers)
  que derruba e reabre sockets zumbis, e ao voltar à vista manda um `ping` (`verificarConexao`).

## Extensão /hunt (código fechado, autor "Liang")
- MV3, só content scripts em `world: "MAIN"` no `document_start`, sem nenhuma API `chrome.*`
  (usa `fetch` e `localStorage` da página). Observa o WebSocket e não envia nada.
- Por isso é injetada com `AddScriptToExecuteOnDocumentCreatedAsync`, lida da cópia instalada no Chrome
  (versão mais nova entre os perfis). Validado com a 1.0.3: os 5 scripts e o CSS carregam nas 4 contas.

## Validação do MVP (17/10/2026, 4 contas na tela de entrada)
- As 4 páginas carregam, cada uma no seu perfil (localStorage separado).
- GTM e Pixel da Meta bloqueados (`status=0`, `google_tag_manager` indefinido).
- Consumo: ~800 MB de RAM (privada) e ~29% de CPU no total. Ainda falta medir com as contas logadas.
