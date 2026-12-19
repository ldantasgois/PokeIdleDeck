// "Vale a pena?" — os pokémon à venda no Mercado contra o pokémon em campo da conta.
//
// Embutido no DeckScript.js (no lugar do marcador VALE_APENA, ver DeckScript.cs) e testado no Node por
// tools/vale/testar.mjs. Não conhece o WebSocket nem a página: tudo o que precisa chega em `dep`.
//
// A ideia é a da aba "Vale a pena?" do PokéIdle Hub (pokeidle-gg.pages.dev, do autor do /hunt), feita
// aqui com o Mercado inteiro dentro do limite de preço e o motor do /hunt na conta de verdade:
//
// · o seu pokémon fica CONGELADO no nível de hoje;
// · cada anúncio sobe do nível dele até o seu, sempre na melhor hunt SEGURA que ele mata, e EVOLUI no
//   caminho quando chega ao nível da evolução (a última evolução ganha os dois golpes de 600, que as
//   anteriores não têm) — de cada ramificação, a que rende mais no fim;
// · os stats são os do anúncio (que já trazem IV, qualidade, potência, shiny e refino); depois de
//   evoluir, a fórmula do jogo com a base nova e o mesmo nascimento;
// · o motor simula golpe a golpe contra os selvagens de cada hunt: é ele quem diz se a distribuição
//   dos stats serve (o ataque que os golpes usam, o Speed que encurta a recarga, o HP e as defesas
//   que seguram a hunt) — a nota do jogo não entra na conta, só é mostrada;
// · empate = onde o XP/h dele alcança o seu; retorno = o XP deixado de ganhar até lá ÷ o ganho por
//   hora depois do empate;
// · nota 0–10: 5 = igual ao seu; 10 = o melhor que o limite de preço compra; abaixo de 5 você regride;
//   quem demora a se pagar perde até 3 pontos (1 por semana além do primeiro dia), sem cair abaixo de 3.
//
// Só LÊ o Mercado (as mesmas consultas da tela de ofertas do jogo). Comprar é com o jogador.

