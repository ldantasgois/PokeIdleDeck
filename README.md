# PokeIdleDeck

Deck leve para jogar o [PokeIdle](https://pokeidle.io/) com **4 contas ao mesmo tempo** numa janela só, com a
extensão **/hunt** e a **Rotom Sniper** (a extensão oficial de compra no mercado) integradas. Roda só no seu PC.

Versão **0.8**. É um projeto de fã, sem vínculo com a equipe do PokeIdle.

## Instalar

1. Baixe o `PokeIdleDeck-…-instalador.exe` na [página de versões](https://github.com/ldantasgois/PokeIdleDeck/releases/latest).
2. Abra o arquivo. O Windows pode mostrar "O Windows protegeu o computador", porque o instalador não tem
   assinatura digital: **Mais informações → Executar assim mesmo**. Só faça isso com o arquivo baixado daquela página.
3. Siga o instalador. Ele não pede administrador e já traz o .NET.
4. Para ter Melhor hunt, Melhor farm, Vale a pena? e o XP do Scout, instale no **Google Chrome** a extensão
   [/hunt for PokeIdle](https://chromewebstore.google.com/detail/hunt-for-pokeidle/mhnplloljgchpfpcpbhmcokmnefodjnh).
   Para a compra automática oficial, a
   [Rotom Sniper](https://chromewebstore.google.com/detail/rotom-sniper-assistente-p/olccbpdjdkbfgondiiaicmlifhbcggmk).
   Depois, reabra o deck.
5. Entre em cada conta dentro do deck. Os logins ficam só no seu computador.

**Atualizar:** feche o deck e rode o instalador novo por cima; contas e preferências ficam.
**Desinstalar:** pelas Configurações do Windows. Os logins e as preferências continuam em
`%LOCALAPPDATA%\PokeIdleDeck`; apague essa pasta se quiser tirar tudo.

**Antes de usar, leia as [regras do jogo](#regras-do-jogo):** no máximo 4 contas, por sua conta e risco, e nada de
divulgar o deck no chat do jogo nem no Discord.

## O que ele faz

**As contas**
- **4 contas isoladas.** Cada uma tem o seu perfil (cookies, armazenamento, extensões), e o login fica salvo.
- **O nick de cada conta** aparece no lugar de "Conta 1–4", nos cabeçalhos, no Painel, na barra de
  status e nas notificações. Um nome dado à mão (duplo clique no cabeçalho) continua valendo.
- **Conta caída:** o jogo reconecta sozinho nas quedas comuns. Presa fora do jogo por 5 min, o deck recarrega a
  página dela uma vez; 10 min sem voltar, avisa. Conta aberta em outro lugar não é recarregada, só avisada.

**Layouts** (cada um com o seu zoom; Ctrl + roda do mouse ajusta)
São dois, para nunca ter as quatro contas desenhando ao mesmo tempo:
- **Foco:** uma conta grande e as outras em miniatura na lateral, sempre em economia. Ctrl+1 a Ctrl+4 e Ctrl+Tab trocam de conta.
- **Painel:** os números de cada conta numa janela (Win + seta encaixa), com o visual do jogo e as contas caçando
  escondidas. Por conta:
  - nível, VIP, ouro, diamantes, gemas, pokémon em campo (sprite andando, tipos, HP, XP);
  - **Hunt:** a atual (ou "No Centro · última: …"), **Melhor hunt** (1º do /hunt por XP/h) e **Melhor farm**
    (1º por ouro/h), com o destino no botão;
  - o **menu do jogo** em miniatura (Pokédex, Mapa, Market, Passe, Ranking, Boss, Minigames, PvP, Ginásios, Campeonato, Casa, RMT, Shop, Wiki): abre a conta numa
    janela própria, já na tela escolhida;
  - **Bônus de XP** do servidor (VIP, Boosts, Guild, Twitch, Kick, Evento), XP/h, Gold/h, lucro e capturas;
  - **Automações do jogo** (interruptores e chips de bola/poção/revive na ordem de prioridade do jogo);
  - **Sessão** igual à do jogo: totais e /h, shiny vistos/capturados e o último visto, drops raros e custos com
    ícones, Reset;
  - "Repor agora" (a reposição automática fica na barra, para todas as contas);
  - **Histórico de capturas** com as cores dos tiers do jogo e as mesmas ordens;
  - **🎯 Rotom Sniper**, na conta em que ela está instalada;
  - **🔎 Vale a pena?:** o melhor pokémon do Mercado para comprar dentro de um limite de preço. Lê os anúncios e
    simula cada um, com o motor do /hunt da conta, contra o pokémon em campo: no seu nível e na subida até ele,
    evoluindo no caminho (golpes de 600). Nota 0–10, quanto rende a mais, em quanto tempo se paga, IV útil,
    qualidade, P5, AoE e destaques por gema e por ouro. Só lê o Mercado; comprar é com você.
  - **🧭 Scout:** o potencial dos pokémon à venda no Nv 1500, para PvE e PvP, sem olhar a sua equipe. Cada anúncio
    vira as formas que alcança (os ramos da evolução e as megas) medidas pela conta de força do jogo (o PvP no
    nível que a arena conta), com nota S–D da espécie, o nascimento do anúncio, o XP/h no farm dos mais fortes e o
    custo das pedras até lá (Shiny Stone e mega shiny para shiny), prontas ou pelos **fragmentos** (10 por pedra no
    Professor Carvalho), o que sair mais barato. O **pokémon em campo** aparece como régua ("×N o seu", no mesmo
    Nv 1500). Filtros de tipo, moeda, preço, shiny, P5, só com mega e **só os favoritos do RMT**. Lê o Mercado só
    quando você aperta o botão.
  - **💰 Quanto vale?:** quanto um pokémon da conta vale no RMT, pelas vendas dos últimos 30 dias da Tabela de preços
    do jogo: valor e faixa em ouro e em gemas, e quanto você recebe. Só lê o Mercado.
  - **🌙 Night Mode** no topo: o tema escuro do jogo (as mesmas cores do Night Mode das Configurações → HUD);
  - No topo: o **log de shinies do servidor** (guardado entre reinícios, "N NOVOS!" quando chega um com ele
    fechado); clicar no nome abre a **ficha oficial** do jogo.

**Ações** (só no clique, ou na reposição automática que você liga; sempre com a trava de combate do jogo e um ritmo
de pessoa: uma troca de hunt por minuto e uma reposição a cada 5 min, por conta)
- **Troca de hunt:** espera o intervalo entre ondas (até 3 min) e manda a mesma mensagem do mapa do jogo.
- **Reposição:** a **poção** e o **revive** escolhidos pelo HP do pokémon em campo (preço ÷ HP aproveitado, com os
  preços e efeitos que o jogo usa), e a **melhor bola** do Market. No automático, só compra o que está marcado nas
  Automações do jogo; respeita a reserva de ouro. O motivo de cada compra vai para o `conexao.log`.
- **Rotom Sniper:** a extensão oficial do jogo, instalada em **uma** conta (a Conta 1 por padrão; o ▾ do botão muda, e
  vale ao reabrir o deck). O botão da barra, o 🎯 no cabeçalho da conta ou o do Painel abrem o Cockpit dela.

**Avisos e cuidado com o jogo**
- **Notificações do Windows** (ligadas por padrão; `Notifications` e `NotifyNoteMin` no `settings.json`): captura com
  nota acima do corte (4,0), shiny capturado, conta caída, reposição pausada — sempre com o nick da conta.
- **Verificação depois das atualizações do jogo:** a conta confere se o que o deck usa ainda existe; faltando algo
  de que a reposição depende, ela pausa sozinha. `scripts/verificar-jogo.ps1` faz o mesmo sem login.

**Desempenho**
- **Limite de FPS** (30 por padrão), **economia** (as contas viram uma foto atualizada de tempos em tempos; clicar
  acorda só a conta clicada), **animações decorativas pausadas** e, minimizado ou na bandeja, a cena de cada conta cai para um quadro a cada 5 s, sem animações.
- RAM e CPU de cada conta na barra de status; a cada hora, o JavaScript e o DOM de cada conta vão para o
  `conexao.log` (`[medida] contas`).
- **Reciclagem:** as páginas do jogo acumulam memória com as horas. Com o deck acima de 2,5 GB (`RecycleMb` no
  `settings.json`; 0 desliga), ele recarrega uma conta: a aberta há mais tempo (pelo menos 2 h), só livre — fora de
  boss, Arena Mística e Safari, sem ler o Mercado — e nunca a que você está usando. Uma por vez, com 20 min entre
  elas; o antes e o depois vão para o `conexao.log` (`[reciclagem]`).

**Outros:** **Twitch** (a live oficial numa janela do deck, sem som e em 160p, para juntar os pontos do canal que você
resgata por bônus na conta vinculada à sua Twitch), bandeja, **abrir junto com o Windows**
(▾ do botão Bandeja), **vigia** que reabre o deck sozinho se ele cair (também no ▾ do Bandeja; o motivo vai para `vigia.log`), bloqueio de rastreadores de anúncio e do SmartScreen. Sem telemetria do deck.

## Requisitos

- Windows 10/11 com o [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (já vem no Windows 11).
- Para compilar: o [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0). O instalador já traz o que precisa para rodar.
- Opcional, no Google Chrome: a extensão [/hunt for PokeIdle](https://chromewebstore.google.com/detail/hunt-for-pokeidle/mhnplloljgchpfpcpbhmcokmnefodjnh)
  e a [Rotom Sniper](https://chromewebstore.google.com/detail/rotom-sniper-assistente-p/olccbpdjdkbfgondiiaicmlifhbcggmk).
  O deck usa as cópias instaladas no Chrome; o Chrome só baixa atualizações delas quando está aberto.

## Compilar

```bash
dotnet publish src/PokeIdleDeck -c Release -o dist
```

Gera `dist\PokeIdleDeck.exe` (um arquivo só, que precisa do [.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0)).
Feche o deck antes de publicar por cima. `scripts/gerar-instalador.ps1` gera o instalador, com o .NET dentro (precisa do
[Inno Setup 6](https://jrsoftware.org/isinfo.php)).

**Abra o deck pelo Explorer** (duplo clique, atalho ou "abrir junto com o Windows"), não de dentro de outro app
empacotado (Microsoft Store). Um processo filho de um app empacotado tem as gravações em `%LOCALAPPDATA%`
redirecionadas para a pasta do pacote, e fecha junto quando o app atualiza.

Antes de compilar, `node tools/checar-js.mjs` confere a sintaxe do `DeckScript.js` e do `Panel.html`, e
`node tools/previa/gerar.js` abre uma prévia do Painel com dados inventados em http://localhost:8765/.

## A barra de cima

Botão verde com **ON** = ligado; cinza com **OFF** = desligado; azul = layout atual. A setinha **▾** (ou o botão
direito) abre as opções do botão.

| Grupo | Botão | O que faz |
|---|---|---|
| Layout | **Foco** · **Painel** | Ver acima. |
| Desempenho | **Economia** ▾ · **Animações** ▾ · **FPS** ▾ | Economia geral e o intervalo da foto; animações decorativas (▾: sem a iluminação por horário e a decoração de festas do jogo); limite de quadros. |
| Contas | ⟳ · **Som** · **Reposição** ▾ | Recarregar todas; som; reposição automática de todas as contas (▾: mínimo, quanto comprar e reserva de ouro). |
| Extras | **/hunt** ▾ · **Twitch** ▾ · **Rotom Sniper** ▾ | Liga/desliga o /hunt e relê do disco; janela da live oficial para o bônus da Twitch (▾: a conta vinculada); Cockpit da Rotom Sniper (▾: em qual conta ela fica). |
| | **Bandeja** ▾ | Esconde na bandeja; ▾: abrir o deck junto com o Windows e reabrir sozinho se cair. |

No cabeçalho de cada conta: ● conexão, 🎯 Rotom Sniper, 🔊 som, 💤 trava em economia, ⟳ recarrega, ⤢ torna a
principal. Duplo clique no nome renomeia.

**Fechar:** na hunt, fechar não custa nada (o jogo segura a conta por 90 s e depois a manda ao Centro). Quem estiver
num boss, na Arena Mística ou no Safari perde a entrada. O deck pergunta antes de fechar. Depois de um reinício, a
conta volta no Centro; a opção do jogo **"Voltar à hunt ao morrer/reset"** a manda de volta sozinha.

**Login com Google:** o Google pode recusar o login dentro de apps com navegador embutido. Entre com e-mail e senha
ou com o Discord.

## Medir o consumo

```bash
powershell -ExecutionPolicy Bypass -File scripts/medir-consumo.ps1 -Alvo PokeIdleDeck -Segundos 120
powershell -ExecutionPolicy Bypass -File scripts/medir-noite.ps1 -Horas 20
```

O primeiro compara com o Chrome ou o IdleDeck (`-Alvo chrome`). O segundo grava RAM e CPU a cada 5 min por muitas
horas (aguenta queda de energia: rodar de novo continua no mesmo arquivo) e avisa quando termina.

## Onde ficam os dados

`%LOCALAPPDATA%\PokeIdleDeck\`: `settings.json` (preferências), `conexao.log` (quedas, ações, compras, avisos),
`WebView2\` (os perfis das contas, com os logins: **nunca compartilhe esta pasta**), `extensoes\` (a cópia da Rotom
Sniper), `vale\` (os resultados do Vale a pena?) e as medições. Apagar
`WebView2\` desloga todas as contas. `POKEIDLEDECK_DATA` troca a pasta (testes, ou um segundo deck);
`POKEIDLEDECK_DEBUG=1` registra quem acorda e dorme na economia.

## Regras do jogo

Resposta da equipe no ticket (17/10/2026): o deck pode ser usado, por conta e risco do jogador, desde que **não
interfira internamente no jogo como um "hack"**, **não seja divulgado** no chat do jogo nem no Discord, **não passe
de 4 contas** e **não fique alterando o IP**. Se notarem algo errado, a conta leva soft ban. A compra automática no mercado é a da Rotom Sniper, a extensão oficial anunciada pela
equipe (18/09/2026).

## Como as extensões são integradas

- **Vale a pena? e Scout** montam o catálogo de golpes com os arquivos que o jogo serve na hora, não com a cópia que
  vem dentro do /hunt; assim acompanham os reworks do jogo.
- **/hunt:** o deck procura a versão mais nova nas pastas do Chrome e injeta os mesmos arquivos, no mesmo momento
  (`document_start`) e contexto (`world: MAIN`) que o Chrome usaria.
- **Rotom Sniper:** usa APIs de extensão (service worker, `chrome.storage`), então vai instalada de verdade pelo
  suporte a extensões do WebView2, no perfil da conta escolhida; o deck reinstala quando a versão muda.

O código das extensões nunca entra neste repositório. Veja [docs/pesquisa.md](docs/pesquisa.md).
