// "Scout" — o potencial dos pokémon à venda no Mercado, projetado até o Nv 1500, para PvE e PvP.
//
// Embutido no DeckScript.js (no lugar do marcador SCOUT, ver DeckScript.cs) e testado no Node por
// tools/vale/testar-scout.mjs. Não conhece o WebSocket nem a página: tudo o que precisa chega em `dep`.
//
// Ao contrário do "Vale a pena?", não simula a troca: mede o anúncio sozinho, no futuro, e mostra o pokémon em
// campo ao lado só como régua.
//
// · cada anúncio vira as FORMAS que ele alcança: cada ramo da evolução até o fim e, onde houver, a mega
//   (as duas, quando a espécie tem duas) — a mega é espécie de verdade no jogo, com bases e tipos próprios,
//   e o IV, a qualidade, a potência, o shiny e o refino continuam valendo por cima;
// · a força de cada forma é a do próprio jogo (`poderNoNivel` em shared/ginasios.mjs, o "Poder no PvE" da
//   ficha): dano por segundo do golpe que a IA escolhe × HP de combate × defesa média, com a TM do anúncio;
//   PvE no Nv 1500 e PvP no nível que a arena conta (`nivelNoGinasio`: o Nv 1500 vale ~423 lá) — e é aí
//   que elas se separam: golpe aprendido depois do 423 não luta no PvP;
// · a nota da forma (S a D) é a da ESPÉCIE: onde ela cai entre todas as formas finais do jogo com o mesmo
//   nascimento de referência; o "nascimento" do anúncio é quanto ele rende a mais (ou a menos) que essa
//   referência — e a força absoluta, que é o que ordena a lista, junta as duas coisas;
// · o custo até a forma: o anúncio + uma pedra por evolução (a do tipo; Shiny Stone se ele é shiny) + a
//   pedra da mega (a shiny, se ele é shiny), pelo anúncio mais barato de cada uma no Mercado agora — ou pelos
//   FRAGMENTOS, quando sai mais barato ou ninguém vende a pedra: 10 Shiny Stone Fragments viram a Shiny Stone
//   do tipo escolhido e 10 Mega Stone Fragments (os shiny, para a shiny) viram a Mega Stone da espécie, no
//   Professor Carvalho (a pedra de evolução comum não tem fragmento: vem de drop e da Oferenda);
// · a referência: o pokémon em campo da conta, pela mesma conta de força (no nível dele e no Nv 1500 como está),
//   para a força do anúncio ter com o que comparar;
// · o farm (opcional, com o /hunt): o XP/h no Nv 1500 na melhor hunt segura das que a conta liberou, para
//   os mais fortes em PvE — é onde o AoE e os tipos dos selvagens aparecem.
//
// Só LÊ o Mercado (as mesmas consultas da tela de ofertas do jogo), quando o jogador pede. Comprar é com ele.

