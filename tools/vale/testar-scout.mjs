// Banco de testes do Scout (src/PokeIdleDeck/Scout.js) fora do jogo e fora do deck.
//
// Usa o mesmo espelho dos módulos do jogo de tools/vale/testar.mjs (rode aquele uma vez antes, ou com --baixar)
// e baixa o que o Scout precisa a mais (shared/ginasios.mjs e o que ele importa). O Mercado é de mentira:
// anúncios gerados de espécies variadas, pedras com preço e os favoritos do RMT.
//
// Uso: node tools/vale/testar-scout.mjs [--tipo FIGHTING] [--origem favoritos] [--shiny so|sem] [--p5] [--mega]
//      [--gemas 30000] [--ouro 0] [--hunt <pasta da extensão /hunt>] [--json <arquivo>]
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..', '..');
const cacheDir = path.join(aqui, '.jogo');
const args = Object.fromEntries(process.argv.slice(2).map((a, i, l) => a.startsWith('--') ? [a.slice(2), l[i + 1]?.startsWith('--') || l[i + 1] == null ? true : l[i + 1]] : null).filter(Boolean));
assert.ok(fs.existsSync(path.join(cacheDir, 'raiz', 'hunt-analyser.mjs')), 'rode antes: node tools/vale/testar.mjs --baixar');

// ---- o que o Scout precisa a mais no espelho ----------------------------------------------------
async function baixar(rel, feitos = new Set()) {
  if (feitos.has(rel)) return;
  feitos.add(rel);
  const destino = path.join(cacheDir, 'raiz', rel);
  let txt;
  if (fs.existsSync(destino) && !args.baixar) txt = fs.readFileSync(destino, 'utf8');
  else {
    const r = await fetch('https://pokeidle.io/' + rel, { cache: 'no-cache' });
    if (!r.ok) { console.warn('  sem', rel, r.status); return; }
    txt = await r.text();
    for (const d of [destino, ...(rel.startsWith('shared/') ? [path.join(cacheDir, rel)] : [])]) {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.writeFileSync(d, txt);
    }
  }
  for (const m of txt.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]/g)) {
    const esp = m[1] ?? m[2];
    if (esp?.startsWith('.')) await baixar(new URL(esp, 'https://pokeidle.io/' + rel).pathname.slice(1), feitos);
  }
}
await baixar('shared/ginasios.mjs');

// ---- a página de mentira (como em testar.mjs) ---------------------------------------------------
const origem = pathToFileURL(path.join(cacheDir, 'raiz')).href;
globalThis.location = { origin: origem, hostname: 'pokeidle.io' };
globalThis.document = { querySelector: () => null };
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, op) => {
  const u = String(url);
  if (!u.startsWith('file:')) return fetchOriginal(url, op);
  const arq = fileURLToPath(u);
  if (!fs.existsSync(arq)) return { ok: false, status: 404, json: async () => null };
  const txt = fs.readFileSync(arq, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt };
};

