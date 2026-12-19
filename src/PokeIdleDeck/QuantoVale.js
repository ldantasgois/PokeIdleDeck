// "Quanto vale?" — quanto um pokémon da conta vale no RMT, pelas vendas de verdade.
//
// Embutido no DeckScript.js (no lugar do marcador QUANTO_VALE, ver DeckScript.cs) e testado no Node por
// tools/vale/testar-quanto.mjs. Não conhece o WebSocket nem a página: tudo chega em `dep`.
//
// · Lê a "Tabela de preços" do Mercado (as vendas dos últimos 30 dias, `market.historicoGlobal`) da
//   espécie, em ouro e em gemas, e os anúncios abertos dela agora (a concorrência).
// · Compara o pokémon com cada venda pelo que faz preço — potência, qualidade, IV, nível, shiny, AoE e
//   TM — e dá mais peso às vendas mais parecidas e mais recentes: o valor é a mediana ponderada dos
//   preços das mais parecidas, e a faixa, o 25º e o 75º percentis delas.
// · Venda rápida: um pouco abaixo do valor e nunca acima do anúncio parecido mais barato de agora.
// · Você recebe: o preço menos a comissão do Mercado (Termos, seção 11).
//
// Só LÊ o Mercado. Anunciar é com o jogador, no jogo.