function criarValeApena(dep) {
  const { P, jogo, ctx, xpTotal, nota: notaMod, mistico, evolucoes, ramificadas, mercado } = dep;
  // O jogo só leva a campo um pokémon até `folga` níveis acima do treinador (shared/pokemon-nivel-treinador.mjs);
  // acima disso, só reduzindo o nível — até o piso, o "Nível ao capturar" da espécie (shared/reduzir-nivel.mjs).
  const folgaNivel = Number(dep.folgaNivel ?? 5);
  const pisoReducao = dep.pisoReducao ?? (() => 1);
  const progresso = dep.progresso ?? (() => {});
  const esperar = dep.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const agora = dep.agora ?? (() => Date.now());

  const CFG = {
    paginasEspecies: 25,   // a grade de espécies do Mercado (todas, até este teto)
    especies: 20,          // as espécies mais fortes dentro do limite que têm os anúncios lidos um a um
    especiesExtras: 6,     // + espécies com AoE ou P5 à venda, fora das mais fortes
    simular: 48,           // anúncios simulados no seu nível (pelo palpite de força)
    simularExtras: 12,     // + anúncios com AoE ou P5 fora dos mais fortes
    trilhas: 16,           // dos que superam o seu, quantos ganham a subida completa
    // Entre uma consulta ao Mercado e a próxima: o ritmo da Rotom Sniper (a extensão oficial), para nunca pesar no
    // servidor — os Termos permitem automação no Mercado desde que ela não o sobrecarregue (seção 5).
    esperaMs: 1400,
    crescimento: 1.08,     // degraus da subida: cada um 8% acima do anterior
    ...(dep.cfg ?? {}),
  };
  const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
  const BASE = { hp: 'baseHp', atk: 'baseAtk', def: 'baseDef', spAtk: 'baseSpAtk', spDef: 'baseSpDef', speed: 'baseSpeed' };
  const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
  const especie = (id) => jogo.especies.get(Number(id)) ?? null;
  const tiposDe = (esp) => [esp.type1, esp.type2].filter(Boolean);

  // ---- evoluções ----------------------------------------------------------------------------
  // O catálogo do /hunt monta só o que mexe em combate; os elos entre gerações, as ramificações e os
  // níveis corrigidos entram aqui, numa cópia, na mesma ordem do cliente do jogo.
  const evoLista = [...jogo.especies.values()].map((c) => ({ ...c }));
  // A variante de Outland (Ancient Pupitar, Ancient Dragonair…) NÃO evolui: o catálogo traz o par da forma comum,
  // mas o servidor o zera no boot e recusa o `pokemon.evoluir` (o app.js do jogo faz o mesmo na ficha).
  const ehOutland = jogo.mod?.outland?.isOutlandPokeId ?? ((id) => id >= 2001 && id < 2059);
  for (const c of evoLista) if (ehOutland(c.pokeId)) { c.evolvesToId = 0; c.evolveLevel = 0; }
  evolucoes.aplicarEvolucoesEntreGeracoes(evoLista);
  ramificadas.alinharNivelPadraoRamificado(evoLista);
  evolucoes.corrigirNiveisDeEvolucao(evoLista);
  const evoDe = new Map(evoLista.map((c) => [c.pokeId, c]));

  /**
   * Os caminhos de evolução a partir de `id` cujos degraus cabem até o nível `ate`, incluindo ficar como
   * está: `[[{ pokeId, nivel }, …], …]`, o primeiro elemento é a espécie de agora (nível 0).
   */
  const caminhosCache = new Map();
  function caminhos(id, ate) {
    const chave = `${id}|${ate}`;
    if (caminhosCache.has(chave)) return caminhosCache.get(chave);
    const saida = [];
    const andar = (pid, trilha) => {
      saida.push(trilha);
      if (trilha.length > 4 || saida.length > 12) return;
      for (const d of ramificadas.destinosDeEvolucao(evoDe.get(pid), (x) => evoDe.get(x))) {
        if (!especie(d.pokeId) || d.temArte === false || trilha.some((t) => t.pokeId === d.pokeId)) continue;
        const nivel = Math.max(Number(d.nivel) || 0, trilha.at(-1).nivel);
        if (nivel > ate) continue;
        andar(d.pokeId, [...trilha, { pokeId: d.pokeId, nivel }]);
      }
    };
    andar(Number(id), [{ pokeId: Number(id), nivel: 0 }]);
    caminhosCache.set(chave, saida);
    return saida;
  }
  /** A espécie do caminho no nível `n`: a última evolução cujo nível já chegou. */
  const estagio = (caminho, n) => especie(caminho.filter((e) => e.nivel <= n).at(-1).pokeId);

  // ---- stats ---------------------------------------------------------------------------------
  /** A fórmula da Pokepédia com as tabelas do jogo (nota-pokemon.mjs), para um nascimento numa espécie. */
  function statsFormula(esp, f, nivel) {
    const n = notaMod;
    if (!n?.multDeNascenca || !n.EXPO_QUALIDADE || !esp) return null;
    const lendario = !!mistico?.ehLendarioOuMitico?.(esp.pokeId);
    const mult = n.multDeNascenca(limitar(Number(f.potencia) || 1, n.POTENCIA_MIN, n.POTENCIA_MAX), !!f.shiny, lendario);
    const q = limitar(Number(f.quality ?? f.qualidade) || 1, n.QUALIDADE_MIN, n.QUALIDADE_MAX);
    const ivs = f.ivs ?? {};
    return Object.fromEntries(STATS.map((k) => [k, Math.max(1, Math.round(
      ((esp[BASE[k]] ?? 0) + (Number(f.refino?.[k]) || 0) + 2 * limitar(Number(ivs[k]) || 16, 1, 32)) * nivel / 100
      * Math.pow(q, n.EXPO_QUALIDADE[k]) * mult))]));
  }

  /**
   * Um anúncio pronto para simular: a ficha, a espécie, os stats dele (proporcionais ao nível — a
   * fórmula do jogo é linear no nível) e a calibração (stats do anúncio ÷ fórmula, que guarda o que a
   * fórmula não vê, como o refino) para aplicar nas evoluções.
   */
  function prepararAnuncio(a) {
    const f = a.ficha ?? {};
    const esp = especie(f.speciesId);
    if (!esp) return null;
    const nivel = Math.max(1, Number(f.level) || 1);
    const temStats = f.stats && STATS.every((k) => Number(f.stats[k]) > 0);
    const ref = statsFormula(esp, f, nivel);
    if (!temStats && (!ref || !f.ivs)) return null;
    const calib = temStats && ref ? Object.fromEntries(STATS.map((k) => [k, limitar(Number(f.stats[k]) / Math.max(1, ref[k]), 0.6, 1.6)])) : null;
    return {
      // `nivel`: o nível em que ele vai jogar (pode cair, ver o teto do treinador); `nivelStats`: o dos stats do anúncio.
      a, f, esp, nivel, nivelStats: nivel, nivelAnuncio: nivel, chave: String(a.id), calib,
      stats: temStats ? Object.fromEntries(STATS.map((k) => [k, Number(f.stats[k])])) : null,
      aoe: f.tmAoe === true || f.tmAoe === 1 || f.tmAoe === 'true',
      preco: Number(a.preco) || 0, moeda: a.moeda === 'orb' ? 'orb' : 'gold',
    };
  }

  /**
   * A marca "Desmoralizado" (pokémon que passou pelo Leilão dos Banidos) tira 10% do dano para sempre. O dano é
   * proporcional ao ataque, então entra como 10% a menos nos dois ataques, só na conta (os stats mostrados são os
   * do anúncio). A marca não segue para o motor, para não contar duas vezes se ele também a conhecer.
   */
  const DANO_DESMORALIZADO = 0.9;
  const desmoralizado = (c) => c.f?.desmoralizado === true;
  const statsDeLuta = (c, stats) => stats && desmoralizado(c)
    ? { ...stats, atk: stats.atk * DANO_DESMORALIZADO, spAtk: stats.spAtk * DANO_DESMORALIZADO } : stats;

  /** Os stats do anúncio `c` como a espécie `esp` no nível `nivel`. */
  function statsDe(c, esp, nivel) {
    if (esp.pokeId === c.esp.pokeId && c.stats) return Object.fromEntries(STATS.map((k) => [k, Math.max(1, Math.round(c.stats[k] * nivel / c.nivelStats))]));
    const base = statsFormula(esp, c.f, nivel);
    if (!base) return null;
    return c.calib ? Object.fromEntries(STATS.map((k) => [k, Math.max(1, Math.round(base[k] * c.calib[k]))])) : base;
  }

  /** Um palpite barato da força (o melhor golpe por segundo × o ataque que ele usa), para escolher quem vai ao motor. */
  function forca(esp, stats, nivel) {
    if (!stats) return 0;
    const tipos = tiposDe(esp);
    let melhor = 0;
    for (const g of esp.attacks ?? []) {
      if ((g.learnLevel ?? 1) > nivel) continue;
      const ataque = g.category === 'SPECIAL' ? stats.spAtk : stats.atk;
      melhor = Math.max(melhor, (g.power ?? 0) / Math.max(g.cooldownMs ?? 900, 900) * (tipos.includes(g.type) ? 1.5 : 1) * ataque);
    }
    // O Speed encurta a recarga e o HP segura a hunt: entram de leve, para desempatar.
    return melhor * Math.pow(stats.speed / Math.max(1, stats.atk + stats.spAtk) + 0.5, 0.15) * Math.pow(Math.max(1, stats.hp), 0.1);
  }

  /** O golpe mais forte que a espécie usa no nível (o que manda na distribuição útil dos stats). */
  function golpePrincipal(esp, nivel) {
    const tipos = tiposDe(esp);
    let melhor = null, valor = -1;
    for (const g of esp.attacks ?? []) {
      if ((g.learnLevel ?? 1) > nivel || !(g.power > 0)) continue;
      const v = g.power / Math.max(g.cooldownMs ?? 900, 900) * (tipos.includes(g.type) ? 1.5 : 1)
        * (g.category === 'SPECIAL' ? esp.baseSpAtk ?? 1 : esp.baseAtk ?? 1);
      if (v > valor) { valor = v; melhor = g; }
    }
    return melhor;
  }
  const golpes600 = (esp, nivel) => (esp.attacks ?? []).filter((g) => g.power >= 600 && (g.learnLevel ?? 1) <= nivel).length;

  // ---- o motor -------------------------------------------------------------------------------
  const melhorSegura = (linhas) => linhas.find((l) => !l.inviavel && l.xpPokemonH > 0 && !l.umHit && !((l.mortesH ?? 0) >= 0.5)) ?? null;
  const resumoHunt = (l) => l && { slug: l.slug, nome: l.nome, regiao: l.regiao, nivel: l.nivel };
  let ctxL = ctx, simulacoes = 0, msMotor = 0;
  const cache = new Map();
  /**
   * O melhor XP/h seguro do anúncio `c` como a espécie `esp` no nível `nivel`.
   *
   * Sem `tetos`, roda o motor em todas as hunts liberadas. Com `tetos` (`[{ h, teto }]`, do maior para o
   * menor), poda: na subida, cada degrau é mais fraco que o de cima, então o XP/h que uma hunt deu lá em
   * cima é um teto para ela aqui. As hunts vão ao motor em lotes, da de maior teto para a de menor, e a
   * busca para quando o teto da próxima já não passa da melhor achada. Hunt inviável em cima sai de vez.
   * Devolve também os tetos deste degrau, para o degrau de baixo.
   */
  const LOTE = 6;
  function simular(c, esp, nivel, tetos = null) {
    const k = `${c.chave}|${esp.pokeId}|${nivel}`;
    if (cache.has(k)) return cache.get(k);
    let r = { xpH: 0, hunt: null, tetos: [] };
    const stats = statsDeLuta(c, statsDe(c, esp, nivel));
    if (stats) {
      const t0 = agora();
      try {
        const pk = { ...c.f, id: c.f.id ?? -1, speciesId: esp.pokeId, nome: esp.name, level: nivel, stats, tipos: tiposDe(esp), desmoralizado: undefined };
        const porSlug = new Map(ctxL.hunts.map((h) => [h.slug, h]));
        let melhor = null;
        const novos = [];
        const anotar = (linhas) => {
          for (const l of linhas) {
            if (l.inviavel || !(l.xpPokemonH > 0)) continue;
            novos.push({ h: porSlug.get(l.slug), teto: l.xpPokemonH });
            if (melhorSegura([l]) && (!melhor || l.xpPokemonH > melhor.xpPokemonH)) melhor = l;
          }
        };
        if (!tetos) anotar(P.engine.analisar(pk, ctxL).linhas);
        else {
          for (let i = 0; i < tetos.length;) {
            if (melhor && tetos[i].teto <= melhor.xpPokemonH) { novos.push(...tetos.slice(i)); break; }
            const lote = tetos.slice(i, i + LOTE);
            i += LOTE;
            anotar(P.engine.analisar(pk, { ...ctxL, hunts: lote.map((t) => t.h) }).linhas);
          }
        }
        novos.sort((a, b) => b.teto - a.teto);
        r = { xpH: melhor?.xpPokemonH ?? 0, hunt: resumoHunt(melhor), tetos: novos.filter((t) => t.h) };
      } catch { /* espécie que o motor não conhece: fica com zero */ }
      simulacoes++;
      msMotor += agora() - t0;
    }
    cache.set(k, r);
    return r;
  }

  /** Os níveis da subida: de `de` a `ate`, um degrau a cada `crescimento`, com as pontas e os níveis de evolução do caminho. */
  function degraus(de, ate, caminho, crescimento = CFG.crescimento) {
    const s = new Set([de, ate]);
    for (let n = de; n < ate; n = Math.max(n + 1, Math.round(n * crescimento))) s.add(n);
    for (const e of caminho) if (e.nivel > de && e.nivel < ate) { s.add(e.nivel); s.add(Math.max(de, e.nivel - 1)); }
    return [...s].sort((x, y) => x - y);
  }

  /** A subida contra o seu pokémon congelado em `xpAtual`: empate, XP deixado de ganhar e retorno. */
  function compararSubida(pontos, xpAtual) {
    let horas = 0;
    pontos[0].horasAte = 0;
    for (let i = 1; i < pontos.length; i++) {
      const a = pontos[i - 1], b = pontos[i];
      const media = (a.xpH + b.xpH) / 2;
      b.horasTrecho = media > 0 ? (xpTotal(b.nivel) - xpTotal(a.nivel)) / media : Infinity;
      horas += b.horasTrecho;
      b.horasAte = horas;
    }
    let empate = null, perdido = 0;
    if (pontos[0].xpH >= xpAtual) empate = { nivel: pontos[0].nivel, horas: 0 };
    for (let i = 1; i < pontos.length && !empate; i++) {
      const a = pontos[i - 1], b = pontos[i];
      if (b.xpH >= xpAtual) {
        const f = b.xpH > a.xpH ? (xpAtual - a.xpH) / (b.xpH - a.xpH) : 1;
        perdido += (xpAtual - (a.xpH + xpAtual) / 2) * f * b.horasTrecho;
        empate = { nivel: Math.round(a.nivel + f * (b.nivel - a.nivel)), horas: a.horasAte + f * b.horasTrecho };
      } else perdido += (xpAtual - (a.xpH + b.xpH) / 2) * b.horasTrecho;
    }
    const fim = pontos.at(-1);
    const ganhoH = fim.xpH - xpAtual;
    // Se paga = da compra até o XP ACUMULADO dele passar o que o seu teria feito: o empate do XP/h e,
    // depois dele, o tempo de recuperar o XP deixado de ganhar até lá (com o ganho por hora do fim).
    const horasRetorno = !empate ? Infinity : empate.horas + (perdido > 0 ? (ganhoH > 0 ? perdido / ganhoH : Infinity) : 0);
    return { empate, horasRetorno, horasAteSeuNivel: fim.horasAte };
  }

  /** A nota 0–10 (a mesma escala do Hub). */
  function notaVale(potencial, teto, horasRetorno) {
    if (!(potencial > 1)) return Math.round(Math.max(0, 5 * (potencial - 0.5) / 0.5) * 10) / 10;
    const t = Math.max(teto, potencial, 1.05);
    let n = 5 + 5 * Math.min(1, (potencial - 1) / (t - 1));
    const dias = horasRetorno / 24;
    n = Math.max(3, n - (Number.isFinite(dias) ? Math.min(3, Math.max(0, (dias - 1) / 7)) : 3));
    return Math.round(n * 10) / 10;
  }
  const veredito = (n) => n < 2.5 ? 'Não vale: você regride' : n < 4.5 ? 'Não vale a compra' : n < 5.5 ? 'Muda pouco'
    : n < 7.5 ? 'Vale a compra!' : n < 9.5 ? 'Vale muito!' : 'Vale muito! Troque agora';

  // ---- a análise -----------------------------------------------------------------------------
  /**
   * `meu`: o pokémon em campo (do estado do jogo). `limite`: { orb, gold } — o máximo por anúncio em
   * gemas e em ouro; `null` = sem limite, `0` = não usar essa moeda.
   */
  class MercadoCalado extends Error {}
  async function analisar(op) {
    try { return await analisarTudo(op); }
    catch (err) {
      if (err instanceof MercadoCalado) return { ok: false, motivo: 'o Mercado não respondeu a várias consultas seguidas (tente de novo em instantes)' };
      throw err;
    }
  }

  async function analisarTudo({ meu, limite = {} }) {
    const inicio = agora();
    const teto = { orb: limite.orb == null ? Infinity : Number(limite.orb), gold: limite.gold == null ? Infinity : Number(limite.gold) };
    const cabe = (preco, moeda) => preco > 0 && preco <= teto[moeda === 'orb' ? 'orb' : 'gold'];
    if (!(teto.orb > 0) && !(teto.gold > 0)) return { ok: false, motivo: 'os dois limites estão em zero' };

    // 1. O seu, no nível de hoje — e as hunts liberadas desta conta, que valem para todo candidato.
    const nivel = Number(meu.level) || 1;
    // O teto de nível de quem vai a campo nesta conta: o treinador + a folga do jogo.
    const nivelTreinador = Number(ctx.eu?.level) || 0;
    const tetoNivel = nivelTreinador > 0 ? nivelTreinador + folgaNivel : Infinity;
    const r0 = P.engine.analisar(meu, ctx, { soLiberadas: false });
    const liberadas = new Set(r0.linhas.filter((l) => l.liberada).map((l) => l.slug));
    ctxL = { ...ctx, hunts: (ctx.hunts ?? []).filter((h) => liberadas.has(h.slug)) };
    const atual = melhorSegura(r0.linhas.filter((l) => l.liberada));
    const xpAtual = atual?.xpPokemonH ?? 0;
    if (!(xpAtual > 0)) return { ok: false, motivo: 'o /hunt não achou hunt segura para o seu pokémon agora' };

    // 2. A grade de espécies do Mercado (uma linha por espécie: quantos anúncios, a partir de quanto).
    let consultas = 0, seguidasSemResposta = 0;
    const consultar = async (fn) => {
      if (consultas++) await esperar(CFG.esperaMs);
      const m = await fn().catch(() => null);
      seguidasSemResposta = m ? 0 : seguidasSemResposta + 1;
      // O Mercado calado (fora do ar, ou mudou o protocolo de uma das consultas): para logo, sem ficar
      // minutos esperando cada uma.
      if (seguidasSemResposta >= 4) throw new MercadoCalado();
      return m;
    };
    const resumo = new Map();
    for (let p = 0; p < CFG.paginasEspecies; p++) {
      const m = await consultar(() => mercado.especies(p));
      progresso('especies', p + 1, CFG.paginasEspecies);
      const linhas = Array.isArray(m?.linhas) ? m.linhas : [];
      for (const e of linhas) if (e?.speciesId) resumo.set(Number(e.speciesId), e);
      if (!linhas.length || (Number(m?.total) > 0 && resumo.size >= Number(m.total))) break;
    }

    // 3. As espécies que cabem no limite, pela força do que elas viram até o seu nível (evoluindo).
    const nascimentoForte = (e) => ({ ivs: Object.fromEntries(STATS.map((k) => [k, 26])), quality: 1.4, potencia: e.temP5 ? 5 : 2, shiny: !!e.shinys });
    const especiesOk = [];
    for (const [id, e] of resumo) {
      const esp = especie(id);
      if (!esp) continue;
      const moedas = ['orb', 'gold'].filter((m) => cabe(Number(m === 'orb' ? e.minOrb : e.minGold), m));
      if (!moedas.length) continue;
      let f = 0;
      for (const cam of caminhos(id, nivel)) {
        const fim = estagio(cam, nivel);
        f = Math.max(f, forca(fim, statsFormula(fim, nascimentoForte(e), nivel), nivel));
      }
      especiesOk.push({ id, e, esp, moedas, forca: f });
    }
    especiesOk.sort((x, y) => y.forca - x.forca);
    const escolhidas = [...especiesOk.slice(0, CFG.especies),
      ...especiesOk.slice(CFG.especies).filter((s) => s.e.temTmAoe || s.e.temP5).slice(0, CFG.especiesExtras)];

    // 4. Os anúncios: das espécies escolhidas (os mais baratos, os de melhor nascimento e os de maior
    //    nível, em cada moeda que cabe) e as varreduras gerais (maior nível, P5, qualidade, AoE).
    const anuncios = new Map();
    const juntar = (m) => {
      for (const a of Array.isArray(m?.linhas) ? m.linhas : []) {
        if (!a?.ficha?.speciesId || a.id == null || a.comprador || (a.estado && a.estado !== 'aberto')) continue;
        if (cabe(Number(a.preco), a.moeda)) anuncios.set(a.id, a);
      }
    };
    const pedidos = [];
    for (const s of escolhidas) for (const moeda of s.moedas) {
      // Os mais baratos SEM o filtro de nível: um anúncio acima do teto do treinador pode sair mais barato que um
      // equivalente dentro dele — aí vale comprar e reduzir o nível (a ficha do jogo tem "Reduzir o nível", sem custo).
      pedidos.push({ especieId: s.id, moeda, criterios: [], ordem: 'baratos', semTeto: true });
      pedidos.push({ especieId: s.id, moeda, criterios: ['potencia', 'qualidade', 'iv'], ordem: 'baratos' });
      if ((Number(s.e.anuncios) || 0) > 30) pedidos.push({ especieId: s.id, moeda, criterios: ['nivel'], ordem: 'baratos' });
    }
    for (const moeda of ['orb', 'gold'].filter((m) => teto[m] > 0)) {
      pedidos.push({ moeda, criterios: ['nivel'], ordem: 'baratos' });
      pedidos.push({ moeda, criterios: ['qualidade', 'potencia'], ordem: 'baratos' });
      pedidos.push({ moeda, criterios: ['nivel'], ordem: 'baratos', soP5: true });
      pedidos.push({ moeda, criterios: ['nivel'], ordem: 'baratos', soTmAoe: true });
    }
    // Só anúncios que esta conta consegue levar a campo (nível até o treinador + folga): pagar por nível acima
    // disso é pagar por nível que vai ser jogado fora na redução. É o filtro de nível da própria tela do Mercado.
    // (Menos a consulta dos mais baratos de cada espécie, que traz também os de cima para comparar o preço.)
    if (Number.isFinite(tetoNivel)) for (const p of pedidos) if (!p.semTeto) p.nivelMax = tetoNivel;
    for (const p of pedidos) delete p.semTeto;
    for (let i = 0; i < pedidos.length; i++) {
      juntar(await consultar(() => mercado.listar(pedidos[i])));
      progresso('anuncios', i + 1, pedidos.length);
    }
    if (!anuncios.size) {
      return { ok: false, motivo: resumo.size ? 'nenhum anúncio dentro do limite de preço' : 'o Mercado não respondeu (tente de novo em instantes)' };
    }

    // 5. O palpite de força de cada anúncio no seu nível (na melhor evolução que ele alcança).
    const cands = [];
    for (const a of anuncios.values()) {
      const c = prepararAnuncio(a);
      if (!c) continue;
      // Acima do teto do treinador (se o servidor não filtrou): joga no teto, depois de reduzir — se o piso deixar.
      if (c.nivel > tetoNivel && !c.f.starter) {
        if (pisoReducao(c.esp) > tetoNivel) continue;
        c.nivel = tetoNivel;
        c.reduzido = true;
      }
      c.nv = Math.max(nivel, c.nivel);
      c.caminhos = caminhos(c.esp.pokeId, c.nv);
      c.forca = Math.max(...c.caminhos.map((cam) => { const e = estagio(cam, c.nv); return forca(e, statsDeLuta(c, statsDe(c, e, c.nv)), c.nv); }));
      cands.push(c);
    }
    cands.sort((x, y) => y.forca - x.forca);
    const extras = (c) => c.aoe || Number(c.f.potencia) >= 5;
    const escolhidos = [...cands.slice(0, CFG.simular), ...cands.slice(CFG.simular).filter(extras).slice(0, CFG.simularExtras)];

    // 6. Cada escolhido no seu nível (ou no dele, se já estiver acima), no melhor caminho de evolução.
    for (let i = 0; i < escolhidos.length; i++) {
      const c = escolhidos[i];
      let melhor = null;
      for (const cam of c.caminhos) {
        const r = simular(c, estagio(cam, c.nv), c.nv);
        if (!melhor || r.xpH > melhor.xpH || (r.xpH === melhor.xpH && cam.length < melhor.cam.length)) melhor = { ...r, cam };
      }
      Object.assign(c, { xpH: melhor.xpH, hunt: melhor.hunt, caminho: melhor.cam });
      progresso('nivel', i + 1, escolhidos.length);
      await esperar(0);
    }
    const tetoPot = Math.max(1, ...escolhidos.map((c) => c.xpH / xpAtual));

    // 7. A subida de TODOS os que superam o seu: degraus finos para os melhores (pelo XP/h no fim e pelo
    //    rendimento por moeda), mais largos para o resto. Desce do nível de chegada até o do anúncio, e
    //    cada degrau só testa as hunts que o degrau de cima ainda matava.
    const superam = escolhidos.filter((c) => c.xpH > xpAtual * 1.01);
    const porPreco = (c) => (c.xpH / xpAtual - 1) / (c.preco / (c.moeda === 'orb' ? 1000 : 1e6));
    const finos = new Set([
      ...[...superam].sort((x, y) => y.xpH - x.xpH).slice(0, Math.ceil(CFG.trilhas * 0.6)),
      ...[...superam].sort((x, y) => porPreco(y) - porPreco(x)).slice(0, Math.ceil(CFG.trilhas * 0.6)),
    ]);
    const comSubida = superam;
    const niveisDe = (c) => degraus(c.nivel, c.nv, c.caminho, finos.has(c) ? CFG.crescimento : 1.2);
    const passos = comSubida.reduce((s, c) => s + niveisDe(c).length, 0);
    let feitos = 0;
    for (const c of comSubida) {
      const niveis = niveisDe(c);
      const xp = new Map([[c.nv, c.xpH]]);
      let tetos = simular(c, estagio(c.caminho, c.nv), c.nv).tetos;
      for (const n of [...niveis].reverse()) {
        if (n !== c.nv) {
          const r = simular(c, estagio(c.caminho, n), n, tetos);
          xp.set(n, r.xpH);
          tetos = r.tetos;
        }
        progresso('subida', ++feitos, passos);
        if (feitos % 4 === 0) await esperar(0);
      }
      Object.assign(c, compararSubida(niveis.map((n) => ({ nivel: n, xpH: xp.get(n) ?? 0 })), xpAtual), { subida: true });
    }

    // 8. As linhas para o Painel.
    const meuEsp = especie(meu.speciesId);
    const linha = (c) => {
      const f = c.f, potencial = c.xpH / xpAtual;
      const fim = estagio(c.caminho, c.nv);
      let notaJogo = Number.isFinite(Number(f.nota)) ? Number(f.nota) : null;
      try { notaJogo ??= notaMod?.notaDePokemon?.(f, c.esp) ?? null; } catch { /* sem nota */ }
      const ivs = f.ivs && typeof f.ivs === 'object' ? f.ivs : null;
      const ivTotal = ivs ? STATS.reduce((s, k) => s + (Number(ivs[k]) || 0), 0) : (Number(f.iv ?? f.ivTotal) || null);
      // A distribuição útil: o IV do ataque que o golpe principal usa, do Speed (a recarga) e do HP.
      const g = golpePrincipal(fim, c.nv);
      const atk = g?.category === 'SPECIAL' ? 'spAtk' : 'atk';
      const ivUtil = ivs ? { ataque: atk, valor: (Number(ivs[atk]) || 0) + (Number(ivs.speed) || 0) + (Number(ivs.hp) || 0), max: 96,
        desperdicio: Number(ivs[atk === 'atk' ? 'spAtk' : 'atk']) || 0 } : null;
      const q = Number(f.quality ?? f.qualidade) || null;
      const evolucoesNoCaminho = c.caminho.slice(1).map((e) => ({ nome: especie(e.pokeId)?.name ?? '?', nivel: e.nivel,
        pedra: (() => { try { return ramificadas.tipoDaPedraDeEvolucao?.(evoDe.get(c.caminho[c.caminho.indexOf(e) - 1].pokeId), evoDe.get(e.pokeId)) ?? null; } catch { return null; } })() }));
      const vale = notaVale(potencial, tetoPot, c.subida ? c.horasRetorno : 0);
      return {
        id: c.a.id, pokemonId: f.id ?? c.a.pokemonId ?? null, nome: f.nome ?? c.esp.name, especie: c.esp.name, especieId: c.esp.pokeId,
        tipos: tiposDe(c.esp), nivel: c.nivel, nivelAnuncio: c.nivelAnuncio, reduzido: !!c.reduzido, shiny: !!f.shiny, potencia: Number(f.potencia) || 1,
        // A ficha do anúncio como ele veio (o servidor não manda a ficha de pokémon anunciado pelo chat).
        ficha: { nome: f.nome ?? c.esp.name, level: c.nivelAnuncio, dono: String(c.a.vendedor ?? ''), tipos: tiposDe(c.esp), shiny: !!f.shiny,
          potencia: Number(f.potencia) || 1, qualidade: q, ivTotal, nota: notaJogo, stats: c.stats, ivs,
          look: (f.shiny && f.lookShiny) ? f.lookShiny : (f.looktype ?? c.esp.looktype ?? null) },
        multPotencia: notaMod?.multPotencia?.(Number(f.potencia) || 1) ?? null,
        iv: ivTotal, ivs, ivUtil, qualidade: q, qualidadePct: q && notaMod?.percentilQualidade ? Math.round(notaMod.percentilQualidade(q) * 1000) / 10 : null,
        notaJogo, aoe: c.aoe, tm: f.tmElemental ?? null, desmoralizado: desmoralizado(c),
        golpe: g ? { nome: g.name, tipo: g.type, categoria: g.category } : null,
        golpes600: { agora: golpes600(c.esp, c.nivel), fim: golpes600(fim, c.nv) },
        evolucoes: evolucoesNoCaminho, final: fim.name,
        preco: c.preco, moeda: c.moeda, vendedor: String(c.a.vendedor ?? c.a.vendedorNome ?? ''),
        xpH: c.xpH, potencial, nivelComparado: c.nv, hunt: c.hunt,
        subida: !!c.subida, empate: c.empate ?? null,
        horasRetorno: Number.isFinite(c.horasRetorno) ? c.horasRetorno : null,
        horasAteSeuNivel: Number.isFinite(c.horasAteSeuNivel) ? c.horasAteSeuNivel : null,
        nota: vale, veredito: veredito(vale),
      };
    };
    const candidatos = escolhidos.map(linha).sort((x, y) => y.nota - x.nota || x.preco - y.preco);
    // Caro para o que entrega: rende por moeda menos da metade da mediana dos que valem, na mesma moeda.
    for (const moeda of ['orb', 'gold']) {
      const valem = candidatos.filter((x) => x.moeda === moeda && x.potencial > 1.01);
      const rendas = valem.map((x) => (x.potencial - 1) / x.preco).sort((a, b) => a - b);
      const mediana = rendas[Math.floor(rendas.length / 2)] ?? 0;
      for (const x of valem) x.caro = rendas.length >= 4 && (x.potencial - 1) / x.preco < mediana / 2;
    }
    const calibs = escolhidos.filter((c) => c.calib).map((c) => STATS.reduce((s, k) => s + Math.abs(c.calib[k] - 1), 0) / STATS.length);
    return {
      ok: true,
      meu: { nome: meu.nome, especieId: meu.speciesId, nivel, xpH: xpAtual, hunt: resumoHunt(atual), shiny: !!meu.shiny,
        potencia: Number(meu.potencia) || 1, golpes600: meuEsp ? golpes600(meuEsp, nivel) : null },
      limite: { orb: Number.isFinite(teto.orb) ? teto.orb : null, gold: Number.isFinite(teto.gold) ? teto.gold : null },
      treinador: nivelTreinador || null, tetoNivel: Number.isFinite(tetoNivel) ? tetoNivel : null,
      especiesNoMercado: resumo.size, especiesNoLimite: especiesOk.length, especiesLidas: escolhidas.length,
      lidos: anuncios.size, simulados: escolhidos.length, comSubida: comSubida.length, teto: tetoPot,
      candidatos,
      diag: { consultas, simulacoes, msMotor: Math.round(msMotor), calibracao: calibs.length ? Math.round(calibs.reduce((s, v) => s + v, 0) / calibs.length * 1000) / 1000 : null },
      ms: agora() - inicio,
    };
  }

  return { analisar, _interno: { caminhos, estagio, statsFormula, statsDe, prepararAnuncio, degraus, compararSubida, notaVale, golpePrincipal, evoDe } };
}