const pastaHunt = args.hunt ?? (() => {
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'User Data', 'Default', 'Extensions', 'mhnplloljgchpfpcpbhmcokmnefodjnh');
  const versoes = fs.existsSync(base) ? fs.readdirSync(base).sort() : [];
  return versoes.length ? path.join(base, versoes.at(-1)) : null;
})();
assert.ok(pastaHunt && fs.existsSync(path.join(pastaHunt, 'src', 'engine.js')), 'extensão /hunt não encontrada (use --hunt <pasta>)');
// Desde a 1.0.6, os módulos do jogo vêm no pacote da extensão (boot.js + jogo-bundle.js), não do site.
for (const arq of ['boot.js', 'jogo-bundle.js', 'game.js', 'ritmo.js', 'engine.js'].filter((a) => fs.existsSync(path.join(pastaHunt, 'src', a)))) vm.runInThisContext(fs.readFileSync(path.join(pastaHunt, 'src', arq), 'utf8'), { filename: arq, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
const P = globalThis.__pokeidleHunt;
// O catálogo como o deck monta (carregarCatalogoVivo em DeckScript.js): os passos do /hunt com os módulos e os
// JSONs do espelho do jogo, não os do pacote da extensão (que fica para trás quando o jogo refaz os golpes).
const jogo = await (async () => {
  const j = await P.carregarJogo();
  const mod = { ...j.mod };
  for (const [k, rel] of Object.entries(P.MODULOS_DO_JOGO)) mod[k] = await import(`${origem}/${rel}`);
  const ler = (rel) => { const a = path.join(cacheDir, 'raiz', rel); return fs.existsSync(a) ? JSON.parse(fs.readFileSync(a, 'utf8')) : null; };
  const c = P.CATALOGOS_DO_JOGO;
  return { ...j, mod, especies: P._montarCatalogo(mod, { cr: ler(c.cr), novos: ler(c.novos), outlandNovos: ler(c.outlandNovos), formas: ler(c.formas), overrides: ler(c.overrides) }) };
})();
const imp = (rel) => import(`${origem}/${rel}`);
const [ginasios, evolucoes, ramificadas, megas] = await Promise.all(
  ['shared/ginasios.mjs', 'shared/evolucoes-cruzadas.mjs', 'shared/evolucoes-ramificadas.mjs', 'shared/megas.mjs'].map(imp));
console.log(`catálogo: ${jogo.especies.size} espécies · Nv 1500 no PvP = Nv ${ginasios.nivelNoGinasio(1500)}`);

const consts = JSON.parse(fs.readFileSync(path.join(cacheDir, 'hub', 'constantes.json'), 'utf8'));
const remap = jogo.mod.outland;
const hunts = (JSON.parse(fs.readFileSync(path.join(cacheDir, 'hub', 'hunts.json'), 'utf8')).hunts ?? []).map((h) => ({ ...h, area: h.regiao,
  especies: (h.especies ?? []).map((e) => ({ ...e, pokeId: remap.isOutlandPokeIdLegado?.(e.pokeId) ? remap.remapOutlandPokeId(e.pokeId) : e.pokeId })) }))
  .filter((h) => h.especies.length && h.especies.every((e) => jogo.especies.has(e.pokeId)));
const ctx = {
  mod: jogo.mod, especies: jogo.especies, precoItem: new Map(jogo.precoItem), hunts,
  consts: { tabelaTipos: consts.tabelaTipos, tiposBoost: consts.tiposBoost, ampliacaoHunt: consts.cliente?.ampliacaoHunt,
    multHpSelvagem: consts.cliente?.multHpSelvagem, multDanoSelvagem: consts.cliente?.multDanoSelvagem },
  eu: { level: 3000 }, geo: () => null, ritmoMedido: () => null, ritmo: P.ritmo ?? null, huntsDoJogo: hunts,
};
// O farm do deck (DeckScript.js faz o mesmo com o /hunt da conta).
const melhorSegura = (linhas) => linhas.find((l) => !l.inviavel && l.xpPokemonH > 0 && !l.umHit && !((l.mortesH ?? 0) >= 0.5)) ?? null;
function farm(ficha, esp, nivel) {
  const stats = ginasios.statsNoNivel({ ...ficha, quality: ficha.quality ?? ficha.qualidade }, esp, nivel);
  if (!stats) return null;
  const l = melhorSegura(P.engine.analisar({ ...ficha, id: -1, speciesId: esp.pokeId, nome: esp.name, level: nivel, stats, tipos: [esp.type1, esp.type2].filter(Boolean) }, ctx).linhas);
  return l ? { xpH: l.xpPokemonH, hunt: l.nome } : { xpH: 0, hunt: null };
}

// ---- as pedras (ids de mentira, no formato do welcome) --------------------------------------------
const TIPOS = ['NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND', 'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY'];
const titulo = (t) => t.charAt(0) + t.slice(1).toLowerCase();
const pedras = {
  evolucao: Object.fromEntries(TIPOS.map((t, i) => [t, { itemId: 100 + i, nome: `${titulo(t)} Stone` }])),
  shiny: TIPOS.map((t, i) => ({ itemId: 200 + i, tipo: t })),
  mega: megas.TODAS_AS_MEGAS.map((m, k) => ({ dex: m.dex, segunda: !!m.segunda, itemId: 300 + k, itemShinyId: m.semShiny ? null : 600 + k })),
  // Os fragmentos (10 por pedra no Professor Carvalho): o da Shiny Stone, o de Mega e o de Mega Shiny.
  fragShiny: { itemId: 901, qtd: 10 }, fragMega: { itemId: 902, qtd: 10 }, fragMegaShiny: { itemId: 903, qtd: undefined },
};
const nomeItem = (id) => (id === 901 ? 'Shiny Stone Fragment' : id === 902 ? 'Mega Stone Fragment' : id === 903 ? 'Mega Shiny Stone Fragment' : id >= 900 ? null : id >= 200 && id < 300 ? `${titulo(TIPOS[id - 200])} Shiny Stone` : id >= 300 && id < 600 ? megas.TODAS_AS_MEGAS[id - 300]?.pedra
  : id >= 600 ? 'Shiny ' + megas.TODAS_AS_MEGAS[id - 600]?.pedra : null);
// Preços: pedra comum em ouro, Shiny Stone em gemas, pedra de mega nas duas; umas sem anúncio.
const resumoItens = {};
for (let i = 0; i < TIPOS.length; i++) { resumoItens[100 + i] = { minGold: 150_000, anuncios: 40 }; resumoItens[200 + i] = { minOrb: 2_500, anuncios: 6 }; }
megas.TODAS_AS_MEGAS.forEach((m, k) => { if (k % 7) resumoItens[300 + k] = { minGold: 40e6, minOrb: 9_000, anuncios: 3 }; if (k % 3 === 0) resumoItens[600 + k] = { minOrb: 60_000, anuncios: 1 }; });
// Fragmentos: o de Mega a 500 gemas (10 = 5.000, mais barato que a pedra de 9.000), o de Mega Shiny a 4.000 e o de
// Shiny Stone ninguém vende (só a média de 7 dias).
resumoItens[902] = { minOrb: 500, anuncios: 12 };
resumoItens[903] = { minOrb: 4_000, anuncios: 2 };
const mediasItens = { 901: { orb: { media: 300, unidades: 40 } } };

// ---- o Mercado de mentira ----------------------------------------------------------------------
let semente = 11;
const rnd = () => ((semente = (semente * 16807) % 2147483647) / 2147483647);
const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
const porNome = new Map();
for (const e of [...jogo.especies.values()].sort((a, b) => a.pokeId - b.pokeId)) if (!porNome.has(e.name.toLowerCase())) porNome.set(e.name.toLowerCase(), e);
const anunciosMercado = [];
let idAnuncio = 1;
function anuncio(esp, { nivel = 100, shiny = false, potencia = 1, qualidade = 1.15, preco = 5000, moeda = 'orb', semIvs = false } = {}) {
  const ivs = Object.fromEntries(STATS.map((k) => [k, 1 + Math.floor(rnd() * 32)]));
  const ficha = { id: 900000 + idAnuncio, speciesId: esp.pokeId, nome: esp.name, level: nivel, shiny, potencia, quality: qualidade, ...(semIvs ? {} : { ivs }) };
  anunciosMercado.push({ id: idAnuncio++, ficha, preco, moeda, vendedor: 'Vendedor' + (idAnuncio % 23), estado: 'aberto' });
}
// Os de sempre para conferir: um Riolu (Lucario e Mega Lucario, Lutador), um Machop, um Charmander (duas megas), um
// Eevee shiny (ramos), um Aggron shiny, um Magikarp.
for (const [nome, op] of [['riolu', { nivel: 40, preco: 3000 }], ['machop', { nivel: 220, preco: 900 }], ['charmander', { nivel: 15, preco: 12000 }],
  ['eevee', { nivel: 60, shiny: true, preco: 45000 }], ['aron', { nivel: 30, shiny: true, preco: 30000 }], ['magikarp', { nivel: 5, preco: 300, moeda: 'gold' }],
  ['lucario', { nivel: 900, potencia: 5, qualidade: 1.6, preco: 80000 }], ['machamp', { nivel: 1200, preco: 25e6, moeda: 'gold', semIvs: true }]]) {
  const esp = porNome.get(nome);
  assert.ok(esp, `espécie ${nome} não encontrada`);
  anuncio(esp, op);
}
const todas = [...jogo.especies.values()].filter((e) => e.pokeId < 2000 && (e.attacks ?? []).length);
for (let i = 0; i < 600; i++) {
  const esp = todas[Math.floor(rnd() * todas.length)];
  const moeda = rnd() < 0.55 ? 'orb' : 'gold';
  anuncio(esp, { nivel: Math.max(1, Math.round(Math.exp(rnd() * Math.log(2500)))), potencia: rnd() < 0.08 ? 5 : 1 + Math.floor(rnd() * 3), shiny: rnd() < 0.06,
    qualidade: 0.85 + rnd() * 0.9, preco: Math.round(moeda === 'orb' ? 500 + rnd() * 20000 : 1e6 + rnd() * 60e6), moeda });
}
const favoritos = [1, 2, 4, 7, 50, 51];
const favEspecies = [porNome.get('gible').pokeId, porNome.get('bagon').pokeId];
for (const n of ['gible', 'bagon']) anuncio(porNome.get(n), { nivel: 80, preco: 7000 });

const POR_PAGINA = 30;
const tiposDe = (e) => [e.type1, e.type2].filter(Boolean);
const passa = (a, { especieId = 0, moeda = '', elementos = [], soShiny = false, soP5 = false }) => (!especieId || a.ficha.speciesId === especieId) && (!moeda || a.moeda === moeda)
  && (!elementos.length || elementos.some((t) => tiposDe(jogo.especies.get(a.ficha.speciesId)).includes(t))) && (!soShiny || a.ficha.shiny) && (!soP5 || a.ficha.potencia >= 5);
let consultas = 0;
const mercado = {
  async especies(op) {
    consultas++;
    const grupos = new Map();
    for (const a of anunciosMercado.filter((x) => passa(x, op))) {
      const g = grupos.get(a.ficha.speciesId) ?? { speciesId: a.ficha.speciesId, anuncios: 0, minGold: null, minOrb: null };
      g.anuncios++;
      if (a.moeda === 'orb') g.minOrb = Math.min(g.minOrb ?? Infinity, a.preco); else g.minGold = Math.min(g.minGold ?? Infinity, a.preco);
      grupos.set(a.ficha.speciesId, g);
    }
    const linhas = [...grupos.values()];
    return { aba: 'especies', linhas: linhas.slice(op.pagina * POR_PAGINA, (op.pagina + 1) * POR_PAGINA), total: linhas.length, pagina: op.pagina };
  },
  async listar(op) {
    consultas++;
    const l = anunciosMercado.filter((a) => passa(a, op)).sort((a, b) => b.ficha.potencia - a.ficha.potencia || b.ficha.quality - a.ficha.quality);
    return { aba: 'vitrine', linhas: l.slice(0, POR_PAGINA), total: l.length, pagina: 0 };
  },
  async favoritos() { consultas++; return { aba: 'favoritos', linhas: anunciosMercado.filter((a) => favoritos.includes(a.id)) }; },
  async itens() { consultas++; return { aba: 'itens', resumo: resumoItens, medias: mediasItens }; },
};

const criarScout = new Function(fs.readFileSync(path.join(raiz, 'src', 'PokeIdleDeck', 'Scout.js'), 'utf8') + '\nreturn criarScout;')();
const novo = (extra = {}) => criarScout({ jogo, ginasios, evolucoes, ramificadas, megas, mercado, pedras, nomeItem, farm, esperar: async () => {}, ...extra });

// ---- testes das peças --------------------------------------------------------------------------
{
  const I = novo()._interno;
  const nomes = (id, shiny = false) => I.formasDe(jogo.especies.get(id), shiny).map((f) => f.nome ?? f.esp.name + (f.bloqueio ? ' ✗' : ''));
  const riolu = I.formasDe(porNome.get('riolu'), false).map((f) => f.esp.name);
  console.log('formas do Riolu:', I.formasDe(porNome.get('riolu'), false).map((f) => f.esp.name + (f.bloqueio ? ` (${f.bloqueio})` : '')).join(', '));
  assert.ok(riolu.includes('Lucario') && riolu.some((n) => /Mega Lucario/.test(n)), 'o Riolu tem o Lucario e a Mega Lucario');
  const ancient = I.formasDe(porNome.get('ancient pupitar'), false).map((f) => f.esp.name);
  assert.deepEqual(ancient, ['Ancient Pupitar'], 'a variante de Outland não evolui (o servidor recusa)');
  assert.ok(I.formasDe(porNome.get('riolu'), false).filter((f) => f.passos.length).every((f) => /Nv 2/.test(f.bloqueio ?? '')), 'o Lucario só no Nv 2000 fica travado no 1500');
  const charm = I.formasDe(porNome.get('charmander'), false).map((f) => f.esp.name);
  console.log('formas do Charmander:', charm.join(', '));
  assert.ok(charm.filter((n) => /Mega Charizard/.test(n)).length === 2, 'o Charmander tem as duas megas do Charizard');
  const lucarioMega = I.formasDe(porNome.get('riolu'), true).find((f) => f.mega);
  assert.ok(lucarioMega.mega.pedra.nome.startsWith('Shiny'), 'shiny usa a pedra de mega shiny');
  assert.ok(I.formasDe(porNome.get('riolu'), true)[1].passos[0].pedra.nome.includes('Shiny Stone'), 'shiny evolui com Shiny Stone');
  console.log('formas do Eevee:', nomes(porNome.get('eevee').pokeId).length, '· Aron shiny:', I.formasDe(porNome.get('aron'), true).map((f) => f.esp.name + (f.bloqueio ? ' ✗' : '')).join(', '));
  // A régua: a nota da Mega Lucario é melhor que a do Riolu parado.
  I.montarRegua();
  const ref = I.NASC_REF;
  assert.ok(I.pvp(ref, porNome.get('lucario')) > I.pvp(ref, porNome.get('riolu')), 'Lucario mais forte que Riolu');
  assert.ok(I.pve(ref, porNome.get('lucario')) > I.pvp(ref, porNome.get('lucario')), 'PvE no 1500 > PvP no 423');
  // O custo: anúncio em gemas + Shiny Stone em gemas + pedra comum em ouro.
  const fo = I.formasDe(porNome.get('riolu'), false).find((f) => f.mega);
  const c = I.custoDe(fo, { preco: 1000, moeda: 'orb' }, resumoItens);
  console.log('custo Riolu → Mega Lucario (anúncio de 1.000 gemas):', JSON.stringify(c));
  assert.equal(c.pedras.length, 2);
  // A Lucarionite (itemId 300 + k) a 9.000 gemas perde para 10 fragmentos de 500.
  assert.equal(c.pedras[1].via, 'fragmentos', 'mega pelos fragmentos quando sai mais barato');
  assert.equal(c.pedras[1].preco, 5_000);
  // Shiny: a Shiny Stone (2.500) pronta; a mega shiny sem a pedra à venda sai pelos fragmentos de 4.000 (10 por padrão).
  const foS = I.formasDe(porNome.get('charmander'), true).find((f) => f.mega);
  const cS = I.custoDe(foS, { preco: 1000, moeda: 'orb' }, resumoItens, mediasItens);
  console.log('custo Charmander shiny → mega:', JSON.stringify(cS.pedras));
  assert.ok(cS.pedras.at(-1).via === 'fragmentos' || cS.pedras.at(-1).via === 'pedra', 'mega shiny com preço');
  // Sem a Shiny Stone nem o fragmento à venda: fica faltando, com a média de 7 dias dos fragmentos como pista.
  const semShinyStone = Object.fromEntries(Object.entries(resumoItens).filter(([id]) => !(id >= 200 && id < 300)));
  const cF = I.custoDe(foS, { preco: 1000, moeda: 'orb' }, semShinyStone, mediasItens);
  assert.ok(cF.faltam >= 1 && cF.pedras[0].media?.via === 'fragmentos' && cF.pedras[0].media.preco === 3_000, 'média dos fragmentos como pista');
  // O em campo: a mesma conta de força, no nível dele e no 1500.
  const at = I.medirAtivo({ speciesId: porNome.get('gyarados').pokeId, nome: 'Gyarados', level: 700, potencia: 3, quality: 1.3, ivs: Object.fromEntries(STATS.map((k) => [k, 25])) });
  console.log('em campo:', JSON.stringify(at));
  assert.ok(at.no1500.pve > at.agora.pve && at.agora.pvp > 0, 'em campo medido');
  // Sem forma shiny no destino: shiny não evolui.
  const semShiny = novo({ shinyLooks: { 1: 1 } })._interno.formasDe(porNome.get('riolu'), true);
  assert.ok(semShiny.filter((f) => f.passos.length).every((f) => f.bloqueio), 'shiny sem forma shiny no destino fica bloqueado');
}

// ---- a análise inteira ---------------------------------------------------------------------------
const filtro = { origem: args.origem === 'favoritos' ? 'favoritos' : 'mercado', tipo: typeof args.tipo === 'string' ? args.tipo.toUpperCase() : '',
  moeda: '', precoMax: { orb: args.gemas === undefined ? null : Number(args.gemas), gold: args.ouro === undefined ? null : Number(args.ouro) },
  shiny: typeof args.shiny === 'string' ? args.shiny : '', soP5: !!args.p5, soMega: !!args.mega };
const t0 = performance.now();
const ativo = { speciesId: porNome.get('gyarados').pokeId, nome: 'Gyarados', level: 700, potencia: 3, quality: 1.3, ivs: Object.fromEntries(STATS.map((k) => [k, 25])) };
const r = await novo().analisar({ filtro, favEspecies, ativo });
assert.ok(r.ativo?.no1500?.pvp > 0, 'o em campo vem no resultado');
assert.ok(r.ok, r.motivo);
const fmt = (v) => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v));
console.log(`\nfiltro ${JSON.stringify(filtro)}`);
console.log(`espécies: ${r.especiesNoMercado} no Mercado, ${r.especiesLidas} lidas (${r.especiesDeFora} de fora) · anúncios: ${r.lidos} lidos, ${r.candidatos.length} na lista`
  + ` · ${consultas} consultas · régua de ${r.regua.formas} formas em ${r.diag.msRegua} ms · farm ${r.diag.farm} em ${r.diag.msFarm} ms · total ${Math.round(performance.now() - t0)} ms\n`);