function criarQuantoVale(dep) {
  const { mercado, nota: notaMod } = dep;
  const progresso = dep.progresso ?? (() => {});
  const esperar = dep.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const agora = dep.agora ?? (() => Date.now());
  const CFG = { paginasHistorico: 4, esperaMs: 1400, vizinhos: 8, ...(dep.cfg ?? {}) };
  const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];

  /** O que faz preço num pokémon (da ficha do jogo: a do estado, a do anúncio ou a da venda). */
  function tracos(f) {
    const ivs = f.ivs && typeof f.ivs === 'object' ? f.ivs : null;
    const iv = ivs ? STATS.reduce((s, k) => s + (Number(ivs[k]) || 0), 0) : (Number(f.iv ?? f.ivTotal) || 96);
    const aoe = f.tmAoe === true || f.tmAoe === 1 || f.tmAoe === 'true';
    return {
      p: Math.min(5, Math.max(1, Math.round(Number(f.potencia) || 1))),
      q: Number(f.quality ?? f.qualidade) || 1,
      iv, nv: Math.max(1, Number(f.level) || 1), shiny: !!f.shiny, aoe, tm: !!f.tmElemental,
      desm: f.desmoralizado === true, // passou pelo Leilão dos Banidos: −10% de dano para sempre
    };
  }
  // O peso da potência no preço não é linear (P5 é outro mercado): a distância anda nesta escada.
  const DEGRAU_P = [0, 0, 0.35, 0.8, 1.6, 3.2];
  /** A distância entre dois pokémon da mesma espécie, para o preço (0 = gêmeos). */
  function distancia(a, b) {
    return Math.abs(DEGRAU_P[a.p] - DEGRAU_P[b.p])
      + Math.abs(a.q - b.q) / 0.1 * 0.35
      + Math.abs(a.iv - b.iv) / 20 * 0.45
      + Math.abs(Math.log(a.nv / b.nv)) * 0.9
      + (a.shiny !== b.shiny ? 6 : 0) + (a.aoe !== b.aoe ? 4 : 0) + (a.tm !== b.tm ? 1 : 0) + (a.desm !== b.desm ? 1.5 : 0);
  }

  /**
   * O quanto cada traço mexe no preço DESTA espécie: uma regressão do log do preço (mínimos quadrados com
   * um freio, para não exagerar com poucas vendas) em potência, qualidade, IV e nível. Serve para levar o
   * preço de cada venda parecida às características do pokémon avaliado — sem isso, um pokémon no extremo
   * (qualidade 1,80, por exemplo) seria puxado para o preço dos vizinhos, que são todos piores que ele.
   */
  const VARS = (t) => [1, DEGRAU_P[t.p], t.q, t.iv / 100, Math.log(t.nv)];
  function regressao(pontos) {
    if (pontos.length < 8) return null;
    const n = VARS(pontos[0].t).length;
    const A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
    for (const p of pontos) {
      const x = VARS(p.t), y = Math.log(p.v), w = Math.min(1, p.recencia);
      for (let i = 0; i < n; i++) { b[i] += w * x[i] * y; for (let j = 0; j < n; j++) A[i][j] += w * x[i] * x[j]; }
    }
    for (let i = 1; i < n; i++) A[i][i] += 0.5; // o freio (não no intercepto)
    // Eliminação de Gauss.
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const coef = b.map((v, i) => v / A[i][i]);
    return coef.every(Number.isFinite) ? coef : null;
  }
  /** O preço de uma venda levado às características do alvo (no máximo ×2 ou ÷2). */
  const ajustar = (coef, alvo, t, preco) => {
    if (!coef) return preco;
    const xa = VARS(alvo), xt = VARS(t);
    let d = 0;
    for (let i = 1; i < xa.length; i++) d += coef[i] * (xa[i] - xt[i]);
    return preco * Math.min(2, Math.max(0.5, Math.exp(d)));
  };

  /** Percentil ponderado de `[{ v, w }]` (q entre 0 e 1). */
  function percentil(pontos, q) {
    const s = [...pontos].sort((x, y) => x.v - y.v);
    const total = s.reduce((t, p) => t + p.w, 0);
    let acc = 0;
    for (const p of s) { acc += p.w; if (acc >= q * total) return p.v; }
    return s.at(-1)?.v ?? null;
  }

  /** A comissão do Mercado sobre uma venda de pokémon (Termos, seção 11). */
  function comissao(total, moeda) {
    if (moeda !== 'orb') return Math.round(total * 0.15);
    const taxa = total <= 500 ? 0.13 : total <= 5000 ? 0.10 : 0.075;
    return Math.ceil(total * taxa);
  }

  /** Pode anunciar? Nível 50+ e nota 3,5+; shiny, P5, lendário e mítico em qualquer nível e nota. */
  function podeAnunciar(f, t, nota, lendario) {
    if (t.shiny || t.p >= 5 || lendario) return { ok: true };
    if (t.nv < 50) return { ok: false, motivo: 'o Mercado só aceita pokémon a partir do Nv 50 (menos shiny, P5, lendário e mítico)' };
    if (nota != null && nota < 3.5) return { ok: false, motivo: 'o Mercado só aceita nota 3,5 ou mais (menos shiny, P5, lendário e mítico)' };
    return { ok: true };
  }

  /** Avalia numa moeda: as vendas e os anúncios já lidos dessa moeda. */
  function avaliarNaMoeda(alvo, vendas, anuncios, moeda) {
    const hoje = agora();
    const pontos = vendas.map((v) => {
      const t = tracos(v.ficha);
      const d = distancia(alvo, t);
      const dias = Math.max(0, (hoje - (Number(v.em) || hoje)) / 864e5);
      const preco = (Number(v.bruto) || 0) / Math.max(1, Number(v.qtd) || 1);
      return { v: preco, pago: preco, recencia: Math.exp(-dias / 20), w: Math.exp(-dias / 20) / (0.6 + d), d, dias, t, venda: v };
    }).filter((p) => p.v > 0).sort((x, y) => x.d - y.d);
    // Cada venda levada às características do alvo (pela regressão das vendas da espécie, sem shiny/AoE,
    // que são outro mercado e já pesam na distância).
    const coef = regressao(pontos.filter((p) => p.t.shiny === alvo.shiny && p.t.aoe === alvo.aoe));
    for (const p of pontos) p.v = ajustar(coef, alvo, p.t, p.pago);
    const perto = pontos.slice(0, CFG.vizinhos);
    const concorrentes = anuncios.map((a) => ({ a, t: tracos(a.ficha), d: distancia(alvo, tracos(a.ficha)), preco: Number(a.preco) || 0 }))
      .filter((c) => c.preco > 0).sort((x, y) => x.d - y.d || x.preco - y.preco);
    const parecidos = concorrentes.filter((c) => c.d <= 1.5);
    const maisBaratoParecido = parecidos.reduce((m, c) => (!m || c.preco < m.preco ? c : m), null);
    if (!perto.length) {
      return { moeda, vendas: 0, valor: null, concorrencia: concorrentes.slice(0, 6).map(linhaAnuncio),
        maisBaratoParecido: maisBaratoParecido && linhaAnuncio(maisBaratoParecido) };
    }
    const valor = percentil(perto, 0.5), baixo = percentil(perto, 0.25), alto = percentil(perto, 0.75);
    let rapido = valor * 0.85;
    if (maisBaratoParecido && maisBaratoParecido.preco < valor) rapido = Math.min(rapido, maisBaratoParecido.preco * 0.97);
    const arred = (x) => moeda === 'orb' ? Math.max(1, Math.round(x)) : Math.max(1000, Math.round(x / 1e5) * 1e5);
    const bons = perto.filter((p) => p.d < 1.5).length, medios = perto.filter((p) => p.d < 3).length;
    const confianca = bons >= 5 ? 'alta' : medios >= 2 ? 'média' : 'baixa';
    return {
      moeda, vendas: pontos.length, confianca,
      valor: arred(valor), faixa: [arred(baixo), arred(alto)], rapido: arred(rapido),
      voceRecebe: arred(valor) - comissao(arred(valor), moeda), voceRecebeRapido: arred(rapido) - comissao(arred(rapido), moeda),
      parecidas: perto.map((p) => ({ preco: arred(p.pago), ajustado: arred(p.v), dias: Math.round(p.dias * 10) / 10, distancia: Math.round(p.d * 100) / 100,
        nivel: p.t.nv, potencia: p.t.p, qualidade: p.t.q, iv: p.t.iv, shiny: p.t.shiny, aoe: p.t.aoe, desmoralizado: p.t.desm,
        nota: notaDe(p.venda.ficha), comprador: p.venda.comprador ?? null, em: p.venda.em ?? null })),
      concorrencia: concorrentes.slice(0, 6).map(linhaAnuncio),
      maisBaratoParecido: maisBaratoParecido && linhaAnuncio(maisBaratoParecido),
    };
  }
  const notaDe = (f) => { try { return Number.isFinite(Number(f?.nota)) ? Number(f.nota) : notaMod?.notaDePokemon?.(f, null) ?? null; } catch { return null; } };
  const linhaAnuncio = (c) => ({ id: c.a.id, preco: c.preco, nivel: c.t.nv, potencia: c.t.p, qualidade: c.t.q, iv: c.t.iv, shiny: c.t.shiny,
    aoe: c.t.aoe, desmoralizado: c.t.desm, distancia: Math.round(c.d * 100) / 100, vendedor: c.a.vendedor ?? null });

  /**
   * `pk`: o pokémon (do estado do jogo). `especie`: { id, nome } (o nome vai na busca da Tabela de preços,
   * e o id separa a espécie certa das de nome parecido: "Scizor" também acha "Mega Scizor"). `lendario`: bool.
   */
  async function avaliar({ pk, especie, lendario = false }) {
    const inicio = agora();
    const alvo = tracos(pk);
    const nota = notaDe(pk);
    const moedas = alvo.shiny ? ['orb'] : ['gold', 'orb']; // shiny só se anuncia em gemas
    let consultas = 0, seguidasSemResposta = 0;
    const consultar = async (fn) => {
      if (consultas++) await esperar(CFG.esperaMs);
      const m = await fn().catch(() => null);
      seguidasSemResposta = m ? 0 : seguidasSemResposta + 1;
      if (seguidasSemResposta >= 3) throw new Error('o Mercado não respondeu (tente de novo em instantes)');
      return m;
    };
    const daEspecie = (f) => Number(f?.speciesId) === Number(especie.id);
    const passos = moedas.length * (CFG.paginasHistorico + 2);
    let feitos = 0;
    const resultado = {};
    for (const moeda of moedas) {
      const vendas = [];
      for (let p = 0; p < CFG.paginasHistorico; p++) {
        const m = await consultar(() => mercado.historico({ busca: especie.nome, moeda, pagina: p }));
        progresso('vendas', ++feitos, passos);
        const linhas = Array.isArray(m?.linhas) ? m.linhas : [];
        for (const l of linhas) if (l?.tipo === 'pokemon' && daEspecie(l.ficha) && (l.moeda ?? moeda) === moeda) vendas.push(l);
        if (!linhas.length || m?.temMais === false) { feitos += CFG.paginasHistorico - p - 1; break; }
      }
      const anuncios = new Map();
      for (const criterios of [[], ['potencia', 'qualidade', 'iv']]) {
        const m = await consultar(() => mercado.listar({ especieId: especie.id, moeda, criterios, ordem: 'baratos' }));
        progresso('anuncios', ++feitos, passos);
        for (const a of Array.isArray(m?.linhas) ? m.linhas : []) {
          if (!daEspecie(a?.ficha) || a.comprador || (a.estado && a.estado !== 'aberto') || Number(a.ficha?.id) === Number(pk.id)) continue;
          anuncios.set(a.id, a);
        }
      }
      resultado[moeda] = avaliarNaMoeda(alvo, vendas, [...anuncios.values()], moeda);
    }
    return {
      ok: true,
      pokemon: { id: pk.id, nome: pk.nome ?? especie.nome, especie: especie.nome, nivel: alvo.nv, potencia: alvo.p, qualidade: alvo.q, iv: alvo.iv,
        shiny: alvo.shiny, aoe: alvo.aoe, tm: alvo.tm, desmoralizado: alvo.desm, nota },
      anunciavel: podeAnunciar(pk, alvo, nota, lendario),
      ouro: resultado.gold ?? null, gemas: resultado.orb ?? null,
      soGemas: alvo.shiny, consultas, ms: agora() - inicio,
    };
  }

  return { avaliar, _interno: { tracos, distancia, percentil, comissao, avaliarNaMoeda, podeAnunciar } };
}
