// O script do PokeIdleDeck, injetado em cada conta antes do jogo carregar (AddScriptToExecuteOnDocumentCreated).
// Observa a conexão e o estado do jogo (só leitura), espaça os quadros no modo economia e, só quando o
// usuário pede no Painel (ou na reposição automática que ele ligou), manda as mesmas mensagens dos botões do jogo.
// Vai embutido no .exe (PokeIdleDeck.DeckScript.js); ver DeckScript.cs.
(() => {
  'use strict';
  if (window.top !== window || window.__pokeidleDeck) return;
  const deck = (window.__pokeidleDeck = {});
  const host = window.chrome && window.chrome.webview;

  // ---- ritmo da cena: limite de FPS e modo economia ("fotos" em vez de vídeo) -----------
  // A cena do jogo é um laço de requestAnimationFrame, que segue a taxa do monitor (165 Hz
  // num monitor de 165 Hz). Com um intervalo definido, os pedidos de quadro se juntam e são
  // atendidos de uma vez, no máximo a cada `intervalo` ms: 33 ms = 30 FPS; 2000 ms = uma
  // "foto" a cada 2 s. O jogo em si (WebSocket, timers, servidor) não depende de quadro nenhum.
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const fila = new Map();
  let intervalo = 0, timer = 0, proximoId = 1, ultimoQuadro = 0;

  function soltar() {
    timer = 0;
    if (!fila.size) return;
    const pedidos = [...fila.values()];
    fila.clear();
    raf((t) => {
      ultimoQuadro = performance.now();
      for (const cb of pedidos) {
        try { cb(t); } catch (err) { console.error(err); }
      }
    });
  }

  window.requestAnimationFrame = function (cb) {
    if (!intervalo) return raf(cb);
    const id = -(proximoId++); // negativos: nunca colidem com os ids do navegador
    fila.set(id, cb);
    if (!timer) timer = setTimeout(soltar, Math.max(0, intervalo - (performance.now() - ultimoQuadro)));
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (id < 0) fila.delete(id); else caf(id);
  };

  /** Intervalo mínimo entre quadros, em ms (0 = sem limite). */
  deck.ritmo = (ms) => {
    intervalo = ms > 0 ? ms : 0;
    clearTimeout(timer);
    timer = 0;
    if (fila.size) soltar();
  };

  // ---- animações decorativas da interface ------------------------------------------------
  // Brilhos e pulsos em CSS (animações infinitas) são redesenhados na taxa do monitor e não
  // passam pelo requestAnimationFrame: com 4 contas, eram ~30% de CPU só disso (estilo +
  // layout + pintura 165 vezes/s em cada conta). Pausar só as INFINITAS mantém as que
  // terminam (avisos, transições), das quais o jogo pode depender (animationend).
  const pausadas = new Set();
  let vigiaAnimacoes = 0;

  function pausarInfinitas() {
    for (const a of pausadas) {
      if (a.playState === 'idle' || !(a.effect && a.effect.target && a.effect.target.isConnected)) pausadas.delete(a);
    }
    for (const a of document.getAnimations()) {
      if (a.playState !== 'running') continue;
      const t = a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming();
      if (t && t.iterations === Infinity) {
        a.pause();
        pausadas.add(a);
      }
    }
  }

  /**
   * Layout "4 colunas otimizado" (só visual): as Automações vão para a coluna da esquerda, embaixo
   * da Equipe; o chat vai para baixo da cena; a coluna da direita some e a cena fica com a largura.
   * Os painéis são movidos na página (como a montagem de celular do próprio jogo faz) e voltam
   * para o lugar original quando o layout é desligado. No modo celular do jogo, não mexe.
   */
  const ESTILO_OTIMIZADO = `
    html.deck-otimizado .app { grid-template-columns: 288px minmax(0, 1fr) !important; }
    html.deck-otimizado .col.dir { display: none !important; }
    html.deck-otimizado .col.centro { gap: 10px; }
    html.deck-otimizado .col.centro > .palco-moldura { flex: 1 1 0; min-height: 240px; }
    html.deck-otimizado .col.centro > #p-chat { flex: 0 0 34%; min-height: 200px; }
    html.deck-otimizado .col.centro > #p-chat.recolhida { flex: 0 0 auto; min-height: 0; }
  `;
  let lugaresOriginais = null, querOtimizado = false;
  deck.layoutOtimizado = (ligar) => {
    querOtimizado = !!ligar;
    aplicarOtimizado();
  };
  function aplicarOtimizado() {
    const auto = document.getElementById('p-auto'), chat = document.getElementById('p-chat');
    const esq = document.querySelector('#app > .col.esq'), centro = document.querySelector('#app > .col.centro');
    if (!auto || !chat || !esq || !centro) return;
    const ligar = querOtimizado && !document.documentElement.classList.contains('mobile');
    if (ligar) {
      if (!document.getElementById('deck-otimizado-css')) {
        const st = document.createElement('style');
        st.id = 'deck-otimizado-css';
        st.textContent = ESTILO_OTIMIZADO;
        document.head.appendChild(st);
      }
      lugaresOriginais ??= [auto, chat].map((el) => ({ el, pai: el.parentNode, depois: el.nextSibling }));
      if (auto.parentNode !== esq) esq.appendChild(auto);
      if (chat.parentNode !== centro) centro.appendChild(chat);
      document.documentElement.classList.add('deck-otimizado');
    } else if (lugaresOriginais) {
      for (const { el, pai, depois } of lugaresOriginais) {
        if (depois && depois.parentNode === pai) pai.insertBefore(el, depois); else pai.appendChild(el);
      }
      lugaresOriginais = null;
      document.documentElement.classList.remove('deck-otimizado');
    }
  }
  // O jogo pode trocar para o modo celular (janela estreita) e voltar: confere de vez em quando.
  setInterval(() => { if (querOtimizado || lugaresOriginais) aplicarOtimizado(); }, 2000);

  /** true: pausa as animações infinitas (e as que aparecerem depois); false: solta todas. */
  deck.pausarAnimacoes = (pausar) => {
    clearInterval(vigiaAnimacoes);
    vigiaAnimacoes = 0;
    if (pausar) {
      pausarInfinitas();
      vigiaAnimacoes = setInterval(pausarInfinitas, 1000);
    } else {
      for (const a of pausadas) { try { a.play(); } catch { /* elemento já saiu */ } }
      pausadas.clear();
    }
  };

  // ---- iluminação por horário e decoração de festas -------------------------------------
  // Duas opções do próprio jogo (Configurações). A luz do mapa é refeita a cada quadro fora do dia claro, e a
  // decoração do mês põe camadas a mais na tela. O deck só vira as chaves ao ligar a opção, guarda como estavam
  // e as devolve ao desligar; com ela ligada, o que a pessoa mudar nas Configurações do jogo fica valendo.
  const VISUAL_LEVE = [['cfg-luz-horario', '0'], ['cfg-sem-festas', '1']], VISUAL_ANTES = 'deck-visual-antes';
  deck.visualLeve = (ligar) => {
    try {
      const antes = localStorage.getItem(VISUAL_ANTES);
      if (!!ligar === (antes !== null)) return;
      if (ligar) {
        localStorage.setItem(VISUAL_ANTES, JSON.stringify(VISUAL_LEVE.map(([k]) => localStorage.getItem(k))));
        for (const [k, v] of VISUAL_LEVE) localStorage.setItem(k, v);
      } else {
        const valores = JSON.parse(antes);
        VISUAL_LEVE.forEach(([k], i) => { if (valores[i] == null) localStorage.removeItem(k); else localStorage.setItem(k, valores[i]); });
        localStorage.removeItem(VISUAL_ANTES);
      }
    } catch { return; /* sem armazenamento */ }
    // A cena relê a luz sozinha a cada segundo; as festas, só quando se pede.
    import(`${location.origin}/festas.mjs`).then((m) => m.aplicarFesta?.()).catch(() => {});
  };

  // ---- atalhos do deck ------------------------------------------------------------------
  // Com o teclado dentro de uma conta, as teclas vão para a página, não para o deck. Ctrl+1..4 e
  // Ctrl+Tab (trocar de conta) são repassados ao deck e não chegam ao jogo.
  window.addEventListener('keydown', (ev) => {
    if (!host || !ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const numero = !ev.shiftKey && ev.key >= '1' && ev.key <= '4';
    if (!numero && ev.key !== 'Tab') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    host.postMessage({ t: 'deck.atalho', tecla: ev.key, shift: ev.shiftKey });
  }, true);

  // ---- conexão com o jogo --------------------------------------------------------------
  const Original = window.WebSocket;
  let ws = null, ultimaMsg = 0, ultimoFechamento = null;
  function WebSocketObservado(...args) {
    const s = new Original(...args);
    try {
      if (new URL(String(args[0]), location.href).host === location.host) {
        ws = s;
        ultimaMsg = Date.now();
        s.addEventListener('message', (ev) => { ultimaMsg = Date.now(); lerMensagem(ev); });
        s.addEventListener('open', () => { if (s === ws) ultimoFechamento = null; });
        // O código do fechamento diz por que caiu: 4001 = a conta foi aberta em outro lugar (o jogo
        // não reconecta), 4003 = rede bloqueada; o resto o próprio jogo reconecta sozinho.
        s.addEventListener('close', (ev) => { if (s === ws) ultimoFechamento = ev.code; });
      }
    } catch { /* URL estranha: não é o socket do jogo */ }
    return s;
  }
  WebSocketObservado.prototype = Original.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WebSocketObservado[k] = Original[k];
  window.WebSocket = WebSocketObservado;

  // O relatório também prova que os timers seguem rodando com o deck minimizado: se a página
  // fosse estrangulada, o intervalo entre relatórios cresceria (o deck registra isso).
  setInterval(() => {
    if (!host) return;
    host.postMessage({
      t: 'deck.conexao',
      estado: ws ? ws.readyState : -1,
      semMsgMs: ws ? Date.now() - ultimaMsg : -1,
      oculta: document.hidden,
      nick: eu?.nick ?? null, // o deck mostra o nick no lugar de "Conta N"
      twitch: resumoTwitch(), // o bônus da Twitch (a janela Twitch do deck abre a live oficial)
      fechamento: ultimoFechamento,
      desafio: desafioAberto(),
      lotacao: lotacao(),
    });
  }, 2000);

  /** A janela "Confirme que você é humano" aberta: as ações da conta ficam suspensas até a pessoa responder. */
  const desafioAberto = () => !!document.getElementById('desafio-humano');

  /**
   * Quanto do limite de pokémon a conta já usa, como o jogo conta: o Depot e a Coleção, com os anunciados no
   * Mercado e os lances do Leilão; a equipe fica de fora. null se o servidor não mandou o limite.
   */
  let lotacaoCache = null, lotacaoEm = 0;
  function lotacao() {
    if (Date.now() - lotacaoEm < 20000) return lotacaoCache;
    const t = eu?.teto;
    if (!Array.isArray(eu?.pokemons) || !(Number(t?.maxDepot) > 0) || !(Number(t?.maxColecao) > 0)) return null;
    lotacaoEm = Date.now();
    const guardados = new Set((eu.automation?.pokemonTravado ?? []).map(Number));
    let depot = Number(t.anunciadosDepot) || 0, colecao = (Number(t.anunciadosColecao) || 0) + (Number(t.leilaoColecao) || 0);
    for (const p of eu.pokemons) {
      if (p.slot != null) continue;
      if (guardados.has(Number(p.id))) colecao++; else depot++;
    }
    return (lotacaoCache = { depot, maxDepot: Number(t.maxDepot), colecao, maxColecao: Number(t.maxColecao) });
  }

  /**
   * O bônus da Twitch, como o modal do jogo mostra (eu.twitch). Desde 04/11/2026 ele vem dos pontos do canal: cada
   * resgate na live vale um tempo de XP, captura ou shiny. Vão o login vinculado, os bônus valendo (com o tempo que
   * resta) e as lives oficiais no ar em que os pontos já dão bônus (`ativo`).
   */
  function resumoTwitch() {
    const tw = eu?.twitch;
    if (!tw) return null;
    const lives = (Array.isArray(tw.oficiais) ? tw.oficiais : []).filter((o) => o?.login && o.aoVivo && o.ativo)
      .map((o) => ({ login: String(o.login), nome: String(o.nome || o.login), espectadores: Math.round(Number(o.espectadores)) || 0 }));
    const agora = agoraServidor();
    const bonus = [['xp', 'XP'], ['captura', 'captura'], ['shiny', 'shiny']]
      .map(([tipo, nome]) => ({ nome, restaMs: (Number(tw.bonus?.[tipo]) || 0) - agora })).filter((b) => b.restaMs > 0);
    return { login: tw.login ?? null, vinculado: !!(tw.vinculado ?? tw.login), pct: Number(tw.pct) || 0, bonus, lives };
  }

  // ---- estado do jogo (só leitura), para o Painel do deck ------------------------------
  // O servidor manda o estado inteiro no `welcome` e depois só o que mudou; a remontagem é a do
  // próprio jogo (`/shared/estado-delta.mjs`, público). Nada aqui envia mensagem ao servidor.
  let mesclar = null, welcome = null, eu = null;
  const anuncios = []; // os últimos avisos de shiny/lendário capturado, do servidor
  const pendentes = [];
  import(`${location.origin}/shared/estado-delta.mjs`)
    .then((m) => { mesclar = m.criarMescladorDeEstado(); for (const p of pendentes.splice(0)) receberEstado(p); })
    .catch((err) => console.warn('[PokeIdleDeck] estado-delta indisponível', err));

  // Relógio do servidor: o snapshot traz `servidorAgora`; a diferença para o relógio local
  // permite comparar com os carimbos do servidor (como o `agoraSincronizado` do jogo).
  let desvioRelogio = 0;
  let pressaAte = 0, envioPressa = 0;
  function receberEstado(parcial) {
    if (!mesclar) { pendentes.push(parcial); return; }
    const r = mesclar(parcial);
    if (r) {
      eu = r;
      // Logo depois de uma mudança feita no Painel: a resposta do jogo vai na hora, sem esperar o
      // envio de 1 em 1 s.
      if (painelTimer && Date.now() < pressaAte && !envioPressa) envioPressa = setTimeout(() => { envioPressa = 0; enviarPainel(); }, 50);
      if (typeof r.servidorAgora === 'number') desvioRelogio = r.servidorAgora - Date.now();
    }
  }
  const agoraServidor = () => Date.now() + desvioRelogio;

  /**
   * A trava de combate da hunt (3 s sem trocar dano), a mesma do botão "Ir para o Centro": o
   * servidor manda o carimbo `centroLivreEm` e a tela do jogo só deixa trocar de área depois
   * dele. Entre uma onda e outra ela libera na hora.
   */
  const travaCombateMs = () => Math.max(0, (eu?.centroLivreEm ?? 0) - agoraServidor());
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Um aviso de shiny/lendário capturado. O mesmo fato chega duas vezes (o anúncio global e a
   * linha do chat, que traz o id do pokémon): a segunda só completa a primeira.
   */
  function registrarAnuncio(a) {
    const agora = Date.now();
    const igual = anuncios.find((x) => x.nick === a.nick && x.nome === a.nome && agora - x.quando < 120000);
    if (igual) { if (a.pokemonId && !igual.pokemonId) igual.pokemonId = a.pokemonId; return; }
    anuncios.unshift({ quando: agora, ...a });
    if (anuncios.length > 50) anuncios.length = 50;
  }
  const fichasPedidas = new Map(); // id do pokémon -> quem espera a ficha

  /**
   * O ÚLTIMO SHINY VISTO na hunt. O jogo conta o "visto" quando a bola revela o shiny (o evento
   * `bola` com `shiny`, em `contarNaSessao`), mas não guarda qual foi: o deck guarda o nome e o
   * desfecho (capturado ou fugiu), por conta, no armazenamento da página.
   */
  let ultimoShiny = null, ultimoShinyDe = null;
  const mobsCampo = new Map(); // slot → { nome, shiny } dos selvagens em campo
  const chaveUltimoShiny = () => `deck-ultimo-shiny:${String(eu?.nick ?? '').toLowerCase()}`;
  function carregarUltimoShiny() {
    if (!eu?.nick || ultimoShinyDe === eu.nick) return;
    ultimoShinyDe = eu.nick;
    try { ultimoShiny = JSON.parse(localStorage.getItem(chaveUltimoShiny()) ?? 'null'); } catch { ultimoShiny = null; }
    // Registro de antes de o deck saber o nome (sem nome e já encerrado): não informa nada, fica de fora.
    if (ultimoShiny && !ultimoShiny.nome && (ultimoShiny.desfecho || Date.now() - ultimoShiny.quando > 600000)) ultimoShiny = null;
  }
  function salvarUltimoShiny() {
    try { if (eu?.nick) localStorage.setItem(chaveUltimoShiny(), JSON.stringify(ultimoShiny)); } catch { /* sem armazenamento */ }
  }
  /** O nome do shiny: o do evento, ou o do selvagem shiny no estado (`eu.selvagem`). */
  function nomeDoShiny(e) {
    const direto = e.nome ?? e.pokemon?.nome ?? e.alvo?.nome ?? (e.slot != null ? mobsCampo.get(e.slot)?.nome : null);
    if (direto) return String(direto);
    const shinyEmCampo = [...mobsCampo.values()].find((x) => x.shiny && x.nome);
    if (shinyEmCampo) return String(shinyEmCampo.nome);
    const achar = (x, fundo) => {
      if (!x || typeof x !== 'object' || fundo > 3) return null;
      if (x.shiny === true && (x.nome || x.name)) return String(x.nome ?? x.name);
      for (const v of Array.isArray(x) ? x : Object.values(x)) { const r = achar(v, fundo + 1); if (r) return r; }
      return null;
    };
    const sel = eu?.selvagem;
    return achar(Array.isArray(sel) && e.slot != null ? sel[e.slot] : null, 0) ?? achar(sel, 0);
  }
  /**
   * Cada captura vai ao deck (as notificações do Windows: nota acima do corte, shiny). A nota é a do
   * servidor; sem ela, a fórmula do jogo — a mesma do histórico de capturas do Painel.
   */
  function avisarCaptura(pk) {
    if (!host || !pk) return;
    prepararNotas();
    const ivs = pk.ivs && typeof pk.ivs === 'object' ? pk.ivs : null;
    const iv = ivs ? Object.values(ivs).reduce((t, v) => t + (Number(v) || 0), 0) : null;
    let nota = Number.isFinite(Number(pk.nota)) ? Number(pk.nota) : null;
    if (nota == null && notaMod && ivs) {
      try {
        const especie = especiePorId?.get(Number(pk.speciesId)) ?? especiePorNome?.get(String(pk.nome ?? '').toLowerCase()) ?? null;
        nota = notaMod.notaDePokemon({ ivs, quality: pk.quality, potencia: pk.potencia, shiny: pk.shiny }, especie) ?? null;
      } catch { /* sem nota */ }
    }
    host.postMessage({
      t: 'deck.captura', nome: String(pk.nome ?? '?'), level: Number(pk.level) || 0, shiny: !!pk.shiny,
      nota, potencia: Number(pk.potencia) || 1, iv, qualidade: Number(pk.quality) || null,
    });
  }

  function verShiny(e) {
    carregarUltimoShiny();
    const agora = Date.now();
    const aberto = ultimoShiny && !ultimoShiny.desfecho && agora - ultimoShiny.quando < 600000;
    if (e.k === 'bola' && e.shiny) {
      // Várias bolas no mesmo shiny: é o mesmo "visto".
      if (aberto) { ultimoShiny.nome ??= nomeDoShiny(e); return; }
      ultimoShiny = { nome: nomeDoShiny(e), quando: agora, desfecho: null };
    } else if (e.k === 'capturado' && e.pokemon?.shiny) {
      ultimoShiny = { nome: String(e.pokemon.nome ?? ultimoShiny?.nome ?? '?'), quando: aberto ? ultimoShiny.quando : agora, desfecho: 'capturado' };
    } else if (e.k === 'fugiu' && aberto && ultimoShiny.nome && e.nome === ultimoShiny.nome) {
      ultimoShiny.desfecho = 'fugiu';
    } else return;
    salvarUltimoShiny();
  }

  function lerMensagem(ev) {
    if (typeof ev.data !== 'string') return;
    const cab = ev.data.slice(0, 40);
    try {
      if (cab.includes('"t":"welcome"')) {
        const m = JSON.parse(ev.data);
        welcome = m;
        if (m.estado) receberEstado({ ...m.estado, cheio: true });
      } else if (cab.includes('"t":"estado"')) {
        const m = JSON.parse(ev.data);
        if (m.estado) receberEstado(m.estado);
      } else if (cab.includes('"t":"shiny.captura"') || cab.includes('"t":"lendario.captura"')) {
        // O aviso global do servidor (o mesmo do anúncio na tela do jogo): vira linha do log do Painel.
        const m = JSON.parse(ev.data);
        registrarAnuncio({
          tipo: m.t === 'lendario.captura' ? 'lendario' : 'shiny',
          nick: String(m.nick ?? '?'), nome: String(m.pokemon?.nome ?? '?'), ovo: !!m.ovo,
          pokemonId: Number(m.pokemon?.id ?? m.pokemonId) || null,
        });
      } else if (cab.includes('"t":"chat",') && (ev.data.includes('"shinyCaptura"') || ev.data.includes('"lendarioCaptura"'))) {
        // A linha do chat do mesmo aviso traz o id do pokémon, que é o que abre a ficha (o link
        // do nome no chat do jogo).
        const m = JSON.parse(ev.data);
        const x = m.shinyCaptura ?? m.lendarioCaptura;
        if (x?.nick) registrarAnuncio({
          tipo: m.lendarioCaptura ? 'lendario' : 'shiny',
          nick: String(x.nick), nome: String(x.nome ?? '?'), ovo: !!x.ovo, pokemonId: Number(x.pokemonId) || null,
        });
      } else if (cab.includes('"t":"batalha"') && (ev.data.includes('"shiny":true') || ev.data.includes('"capturado"')
          || (ultimoShiny && !ultimoShiny.desfecho && ev.data.includes('"fugiu"')))) {
        // Só os pacotes de combate que falam de shiny ou de captura.
        const m = JSON.parse(ev.data);
        for (const e of m.ev ?? []) { verShiny(e); if (e.k === 'capturado') avisarCaptura(e.pokemon); }
      } else if (cab.includes('"t":"campo.init"') || (cab.includes('"t":"campo"') && (ev.data.includes('"n":"') || ev.data.includes('"fora"')))) {
        // Os selvagens em campo (slot → nome, shiny), como o campo.mjs do jogo monta: o evento da bola
        // só traz o slot, e é por aqui que o "último shiny visto" ganha o nome.
        const m = JSON.parse(ev.data);
        if (m.t === 'campo.init') mobsCampo.clear();
        for (const b of m.mobs ?? []) {
          if (b?.s == null) continue;
          const e = mobsCampo.get(b.s) ?? {};
          if (b.n !== undefined) e.nome = b.n;
          if (b.sh !== undefined) e.shiny = !!b.sh;
          mobsCampo.set(b.s, e);
        }
        for (const slot of m.fora ?? []) mobsCampo.delete(slot);
      } else if (esperaMercado && cab.includes('"t":"market"')) {
        // A resposta de uma consulta do "Vale a pena?" (as outras abas do Mercado passam reto).
        const m = JSON.parse(ev.data);
        // Pela aba e, se o servidor mudar o nome dela, pelo formato: a grade traz uma linha por espécie
        // (speciesId + anuncios); a lista traz anúncios (com a ficha do pokémon).
        const l0 = Array.isArray(m.linhas) ? m.linhas[0] : undefined;
        const formato = l0 === undefined ? null : l0?.ficha ? 'vitrine' : l0?.speciesId != null && l0?.anuncios != null ? 'especies' : null;
        if (Array.isArray(m.linhas) && (m.aba === esperaMercado.aba || (formato === esperaMercado.aba && !/^(meus|favoritos|historico|item)/.test(m.aba ?? '')))) esperaMercado.ok(m);
        // O resumo da vitrine de itens (o preço das pedras, para o Scout) não traz linhas.
        else if (esperaMercado.aba === 'itens' && m.aba === 'itens' && m.resumo) esperaMercado.ok(m);
      } else if (cab.includes('"t":"ranking.ficha"')) {
        const m = JSON.parse(ev.data);
        const pid = Number(m.pokemon?.id ?? m.pokemonId);
        const espera = fichasPedidas.get(pid);
        if (espera) { fichasPedidas.delete(pid); espera(m.pokemon ?? null); }
      }
    } catch { /* pacote estranho: ignora */ }
  }

  const ativoDe = (e) => (e?.pokemons ?? []).find((p) => p.id === e.activeId) ?? null;
  const travado = () => !!(eu?.boss?.arena || eu?.mistico || eu?.safari?.dentro);

  let itensCache = null;
  /**
   * O catálogo de itens com os MESMOS ajustes que o jogo aplica ao carregar (app.js): o espelho
   * /assets/items.json traz alguns valores que o jogo corrige — o Max Revive custa 5.000 (não 2.500)
   * e o Revive comum volta com 10% do HP (não 50%); pedras de evolução não têm preço de NPC.
   */
  async function catalogoItens() {
    if (itensCache) return itensCache;
    const [r, ajuste, venda] = await Promise.all([
      fetch(`${location.origin}/assets/items.json`, { cache: 'no-cache' }),
      import(`${location.origin}/shared/ajuste-item-espelho.mjs`).catch(() => null),
      import(`${location.origin}/shared/venda-npc-item.mjs`).catch(() => null),
    ]);
    const lista = (await r.json()).items ?? [];
    const ajustar = (i) => {
      try { return ajuste?.ajustarItemEspelho?.(venda?.normalizarNpcPriceItem?.(i) ?? i) ?? i; } catch { return i; }
    };
    itensCache = new Map(lista.map((i) => [i.id, ajustar(i)]));
    // Os itens do PRÓPRIO jogo (ex.: Golden Potion) não estão no espelho: chegam no welcome e entram no
    // mesmo mapa, como no app.js. Sem eles, uma poção dessas marcada nas Automações ficava invisível no
    // Painel e travava qualquer mudança na lista.
    for (const i of welcome?.itensNossos ?? []) if (i?.id != null) itensCache.set(i.id, ajustar(i));
    return itensCache;
  }

  // ---- a SESSÃO e as CAPTURAS do próprio jogo ---------------------------------------
  // O jogo guarda a prancheta da aba "Sessão" e o histórico da aba "Capturas" no
  // armazenamento local da página, por nick (`sessao-hunt:<nick>`, `capturas-hist:<nick>`), e
  // as contas da prancheta estão no módulo público `/sessao-hunt.mjs`. O Painel mostra os
  // mesmos números da tela do jogo.
  let sessaoMod = null;
  import(`${location.origin}/sessao-hunt.mjs`)
    .then((m) => { sessaoMod = m; })
    .catch((err) => console.warn('[PokeIdleDeck] sessao-hunt indisponível', err));

  const nomeItem = (id) => itensCache?.get(Number(id))?.name
    ?? (welcome?.itensNossos ?? []).find((i) => i.id === Number(id))?.name
    ?? `item ${id}`;
  const nomeBola = (id) => (welcome?.catalogoBolas ?? []).find((b) => b.id === Number(id))?.nome ?? `bola ${id}`;
  const precoBola = (id) => Number((welcome?.catalogoBolas ?? []).find((b) => b.id === Number(id))?.priceGold) || 0;
  const precoItem = (id) => Number(itensCache?.get(Number(id))?.npcPrice) || 0;

  /**
   * O ícone de um item pelo id, como o `iconeItem` do jogo: os itens do próprio jogo (welcome
   * `itensNossos`, onde moram os fragmentos) e depois o catálogo; sem arte, a bolsa genérica.
   */
  const ICONE_ITEM_GENERICO = 'site/assets/ui/menu-bolsa.png';
  function iconeDoId(id) {
    const nosso = (welcome?.itensNossos ?? []).find((i) => i.id === Number(id));
    const rel = nosso?.icon ? (nosso.icon.startsWith('/') ? nosso.icon : caminhoIconeRel(nosso.icon))
      : caminhoIconeRel(itensCache?.get(Number(id))?.icon);
    return urlDoJogo(rel ?? ICONE_ITEM_GENERICO);
  }
  const iconeBola = (id) => urlDoJogo(SPRITE_BOLA[id] ?? SPRITE_BOLA[1]);

  function lerLocal(chave) {
    try { return JSON.parse(localStorage.getItem(`${chave}:${String(eu?.nick ?? '').toLowerCase()}`) ?? 'null'); }
    catch { return null; }
  }

  function sessaoDoJogo() {
    const g = lerLocal('sessao-hunt');
    if (!g || typeof g !== 'object') return null;
    const s = sessaoMod ? sessaoMod.sanearSessao(g) : { ...g, inicio: Date.now() - (Number(g.ms) || 0) };
    const ms = Math.max(0, Number(g.ms) || 0);
    const hora = (v) => sessaoMod ? sessaoMod.porHora(v, s) : Math.round((Number(v) || 0) / (Math.max(ms, 60000) / 3.6e6));
    const custos = sessaoMod ? sessaoMod.custosDaSessao(s, { precoBola, precoItem }) : { bolas: [], pocoes: [], revives: [], tokens: [], total: 0 };
    const nomear = (xs, nome, icone = iconeDoId) => xs.map((x) => ({ nome: nome(x.id), qtd: x.qtd, custo: x.custo, icone: icone(x.id) }));
    // Os fragmentos têm o id do welcome (como o `idsDropsSessao` do jogo); o resto, o da lista.
    const idDrop = {
      fragChave: welcome?.casas?.fragmento?.itemId, fragShiny: welcome?.shinyStone?.fragmentoId,
      fragBicicleta: welcome?.bicicletas?.fragmento?.itemId,
    };
    const hunt = (welcome?.hunts ?? []).find((h) => h.slug === eu.huntSlug);
    const lugar = travado() && eu.boss?.arena ? 'boss' : sessaoMod?.lugarDaHunt?.(hunt) ?? null;
    const visiveis = sessaoMod?.achadosVisiveis?.(s, lugar) ?? null;
    const drops = (sessaoMod?.DROPS_SESSAO ?? [])
      .filter((d) => !visiveis || visiveis.has(d.campo))
      .map((d) => {
        const id = idDrop[d.campo] ?? d.id;
        return { nome: itensCache?.get(id)?.name ?? d.nome, qtd: Number(s[d.campo]) || 0, icone: iconeDoId(id) };
      });
    carregarUltimoShiny();
    // Sessão zerada (o Reset do deck ou o do próprio jogo) com o último visto guardado: ele é da sessão anterior.
    // Os 2 min de folga cobrem o shiny que acabou de aparecer e o jogo ainda não gravou na Sessão.
    if (ultimoShiny && !(Number(s.shiniesVistos) || Number(s.shinies)) && Date.now() - ultimoShiny.quando > 120000) {
      ultimoShiny = null;
      salvarUltimoShiny();
    }
    return {
      ms,
      // Os contadores de shiny só aparecem onde shiny pode cair (como os Achados do jogo).
      shinyAqui: !visiveis || visiveis.has('shiniesVistos'),
      ultimoShiny,
      xpTreinador: s.xpTreinador || 0, xpTreinadorH: hora(s.xpTreinador),
      xpPokemon: s.xpPokemon || 0, xpPokemonH: hora(s.xpPokemon),
      gold: s.gold || 0, goldH: hora(s.gold),
      abates: s.abates || 0, abatesH: hora(s.abates),
      capturas: s.capturas || 0, shinies: s.shinies || 0, shiniesVistos: s.shiniesVistos || 0,
      drops,
      custos: {
        bolas: nomear(custos.bolas, nomeBola, iconeBola), pocoes: nomear(custos.pocoes, nomeItem),
        revives: nomear(custos.revives, nomeItem), tokens: nomear(custos.tokens, nomeItem),
        total: custos.total, totalH: hora(custos.total),
      },
      lucro: (s.gold || 0) - custos.total,
      lucroH: hora((s.gold || 0) - custos.total),
    };
  }

  /** O histórico de capturas do jogo (até 100), com a nota de quem ainda está na conta. */
  /**
   * As cores da lista, como os selos do jogo (`selosAtributos` no app.js): cinco degraus, os mesmos
   * de P1–P5, com os cortes do jogo para IV (% do teto), qualidade (raridade do sorteio) e nota; a
   * borda do cartão é a cor da faixa da nota. A nota de quem já saiu da conta é calculada com a
   * fórmula do jogo (/shared/nota-pokemon.mjs) e a espécie do catálogo do /hunt.
   */
  let especiePorNome = null, especiePorId = null;
  function prepararNotas() {
    if (!notaMod) import(`${location.origin}/shared/nota-pokemon.mjs`).then((m) => { notaMod = m; }).catch(() => {});
    if (!especiePorNome) window.__pokeidleHunt?.carregarJogo?.().then((j) => {
      especiePorId = j.especies ?? null;
      especiePorNome = new Map([...(j.especies?.values() ?? [])].map((e) => [String(e.name ?? '').toLowerCase(), e]));
    }).catch(() => {});
  }
  const degrau = (v, cortes) => cortes.reduce((n, c) => (v >= c ? n + 1 : n), 1);
  function coresDaCaptura(x, especie) {
    let nota = x.nota;
    // A do servidor quando o pokémon ainda está na conta; a calculada só para quem já saiu.
    try { if (nota == null && notaMod) nota = notaMod.notaDePokemon({ ivs: x.ivs, quality: x.qualidade, potencia: x.potencia, shiny: x.shiny }, especie) ?? null; } catch { /* sem nota */ }
    const corteNota = notaMod?.MERCADO_POKEMON_MIN?.nota ?? 3.5;
    return {
      nota,
      faixa: nota != null ? notaMod?.faixaDaNota?.(nota) ?? null : null,
      tp: Math.max(1, Math.min(5, x.potencia || 1)),
      tiv: degrau((x.iv - 6) / (192 - 6), [0.5, 0.7, 0.85, 0.95]),
      tq: notaMod?.percentilQualidade ? degrau(notaMod.percentilQualidade(x.qualidade), [0.44, 0.74, 0.94, 0.99]) : null,
      tn: nota != null ? degrau(nota, [corteNota, 5.5, 7, 8.5]) : null,
    };
  }

  function capturasDoJogo() {
    const lista = lerLocal('capturas-hist');
    if (!Array.isArray(lista)) return [];
    prepararNotas();
    const minhas = new Map((eu.pokemons ?? []).map((p) => [p.id, p]));
    return lista.slice(0, 100).map((c) => {
      const pk = minhas.get(Number(c.id));
      const ivs = c.ivs && typeof c.ivs === 'object' ? c.ivs : {};
      const x = {
        id: c.id, nome: String(c.nome ?? '—'), level: Number(c.level) || 0, shiny: !!c.shiny, quando: Number(c.em) || 0,
        potencia: Number(c.potencia) || 0, qualidade: Number(c.quality) || 0,
        ivs: { hp: +ivs.hp || 0, atk: +ivs.atk || 0, def: +ivs.def || 0, spAtk: +ivs.spAtk || 0, spDef: +ivs.spDef || 0, speed: +ivs.speed || 0 },
        iv: Object.values(ivs).reduce((t, v) => t + (Number(v) || 0), 0),
        nota: pk ? Number(pk.nota) || 0 : null,
        comigo: !!pk,
      };
      // A espécie: pelo pokémon ainda na conta; senão, pelo nome da captura.
      const especie = (pk && especiePorId?.get(Number(pk.speciesId))) ?? especiePorNome?.get(x.nome.toLowerCase()) ?? null;
      return { ...x, ...coresDaCaptura(x, especie) };
    });
  }

  /**
   * Aperta um botão do próprio jogo (o RESET da Sessão, o Limpar das Capturas). Eles só existem
   * depois que o painel do jogo é aberto: abre, aperta e fecha de novo, como uma pessoa faria.
   * Se o jogo ainda não liberou o botão (a espera de 5 s entre resets), não força.
   */
  /**
   * `confirmacao`: o título da janela "Confirmar" que o jogo abre depois do botão (o Limpar das Capturas abre
   * "Limpar o histórico de capturas?"). O usuário já confirmou no Painel; o deck aperta o "sim" dessa janela,
   * e só se ela abrir com esse título.
   */
  async function apertarNoJogo(abrir, botao, confirmacao = null) {
    let b = document.querySelector(botao);
    let abriu = false;
    // Com a prancheta fechada o botão continua no DOM, mas como o jogo o pintou da última vez: depois de um
    // reset ele fica `disabled` para sempre (o jogo só repinta a prancheta aberta). Abrir repinta.
    if (!b || b.closest('.hidden')) {
      document.querySelector(abrir)?.click();
      abriu = true;
      await esperar(400);
      b = document.querySelector(botao);
    }
    if (!b) return { ok: false, motivo: 'o jogo não mostrou o botão (a conta está numa hunt?)' };
    if (b.disabled) {
      if (abriu) document.querySelector(abrir)?.click();
      return { ok: false, motivo: 'o jogo ainda não liberou o botão (espere alguns segundos)' };
    }
    b.click();
    let resultado = { ok: true };
    if (confirmacao) {
      const janela = document.getElementById('confirmar');
      const titulo = () => document.getElementById('confirmar-titulo')?.textContent ?? '';
      const inicio = Date.now();
      while (!(janela && !janela.classList.contains('hidden') && confirmacao.test(titulo()))) {
        if (Date.now() - inicio > 3000) { resultado = { ok: false, motivo: 'o jogo não abriu a confirmação esperada; nada foi apagado' }; break; }
        await esperar(100);
      }
      if (resultado.ok) document.getElementById('confirmar-sim')?.click();
    }
    await esperar(300);
    if (abriu) document.querySelector(abrir)?.click();
    return resultado;
  }
  deck.resetSessaoJogo = async () => {
    const r = await apertarNoJogo('#cena-sessao', '#sessao-reset');
    // O último shiny visto é da sessão: some junto com os contadores.
    if (r.ok) { carregarUltimoShiny(); ultimoShiny = null; salvarUltimoShiny(); }
    return r;
  };
  deck.limparCapturasJogo = () => apertarNoJogo('#cena-capturas', '#capturas-reset', /hist[oó]rico de capturas|capture history/i);

  function estoque() {
    const auto = eu.automation ?? {};
    const pocoes = [], bolas = [];
    if (itensCache) {
      for (const [id, qtd] of Object.entries(eu.items ?? {})) {
        const i = itensCache.get(Number(id));
        if (i && (i.category === 'heal' || i.category === 'revive'))
          pocoes.push({ id: i.id, nome: i.name, qtd, tipo: i.category, marcada: (auto.potionIds ?? []).includes(i.id) || (auto.reviveIds ?? []).includes(i.id) });
      }
    }
    for (const b of welcome?.catalogoBolas ?? []) {
      const qtd = eu.balls?.[b.id] ?? 0;
      const marcada = (auto.ballIds ?? []).includes(b.id);
      if (qtd > 0 || marcada) bolas.push({ id: b.id, nome: b.nome, qtd, marcada, compravel: !!b.compravel });
    }
    return { pocoes, bolas };
  }

  // O retrato do pokémon em campo: o mesmo que o jogo já desenhou no cartão "Em campo" (um
  // canvas animado, ou uma imagem parada). Copiado uma vez por pokémon, quando já tem desenho.
  let retratoDe = null;
  function retrato() {
    const chave = `${eu?.activeId}:${ativoDe(eu)?.shiny ? 1 : 0}`;
    if (chave === retratoDe) return undefined;
    const alvo = document.querySelector('#ativo-card canvas, #ativo-card img');
    let src = '';
    try {
      if (alvo?.tagName === 'CANVAS' && alvo.width > 0) {
        const px = alvo.getContext('2d')?.getImageData(0, 0, alvo.width, alvo.height).data;
        let desenhado = false;
        for (let i = 3; px && i < px.length; i += 16) if (px[i] > 0) { desenhado = true; break; }
        if (desenhado) src = alvo.toDataURL();
      } else if (alvo?.tagName === 'IMG' && alvo.complete && alvo.naturalWidth) {
        const c = document.createElement('canvas');
        c.width = alvo.naturalWidth; c.height = alvo.naturalHeight;
        c.getContext('2d').drawImage(alvo, 0, 0);
        src = c.toDataURL();
      }
    } catch { /* imagem de outro endereço: fica sem retrato */ }
    if (!src) return undefined; // ainda não desenhou: tenta no próximo envio
    retratoDe = chave;
    return src;
  }

  /**
   * Os chips das automações, como o jogo monta: as bolas do catálogo (as cinco, sempre), e as
   * poções e revives que o Market vende, com quantidade e ícone do próprio site.
   */
  const SPRITE_BOLA = { 1: 'site/assets/ui/ball-poke.png', 2: 'site/assets/ui/ball-great.png', 3: '/img/ball-super.png', 4: 'site/assets/ui/ball-ultra.png', 5: '/img/ball-beast.png' };
  // A mesma régua do jogo (`srcIcone` no app.js e `caminhoIconeRel` em /shared/icone-item.mjs):
  // caminho com "/" na frente é arte do próprio cliente; o resto mora no espelho /assets/.
  const srcIcone = (rel) => String(rel).startsWith('/') ? rel : `/assets/${rel}`;
  const caminhoIconeRel = (icon) => !icon ? null
    : icon.startsWith('site/') ? icon : icon.startsWith('/') ? `site${icon}` : `site/assets/items/${icon}`;
  const urlDoJogo = (rel) => (rel ? `${location.origin}${srcIcone(rel)}` : '');
  const iconeItem = (i) => urlDoJogo(caminhoIconeRel(i.icon));
  function chipsAutomacao() {
    const bolas = (welcome?.catalogoBolas ?? []).map((b) => ({
      id: b.id, nome: b.nome, qtd: eu.balls?.[b.id] ?? 0, chance: b.catchRate, icone: urlDoJogo(SPRITE_BOLA[b.id] ?? SPRITE_BOLA[1]),
    }));
    const auto = eu.automation ?? {};
    // Como o jogo (`chipsDeItens`): o que o Market vende e, além disso, o que já está marcado — mesmo um
    // item sem preço de Market —, para poder desmarcar.
    const daCategoria = (cat, marcados) => itensCache
      ? [...itensCache.values()].filter((i) => i.category === cat && (Number(i.npcPrice) > 0 || marcados.includes(i.id)))
          .map((i) => ({ id: i.id, nome: i.name, qtd: eu.items?.[i.id] ?? 0, icone: iconeDoId(i.id) }))
      : [];
    return { bolas, curas: daCategoria('heal', auto.potionIds ?? []), revives: daCategoria('revive', auto.reviveIds ?? []) };
  }

  /**
   * O sprite ANIMADO do pokémon em campo, para o Painel: a mesma folha que o jogo usa
   * (`/sprites.mjs`: `carregarOutfit` + `quadrosDe`, virado para o sul), montada numa tira
   * horizontal. Uma vez por pokémon; com a página escondida o canvas do jogo não anima, então
   * a animação é feita pelo Painel com esta tira.
   */
  let spritesMod = null, animacaoDe = null, animacaoPronta = null;
  import(`${location.origin}/sprites.mjs`).then((m) => { spritesMod = m; }).catch(() => {});
  function animacao() {
    const a = ativoDe(eu);
    if (!a || !spritesMod) return undefined;
    const look = a.shiny && a.lookShiny ? a.lookShiny : a.looktype;
    const chave = `${a.id}:${look}`;
    if (chave === animacaoDe) {
      const pronta = animacaoPronta;
      animacaoPronta = null; // manda uma vez só
      return pronta ?? undefined;
    }
    animacaoDe = chave;
    tiraDoSprite(look).then((t) => {
      if (t && animacaoDe === chave) animacaoPronta = { ...t, chave };
    }).catch(() => { /* sem animação: fica o retrato parado */ });
    return undefined;
  }

  /** Os quadros do sprite (a folha do jogo, em /sprites.mjs) lado a lado numa imagem só. */
  async function tiraDoSprite(look) {
    if (!spritesMod || !look) return null;
    const s = await spritesMod.carregarOutfit(look);
    const qs = s ? spritesMod.quadrosDe(s, 3) : [];
    if (!qs.length) return null;
    const w = Math.max(...qs.map((q) => q.w)), h = Math.max(...qs.map((q) => q.h));
    const cv = document.createElement('canvas');
    cv.width = w * qs.length; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    qs.forEach((q, i) => {
      const img = s.imagens[q.pagina];
      if (img) ctx.drawImage(img, q.x, q.y, q.w, q.h, i * w + ((w - q.w) >> 1), h - q.h, q.w, q.h);
    });
    // Encaixa como o jogo (`encaixar` do spriteAnimado): recorta na UNIÃO dos quadros com pixel. A célula do
    // sprite tem sobra transparente (32, 64 ou 96 px), e sem o recorte o pokémon saía pequeno no pedestal.
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    try {
      const px = ctx.getImageData(0, 0, cv.width, h).data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < cv.width; x++) {
          if (px[(y * cv.width + x) * 4 + 3] < 8) continue;
          const fx = x % w;
          if (fx < x0) x0 = fx; if (fx > x1) x1 = fx; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    } catch { /* canvas sujo: fica sem recorte */ }
    if (x1 < x0 || y1 < y0) return { tira: cv.toDataURL(), quadros: qs.length, w, h };
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const corte = document.createElement('canvas');
    corte.width = cw * qs.length; corte.height = ch;
    const c2 = corte.getContext('2d');
    c2.imageSmoothingEnabled = false;
    for (let i = 0; i < qs.length; i++) c2.drawImage(cv, i * w + x0, y0, cw, ch, i * cw, 0, cw, ch);
    return { tira: corte.toDataURL(), quadros: qs.length, w: cw, h: ch };
  }

  /**
   * O Bônus de XP de agora, como a faixa da Sessão do jogo (`bonusXpAgora` no app.js): o total é o
   * do servidor (`eu.bonusXp`), menos as parcelas que venceram depois do último pacote. Vai também
   * a lista do que existe e não está valendo (apagado no jogo), para conferir a Twitch e a Kick.
   */
  const NOMES_BONUS_XP = {
    vip: 'VIP', boostXp: 'XP Boost', boostPokexp: 'XP Boost Pokémon', guildBoost: 'Boost da Guild',
    twitch: 'Twitch', kick: 'Kick', atrasados: 'Atrasados', guild: 'Ranking da guild', evento: 'Evento', outros: 'Outros',
  };
  function bonusXpAgora() {
    const b = eu.bonusXp;
    if (!b || !Array.isArray(b.partes)) return null;
    const fator = (x, k) => Number(x?.[k]) || 1;
    const produto = (lista, k) => lista.reduce((m, x) => m * fator(x, k), 1);
    const resto = (k) => { const r = fator(b, k) / produto(b.partes, k); return Math.abs(r - 1) < 1e-4 ? 1 : r; };
    const agora = agoraServidor();
    const partes = b.partes.filter((x) => !(Number(x.ate) > 0) || x.ate > agora);
    const outros = { id: 'outros', tr: resto('tr'), pk: resto('pk') };
    if (outros.tr !== 1 || outros.pk !== 1) partes.push(outros);
    const ativas = new Set(partes.map((x) => x.id));
    // A vitrine do jogo: o que se compra ou se liga a qualquer hora; Twitch e Kick só no servidor que as tem.
    const vitrine = ['vip', 'boostXp', 'boostPokexp', 'guildBoost'];
    if (eu.twitch) vitrine.push('twitch');
    if (eu.kick) vitrine.push('kick');
    if ((Number(eu.loja?.alvoAtrasados) || 0) > (Number(eu.level) || 0)) vitrine.push('atrasados');
    return {
      tr: produto(partes, 'tr'), pk: produto(partes, 'pk'),
      partes: partes.map((x) => ({
        id: x.id, nome: NOMES_BONUS_XP[x.id] ?? String(x.id), tr: fator(x, 'tr'), pk: fator(x, 'pk'),
        restaMs: Number(x.ate) > 0 ? x.ate - agora : null, lives: x.lives ?? null,
      })),
      apagados: vitrine.filter((id) => !ativas.has(id)).map((id) => ({ id, nome: NOMES_BONUS_XP[id] })),
    };
  }
  const MOEDAS = {
    ouro: urlDoJogo('site/assets/ui/moeda-ouro.png'), diamante: urlDoJogo('/img/moeda-diamante.png'), gema: urlDoJogo('/img/moeda-gema.png'),
  };

  /**
   * Os botões do menu do jogo que o Painel mostra (pedido de 20/10/2026), lidos da própria barra do jogo
   * (.menu-topo button[data-modal]): o nome, o ícone, o selo "+N" do Pokédex (.tc-selo) e o pontinho de
   * prêmio (.tem-premio). O clique no Painel abre a conta numa janela e aperta o botão aqui.
   */
  // Na ordem da barra do jogo. Ranking, Minigames, PvP, Ginásios e Campeonato (o "Torneio") entraram em 23/10/2026.
  const MENU_PAINEL = ['pokedex', 'mapa', 'market', 'passe', 'ranking', 'bosses', 'minigames', 'pvp', 'ginasios', 'campeonato',
    'casa', 'community', 'shop', 'pokepedia'];
  const botaoMenu = (id) => document.querySelector(`.menu-topo button[data-modal="${id}"]`);
  function menuJogo() {
    return MENU_PAINEL.map((id) => {
      const b = botaoMenu(id);
      if (!b) return null;
      const ico = String(b.dataset.ico ?? '').replace(/^img:/, '');
      const nome = (b.querySelector('[data-i18n]')?.textContent ?? b.textContent ?? '').trim();
      return { id, nome, icone: ico ? urlDoJogo(ico) : '', selo: b.querySelector('.tc-selo')?.textContent ?? null, premio: b.classList.contains('tem-premio') };
    }).filter(Boolean);
  }
  deck.apertarMenu = ({ modal }) => {
    if (!MENU_PAINEL.includes(modal)) return { ok: false, motivo: 'botão desconhecido' };
    const b = botaoMenu(modal);
    if (!b) return { ok: false, motivo: 'o jogo não mostrou esse botão' };
    b.click();
    return { ok: true };
  };

  // ---- "Vale a pena?" -------------------------------------------------------------------------
  // O cálculo mora em ValeApena.js (testado no Node por tools/vale/testar.mjs); o deck o embute aqui.
  /*@VALE_APENA@*/
  // O do "Quanto vale?" mora em QuantoVale.js (tools/vale/testar-quanto.mjs).
  /*@QUANTO_VALE@*/
  // O do Scout mora em Scout.js (tools/vale/testar-scout.mjs).
  /*@SCOUT@*/

  /**
   * As consultas ao Mercado do "Vale a pena?" — as mesmas da tela de ofertas do jogo: a grade de espécies
   * (`market.especies`) e a lista de anúncios (`market.listar`). Uma por vez; a resposta é a próxima
   * mensagem `market` da aba esperada (8 s sem resposta: segue sem ela).
   */
  let esperaMercado = null;
  function consultaMercado(t, aba, extra) {
    return consultaCrua(aba, {
      t, tipo: 'pokemon', moeda: '', busca: '', ordem: 'baratos', criterios: [], elementos: [], categoria: '',
      soShiny: false, soP5: false, soMega: false, soLendario: false, soTmElemental: false, soTmAoe: false, semOutland: false,
      nivelMin: '', nivelMax: '', potenciaMin: '', potenciaMax: '', ivMin: '', ivMax: '', qualidadeMin: '', qualidadeMax: '',
      notaMin: '', notaMax: '', pagina: 0, ...extra,
    });
  }
  /** Uma consulta como o jogo a manda (sem os filtros da vitrine de pokémon): os Favoritos e o resumo de itens. */
  function consultaCrua(aba, msg) {
    if (!ws || ws.readyState !== 1) return Promise.resolve(null);
    return new Promise((ok) => {
      const fim = (m) => { if (esperaMercado?.ok === fim) esperaMercado = null; ok(m); };
      esperaMercado = { aba, ok: fim };
      setTimeout(() => fim(null), 8000);
      ws.send(JSON.stringify(msg));
    });
  }
  /**
   * Uma página da Tabela de preços do Mercado (as vendas dos últimos 30 dias), só de pokémon. O `seq` é
   * do deck, de propósito: a tela do jogo descarta a resposta de um `seq` que não é o dela.
   */
  let seqHistorico = 900000000;
  function consultaHistorico({ busca, moeda, pagina = 0 }) {
    if (!ws || ws.readyState !== 1) return Promise.resolve(null);
    return new Promise((ok) => {
      const fim = (m) => { if (esperaMercado?.ok === fim) esperaMercado = null; ok(m); };
      esperaMercado = { aba: 'historicoGlobal', ok: fim };
      setTimeout(() => fim(null), 8000);
      ws.send(JSON.stringify({ t: 'market.historicoGlobal', pagina, seq: ++seqHistorico, tipo: 'pokemon', moeda, busca }));
    });
  }

  const mercadoDoJogo = {
    historico: consultaHistorico,
    especies: (pagina) => consultaMercado('market.especies', 'especies', { pagina }),
    listar: ({ especieId = 0, moeda = '', criterios = [], ordem = 'baratos', pagina = 0, soP5 = false, soTmAoe = false, nivelMax = '' }) =>
      consultaMercado('market.listar', 'vitrine', { especieId, moeda, criterios, ordem, pagina, soP5, soTmAoe, nivelMax }),
  };
  /** As do Scout: as mesmas, com o tipo e o shiny da vitrine, mais os Favoritos do RMT e o preço dos itens. */
  const mercadoDoScout = {
    especies: ({ pagina = 0, elementos = [], moeda = '', soShiny = false, soP5 = false }) =>
      consultaMercado('market.especies', 'especies', { pagina, elementos, moeda, soShiny, soP5 }),
    listar: ({ especieId = 0, criterios = [], ordem = 'baratos', elementos = [], moeda = '', soShiny = false, soP5 = false }) =>
      consultaMercado('market.listar', 'vitrine', { especieId, criterios, ordem, elementos, moeda, soShiny, soP5 }),
    favoritos: () => consultaCrua('favoritos', { t: 'market.favoritos' }),
    itens: () => consultaCrua('itens', { t: 'market.itens' }),
  };

  /**
   * Abre UM anúncio no RMT do jogo, como o link do alto-falante no chat: o jogo pede o anúncio ao servidor
   * (`market.anuncio`) e abre a folha dele no Mercado, com o Comprar do próprio jogo. O deck só faz o clique.
   */
  deck.abrirAnuncio = ({ id }) => {
    const box = document.getElementById('chat-msgs');
    if (!box || !(Number(id) > 0)) return { ok: false, motivo: 'o chat do jogo não está na página' };
    const link = document.createElement('span');
    link.className = 'm-anuncio-link';
    link.dataset.anuncio = String(Number(id));
    link.hidden = true;
    box.appendChild(link);
    try { link.click(); } finally { link.remove(); }
    return { ok: true };
  };

  /** A estrela de favorito de um anúncio do RMT (a mesma do card do jogo; ele guarda até 60). */
  const MAX_FAVORITOS_RMT = 60;
  deck.favoritarAnuncio = ({ id, ativo }) => {
    id = Number(id);
    if (!ws || ws.readyState !== 1 || !eu?.automation || !(id > 0)) return { ok: false, motivo: 'sem conexão com o jogo' };
    const lista = (eu.automation.mercadoFavoritos ??= []);
    const tem = lista.includes(id);
    if (ativo && !tem && lista.length >= MAX_FAVORITOS_RMT) return { ok: false, motivo: `o jogo guarda no máximo ${MAX_FAVORITOS_RMT} favoritos` };
    ws.send(JSON.stringify({ t: 'market.favoritar', id, ativo: !!ativo }));
    // A cópia local anda junto (como o jogo faz), até o estado do servidor chegar.
    if (ativo && !tem) lista.push(id);
    if (!ativo && tem) lista.splice(lista.indexOf(id), 1);
    return { ok: true, total: lista.length };
  };

  // ---- Rotom Sniper: pausa enquanto o RMT do jogo está aberto ---------------------------------
  /**
   * Com regras de pokémon ligadas, a Rotom Sniper consulta o Mercado a cada ~3 s, e o jogo desenha cada
   * resposta na janela do RMT aberta — a lista fica trocando sozinha. O deck pausa a Sniper enquanto o RMT
   * está aberto (e enquanto o "Vale a pena?"/"Quanto vale?" leem o Mercado, para as respostas dela não se
   * misturarem às do deck) e religa ao fechar — só se foi ele que pausou. É a mesma mensagem do Cockpit
   * (`SET_SNIPER_ENABLED`, só na página: a escolha guardada da Sniper não muda). Se o jogador ligar ou
   * desligar pelo Cockpit no meio, vale a escolha dele.
   */
  let sniperLigada = null;           // o que o Cockpit mandou por último (null: ainda não se sabe)
  let sniperPausadaPeloDeck = false;
  let rmtOculto = 0;                 // o deck abrindo o RMT escondido (a ficha de um anúncio): não conta
  const pausasSniper = new Set();
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.source !== 'ROTOM_POPUP' || d.deck) return;
    if (d.type === 'INIT_SNIPER' || d.type === 'SET_SNIPER_ENABLED') { sniperLigada = !!d.enabled; sniperPausadaPeloDeck = false; }
  });
  const mandarSniper = (enabled) => window.postMessage({ source: 'ROTOM_POPUP', type: 'SET_SNIPER_ENABLED', enabled, deck: true }, '*');
  function ajustarSniper() {
    if (pausasSniper.size && sniperLigada && !sniperPausadaPeloDeck) { sniperPausadaPeloDeck = true; mandarSniper(false); }
    else if (!pausasSniper.size && sniperPausadaPeloDeck) { sniperPausadaPeloDeck = false; if (sniperLigada) mandarSniper(true); }
  }
  const pausarSniper = (motivo) => { pausasSniper.add(motivo); ajustarSniper(); };
  const soltarSniper = (motivo) => { pausasSniper.delete(motivo); ajustarSniper(); };
  setInterval(() => {
    const modal = document.getElementById('modal');
    const aberto = !rmtOculto && !!modal && !modal.classList.contains('hidden') && modal.querySelector('.modal-caixa')?.dataset.modal === 'community';
    if (aberto !== pausasSniper.has('rmt')) (aberto ? pausarSniper : soltarSniper)('rmt');
  }, 600);

  // ---- "Quanto vale?" ------------------------------------------------------------------------
  let quantoMods = null;
  const carregarQuantoMods = async () => (quantoMods ??= await Promise.all(['shared/nota-pokemon.mjs', 'shared/mistico.mjs',
    'shared/skins.mjs', 'shared/xp-share-held.mjs'].map((rel) => import(`${location.origin}/${rel}`))));

  /**
   * Pode ir ao Mercado? `null` = pode; senão o motivo. A mesma regra da tela "Quem entra no Mercado" do
   * jogo: o em campo, o inicial, quem segura o XP Share e quem veste skin ficam de fora; shiny, P5,
   * lendário e mítico entram em qualquer nível e nota; o resto, Nv 50+ e nota 3,5+ (`motivoNaoAnunciavel`
   * do próprio jogo, a mesma conta do servidor).
   */
  function motivoForaDoMercado(p, mods, especies) {
    const [nota, , skins, xpShare] = mods;
    if (p.id === eu.activeId) return 'ativo';
    if (p.starter) return 'starter';
    if (xpShare?.ehXpShareHeldItem?.(p.heldItemId)) return 'xpshare';
    if (skins?.skinVestida?.(p)) return 'skin';
    return nota?.motivoNaoAnunciavel ? nota.motivoNaoAnunciavel(p, especies) : null;
  }
  const ROTULO_FORA = { ativo: 'em campo', starter: 'inicial', xpshare: 'segurando XP Share', skin: 'com skin', nivel: 'abaixo do Nv 50', nota: 'nota abaixo de 3,5' };

  /** Os pokémon da conta que PODEM ir ao Mercado, pela nota (com a busca pelo nome), e quantos ficaram de fora. */
  deck.listaPokemons = async ({ busca = '' } = {}) => {
    if (!eu?.pokemons) return { ok: false, motivo: 'o jogo ainda não carregou' };
    const mods = await carregarQuantoMods().catch(() => null);
    if (!mods?.[0]?.motivoNaoAnunciavel) return { ok: false, motivo: 'não deu para ler as regras do Mercado do jogo' };
    const especies = (await window.__pokeidleHunt?.carregarJogo?.().catch(() => null))?.especies ?? null;
    const b = String(busca).trim().toLowerCase();
    const ivDe = (p) => (p.ivs ? Object.values(p.ivs).reduce((s, v) => s + (Number(v) || 0), 0) : null);
    const fora = {};
    const lista = [];
    for (const p of eu.pokemons) {
      const motivo = motivoForaDoMercado(p, mods, especies);
      if (motivo) { fora[motivo] = (fora[motivo] ?? 0) + 1; continue; }
      if (b && !String(p.nome ?? '').toLowerCase().includes(b)) continue;
      let n = Number.isFinite(Number(p.nota)) ? Number(p.nota) : null;
      try { n ??= mods[0].notaMercadoDoPokemon?.(p, especies) ?? null; } catch { /* sem nota */ }
      lista.push({ id: p.id, nome: p.nome, nivel: p.level, potencia: p.potencia, qualidade: p.quality, iv: ivDe(p), shiny: !!p.shiny, nota: n });
    }
    lista.sort((x, y) => ((y.nota ?? 0) - (x.nota ?? 0)) || (y.nivel - x.nivel));
    return {
      ok: true, total: lista.length, pokemons: lista.slice(0, 80),
      fora: Object.entries(fora).map(([m, n]) => ({ motivo: ROTULO_FORA[m] ?? m, n })).sort((x, y) => y.n - x.n),
    };
  };

  let quantoRodando = false;
  /** Quanto vale o pokémon `pokemonId` desta conta no RMT (ver QuantoVale.js). */
  deck.quantoVale = async ({ pokemonId }) => {
    if (!eu?.pokemons) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (quantoRodando || valeRodando || scoutRodando) return { ok: false, motivo: 'esta conta já está lendo o Mercado (espere a análise acabar)' };
    const pk = eu.pokemons.find((p) => p.id === Number(pokemonId));
    if (!pk) return { ok: false, motivo: 'esse pokémon não está mais na conta' };
    quantoRodando = true;
    pausarSniper('quanto');
    try {
      const mods = await carregarQuantoMods();
      const [nota, mistico] = mods;
      const jogo = await window.__pokeidleHunt?.carregarJogo?.().catch(() => null);
      const fora = motivoForaDoMercado(pk, mods, jogo?.especies ?? null);
      if (fora) return { ok: false, motivo: `esse pokémon não pode ir ao Mercado (${ROTULO_FORA[fora] ?? fora})` };
      const esp = jogo?.especies?.get(Number(pk.speciesId));
      const especie = { id: Number(pk.speciesId), nome: esp?.name ?? pk.nome };
      const q = criarQuantoVale({ mercado: mercadoDoJogo, nota, esperar,
        progresso: (fase, feitos, total) => host?.postMessage({ t: 'deck.vale', fase, feitos, total, quanto: true }) });
      const r = await q.avaliar({ pk, especie, lendario: !!mistico?.ehLendarioOuMitico?.(especie.id) });
      if (r.ok) Object.assign(r, { conta: eu.nick ?? null });
      return r;
    } catch (err) {
      return { ok: false, motivo: String(err?.message ?? err) };
    } finally { quantoRodando = false; soltarSniper('quanto'); }
  };

  /**
   * O que o motor do /hunt precisa saber, montado como o painel dele monta (`contexto` no ui.js, 1.0.33): a tabela de
   * ritmo por mapa, o mapa e a onda vistos na hunt e as medidas dos jogadores decidem os abates/h. Sem elas o motor
   * usa o mesmo tempo em toda hunt e o ranking sai diferente do da extensão. `pk`: quem está em campo, para o ritmo medido.
   */
  function contextoDoHunt(P, jogo, pk = null) {
    const w = welcome ?? {}, chave = pk ? P.geo?.chaveDoPokemon?.(pk) : null;
    return {
      mod: jogo.mod, especies: jogo.especies, hunts: w.hunts ?? [], huntsDoJogo: w.hunts ?? [],
      consts: {
        tabelaTipos: w.tabelaTipos, ampliacaoHunt: w.ampliacaoHunt, multHpSelvagem: w.multHpSelvagem,
        multDanoSelvagem: w.multDanoSelvagem, tiposBoost: w.tiposBoost, catalogoBolas: w.catalogoBolas,
        captura: w.captura, chanceShiny: w.chanceShiny, shinyLooks: w.shinyLooks, bicicletas: w.bicicletas,
      },
      eu,
      ritmo: P.ritmo ?? null,
      mapaVisto: (s) => P.geo?.vistoDa?.(s) ?? P.geo?.mapaDa?.(s) ?? null,
      ondaVista: (s) => P.geo?.ondaDa?.(s) ?? null,
      coletivo: (s) => P.medidas?.daHunt?.(s) ?? null,
      ritmoMedido: (s) => (chave ? P.geo?.ritmoMedido?.(s, chave) ?? null : null),
    };
  }

  // ---- o catálogo de espécies do Vale a pena e do Scout ------------------------------------------
  // O /hunt traz os módulos do jogo empacotados (jogo-bundle.js, da versão em que a extensão saiu), e o catálogo
  // dela fica para trás quando o jogo refaz os golpes (o rework de 30/10 tirou o golpe de mega das megas). Aqui é
  // a mesma montagem dela (PIH._montarCatalogo), com os módulos e os JSONs que o jogo serve agora. Se algo
  // faltar, fica o catálogo do /hunt.
  let catalogoVivo = null;
  function carregarCatalogoVivo(P) {
    return (catalogoVivo ??= (async () => {
      const jogo = await P.carregarJogo();
      const c = P.CATALOGOS_DO_JOGO;
      if (!P._montarCatalogo || !P.MODULOS_DO_JOGO || !c) return jogo;
      const mod = { ...jogo.mod };
      // Um módulo que o jogo renomeou ou tirou fica o do pacote do /hunt, sem perder os outros.
      await Promise.all(Object.entries(P.MODULOS_DO_JOGO).map(async ([k, rel]) => {
        try { mod[k] = await import(`${location.origin}/${rel}`); } catch (err) { console.warn(`[deck] ${rel} não veio do jogo; fica o do /hunt`, err); }
      }));
      const json = (rel) => fetch(`${location.origin}/${rel}`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const [cr, novos, outlandNovos, formas, overrides] = await Promise.all([c.cr, c.novos, c.outlandNovos, c.formas, c.overrides].map(json));
      if (!cr) throw new Error('assets/creatures.json não veio');
      return { ...jogo, mod, especies: P._montarCatalogo(mod, { cr, novos, outlandNovos, formas, overrides }) };
    })().catch((err) => {
      console.warn('[deck] catálogo ao vivo não montou; fica o do /hunt', err);
      catalogoVivo = null;
      return P.carregarJogo();
    }));
  }

  let valeRodando = false, valeMods = null;
  /** `limite`: { orb, gold } — o máximo por anúncio (null = sem limite, 0 = não usar a moeda). */
  deck.valeApena = async ({ limite } = {}) => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (valeRodando || quantoRodando || scoutRodando) return { ok: false, motivo: 'esta conta já está lendo o Mercado (espere a outra análise acabar)' };
    valeRodando = true;
    pausarSniper('vale');
    try {
      const P = window.__pokeidleHunt;
      if (!P?.engine?.analisar || !P.carregarJogo) return { ok: false, motivo: 'a extensão /hunt não está carregada nesta conta' };
      const meu = ativoDe(eu);
      if (!meu?.stats) return { ok: false, motivo: 'nenhum pokémon em campo' };
      valeMods ??= await Promise.all(['shared/nota-pokemon.mjs', 'shared/mistico.mjs', 'shared/evolucoes-cruzadas.mjs',
        'shared/evolucoes-ramificadas.mjs', 'shared/boost-atrasados.mjs', 'shared/pokemon-nivel-treinador.mjs', 'shared/reduzir-nivel.mjs'].map((rel) => import(`${location.origin}/${rel}`)));
      const [nota, mistico, evolucoes, ramificadas, atrasados, nivelTreinador, reduzir] = valeMods;
      const jogo = await carregarCatalogoVivo(P);
      const ctx = contextoDoHunt(P, jogo);
      const vale = criarValeApena({
        P, jogo, ctx, xpTotal: atrasados.xpTotalDoNivel, nota, mistico, evolucoes, ramificadas, mercado: mercadoDoJogo, esperar,
        folgaNivel: nivelTreinador.FOLGA_NIVEL_POKEMON, pisoReducao: (esp) => reduzir.pisoReducaoNivel(esp),
        progresso: (fase, feitos, total) => host?.postMessage({ t: 'deck.vale', fase, feitos, total }),
      });
      const r = await vale.analisar({ meu, limite: limite ?? {} });
      if (r.ok) Object.assign(r, { conta: eu.nick ?? null, carteira: { ouro: eu.gold ?? 0, gemas: eu.orbs ?? 0 }, versao: P.versaoDoJogo?.() ?? null,
        favoritos: [...(eu.automation?.mercadoFavoritos ?? [])] });
      return r;
    } catch (err) {
      return { ok: false, motivo: String(err?.message ?? err) };
    } finally { valeRodando = false; soltarSniper('vale'); }
  };

  // ---- Scout ---------------------------------------------------------------------------------
  let scoutRodando = false, scoutMods = null;
  /** O potencial dos anúncios do Mercado no Nv 1500, para PvE e PvP (ver Scout.js). `filtro`: o da janela do Scout. */
  deck.scout = async ({ filtro } = {}) => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (scoutRodando || valeRodando || quantoRodando) return { ok: false, motivo: 'esta conta já está lendo o Mercado (espere a outra análise acabar)' };
    scoutRodando = true;
    pausarSniper('scout');
    try {
      const P = window.__pokeidleHunt;
      if (!P?.carregarJogo) return { ok: false, motivo: 'a extensão /hunt não está carregada nesta conta (o Scout usa o catálogo de espécies dela)' };
      scoutMods ??= await Promise.all(['shared/ginasios.mjs', 'shared/evolucoes-cruzadas.mjs', 'shared/evolucoes-ramificadas.mjs', 'shared/megas.mjs']
        .map((rel) => import(`${location.origin}/${rel}`)));
      const [ginasios, evolucoes, ramificadas, megas] = scoutMods;
      const jogo = await carregarCatalogoVivo(P);
      const ctx = contextoDoHunt(P, jogo);
      // O farm: o anúncio no nível pedido, na melhor hunt SEGURA das que esta conta liberou (o motor do /hunt).
      const segura = (linhas) => linhas.find((l) => !l.inviavel && l.xpPokemonH > 0 && !l.umHit && !((l.mortesH ?? 0) >= 0.5)) ?? null;
      const farm = P.engine?.analisar ? (ficha, esp, nivel) => {
        const st = ginasios.statsNoNivel({ ...ficha, quality: ficha.quality ?? ficha.qualidade }, esp, nivel);
        if (!st) return null;
        // "Desmoralizado": −10% de dano, nos dois ataques (a marca não segue para o motor, ver o ValeApena.js).
        const stats = ficha.desmoralizado === true ? { ...st, atk: st.atk * 0.9, spAtk: st.spAtk * 0.9 } : st;
        const l = segura(P.engine.analisar({ ...ficha, id: -1, speciesId: esp.pokeId, nome: esp.name, level: nivel, stats, desmoralizado: undefined,
          tipos: [esp.type1, esp.type2].filter(Boolean) }, ctx).linhas);
        return l ? { xpH: l.xpPokemonH, hunt: l.nome } : { xpH: 0, hunt: null };
      } : null;
      const scout = criarScout({
        jogo, ginasios, evolucoes, ramificadas, megas, mercado: mercadoDoScout, esperar, nomeItem, farm,
        pedras: { evolucao: welcome?.pedrasEvolucao ?? {}, shiny: welcome?.shinyStone?.pedras ?? [], mega: welcome?.mega?.pedras ?? [],
          // Os fragmentos que viram as pedras no Professor Carvalho (10 por pedra, se o welcome não disser).
          fragShiny: { itemId: welcome?.shinyStone?.fragmentoId, qtd: welcome?.shinyStone?.custo },
          fragMega: { itemId: welcome?.mega?.fragmentoId, qtd: welcome?.mega?.custo },
          fragMegaShiny: { itemId: welcome?.mega?.fragmentoShinyId, qtd: welcome?.mega?.custoShiny } },
        shinyLooks: welcome?.shinyLooks ?? null,
        progresso: (fase, feitos, total) => host?.postMessage({ t: 'deck.vale', fase, feitos, total, scout: true }),
      });
      const r = await scout.analisar({ filtro: filtro ?? {}, favEspecies: [...(eu.automation?.mercadoFavEspecies ?? [])], ativo: ativoDe(eu) });
      if (r.ok) Object.assign(r, { conta: eu.nick ?? null, carteira: { ouro: eu.gold ?? 0, gemas: eu.orbs ?? 0 }, versao: P.versaoDoJogo?.() ?? null,
        favoritos: [...(eu.automation?.mercadoFavoritos ?? [])] });
      return r;
    } catch (err) {
      return { ok: false, motivo: String(err?.message ?? err) };
    } finally { scoutRodando = false; soltarSniper('scout'); }
  };

  function resumo() {
    if (!eu) return { pronto: false };
    const a = ativoDe(eu);
    const hunt = (welcome?.hunts ?? []).find((h) => h.slug === eu.huntSlug);
    const auto = eu.automation ?? {};
    return {
      pronto: true,
      nick: eu.nick, level: eu.level, xp: eu.xp, xpNivel: eu.xpNivel, xpProximo: eu.xpProximo, gold: eu.gold,
      diamantes: eu.diamonds ?? 0, gemas: eu.orbs ?? 0, moedas: MOEDAS, bonusXp: bonusXpAgora(),
      vip: !!eu.loja?.vip,
      hunt: hunt ? { slug: hunt.slug, nome: hunt.nome, area: hunt.area, nivel: hunt.nivel } : null,
      outlandTier: eu.outlandTier ?? null,
      noCentro: !!eu.noCentro,
      travado: travado(),
      ativo: a ? {
        nome: a.nome, level: a.level, hp: a.hp, maxHp: a.maxHp, xp: a.xp, xpNivel: a.xpNivel, xpProximo: a.xpProximo,
        shiny: !!a.shiny, tipos: a.tipos ?? [],
      } : null,
      retrato: retrato(),
      animacao: animacao(),
      animacaoChave: animacaoDe,
      anuncios: anuncios.slice(0, 30),
      auto: {
        ateCapturar: !!auto.autoBallAteCapturar, semParar: !!auto.autoBallSemParar,
        revive: !!auto.autoRevive, pocao: !!auto.autoPotion, voltarHunt: !!auto.autoVoltarHunt,
        hpLimiar: auto.hpLimiar ?? 0.4,
        // A ordem das listas é a prioridade (a ordem em que o jogo gasta), como na tela do jogo.
        ballIds: auto.ballIds ?? [], potionIds: auto.potionIds ?? [], reviveIds: auto.reviveIds ?? [],
      },
      chips: chipsAutomacao(),
      estoque: estoque(),
      sessao: sessaoDoJogo(),
      capturas: capturasDoJogo(),
      menu: menuJogo(),
    };
  }

  // ---- ranking do /hunt ----------------------------------------------------------------
  // O mesmo cálculo que a extensão mostra na tela (PIH.engine.analisar), com o mesmo contexto.
  async function analisar(ordem) {
    const P = window.__pokeidleHunt;
    if (!P?.engine?.analisar || !P.carregarJogo) throw new Error('a extensão /hunt não está carregada nesta conta');
    const a = ativoDe(eu);
    if (!a) throw new Error('nenhum pokémon em campo');
    const jogo = await P.carregarJogo();
    const op = { ordem, tipoDoDia: eu.diaSazonal?.tipo ?? null };
    return P.engine.analisar(a, contextoDoHunt(P, jogo, a), op);
  }

  // Só hunts liberadas, viáveis, sem risco de morrer de um golpe e sem mortes previstas.
  const segura = (l) => l.liberada && !l.inviavel && !l.umHit && !((l.mortesH ?? 0) >= 0.5);
  const linha = (l) => l && { slug: l.slug, nome: l.nome, regiao: l.regiao, nivel: l.nivel, xpH: l.xpPokemonH, ouroH: l.ouroH, mortesH: l.mortesH ?? 0 };

  /**
   * Melhor hunt = o 1º do /hunt na aba XP/h; melhor farm = o 1º na aba Ouro/h (todas as regiões,
   * só as liberadas, como a extensão mostra). Se o 1º tiver risco de morrer, fica o próximo seguro
   * e `pulou` diz qual foi pulado.
   */
  function primeiro(linhas) {
    const topo = linhas[0];
    const escolhida = linhas.find(segura);
    if (!escolhida) return null;
    return { ...linha(escolhida), pulou: topo && topo.slug !== escolhida.slug ? linha(topo) : null };
  }
  async function melhores() {
    const porXp = await analisar('xp');
    const porOuro = await analisar('ouro');
    return { hunt: primeiro(porXp.linhas), farm: primeiro(porOuro.linhas) };
  }

  let sugestao = null, sugestaoEm = 0;
  async function atualizarSugestao() {
    try { sugestao = await melhores(); }
    catch (err) { sugestao = { erro: String(err?.message ?? err) }; }
  }

  // ---- ações (só quando o usuário clica no Painel, ou a reposição automática que ele ligou) ----

  /** Vai para a hunt `slug` com as regras da tela do jogo: espera a trava de combate liberar. */
  let esperandoTroca = false;
  async function irPara(alvo) {
    // No Centro a conta não está caçando, mesmo com o huntSlug da última hunt: aí vai (o jogo sai do Centro
    // pelo mesmo hunt.select do mapa).
    if (eu.huntSlug === alvo.slug && !eu.noCentro) return { ok: true, ja: true, alvo };
    if (esperandoTroca) return { ok: false, motivo: 'esta conta já está esperando o intervalo para trocar de hunt' };
    // Espera a trava de combate liberar (o intervalo entre ondas), como a tela do jogo exige
    // antes de trocar de área. Com o pokémon fraco para a hunt as lutas emendam e o intervalo
    // demora: espera até 3 min e desiste em vez de forçar.
    esperandoTroca = true;
    try {
      const inicio = Date.now();
      while (travaCombateMs() > 0) {
        if (Date.now() - inicio > 180000) return { ok: false, motivo: 'a trava de combate não liberou em 3 min (as lutas não deram intervalo); tente de novo' };
        if (travado()) return { ok: false, motivo: 'a conta entrou num boss, na Arena Mística ou no Safari' };
        await esperar(250);
      }
      if (!ws || ws.readyState !== 1) return { ok: false, motivo: 'sem conexão com o jogo' };
      ws.send(JSON.stringify({ t: 'hunt.select', slug: alvo.slug }));
      return { ok: true, alvo, esperouMs: Date.now() - inicio };
    } finally { esperandoTroca = false; }
  }

  deck.trocarHunt = async ({ tipo }) => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (travado()) return { ok: false, motivo: 'a conta está num boss, na Arena Mística ou no Safari' };
    const m = await melhores();
    sugestao = m; sugestaoEm = Date.now();
    const alvo = tipo === 'farm' ? m.farm : m.hunt;
    if (!alvo) return { ok: false, motivo: 'nenhuma hunt segura liberada no ranking do /hunt' };
    return irPara(alvo);
  };

  /** As hunts por região, com "liberada" (do /hunt), para a lista da custom hunt do Painel. */
  deck.huntsPorRegiao = async () => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    let liberadas = null;
    try {
      const r = await (async () => {
        const P = window.__pokeidleHunt;
        if (!P?.engine?.analisar) return null;
        const a = ativoDe(eu);
        if (!a) return null;
        const jogo = await P.carregarJogo();
        return P.engine.analisar(a, contextoDoHunt(P, jogo), { soLiberadas: false });
      })();
      if (r) liberadas = new Map(r.linhas.map((l) => [l.slug, l]));
    } catch { /* sem /hunt: lista sem a marca de liberada */ }
    const regioes = new Map();
    for (const h of welcome?.hunts ?? []) {
      const l = liberadas?.get(h.slug);
      const item = { slug: h.slug, nome: h.nome, nivel: h.nivel, liberada: l ? !!l.liberada : null, kph: l?.kph ?? null };
      if (!regioes.has(h.area)) regioes.set(h.area, []);
      regioes.get(h.area).push(item);
    }
    return {
      ok: true,
      atual: eu.huntSlug ?? null,
      regioes: [...regioes.entries()].map(([regiao, hunts]) => ({ regiao, hunts: hunts.sort((a, b) => a.nivel - b.nivel || a.nome.localeCompare(b.nome)) })),
    };
  };

  /** Custom hunt: vai para a hunt escolhida pelo usuário (sem ranking), se estiver liberada. */
  deck.irParaHunt = async ({ slug }) => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (travado()) return { ok: false, motivo: 'a conta está num boss, na Arena Mística ou no Safari' };
    const h = (welcome?.hunts ?? []).find((x) => x.slug === slug);
    if (!h) return { ok: false, motivo: 'hunt não encontrada' };
    const lista = await deck.huntsPorRegiao();
    const item = lista.regioes?.flatMap((r) => r.hunts).find((x) => x.slug === slug);
    if (item && item.liberada === false) return { ok: false, motivo: `${h.nome} ainda está travada para esta conta` };
    return irPara({ slug: h.slug, nome: h.nome, nivel: h.nivel, regiao: h.area });
  };

  /**
   * A reciclagem da página (o deck recarrega a conta quando o navegador embutido acumulou memória): só com a
   * conta livre — fora de boss, Arena Mística e Safari (perderia a entrada), sem ler o Mercado e sem troca de
   * hunt esperando. Na hunt, recarregar é seguro: o jogo segura a conta por 90 s e ela volta em segundos.
   */
  deck.podeRecarregar = () => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (travado()) return { ok: false, motivo: 'a conta está num boss, na Arena Mística ou no Safari' };
    if (valeRodando || scoutRodando || quantoRodando) return { ok: false, motivo: 'a conta está lendo o Mercado' };
    if (esperandoTroca) return { ok: false, motivo: 'a conta está esperando para trocar de hunt' };
    return { ok: true };
  };

  /**
   * As automações do próprio jogo (os interruptores da tela "Automações"): a mesma mensagem que
   * o jogo manda (`auto.set` com a automação inteira + a mudança), com as mesmas regras: os dois
   * modos de bola são VIP e excludentes.
   */
  const CHAVES_AUTO = ['autoBallAteCapturar', 'autoBallSemParar', 'autoRevive', 'autoPotion', 'autoVoltarHunt', 'hpLimiar', 'ballIds', 'potionIds', 'reviveIds'];
  // As listas só aceitam o que existe no jogo (bolas do catálogo; poções/revives do Market).
  const idsValidos = {
    ballIds: () => new Set((welcome?.catalogoBolas ?? []).map((b) => b.id)),
    potionIds: () => new Set([...(itensCache?.values() ?? [])].filter((i) => i.category === 'heal').map((i) => i.id)),
    reviveIds: () => new Set([...(itensCache?.values() ?? [])].filter((i) => i.category === 'revive').map((i) => i.id)),
  };
  deck.automacao = ({ patch }) => {
    if (!eu?.automation) return { ok: false, motivo: 'o jogo ainda não carregou' };
    const p = {};
    for (const k of CHAVES_AUTO) if (patch && k in patch) p[k] = patch[k];
    for (const k of Object.keys(idsValidos)) {
      if (!(k in p)) continue;
      const ok = idsValidos[k]();
      for (const id of eu.automation[k] ?? []) ok.add(id); // o que o jogo já tem marcado também vale
      const fora = Array.isArray(p[k]) ? p[k].filter((id) => !ok.has(id)) : null;
      if (!fora || fora.length) return { ok: false, motivo: `escolha inválida (${k}: ${fora?.join(', ') ?? 'lista'})` };
      p[k] = [...new Set(p[k])];
    }
    if (!Object.keys(p).length) return { ok: false, motivo: 'nada para mudar' };
    if ((p.autoBallAteCapturar || p.autoBallSemParar) && !eu.loja?.vip) return { ok: false, motivo: 'os modos de bola automática são do VIP' };
    if (p.autoBallAteCapturar) p.autoBallSemParar = false;
    if (p.autoBallSemParar) p.autoBallAteCapturar = false;
    if ('hpLimiar' in p) p.hpLimiar = Math.round(Math.min(0.95, Math.max(0.05, Number(p.hpLimiar) || 0.4)) * 100) / 100;
    if (!ws || ws.readyState !== 1) return { ok: false, motivo: 'sem conexão com o jogo' };
    ws.send(JSON.stringify({ t: 'auto.set', ...eu.automation, ...p }));
    pressaAte = Date.now() + 4000;
    return { ok: true };
  };

  /**
   * O que comprar, sem comprar nada. Poção: a de menor custo por HP aproveitado para o pokémon em
   * campo, entre as marcadas nas automações do jogo. Bola: a melhor do Market (maior chance de
   * captura entre as compráveis). `modo: 'auto'` só compra o que estiver abaixo do mínimo;
   * `'agora'` compra a quantidade definida mesmo acima dele.
   */
  deck.planoRepor = async ({ modo, pocaoMin, pocaoCompra, bolaMin, bolaCompra, reviveMin, reviveCompra, reserva }) => {
    if (!eu) return { ok: false, motivo: 'o jogo ainda não carregou' };
    const itens = await catalogoItens();
    const auto = eu.automation ?? {};
    const a = ativoDe(eu);
    // Poção: a melhor PARA O HP DO POKÉMON EM CAMPO entre todas as que o Market vende. O jogo usa a poção
    // quando o HP cai abaixo do limiar; o que ela pode aproveitar é o que falta até o máximo. A cura
    // acima disso é desperdício — e uma poção grande demais para um pokémon de pouco HP sai cara.
    // Conta: preço ÷ HP aproveitado (empate: a de menor cura).
    const todas = [...itens.values()].filter((i) => i.category === 'heal' && Number(i.npcPrice) > 0 && Number(i.healAmount) > 0);
    const ordemPocao = auto.potionIds ?? [];
    let pocao = null, falta = null, comparacao = [];
    if (a) {
      falta = a.maxHp * (1 - (auto.hpLimiar ?? 0.4));
      comparacao = todas
        .map((p) => ({ p, porHp: p.npcPrice / Math.min(p.healAmount, falta) }))
        .sort((x, y) => (x.porHp - y.porHp) || (x.p.healAmount - y.p.healAmount));
      pocao = comparacao[0]?.p ?? null;
    }
    const avisos = [];
    const pocaoMarcada = !!pocao && ordemPocao.includes(pocao.id);
    if (pocao && !pocaoMarcada) avisos.push(`a melhor poção para o ${a.nome} é a ${pocao.name}, mas ela não está marcada nas Automações do jogo`);
    const bola = [...(welcome?.catalogoBolas ?? [])]
      .filter((b) => b.compravel && b.priceGold > 0)
      .sort((x, y) => (y.catchRate - x.catchRate) || (x.priceGold - y.priceGold))[0] ?? null;

    let ouro = eu.gold - reserva;
    const compras = [];
    // Precisa repor mas o ouro acima da reserva não paga nem uma unidade: avisa (antes ficava calado:
    // uma conta com 28 M e a reserva em 100 M passou a noite sem bola).
    const br = (v) => Math.round(v).toLocaleString('pt-BR');
    const semOuro = (nome) => avisos.push(eu.gold <= reserva
      ? `sem ouro para repor ${nome}: a conta tem menos ouro que a reserva (${br(reserva)})`
      : `sem ouro para repor ${nome}: o ouro acima da reserva (${br(reserva)}) não paga nem uma`);
    const temPocao = pocao ? (eu.items?.[pocao.id] ?? 0) : 0;
    // No automático, só compra o que o jogo vai usar (marcado); senão só avisa, para não gastar à toa.
    if (pocao && pocaoCompra > 0 && (modo === 'agora' || (pocaoMarcada && temPocao < pocaoMin))) {
      const q = Math.min(pocaoCompra, 10000, Math.floor(ouro / pocao.npcPrice));
      if (q > 0) { compras.push({ kind: 'item', id: pocao.id, nome: pocao.name, qty: q, preco: pocao.npcPrice, tem: temPocao }); ouro -= q * pocao.npcPrice; }
      else semOuro(pocao.name);
    }
    const temBola = bola ? (eu.balls?.[bola.id] ?? 0) : 0;
    if (bola && bolaCompra > 0 && (modo === 'agora' || temBola < bolaMin)) {
      const q = Math.min(bolaCompra, 10000, Math.floor(ouro / bola.priceGold));
      if (q > 0) { compras.push({ kind: 'ball', id: bola.id, nome: bola.nome, qty: q, preco: bola.priceGold, tem: temBola }); ouro -= q * bola.priceGold; }
      else semOuro(bola.nome);
    }
    // Revive: o melhor para o pokémon em campo. O Revive volta com 10% do HP e o Max Revive com 100%
    // (valores do jogo, já com o ajuste dele); o que falta até o máximo sai em poção. Conta: preço do
    // revive + HP que falta × ouro por HP da melhor poção. Com pouco HP o Revive compensa; com muito, o
    // Max Revive. Empate: o mais forte. Só entre os revives que o Market vende.
    const ouroPorHp = pocao ? pocao.npcPrice / pocao.healAmount : 0;
    const revives = [...itens.values()].filter((i) => i.category === 'revive' && Number(i.npcPrice) > 0 && Number(i.revivePct) > 0);
    const custoRevive = (r) => r.npcPrice + (a ? (1 - r.revivePct) * a.maxHp * ouroPorHp : 0);
    const revive = revives.sort((x, y) => (custoRevive(x) - custoRevive(y)) || (y.revivePct - x.revivePct))[0] ?? null;
    const ordemRevive = auto.reviveIds ?? [];
    const temRevive = revive ? (eu.items?.[revive.id] ?? 0) : 0;
    const reviveMarcado = !!revive && ordemRevive.includes(revive.id);
    if (revive && !reviveMarcado && auto.autoRevive) avisos.push(`o melhor revive para o ${a?.nome ?? 'pokémon'} é o ${revive.name}, mas ele não está marcado nas Automações do jogo`);
    if (revive && (reviveCompra ?? 0) > 0 && (modo === 'agora' || (reviveMarcado && temRevive < (reviveMin ?? 0)))) {
      const q = Math.min(reviveCompra, 10000, Math.floor(ouro / revive.npcPrice));
      if (q > 0) { compras.push({ kind: 'item', id: revive.id, nome: revive.name, qty: q, preco: revive.npcPrice, tem: temRevive }); ouro -= q * revive.npcPrice; }
      else semOuro(revive.name);
    }
    return {
      ok: true,
      pokemon: a ? { nome: a.nome, maxHp: a.maxHp } : null,
      pocao: pocao ? { id: pocao.id, nome: pocao.name, cura: pocao.healAmount, preco: pocao.npcPrice, aproveita: Math.round(Math.min(pocao.healAmount, falta)), marcada: pocaoMarcada } : null,
      semMarcadas: !ordemPocao.length,
      // O porquê da escolha, para o diário: "Charizard 2.460 HP, usa abaixo de 30% (falta ~1.722): Hyper 0,80/HP · ..."
      porque: a ? `${a.nome} ${Math.round(a.maxHp)} HP, poção abaixo de ${Math.round((auto.hpLimiar ?? 0.4) * 100)}% (falta ~${Math.round(falta)}): ` +
        comparacao.map((x) => `${x.p.name} ${x.porHp.toFixed(2)}/HP`).join(' · ') : '',
      avisos,
      bola: bola ? { id: bola.id, nome: bola.nome, marcada: (auto.ballIds ?? []).includes(bola.id) } : null,
      revive: revive ? {
        id: revive.id, nome: revive.name, pct: revive.revivePct, marcada: ordemRevive.includes(revive.id),
        // O jogo gasta os revives na ordem da prioridade: se este não for o 1º, outro sai antes.
        primeiro: ordemRevive[0] === revive.id,
      } : null,
      compras,
      ouro: eu.gold,
    };
  };

  /** Compra o que foi decidido (as mesmas mensagens do botão "Comprar" do Market). */
  deck.executarRepor = ({ compras }) => {
    if (!ws || ws.readyState !== 1) return { ok: false, motivo: 'sem conexão com o jogo' };
    for (const c of compras ?? []) ws.send(JSON.stringify({ t: 'shop.buy', kind: c.kind, id: c.id, qty: c.qty }));
    return { ok: true, enviadas: (compras ?? []).length };
  };

  /**
   * A FICHA de um pokémon de outro jogador (o shiny do log), pelo mesmo pedido do link do nome no
   * chat do jogo (`chat.verPokemon`): o servidor responde `ranking.ficha` e o próprio jogo monta a
   * janela da ficha na página (escondida) da conta. O deck copia essa janela pronta (o HTML, as
   * folhas de estilo e as fontes do jogo), fecha a ficha na conta e o Painel mostra a cópia — a
   * janela oficial. Se a janela não abrir, vai a ficha montada pelo deck com os mesmos dados.
   * Só quando o usuário clica; no máximo 1 por segundo (o pedido mora no balde de leituras do
   * servidor, 3 por segundo).
   */
  let fichaPedidaEm = 0;
  let notaMod = null;
  deck.verPokemon = async ({ nick, pid }) => {
    pid = Number(pid);
    if (!ws || ws.readyState !== 1) return { ok: false, motivo: 'a conta não está conectada' };
    if (!nick || !(pid > 0)) return { ok: false, motivo: 'aviso sem o id do pokémon' };
    const espera = fichaPedidaEm + 1000 - Date.now();
    if (espera > 0) await esperar(espera);
    fichaPedidaEm = Date.now();
    const janela = document.getElementById('ficha');
    const resposta = new Promise((ok) => fichasPedidas.set(pid, ok));
    ws.send(JSON.stringify({ t: 'chat.verPokemon', nick: String(nick), pokemonId: pid, ...(janela ? {} : { dica: true }) }));
    const pk = await Promise.race([resposta, esperar(8000).then(() => undefined)]);
    fichasPedidas.delete(pid);
    if (pk === undefined) return { ok: false, motivo: 'o servidor não respondeu' };
    if (!pk) return { ok: false, motivo: 'o pokémon não está mais com o jogador' };
    const oficial = janela ? await copiarFichaDoJogo(janela, String(nick)).catch(() => null) : null;

    const jogo = await window.__pokeidleHunt?.carregarJogo?.().catch(() => null);
    const esp = jogo?.especies?.get(Number(pk.speciesId)) ?? null;
    notaMod ??= await import(`${location.origin}/shared/nota-pokemon.mjs`).catch(() => null);
    let nota = Number.isFinite(Number(pk.nota)) ? Number(pk.nota) : null;
    try { nota ??= notaMod?.notaDePokemon?.(pk, esp) ?? null; } catch { /* sem nota */ }
    // O desenho, como o `looktypeDe` do jogo: o shiny tem a arte própria (Outland ou pela dex).
    const id = Number(pk.speciesId);
    const base = esp?.looktype ?? pk.looktype;
    const dex = id <= 1025 ? id : id % 1000;
    const look = !pk.shiny ? base
      : welcome?.shinyLooksOutland?.[id] ?? pk.lookShiny ?? welcome?.shinyLooks?.[dex] ?? welcome?.shinyLooks?.[id] ?? base;
    const ivs = pk.ivs ?? null;
    return {
      ok: true,
      oficial,
      ficha: {
        nome: pk.nome ?? esp?.name ?? '?', dono: pk.dono ?? nick, level: pk.level ?? 1, shiny: !!pk.shiny,
        tipos: esp ? [esp.type1, esp.type2].filter(Boolean) : (pk.tipos ?? []),
        potencia: pk.potencia ?? null, qualidade: pk.quality ?? null,
        ivs, ivTotal: ivs ? Object.values(ivs).reduce((t, v) => t + (Number(v) || 0), 0) : null,
        stats: pk.stats ?? null, nota, faixa: nota != null ? notaMod?.faixaDaNota?.(nota) ?? null : null,
        capturadoEm: pk.caughtAt ?? null,
        sprite: await tiraDoSprite(look).catch(() => null),
      },
    };
  };

  /**
   * Um botão da ficha clicado no Painel (Calcular, Comparar, Ver espécie, Copiar p/ ChatGPT): o
   * deck mostra esta conta, abre a mesma ficha no jogo e aperta o botão lá — são telas do jogo.
   */
  const BOTOES_FICHA = new Set(['fi-calc', 'fi-comp-a', 'fi-comp-b', 'fi-verdex', 'fi-gpt']);
  deck.abrirFichaNoJogo = async ({ nick, pid, botao }) => {
    pid = Number(pid);
    if (!BOTOES_FICHA.has(botao)) return { ok: false, motivo: 'botão desconhecido' };
    if (!ws || ws.readyState !== 1) return { ok: false, motivo: 'a conta não está conectada' };
    const janela = document.getElementById('ficha');
    if (!nick && janela) {
      const cartao = document.getElementById('ativo-card');
      if (!cartao) return { ok: false, motivo: 'nenhum pokémon em campo' };
      if (!janela.classList.contains('hidden')) { document.getElementById('ficha-fechar')?.click(); await esperar(150); }
      cartao.click();
      const t0 = Date.now();
      while (janela.classList.contains('hidden')) { if (Date.now() - t0 > 4000) return { ok: false, motivo: 'a ficha não abriu no jogo' }; await esperar(100); }
      await esperar(300);
      const bp = document.getElementById(botao);
      if (!bp) return { ok: false, motivo: 'o jogo não mostrou esse botão nesta ficha' };
      bp.click();
      return { ok: true };
    }
    if (!janela || !nick || !(pid > 0)) return { ok: false, motivo: 'a ficha não está disponível' };
    const espera = fichaPedidaEm + 1000 - Date.now();
    if (espera > 0) await esperar(espera);
    fichaPedidaEm = Date.now();
    ws.send(JSON.stringify({ t: 'chat.verPokemon', nick: String(nick), pokemonId: pid }));
    const inicio = Date.now();
    const titulo = () => (document.getElementById('ficha-titulo')?.textContent ?? '').toLowerCase();
    while (janela.classList.contains('hidden') || !titulo().includes(String(nick).toLowerCase())) {
      if (Date.now() - inicio > 8000) return { ok: false, motivo: 'a ficha não abriu no jogo' };
      await esperar(100);
    }
    await esperar(300);
    const b = document.getElementById(botao);
    if (!b) return { ok: false, motivo: 'o jogo não mostrou esse botão nesta ficha' };
    b.click();
    return { ok: true };
  };

  /**
   * A ficha do PRÓPRIO pokémon em campo (o clique no "Em campo" do Painel): o jogo a abre pelo clique no
   * cartão #ativo-card dele. O deck clica, copia a janela pronta e fecha, como na ficha do log.
   */
  deck.fichaPropria = async () => {
    const a = ativoDe(eu);
    const cartao = document.getElementById('ativo-card'), janela = document.getElementById('ficha');
    if (!a || !cartao || !janela) return { ok: false, motivo: 'nenhum pokémon em campo' };
    if (!janela.classList.contains('hidden')) { document.getElementById('ficha-fechar')?.click(); await esperar(150); }
    cartao.click();
    const oficial = await copiarFichaDoJogo(janela, '', (t) => t.length > 0).catch(() => null);
    if (!oficial) return { ok: false, motivo: 'a ficha não abriu no jogo' };
    const look = a.shiny && a.lookShiny ? a.lookShiny : a.looktype;
    return { ok: true, oficial, conta: true, ficha: { nome: a.nome, dono: eu.nick, sprite: await tiraDoSprite(look).catch(() => null) } };
  };

  /**
   * Abre o anúncio `id` no RMT (como o link do chat) e aperta o "Ver ficha" do card dele: a ficha OFICIAL
   * de um pokémon anunciado, que o jogo monta com os dados do anúncio. Devolve o botão quando abriu.
   */
  async function verFichaDoAnuncio(id) {
    const r = deck.abrirAnuncio({ id });
    if (!r.ok) return r;
    const inicio = Date.now();
    let bt;
    while (!(bt = document.querySelector('.cm-folha .cm-ficha'))) {
      if (Date.now() - inicio > 8000) return { ok: false, motivo: 'o anúncio não abriu no jogo (pode já ter sido vendido)' };
      await esperar(100);
    }
    bt.click();
    return { ok: true };
  }

  /**
   * A ficha oficial de um anúncio do RMT para o Painel ("Vale a pena?"): abre o anúncio na página
   * (escondida) da conta, aperta o "Ver ficha", copia a janela e fecha a ficha, a folha do anúncio e o
   * Mercado — o Mercado só se não estava aberto antes. `look`: o desenho, para o sprite andando.
   */
  deck.fichaDoAnuncio = async ({ id, look }) => {
    const modal = document.getElementById('modal'), janela = document.getElementById('ficha');
    if (!modal || !janela) return { ok: false, motivo: 'o jogo ainda não carregou' };
    const mercadoAntes = !modal.classList.contains('hidden');
    if (!janela.classList.contains('hidden')) { document.getElementById('ficha-fechar')?.click(); await esperar(150); }
    const arrumar = () => {
      document.querySelector('.cm-folha .cm-fechar')?.click();
      document.querySelector('.cm-folha')?.remove();
      if (!mercadoAntes && !modal.classList.contains('hidden')) document.getElementById('modal-fechar')?.click();
    };
    rmtOculto++;
    try {
      const aberto = await verFichaDoAnuncio(id);
      if (!aberto.ok) { arrumar(); return aberto; }
      var oficial = await copiarFichaDoJogo(janela, '', (t) => t.length > 0).catch(() => null);
      arrumar();
    } finally { setTimeout(() => { rmtOculto--; }, 700); }
    if (!oficial) return { ok: false, motivo: 'a ficha não abriu no jogo' };
    return { ok: true, oficial, ficha: { sprite: look ? await tiraDoSprite(look).catch(() => null) : null } };
  };

  /** Um botão da ficha de um anúncio (Calcular, Comparar…): abre o anúncio, a ficha e aperta o botão, na tela. */
  deck.botaoFichaDoAnuncio = async ({ id, botao }) => {
    const janela = document.getElementById('ficha');
    if (!janela) return { ok: false, motivo: 'o jogo ainda não carregou' };
    if (!janela.classList.contains('hidden')) { document.getElementById('ficha-fechar')?.click(); await esperar(150); }
    const aberto = await verFichaDoAnuncio(id);
    if (!aberto.ok) return aberto;
    const inicio = Date.now();
    while (janela.classList.contains('hidden')) { if (Date.now() - inicio > 4000) return { ok: false, motivo: 'a ficha não abriu no jogo' }; await esperar(100); }
    await esperar(300);
    const b = document.getElementById(botao);
    if (!b) return { ok: false, motivo: 'o jogo não mostrou esse botão nesta ficha' };
    b.click();
    return { ok: true };
  };

  /** Espera a janela da ficha do jogo abrir com o pokémon pedido, copia e fecha. */
  async function copiarFichaDoJogo(janela, nick, eDela = null) {
    const titulo = () => (document.getElementById('ficha-titulo')?.textContent ?? '').toLowerCase();
    const certa = eDela ?? ((t) => t.includes(nick.toLowerCase()));
    const inicio = Date.now();
    while (janela.classList.contains('hidden') || !certa(titulo())) {
      if (Date.now() - inicio > 3000) {
        if (!janela.classList.contains('hidden')) document.getElementById('ficha-fechar')?.click();
        return null;
      }
      await esperar(100);
    }
    await esperar(300); // o jogo termina de montar (pedestal, radar)
    const copia = janela.cloneNode(true);
    copia.classList.remove('hidden');
    // Canvas não leva o desenho no clone: vira imagem.
    const origem = janela.querySelectorAll('canvas'), destino = copia.querySelectorAll('canvas');
    origem.forEach((cv, i) => {
      try {
        if (!cv.width || !cv.height) return;
        const img = document.createElement('img');
        img.src = cv.toDataURL();
        img.className = cv.className;
        img.style.cssText = cv.style.cssText;
        img.width = cv.clientWidth || cv.width; img.height = cv.clientHeight || cv.height;
        destino[i].replaceWith(img);
      } catch { /* canvas sujo: fica vazio */ }
    });
    // O pedestal ganha o sprite andando do deck (a página escondida não anima).
    // A nota conta de 0 até a dela num requestAnimationFrame, que a página escondida não roda: o
    // valor de verdade está no próprio elemento (data-nota).
    for (const n of copia.querySelectorAll('.fi-nota-num[data-nota]')) {
      const v = Number(n.dataset.nota);
      if (Number.isFinite(v)) n.textContent = v.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    }
    const arte = copia.querySelector('#fi-palco .hf-arte');
    if (arte) { arte.replaceChildren(); arte.setAttribute('data-deck-spr', ''); }
    const html = copia.outerHTML;
    document.getElementById('ficha-fechar')?.click();
    return {
      html,
      estilos: [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href),
      fontes: await fontesDoJogo(),
      htmlStyle: (document.documentElement.getAttribute('style') ?? '').replace(/(^|;)\s*zoom\s*:[^;]*/g, ''),
      bodyClass: document.body.className,
    };
  }

  /**
   * As fontes do jogo como @font-face com os arquivos embutidos: o Painel mora em outro endereço
   * e o site não libera as fontes para fora (sem CORS); daqui, do próprio site, elas baixam.
   */
  let fontesCache = null;
  async function fontesDoJogo() {
    if (fontesCache !== null) return fontesCache;
    const regras = [];
    for (const folha of document.styleSheets) {
      let lista;
      try { lista = folha.cssRules; } catch { continue; }
      for (const r of lista ?? []) if (r instanceof CSSFontFaceRule) regras.push(r);
    }
    const partes = await Promise.all(regras.map(async (r) => {
      const m = /url\(["']?([^"')]+)["']?\)/.exec(r.style.getPropertyValue('src'));
      if (!m) return '';
      try {
        const url = new URL(m[1], r.parentStyleSheet?.href ?? location.href).href;
        const blob = await (await fetch(url)).blob();
        const dado = await new Promise((ok, erro) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = erro; f.readAsDataURL(blob); });
        return r.cssText.replace(m[0], `url("${dado}")`);
      } catch { return ''; }
    }));
    fontesCache = partes.filter(Boolean).join('\n');
    return fontesCache;
  }

  /**
   * Confere se o que o deck usa ainda existe no jogo (o jogo atualiza quase todo dia). `criticas`:
   * o que a reposição precisa (estado, bolas do Market, poções e revives, a mensagem de compra) — com
   * uma delas falhando, o deck pausa a reposição automática desta conta. `avisos`: o resto (Painel,
   * ficha, layout otimizado), que só deixa de aparecer certo. Só lê; não manda nada ao jogo.
   */
  deck.verificarJogo = async () => {
    const criticas = [], avisos = [];
    const confere = (lista, ok, oQue) => { if (!ok) lista.push(oQue); };
    if (!eu) return { ok: false, pronto: false, criticas: ['o jogo ainda não carregou'], avisos };
    confere(criticas, !!mesclar, 'remontagem do estado (/shared/estado-delta.mjs)');
    confere(criticas, typeof eu.gold === 'number', 'ouro (eu.gold)');
    confere(criticas, eu.items && typeof eu.items === 'object', 'itens da bolsa (eu.items)');
    confere(criticas, eu.balls && typeof eu.balls === 'object', 'bolas da bolsa (eu.balls)');
    const au = eu.automation ?? {};
    confere(criticas, ['ballIds', 'potionIds', 'reviveIds'].every((k) => Array.isArray(au[k])) && typeof au.hpLimiar === 'number',
      'automações do jogo (ballIds, potionIds, reviveIds, hpLimiar)');
    const bolas = welcome?.catalogoBolas ?? [];
    confere(criticas, bolas.some((b) => b.compravel && b.priceGold > 0 && b.catchRate > 0), 'bolas do Market (catalogoBolas)');
    let itens = null;
    try { itens = await catalogoItens(); } catch { /* fica null */ }
    const lista = [...(itens?.values() ?? [])];
    confere(criticas, lista.some((i) => i.category === 'heal' && i.healAmount > 0 && i.npcPrice > 0), 'poções do Market (/assets/items.json)');
    confere(criticas, lista.some((i) => i.category === 'revive' && i.revivePct > 0 && i.npcPrice > 0), 'revives do Market (/assets/items.json)');
    const fonte = [...document.scripts].map((x) => x.src).find((x) => /\/app\.js/.test(x)) ?? '';
    const versao = /[?&]v=([\w.]+)/.exec(fonte)?.[1] ?? null;
    // Os módulos públicos e a página: só o que o Painel usa.
    confere(avisos, !!sessaoMod?.sanearSessao && !!sessaoMod?.porHora && !!sessaoMod?.custosDaSessao, 'Sessão do jogo (/sessao-hunt.mjs)');
    confere(avisos, !!spritesMod?.carregarOutfit && !!spritesMod?.quadrosDe, 'sprites (/sprites.mjs)');
    notaMod ??= await import(`${location.origin}/shared/nota-pokemon.mjs`).catch(() => null);
    confere(avisos, !!notaMod?.notaDePokemon && !!notaMod?.faixaDaNota && !!notaMod?.percentilQualidade, 'nota (/shared/nota-pokemon.mjs)');
    confere(avisos, !!window.__pokeidleHunt?.engine?.analisar, 'extensão /hunt (Melhor hunt/farm)');
    for (const [sel, oQue] of [['#p-auto', 'painel das Automações'], ['#p-chat', 'chat'], ['#app > .col.esq', 'coluna da esquerda'],
      ['#app > .col.centro', 'coluna do centro'], ['#ficha', 'janela da ficha'], ['#ficha-fechar', 'botão de fechar a ficha'],
      ['#cena-sessao', 'aba Sessão'], ['#cena-capturas', 'aba Capturas']]) {
      confere(avisos, !!document.querySelector(sel), `${oQue} (${sel})`);
    }
    return { ok: !criticas.length, pronto: true, versao, criticas, avisos };
  };

  /** Chamada do deck: roda a função e devolve o resultado por mensagem (o deck espera a resposta). */
  deck.chamar = async (id, nome, args) => {
    let resultado;
    try { resultado = await deck[nome](args ?? {}); }
    catch (err) { resultado = { ok: false, motivo: String(err?.message ?? err) }; }
    host?.postMessage({ t: 'deck.resposta', id, resultado });
  };

  // ---- envio periódico para o Painel (só com o Painel aberto) ---------------------------
  let painelTimer = 0;
  /**
   * As partes pesadas do resumo que quase nunca mudam (o histórico de capturas, os avisos, os chips...): vão só
   * quando mudam, e o Painel guarda a última (a lista `mesmos` diz quais faltam). A cada minuto vai tudo, para
   * um Painel recarregado se refazer sozinho. Antes iam completas a cada segundo nas 4 contas — cópia e lixo
   * de memória na conta, no deck e no Painel.
   */
  const PESADOS = ['capturas', 'anuncios', 'chips', 'estoque', 'menu', 'moedas', 'bonusXp', 'auto', 'sugestao'];
  let enviadoPesado = {}, enviosDesdeCheio = 0;
  function enviarPainel() {
    if (!host) return;
    if (eu && Date.now() - sugestaoEm > 60000) { sugestaoEm = Date.now(); atualizarSugestao(); }
    if (eu && !itensCache) catalogoItens().catch(() => {});
    const dados = { ...resumo(), sugestao, desafio: desafioAberto(), lotacao: lotacao() };
    if (dados.pronto) {
      const cheio = ++enviosDesdeCheio >= 60;
      if (cheio) enviosDesdeCheio = 0;
      const mesmos = [];
      for (const k of PESADOS) {
        const j = JSON.stringify(dados[k] ?? null);
        if (!cheio && enviadoPesado[k] === j) { delete dados[k]; mesmos.push(k); } else enviadoPesado[k] = j;
      }
      if (mesmos.length) dados.mesmos = mesmos;
    }
    host.postMessage({ t: 'deck.painel', dados });
  }
  deck.painel = (ligado) => {
    clearInterval(painelTimer);
    painelTimer = 0;
    enviadoPesado = {}; // ligar de novo (ou o Painel recarregado) recebe tudo
    if (ligado) { enviarPainel(); painelTimer = setInterval(enviarPainel, 1000); }
  };
})();