for (const x of r.candidatos.slice(0, 15)) {
  const fo = x.formas[x.melhorPvp], fe = x.formas[x.melhorPve];
  const tot = Object.entries(fo.custo.total).filter(([, v]) => v).map(([m, v]) => `${fmt(v)} ${m}`).join(' + ');
  console.log(`${(x.shiny ? '✨' : '') + x.nome} Nv${x.nivel} P${x.potencia} Q${x.qualidade?.toFixed(2)} ${x.tipos.join('/')} | PvP ${fo.notaPvp.grau} ${fmt(fo.pvp)} como ${fo.nome}`
    + ` (×${fo.nascPvp?.toFixed(2)} nasc, golpe ${fo.golpePvp?.nome}) | PvE ${fe.notaPve.grau} ${fmt(fe.pve)} como ${fe.nome}${fe.farm ? ` ${fmt(fe.farm.xpH)} XP/h ${fe.farm.hunt}` : ''}`
    + ` | ${fo.evolucoes.map((e) => e.pedra).concat(fo.mega ? [fo.mega.pedra.nome] : []).join(' + ') || 'sem pedras'} | total ${tot}${fo.custo.faltam ? ` (${fo.custo.faltam} sem anúncio)` : ''}`);
}
for (const x of r.candidatos) {
  if (filtro.tipo) assert.ok(x.tipos.includes(filtro.tipo), 'fora do tipo');
  if (filtro.shiny === 'so') assert.ok(x.shiny);
  if (filtro.shiny === 'sem') assert.ok(!x.shiny);
  if (filtro.soMega) assert.ok(x.formas.some((f) => f.mega && !f.bloqueio));
  if (filtro.origem === 'favoritos') assert.ok(favoritos.includes(x.id) || favEspecies.includes(x.especieId), 'fora dos favoritos');
  for (const f of x.formas) assert.ok(f.pvp >= 1 && f.pve >= f.pvp, 'força estranha');
}
if (typeof args.json === 'string') {
  fs.writeFileSync(args.json, JSON.stringify({ ...r, conta: 'Teste' }));
  console.log('resultado gravado em', args.json);
}
console.log('\nOK');