function criarScout(dep) {
  const { jogo, ginasios, evolucoes, ramificadas, megas, mercado } = dep;
  const progresso = dep.progresso ?? (() => {});
  const esperar = dep.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const agora = dep.agora ?? (() => Date.now());
  const nomeItem = dep.nomeItem ?? (() => null);
  const pedras = dep.pedras ?? {};
  const shinyLooks = dep.shinyLooks ?? null;

  const CFG = {
    nivel: 1500,           // o nível do potencial (o pokémon mais alto do jogo está perto do 2000)
    paginasEspecies: 25,   // a grade de espécies do Mercado (todas, até este teto)
    especies: 60,          // as espécies com os anúncios lidos um a um (as de mais potencial primeiro)
    farm: 15,              // quantos dos mais fortes em PvE ganham o XP/h do /hunt
    // O ritmo da Rotom Sniper (a extensão oficial), para nunca pesar no servidor — os Termos permitem
    // automação no Mercado desde que ela não o sobrecarregue (seção 5).
    esperaMs: 1400,
    ...(dep.cfg ?? {}),
  };
  const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
  const especie = (id) => jogo.especies.get(Number(id)) ?? null;
  const tiposDe = (esp) => [esp.type1, esp.type2].filter(Boolean);
  const nivelPvp = ginasios.nivelNoGinasio(CFG.nivel);
  // O nascimento de referência das notas S–D: um pokémon "bom de mercado", nem raro nem fraco.
  const NASC_REF = { ivs: Object.fromEntries(STATS.map((k) => [k, 24])), quality: 1.2, potencia: 2, shiny: false };

  // ---- evoluções (a mesma montagem do "Vale a pena?") ----------------------------------------
  const evoLista = [...jogo.especies.values()].map((c) => ({ ...c }));
  // A variante de Outland (Ancient Pupitar, Ancient Dragonair…) NÃO evolui: o catálogo traz o par da forma comum,
  // mas o servidor o zera no boot e recusa o `pokemon.evoluir` (o app.js do jogo faz o mesmo na ficha).
  const ehOutland = jogo.mod?.outland?.isOutlandPokeId ?? ((id) => id >= 2001 && id < 2059);
  for (const c of evoLista) if (ehOutland(c.pokeId)) { c.evolvesToId = 0; c.evolveLevel = 0; }
  evolucoes.aplicarEvolucoesEntreGeracoes(evoLista);
  ramificadas.alinharNivelPadraoRamificado(evoLista);
  evolucoes.corrigirNiveisDeEvolucao(evoLista);
  const evoDe = new Map(evoLista.map((c) => [c.pokeId, c]));
  const destinos = (pid) => ramificadas.destinosDeEvolucao(evoDe.get(pid), (x) => evoDe.get(x))
    .filter((d) => especie(d.pokeId) && d.temArte !== false);

  /**
   * Os caminhos de evolução a partir de `id` (com o "ficar como está"), em qualquer nível: o jogo põe umas
   * evoluções acima do Nv 1500 (o Riolu só vira Lucario no 2000), e essas formas aparecem como travadas.
   */
  function caminhos(id) {
    const saida = [];
    const andar = (pid, trilha) => {
      saida.push(trilha);
      if (trilha.length > 4 || saida.length > 12) return;
      for (const d of destinos(pid)) {
        if (trilha.some((t) => t.pokeId === d.pokeId)) continue;
        const nivel = Math.max(Number(d.nivel) || 0, trilha.at(-1).nivel);
        andar(d.pokeId, [...trilha, { pokeId: d.pokeId, nivel }]);
      }
    };
    andar(Number(id), [{ pokeId: Number(id), nivel: 0 }]);
    return saida;
  }

  // ---- força ---------------------------------------------------------------------------------
  // `naArena`: no PvP o Z-Move tem outro poder base (1.800, contra 2.800 na caça, desde 02/11/2026).
  const poder = (pk, esp, nivel, naArena = false) => { try { return ginasios.poderNoNivel(pk, esp, nivel, { pvp: naArena }); } catch { return 0; } };
  const pve = (pk, esp) => poder(pk, esp, CFG.nivel);
  const pvp = (pk, esp) => poder(pk, esp, nivelPvp, true);

  // A régua das notas: todas as formas FINAIS do jogo (sem evolução à frente, megas incluídas) com o
  // nascimento de referência. Montada uma vez, na primeira análise.
  let regua = null;
  function montarRegua() {
    const r = { pve: [], pvp: [] };
    for (const esp of jogo.especies.values()) {
      if (!(esp.attacks ?? []).length || destinos(esp.pokeId).length) continue;
      r.pve.push(pve(NASC_REF, esp));
      r.pvp.push(pvp(NASC_REF, esp));
    }
    r.pve.sort((a, b) => a - b);
    r.pvp.sort((a, b) => a - b);
    return r;
  }
  /** A fração das formas finais do jogo que ficam abaixo de `v` (0–1). */
  function percentil(lista, v) {
    let lo = 0, hi = lista.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (lista[m] < v) lo = m + 1; else hi = m; }
    return lista.length ? lo / lista.length : 0;
  }
  const grau = (p) => p >= 0.97 ? 'S' : p >= 0.9 ? 'A' : p >= 0.75 ? 'B' : p >= 0.5 ? 'C' : 'D';
  const nota = (lista, v) => { const p = percentil(lista, v); return { grau: grau(p), topo: Math.max(1, Math.round((1 - p) * 100)) }; };

  // ---- pedras --------------------------------------------------------------------------------
  const tipoDaPedra = (de, para) => { try { return ramificadas.tipoDaPedraDeEvolucao?.(evoDe.get(de), evoDe.get(para)) ?? especie(de)?.type1; } catch { return especie(de)?.type1; } };
  const titulo = (t) => String(t ?? '').charAt(0) + String(t ?? '').slice(1).toLowerCase();
  const itemDe = (v) => (v == null ? null : typeof v === 'object' ? v : { itemId: Number(v) });
  /** A pedra de UMA evolução (de → para): a do tipo, ou a Shiny Stone do tipo para shiny. `null` = não há. */
  function pedraDaEvolucao(de, para, shiny) {
    const tipo = tipoDaPedra(de, para);
    if (shiny) {
      const p = (pedras.shiny ?? []).find((x) => x.tipo === tipo);
      const nome = (p ? nomeItem(p.itemId) : null) ?? `${titulo(tipo)} Shiny Stone`;
      return { itemId: p?.itemId ?? null, nome, frag: fragmento(pedras.fragShiny, 'Shiny Stone Fragment') };
    }
    const p = itemDe(pedras.evolucao?.[tipo] ?? pedras.evolucao?.NORMAL);
    return p ? { itemId: p.itemId ?? null, nome: p.nome ?? nomeItem(p.itemId) ?? `${titulo(tipo)} Stone` } : { itemId: null, nome: `${titulo(tipo)} Stone` };
  }
  /** O shiny só evolui para quem tem forma shiny (o servidor recusa, e a pedra não volta). */
  function temFormaShiny(pokeId) {
    if (!shinyLooks || !Object.keys(shinyLooks).length) return true;
    const dex = pokeId >= 13000 ? pokeId - 13000 : pokeId;
    return dex >= 2000 || shinyLooks[dex] != null || shinyLooks[pokeId] != null;
  }
  function pedraDaMega(meta, shiny) {
    const linha = (pedras.mega ?? []).find((x) => Number(x.dex) === Number(meta.dex) && !!x.segunda === !!meta.segunda);
    const itemId = shiny ? linha?.itemShinyId ?? null : linha?.itemId ?? null;
    return { itemId, nome: (itemId != null ? nomeItem(itemId) : null) ?? (shiny ? `Shiny ${meta.pedra}` : meta.pedra),
      frag: shiny ? fragmento(pedras.fragMegaShiny, 'Mega Shiny Stone Fragment') : fragmento(pedras.fragMega, 'Mega Stone Fragment') };
  }
  /** O fragmento que vira a pedra no Professor Carvalho: { itemId, qtd, nome }, ou null se o welcome não trouxe. */
  function fragmento(f, padrao) {
    if (f?.itemId == null) return null;
    return { itemId: Number(f.itemId), qtd: Number(f.qtd) > 0 ? Number(f.qtd) : 10, nome: nomeItem(f.itemId) ?? padrao };
  }

  /**
   * As formas que o anúncio alcança até o Nv 1500: cada fim de caminho e, de cada fim, as megas.
   * Cada forma traz a espécie, o caminho (com as pedras) e o motivo de não dar, se não der.
   */
  function formasDe(esp0, shiny) {
    const saida = [];
    const vistos = new Set();
    for (const cam of caminhos(esp0.pokeId)) {
      const fim = especie(cam.at(-1).pokeId);
      if (!fim || vistos.has(fim.pokeId)) continue;
      vistos.add(fim.pokeId);
      const passos = [];
      let bloqueio = null;
      for (let k = 1; k < cam.length; k++) {
        const de = cam[k - 1].pokeId, para = cam[k].pokeId;
        if (!bloqueio && cam[k].nivel > CFG.nivel) bloqueio = `${especie(para)?.name ?? '?'} só no Nv ${cam[k].nivel.toLocaleString('pt-BR')} (acima do ${CFG.nivel.toLocaleString('pt-BR')})`;
        if (shiny && !bloqueio && !temFormaShiny(para)) bloqueio = `${especie(para)?.name ?? '?'} não tem forma shiny (o jogo não evolui shiny para ela)`;
        passos.push({ nome: especie(para)?.name ?? '?', nivel: cam[k].nivel, pedra: pedraDaEvolucao(de, para, shiny) });
      }
      saida.push({ esp: fim, passos, mega: null, bloqueio });
      for (const meta of megas?.megasDaEspecie?.(fim.pokeId) ?? []) {
        const espMega = especie(megas.pokeIdDaMega(meta));
        if (!espMega) continue;
        const semShiny = shiny && !megas.megaTemShiny(meta);
        saida.push({ esp: espMega, passos, mega: { nome: espMega.name, pedra: pedraDaMega(meta, shiny) },
          bloqueio: bloqueio ?? (semShiny ? `${espMega.name} não tem forma shiny: shiny não megaevolui` : null) });
      }
    }
    return saida;
  }

  // ---- preço das pedras ----------------------------------------------------------------------
  /** O anúncio mais barato do item: na moeda do pokémon, se houver; senão na outra. */
  function precoDoItem(resumo, itemId, moeda) {
    const r = itemId != null ? resumo?.[itemId] ?? resumo?.[String(itemId)] : null;
    if (!r || !(Number(r.anuncios) > 0)) return null;
    const ouro = Number(r.minGold) > 0 ? { preco: Number(r.minGold), moeda: 'gold' } : null;
    const gema = Number(r.minOrb) > 0 ? { preco: Number(r.minOrb), moeda: 'orb' } : null;
    return (moeda === 'orb' ? gema ?? ouro : ouro ?? gema);
  }
  /**
   * O jeito mais barato de ter a pedra: pronta, ou os fragmentos (qtd × o menor anúncio do fragmento). Gemas e
   * ouro não se comparam: fica o que sai na moeda do pokémon; com as duas na mesma moeda, o mais barato.
   */
  function melhorPedra(resumo, p, moeda) {
    const pronta = precoDoItem(resumo, p.itemId, moeda);
    const f = p.frag && precoDoItem(resumo, p.frag.itemId, moeda);
    const porFrag = f ? { preco: f.preco * p.frag.qtd, moeda: f.moeda, via: 'fragmentos', unitario: f.preco } : null;
    const ops = [pronta && { ...pronta, via: 'pedra' }, porFrag].filter(Boolean);
    if (!ops.length) return null;
    const naMoeda = ops.filter((o) => o.moeda === moeda);
    return (naMoeda.length ? naMoeda : ops).reduce((a, b) => (b.preco < a.preco ? b : a));
  }
  /** A média de 7 dias das vendas do item (a do rodapé da Mochila): a pista de preço quando ninguém anuncia agora. */
  function mediaDoItem(medias, itemId) {
    const m = itemId != null ? medias?.[itemId] ?? medias?.[String(itemId)] : null;
    if (!m) return null;
    const ouro = Number(m.gold?.media) > 0 ? { preco: Number(m.gold.media), moeda: 'gold' } : null;
    const gema = Number(m.orb?.media) > 0 ? { preco: Number(m.orb.media), moeda: 'orb' } : null;
    return gema ?? ouro;
  }
  function mediaDaPedra(medias, p) {
    const pronta = mediaDoItem(medias, p.itemId);
    if (pronta) return { ...pronta, via: 'pedra' };
    const f = p.frag && mediaDoItem(medias, p.frag.itemId);
    return f ? { preco: f.preco * p.frag.qtd, moeda: f.moeda, via: 'fragmentos' } : null;
  }
  /** O custo até a forma: o anúncio, cada pedra (pronta ou em fragmentos, com o preço de agora) e os totais por moeda. */
  function custoDe(forma, anuncio, resumo, medias) {
    const itens = [...forma.passos.map((p) => p.pedra), ...(forma.mega ? [forma.mega.pedra] : [])];
    const total = { gold: 0, orb: 0 };
    total[anuncio.moeda] += anuncio.preco;
    let faltam = 0;
    const lista = itens.map((p) => {
      const pr = melhorPedra(resumo, p, anuncio.moeda);
      if (pr) total[pr.moeda] += pr.preco; else faltam++;
      return {
        nome: p.nome, itemId: p.itemId, preco: pr?.preco ?? null, moeda: pr?.moeda ?? null, via: pr?.via ?? null,
        frag: p.frag ? { nome: p.frag.nome, qtd: p.frag.qtd, unitario: pr?.via === 'fragmentos' ? pr.unitario : null } : null,
        media: pr ? null : mediaDaPedra(medias, p),
      };
    });
    return { pedras: lista, total, faltam };
  }

  /** O nascimento de uma ficha (anúncio ou pokémon da conta), como a conta de força lê. Sem IVs: 16 em cada. */
  function nascimento(fi) {
    const temIvs = fi.ivs && STATS.every((k) => Number(fi.ivs[k]) > 0);
    return {
      ivs: temIvs ? fi.ivs : Object.fromEntries(STATS.map((k) => [k, 16])), potencia: Number(fi.potencia) || 1, shiny: !!fi.shiny,
      quality: Number(fi.quality ?? fi.qualidade) || 1, refino: fi.refino ?? null, tmElemental: fi.tmElemental ?? null, tmFisico: !!fi.tmFisico,
      // A conta de força do jogo lê estes dois: o Z-Move do inicial (metade do dano) e a marca do Leilão dos Banidos (−10%).
      zmoveInicial: fi.zmoveInicial === true, desmoralizado: fi.desmoralizado === true,
    };
  }

  /**
   * A régua da conta: o pokémon em campo pela mesma conta de força — no nível dele (PvE) e no que a arena conta
   * para esse nível (PvP), e no Nv 1500 como está (sem evoluir). É com isso que o "PvP 1,2 M" do anúncio ganha sentido.
   */
  function medirAtivo(p) {
    const esp = p && especie(p.speciesId);
    if (!esp) return null;
    const pk = nascimento(p);
    const nivel = Math.max(1, Number(p.level) || 1);
    const nPvp = ginasios.nivelNoGinasio(nivel);
    return {
      nome: p.nome ?? esp.name, especie: esp.name, pokeId: esp.pokeId, tipos: tiposDe(esp), shiny: pk.shiny, nivel, nivelPvp: nPvp,
      potencia: pk.potencia, qualidade: pk.quality, iv: p.ivs ? STATS.reduce((s, k) => s + (Number(p.ivs[k]) || 0), 0) : null,
      agora: { pve: poder(pk, esp, nivel), pvp: poder(pk, esp, nPvp, true) },
      no1500: { pve: pve(pk, esp), pvp: pvp(pk, esp) },
    };
  }

  // ---- a análise -----------------------------------------------------------------------------
  class MercadoCalado extends Error {}
  async function analisar(op) {
    try { return await analisarTudo(op); }
    catch (err) {
      if (err instanceof MercadoCalado) return { ok: false, motivo: 'o Mercado não respondeu a várias consultas seguidas (tente de novo em instantes)' };
      throw err;
    }
  }

  /**
   * `filtro`: { origem: 'mercado' | 'favoritos', tipo: 'FIGHTING' | '', moeda: '' | 'orb' | 'gold',
   * precoMax: { orb, gold } (null = sem teto), shiny: '' | 'so' | 'sem', soP5, soMega }.
   * `favoritos`: os ids dos anúncios favoritos; `favEspecies`: as espécies favoritas (as duas listas do RMT).
   */
  async function analisarTudo({ filtro = {}, favEspecies = [], ativo = null }) {
    const inicio = agora();
    const f = { origem: 'mercado', tipo: '', moeda: '', precoMax: {}, shiny: '', soP5: false, soMega: false, ...filtro };
    const teto = { orb: f.precoMax?.orb == null ? Infinity : Number(f.precoMax.orb), gold: f.precoMax?.gold == null ? Infinity : Number(f.precoMax.gold) };
    const moedaOk = (m) => (!f.moeda || f.moeda === m) && teto[m] > 0;
    if (!moedaOk('orb') && !moedaOk('gold')) return { ok: false, motivo: 'nenhuma moeda sobrou com esses filtros' };
    const t0 = agora();
    regua ??= montarRegua();
    const msRegua = agora() - t0;

    let consultas = 0, seguidasSemResposta = 0;
    const consultar = async (fn) => {
      if (consultas++) await esperar(CFG.esperaMs);
      const m = await fn().catch(() => null);
      seguidasSemResposta = m ? 0 : seguidasSemResposta + 1;
      if (seguidasSemResposta >= 4) throw new MercadoCalado();
      return m;
    };
    // Os filtros que o próprio Mercado sabe aplicar descem na consulta; o resto é aqui.
    const filtrosDoMercado = { elementos: f.tipo ? [f.tipo] : [], moeda: f.moeda || '', soShiny: f.shiny === 'so', soP5: !!f.soP5 };

    const anuncios = new Map();
    const juntar = (m) => {
      for (const a of Array.isArray(m?.linhas) ? m.linhas : []) {
        if (!a?.ficha?.speciesId || a.id == null || a.comprador || (a.estado && a.estado !== 'aberto')) continue;
        anuncios.set(a.id, a);
      }
    };
    let especiesNoMercado = 0, especiesLidas = 0, especiesDeFora = 0;
    const potencialDaEspecie = (id) => {
      const esp = especie(id);
      if (!esp) return 0;
      let melhor = 0;
      for (const fo of formasDe(esp, false)) {
        if (fo.bloqueio) continue;
        melhor = Math.max(melhor, percentil(regua.pvp, pvp(NASC_REF, fo.esp)) + percentil(regua.pve, pve(NASC_REF, fo.esp)));
      }
      return melhor;
    };
    const lerEspecies = async (ids, rotulo) => {
      for (let i = 0; i < ids.length; i++) {
        juntar(await consultar(() => mercado.listar({ especieId: ids[i], criterios: ['potencia', 'qualidade', 'iv'], ordem: 'baratos', ...filtrosDoMercado })));
        progresso(rotulo, i + 1, ids.length);
      }
    };

    if (f.origem === 'favoritos') {
      // Os anúncios com estrela e as espécies com estrela (destas, os de melhor nascimento à venda agora).
      juntar(await consultar(() => mercado.favoritos()));
      progresso('favoritos', 1, 1);
      const ids = [...new Set(favEspecies.map(Number).filter((x) => x > 0))];
      especiesLidas = ids.length;
      await lerEspecies(ids, 'anuncios');
    } else {
      // A grade de espécies (com o tipo, a moeda, o shiny e o P5 do filtro) e, delas, as de mais potencial.
      const resumo = new Map();
      for (let p = 0; p < CFG.paginasEspecies; p++) {
        const m = await consultar(() => mercado.especies({ pagina: p, ...filtrosDoMercado }));
        progresso('especies', p + 1, CFG.paginasEspecies);
        const linhas = Array.isArray(m?.linhas) ? m.linhas : [];
        for (const e of linhas) if (e?.speciesId) resumo.set(Number(e.speciesId), e);
        if (!linhas.length || (Number(m?.total) > 0 && resumo.size >= Number(m.total))) break;
      }
      especiesNoMercado = resumo.size;
      const cabe = (e) => ['orb', 'gold'].some((mo) => moedaOk(mo) && Number(mo === 'orb' ? e.minOrb : e.minGold) > 0
        && Number(mo === 'orb' ? e.minOrb : e.minGold) <= teto[mo]);
      const ordem = [...resumo.values()].filter(cabe).map((e) => ({ id: Number(e.speciesId), pot: potencialDaEspecie(e.speciesId) }))
        .filter((x) => x.pot > 0).sort((a, b) => b.pot - a.pot);
      const ids = ordem.slice(0, CFG.especies).map((x) => x.id);
      especiesLidas = ids.length;
      especiesDeFora = Math.max(0, ordem.length - ids.length);
      await lerEspecies(ids, 'anuncios');
    }

    // O preço das pedras: o resumo da vitrine de itens (uma consulta).
    const itens = await consultar(() => mercado.itens());
    const resumoItens = itens?.resumo ?? {};
    const mediasItens = itens?.medias ?? {};
    progresso('itens', 1, 1);

    // Cada anúncio: os filtros daqui, as formas, a força e o custo.
    const linhas = [];
    let semIvs = 0;
    for (const a of anuncios.values()) {
      const fi = a.ficha;
      const esp = especie(fi.speciesId);
      if (!esp) continue;
      const moeda = a.moeda === 'orb' ? 'orb' : 'gold';
      const preco = Number(a.preco) || 0;
      const shiny = !!fi.shiny;
      if (!moedaOk(moeda) || !(preco > 0) || preco > teto[moeda]) continue;
      if (f.tipo && !tiposDe(esp).includes(f.tipo)) continue;
      if ((f.shiny === 'so' && !shiny) || (f.shiny === 'sem' && shiny)) continue;
      if (f.soP5 && !(Number(fi.potencia) >= 5)) continue;
      const temIvs = fi.ivs && STATS.every((k) => Number(fi.ivs[k]) > 0);
      if (!temIvs) semIvs++;
      const pk = nascimento(fi);
      const formas = formasDe(esp, shiny).map((fo) => {
        const vPve = pve(pk, fo.esp), vPvp = pvp(pk, fo.esp);
        const refPve = pve(NASC_REF, fo.esp), refPvp = pvp(NASC_REF, fo.esp);
        let golpe = null;
        try {
          const st = ginasios.statsNoNivel(pk, fo.esp, nivelPvp);
          const g = st && ginasios.melhorGolpeDoGinasio(fo.esp, nivelPvp, st, pk.tmElemental, pk.tmFisico, { pvp: true, inicial: pk.zmoveInicial });
          if (g) golpe = { nome: g.name ?? (g.power === 30 ? 'Ataque básico' : 'TM'), tipo: g.type ?? null, poder: g.power ?? null };
        } catch { /* sem golpe */ }
        return {
          nome: fo.esp.name, pokeId: fo.esp.pokeId, tipos: tiposDe(fo.esp), mega: fo.mega, bloqueio: fo.bloqueio,
          evolucoes: fo.passos.map((p) => ({ nome: p.nome, nivel: p.nivel, pedra: p.pedra.nome })),
          pve: vPve, pvp: vPvp, notaPve: nota(regua.pve, refPve), notaPvp: nota(regua.pvp, refPvp),
          nascPve: refPve > 0 ? vPve / refPve : null, nascPvp: refPvp > 0 ? vPvp / refPvp : null,
          golpePvp: golpe, custo: custoDe(fo, { preco, moeda }, resumoItens, mediasItens),
        };
      });
      const validas = formas.filter((x) => !x.bloqueio);
      if (!validas.length) continue;
      if (f.soMega && !validas.some((x) => x.mega)) continue;
      const melhorPor = (k) => validas.reduce((m, x) => (x[k] > m[k] ? x : m), validas[0]);
      const ivTotal = temIvs ? STATS.reduce((s, k) => s + Number(fi.ivs[k]), 0) : null;
      linhas.push({
        id: a.id, nome: fi.nome ?? esp.name, especie: esp.name, especieId: esp.pokeId, tipos: tiposDe(esp),
        nivel: Number(fi.level) || 1, shiny, potencia: pk.potencia, qualidade: Number(fi.quality ?? fi.qualidade) || null,
        iv: ivTotal, ivs: temIvs ? fi.ivs : null, semIvs: !temIvs, tm: fi.tmElemental ?? null,
        aoe: fi.tmAoe === true || fi.tmAoe === 1 || fi.tmAoe === 'true', desmoralizado: pk.desmoralizado,
        preco, moeda, vendedor: String(a.vendedor ?? a.vendedorNome ?? ''),
        ficha: { nome: fi.nome ?? esp.name, level: Number(fi.level) || 1, dono: String(a.vendedor ?? ''), tipos: tiposDe(esp), shiny,
          potencia: pk.potencia, qualidade: Number(fi.quality ?? fi.qualidade) || null, ivTotal, nota: Number.isFinite(Number(fi.nota)) ? Number(fi.nota) : null,
          stats: fi.stats ?? null, ivs: temIvs ? fi.ivs : null, look: (shiny && fi.lookShiny) ? fi.lookShiny : (fi.looktype ?? esp.looktype ?? null) },
        formas, melhorPve: formas.indexOf(melhorPor('pve')), melhorPvp: formas.indexOf(melhorPor('pvp')),
      });
      if (linhas.length % 25 === 0) { progresso('calculo', linhas.length, anuncios.size); await esperar(0); }
    }
    if (!linhas.length) {
      return { ok: false, motivo: anuncios.size ? 'nenhum anúncio passou nos filtros' : f.origem === 'favoritos'
        ? 'nenhum favorito à venda agora (os anúncios com estrela já vendidos saem da lista)' : 'nenhum anúncio com esses filtros no Mercado agora' };
    }

    // O farm: o XP/h no Nv 1500 dos mais fortes em PvE, na melhor hunt segura que a conta liberou.
    let farmFeitos = 0, msFarm = 0;
    if (dep.farm) {
      const fortes = [...linhas].sort((a, b) => b.formas[b.melhorPve].pve - a.formas[a.melhorPve].pve).slice(0, CFG.farm);
      for (let i = 0; i < fortes.length; i++) {
        const x = fortes[i];
        const fo = x.formas[x.melhorPve];
        const t1 = agora();
        try { fo.farm = dep.farm(anuncios.get(x.id).ficha, especie(fo.pokeId), CFG.nivel); } catch { fo.farm = null; }
        msFarm += agora() - t1;
        farmFeitos++;
        progresso('farm', i + 1, fortes.length);
        await esperar(0);
      }
    }

    linhas.sort((a, b) => b.formas[b.melhorPvp].pvp - a.formas[a.melhorPvp].pvp);
    return {
      ok: true, filtro: f, nivel: CFG.nivel, nivelPvp, ativo: (() => { try { return medirAtivo(ativo); } catch { return null; } })(),
      itensNoResumo: Object.keys(resumoItens).length,
      especiesNoMercado, especiesLidas, especiesDeFora, lidos: anuncios.size, semIvs,
      candidatos: linhas,
      regua: { formas: regua.pve.length },
      diag: { consultas, msRegua, farm: farmFeitos, msFarm: Math.round(msFarm) },
      ms: agora() - inicio,
    };
  }

  return { analisar, _interno: { caminhos, formasDe, custoDe, precoDoItem, melhorPedra, medirAtivo, percentil, nota, grau, pve, pvp, NASC_REF, montarRegua: () => (regua ??= montarRegua()) } };
}
