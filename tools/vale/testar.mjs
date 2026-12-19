// Banco de testes do "Vale a pena?" (src/PokeIdleDeck/ValeApena.js) fora do jogo e fora do deck.
//
// Carrega o motor da extensão /hunt (do Chrome) e os módulos públicos do jogo (baixados uma vez para
// tools/vale/.jogo/), monta um Mercado de mentira com anúncios de verdade (os mais bem avaliados vendidos
// nos últimos 30 dias, da API pública do PokéIdle Hub) mais anúncios gerados, e roda a análise inteira.
//
// Uso: node tools/vale/testar.mjs [--pokemon "Scizor"] [--nivel 2640] [--treinador 3000] [--gemas 30000] [--ouro 0]
//      [--hunt <pasta da extensão /hunt>] [--baixar] (baixa os módulos do jogo de novo)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..', '..');
const cacheDir = path.join(aqui, '.jogo');
const args = Object.fromEntries(process.argv.slice(2).map((a, i, l) => a.startsWith('--') ? [a.slice(2), l[i + 1]?.startsWith('--') || l[i + 1] == null ? true : l[i + 1]] : null).filter(Boolean));

const pastaHunt = args.hunt ?? (() => {
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'User Data', 'Default', 'Extensions', 'mhnplloljgchpfpcpbhmcokmnefodjnh');
  const versoes = fs.existsSync(base) ? fs.readdirSync(base).sort() : [];
  return versoes.length ? path.join(base, versoes.at(-1)) : null;
})();

// ---- os módulos do jogo, espelhados -----------------------------------------------------------
const MODULOS = ['shared/pokemon-nivel-treinador.mjs', 'shared/reduzir-nivel.mjs', 'shared/cooldown-golpes.mjs', 'shared/golpes-especiais.mjs', 'shared/golpes-planilhas.mjs', 'shared/outland.mjs',
  'shared/herdar-base-outland.mjs', 'shared/megas.mjs', 'shared/evolucoes-cruzadas.mjs',
  'shared/alias-item.mjs', 'shared/tm-elemental.mjs', 'shared/recompensa-hunt.mjs', 'shared/ajustes-especie-espelho.mjs',
  'shared/venda-npc-item.mjs', 'hunt-analyser.mjs', 'shared/nota-pokemon.mjs', 'shared/mistico.mjs', 'shared/boost-atrasados.mjs',
  'shared/evolucoes-ramificadas.mjs', 'assets/creatures.json', 'assets/creatures-novos.json', 'assets/creatures-outland-novos.json',
  'assets/creatures-audit-overrides.json', 'assets/creatures-formas.json', 'assets/items.json'];
const HUB = { 'hub/hunts.json': 'https://pokeidle-gg.pages.dev/data/jogo/hunts.json', 'hub/constantes.json': 'https://pokeidle-gg.pages.dev/data/jogo/constantes.json',
  'hub/apice.json': 'https://pokeidle-gg.pages.dev/api/mercado/apice?dias=30' };

async function espelhar() {
  const feitos = new Set();
  const baixar = async (rel) => {
    if (feitos.has(rel)) return;
    feitos.add(rel);
    const r = await fetch('https://pokeidle.io/' + rel, { cache: 'no-cache' });
    if (!r.ok) { console.warn('  sem', rel, r.status); return; }
    const txt = await r.text();
    // Tudo em raiz/ (a "raiz do site"); os módulos da raiz importam `../shared/…`, que no site não sobe
    // acima da raiz — por isso shared/ vai também um nível acima.
    for (const destino of [path.join(cacheDir, 'raiz', rel), ...(rel.startsWith('shared/') ? [path.join(cacheDir, rel)] : [])]) {
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, txt);
    }
    if (!/\.m?js$/.test(rel)) return;
    for (const m of txt.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g)) {
      const esp = m[1] ?? m[2] ?? m[3];
      if (esp?.startsWith('.')) await baixar(new URL(esp, 'https://pokeidle.io/' + rel).pathname.slice(1));
    }
  };
  // E os que a extensão instalada pede (a lista dela cresce com o jogo).
  const game = pastaHunt ? fs.readFileSync(path.join(pastaHunt, 'src', 'game.js'), 'utf8') : '';
  const doHunt = [...game.matchAll(/'((?:shared\/)?[\w-]+\.mjs)'/g)].map((m) => m[1]);
  for (const r of new Set([...MODULOS, ...doHunt])) await baixar(r);
  for (const [rel, url] of Object.entries(HUB)) {
    const r = await fetch(url);
    fs.mkdirSync(path.dirname(path.join(cacheDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(cacheDir, rel), await r.text());
  }
  console.log(`módulos do jogo espelhados: ${feitos.size} arquivos`);
}
if (args.baixar || !fs.existsSync(path.join(cacheDir, 'hub', 'apice.json'))) await espelhar();
const lerJson = (rel) => JSON.parse(fs.readFileSync(path.join(cacheDir, rel), 'utf8'));

// ---- a página de mentira: location, fetch de arquivo, document -----------------------------------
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

// ---- a extensão /hunt ------------------------------------------------------------------------
assert.ok(pastaHunt && fs.existsSync(path.join(pastaHunt, 'src', 'engine.js')), 'extensão /hunt não encontrada (use --hunt <pasta>)');
// Desde a 1.0.6, os módulos do jogo vêm no pacote da extensão (boot.js + jogo-bundle.js), não do site.
for (const arq of ['boot.js', 'jogo-bundle.js', 'game.js', 'ritmo.js', 'engine.js'].filter((a) => fs.existsSync(path.join(pastaHunt, 'src', a)))) vm.runInThisContext(fs.readFileSync(path.join(pastaHunt, 'src', arq), 'utf8'), { filename: arq, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
const P = globalThis.__pokeidleHunt;
const t0 = performance.now();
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
console.log(`catálogo do jogo: ${jogo.especies.size} espécies em ${Math.round(performance.now() - t0)} ms`);

const imp = (rel) => import(`${origem}/${rel}`);
const [notaMod, mistico, evolucoes, ramificadas, atrasados, nivelTreinadorMod, reduzir] = await Promise.all(
  ['shared/nota-pokemon.mjs', 'shared/mistico.mjs', 'shared/evolucoes-cruzadas.mjs', 'shared/evolucoes-ramificadas.mjs', 'shared/boost-atrasados.mjs',
    'shared/pokemon-nivel-treinador.mjs', 'shared/reduzir-nivel.mjs'].map(imp));

// ---- hunts e constantes (o snapshot do Hub, no formato do welcome) -----------------------------
const consts = lerJson('hub/constantes.json');
const remap = jogo.mod.outland;
const hunts = (lerJson('hub/hunts.json').hunts ?? []).map((h) => ({ ...h, area: h.regiao,
  especies: (h.especies ?? []).map((e) => ({ ...e, pokeId: remap.isOutlandPokeIdLegado?.(e.pokeId) ? remap.remapOutlandPokeId(e.pokeId) : e.pokeId })) }))
  .filter((h) => h.especies.length && h.especies.every((e) => jogo.especies.has(e.pokeId)));
const nivelTreinador = Number(args.treinador ?? 3000);
const ctx = {
  mod: jogo.mod, especies: jogo.especies, precoItem: new Map(jogo.precoItem), hunts,
  consts: { tabelaTipos: consts.tabelaTipos, tiposBoost: consts.tiposBoost, ampliacaoHunt: consts.cliente?.ampliacaoHunt,
    multHpSelvagem: consts.cliente?.multHpSelvagem, multDanoSelvagem: consts.cliente?.multDanoSelvagem },
  eu: { level: nivelTreinador }, geo: () => null, ritmoMedido: () => null, ritmo: P.ritmo ?? null, huntsDoJogo: hunts,
};
console.log(`hunts: ${hunts.length} · treinador Nv ${nivelTreinador}`);

const criarValeApena = new Function(fs.readFileSync(path.join(raiz, 'src', 'PokeIdleDeck', 'ValeApena.js'), 'utf8') + '\nreturn criarValeApena;')();
const porNome = new Map([...jogo.especies.values()].map((e) => [e.name.toLowerCase(), e]));
const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];

// ---- o Mercado de mentira ----------------------------------------------------------------------
// Anúncios reais vendidos (espécie, nível, shiny, potência, IV somado, preço) + gerados para mais espécies.
let semente = 7;
const rnd = () => ((semente = (semente * 16807) % 2147483647) / 2147483647);
const ivsDe = (soma) => { const base = Math.max(1, Math.min(32, Math.round(soma / 6))); return Object.fromEntries(STATS.map((k) => [k, Math.max(1, Math.min(32, base + Math.round((rnd() - 0.5) * 8)))])); };
let idAnuncio = 1;
const anunciosMercado = [];
const vale0 = criarValeApena({ P, jogo, ctx, xpTotal: atrasados.xpTotalDoNivel, nota: notaMod, mistico, evolucoes, ramificadas, mercado: {} });
function anuncio(esp, { nivel, shiny = false, potencia = 1, iv = 96, qualidade = 1.15, preco, moeda, aoe = false, comStats = true }) {
  const ficha = { id: 900000 + idAnuncio, speciesId: esp.pokeId, nome: esp.name, level: nivel, shiny, potencia, quality: qualidade, ivs: ivsDe(iv), tmAoe: aoe };
  if (comStats) ficha.stats = vale0._interno.statsFormula(esp, ficha, nivel);
  anunciosMercado.push({ id: idAnuncio++, ficha, preco, moeda, vendedor: 'Vendedor' + (idAnuncio % 37), estado: 'aberto' });
}
for (const v of lerJson('hub/apice.json').melhores ?? []) {
  const esp = porNome.get(String(v.especie).toLowerCase());
  if (!esp) continue;
  anuncio(esp, { nivel: v.nivel, shiny: v.shiny, potencia: v.potencia, iv: v.iv ?? 96, qualidade: v.qualidade ?? 1 + rnd() * 0.6,
    preco: v.preco?.unit ?? 1000, moeda: v.preco?.moeda === 'gema' ? 'orb' : 'gold' });
}
const reais = anunciosMercado.length;
// Gerados: espécies variadas, uns caros "sem noção", uns P5, uns com AoE, estágios iniciais que evoluem.
const todas = [...jogo.especies.values()].filter((e) => e.pokeId < 2000 && (e.attacks ?? []).length);
for (let i = 0; i < 700; i++) {
  const esp = todas[Math.floor(rnd() * todas.length)];
  const moeda = rnd() < 0.55 ? 'orb' : 'gold';
  const pot = rnd() < 0.08 ? 5 : 1 + Math.floor(rnd() * 3);
  const caro = rnd() < 0.15;
  const nivel = Math.max(1, Math.round(Math.exp(rnd() * Math.log(3500))));
  const base = moeda === 'orb' ? 800 + rnd() * 9000 : 2e6 + rnd() * 80e6;
  anuncio(esp, { nivel, potencia: pot, shiny: rnd() < 0.05, iv: 40 + Math.round(rnd() * 140), qualidade: 0.85 + rnd() * 0.9,
    preco: Math.round(base * (caro ? 8 : 1) * (pot === 5 ? 3 : 1)), moeda, aoe: rnd() < 0.05, comStats: rnd() < 0.85 });
}
console.log(`Mercado de teste: ${anunciosMercado.length} anúncios (${reais} reais, vendidos nos últimos 30 dias)`);

const POR_PAGINA = 30;
const valorCriterio = (a, c) => ({ nivel: a.ficha.level, potencia: a.ficha.potencia, qualidade: a.ficha.quality, iv: STATS.reduce((s, k) => s + a.ficha.ivs[k], 0) })[c] ?? 0;
const mercado = {
  async especies(pagina) {
    const grupos = new Map();
    for (const a of anunciosMercado) {
      const g = grupos.get(a.ficha.speciesId) ?? { speciesId: a.ficha.speciesId, anuncios: 0, minGold: null, minOrb: null, shinys: 0, temP5: false, temTmAoe: false };
      g.anuncios++;
      if (a.moeda === 'orb') g.minOrb = Math.min(g.minOrb ?? Infinity, a.preco); else g.minGold = Math.min(g.minGold ?? Infinity, a.preco);
      if (a.ficha.shiny) g.shinys++;
      if (a.ficha.potencia >= 5) g.temP5 = true;
      if (a.ficha.tmAoe) g.temTmAoe = true;
      grupos.set(a.ficha.speciesId, g);
    }
    const linhas = [...grupos.values()];
    return { aba: 'especies', linhas: linhas.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA), total: linhas.length, pagina };
  },
  async listar({ especieId = 0, moeda = '', criterios = [], soP5 = false, soTmAoe = false, pagina = 0, nivelMax = '' }) {
    let l = anunciosMercado.filter((a) => (!especieId || a.ficha.speciesId === especieId) && (!moeda || a.moeda === moeda)
      && (!nivelMax || a.ficha.level <= Number(nivelMax))
      && (!soP5 || a.ficha.potencia >= 5) && (!soTmAoe || a.ficha.tmAoe));
    l = l.sort((a, b) => { for (const c of criterios) { const d = valorCriterio(b, c) - valorCriterio(a, c); if (d) return d; } return a.preco - b.preco; });
    return { aba: 'vitrine', linhas: l.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA), total: l.length, pagina };
  },
};

// ---- o seu pokémon -----------------------------------------------------------------------------
const espMeu = porNome.get(String(args.pokemon ?? 'Scizor').toLowerCase());
assert.ok(espMeu, 'espécie do seu pokémon não encontrada');
const nivelMeu = Number(args.nivel ?? 2640);
const nascMeu = { ivs: Object.fromEntries(STATS.map((k) => [k, 22])), quality: 1.3, potencia: 2, shiny: false };
const meu = { id: 1, speciesId: espMeu.pokeId, nome: espMeu.name, level: nivelMeu, ...nascMeu, tipos: [espMeu.type1, espMeu.type2].filter(Boolean),
  stats: vale0._interno.statsFormula(espMeu, nascMeu, nivelMeu) };

// ---- testes das peças --------------------------------------------------------------------------
const I = vale0._interno;
{
  const treecko = porNome.get('treecko');
  const cams = I.caminhos(treecko.pokeId, 5000).map((c) => c.map((e) => `${jogo.especies.get(e.pokeId).name}@${e.nivel}`).join(' → '));
  console.log('caminhos do Treecko:', cams);
  assert.ok(cams.some((c) => c.includes('Sceptile')), 'o Treecko deveria chegar ao Sceptile');
  const ancient = [...jogo.especies.values()].find((e) => e.name === 'Ancient Pupitar');
  if (ancient) assert.ok(I.caminhos(ancient.pokeId, 9000).every((c) => c.length === 1), 'a variante de Outland não evolui (o servidor recusa)');
  const eevee = porNome.get('eevee');
  console.log('finais do Eevee:', I.caminhos(eevee.pokeId, 9000).filter((c) => c.length > 1).map((c) => jogo.especies.get(c.at(-1).pokeId).name).join(', '));
  const sceptile = porNome.get('sceptile');
  console.log(`golpes de 600 — Treecko: ${(treecko.attacks ?? []).filter((g) => g.power >= 600).length}, Sceptile: ${(sceptile.attacks ?? []).filter((g) => g.power >= 600).length}`);
  const d = I.degraus(80, 2640, [{ pokeId: 1, nivel: 0 }, { pokeId: 2, nivel: 1125 }]);
  assert.ok(d.includes(1125) && d.includes(1124) && d[0] === 80 && d.at(-1) === 2640, 'degraus com o nível da evolução');
  const nota = I.notaVale(1.5, 2, 0);
  assert.ok(nota > 5 && nota < 10, 'nota no meio da escala');
  assert.equal(I.notaVale(0.5, 2, 0), 0);
  assert.equal(I.notaVale(1, 2, 0), 5);
  // Monotonia: o mesmo anúncio rende mais (ou igual) num nível maior.
  const a = { a: { id: 'x', preco: 1, moeda: 'orb' }, ...I.prepararAnuncio({ id: 'x', ficha: { speciesId: espMeu.pokeId, level: 500, potencia: 1, quality: 1.1, ivs: nascMeu.ivs }, preco: 1, moeda: 'orb' }) };
  assert.ok(a.esp, 'prepararAnuncio');
}

// ---- a análise inteira ---------------------------------------------------------------------------
const limite = { orb: args.gemas === undefined ? 30000 : Number(args.gemas), gold: args.ouro === undefined ? 150e6 : Number(args.ouro) };
// --calado: o Mercado não responde (a análise tem de parar logo, com o motivo); com --so-grade, só a lista de anúncios cala.
const mercadoCalado = { especies: async (p) => (args['so-grade'] ? mercado.especies(p) : null), listar: async () => null };
const vale = criarValeApena({ P, jogo, ctx, xpTotal: atrasados.xpTotalDoNivel, nota: notaMod, mistico, evolucoes, ramificadas,
  folgaNivel: nivelTreinadorMod.FOLGA_NIVEL_POKEMON, pisoReducao: (esp) => reduzir.pisoReducaoNivel(esp),
  mercado: args.calado ? mercadoCalado : mercado, esperar: async () => {}, progresso: () => {} });
const r = await vale.analisar({ meu, limite });
if (args.calado) {
  assert.equal(r.ok, false);
  assert.match(r.motivo, /não respondeu/);
  console.log('Mercado calado →', r.motivo, '\nOK');
  process.exit(0);
}
assert.ok(r.ok, r.motivo);
const fmt = (v) => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v));
const h = (x) => x == null ? '—' : x < 1 ? Math.round(x * 60) + 'min' : x < 48 ? x.toFixed(1) + 'h' : (x / 24).toFixed(1) + 'd';
console.log(`\nSeu ${r.meu.nome} Nv ${r.meu.nivel}: ${fmt(r.meu.xpH)} XP/h em ${r.meu.hunt?.nome} (golpes de 600: ${r.meu.golpes600})`);
console.log(`Limite: ${r.limite.orb ?? '∞'} gemas · ${r.limite.gold ?? '∞'} ouro`);
console.log(`Espécies: ${r.especiesNoMercado} no Mercado, ${r.especiesNoLimite} no limite, ${r.especiesLidas} lidas · anúncios: ${r.lidos} no limite, ${r.simulados} simulados, ${r.comSubida} com subida`);
console.log(`Diagnóstico: ${r.diag.consultas} consultas · ${r.diag.simulacoes} simulações em ${r.diag.msMotor} ms (${(r.diag.msMotor / Math.max(1, r.diag.simulacoes)).toFixed(1)} ms cada) · calibração ${r.diag.calibracao} · total ${r.ms} ms\n`);
for (const x of r.candidatos.slice(0, 18)) {
  const evo = x.evolucoes.length ? ' → ' + x.evolucoes.map((e) => `${e.nome}@${e.nivel}`).join(' → ') : '';
  console.log(`${x.nota.toFixed(1).padStart(4)} ${x.veredito.padEnd(24)} ${(x.shiny ? '✨' : '') + x.nome} Nv${x.nivel} P${x.potencia} Q${x.qualidade?.toFixed(2)} IVútil ${x.ivUtil?.valor}/96${evo}`
    + ` | ×${x.potencial.toFixed(2)} ${fmt(x.xpH)}/h | 600: ${x.golpes600.agora}→${x.golpes600.fim} | empate ${x.empate ? `Nv${x.empate.nivel} ${h(x.empate.horas)}` : '—'} retorno ${h(x.horasRetorno)}`
    + ` | ${fmt(x.preco)} ${x.moeda}${x.caro ? ' 💸' : ''}`);
}
// Conferência: o primeiro colocado refeito fora da análise (motor direto, todas as hunts liberadas).
{
  const x = r.candidatos[0];
  const a = anunciosMercado.find((y) => y.id === x.id);
  const c = vale._interno.prepararAnuncio(a);
  const esp = jogo.especies.get(porNome.get(x.final.toLowerCase())?.pokeId ?? c.esp.pokeId);
  const stats = vale._interno.statsDe(c, esp, x.nivelComparado);
  const pk = { ...a.ficha, speciesId: esp.pokeId, nome: esp.name, level: x.nivelComparado, stats, tipos: [esp.type1, esp.type2].filter(Boolean) };
  const lin = P.engine.analisar(pk, ctx).linhas.filter((l) => !l.inviavel && !l.umHit && !((l.mortesH ?? 0) >= 0.5));
  console.log(`\nConferência do 1º (${x.nome} como ${esp.name} Nv ${x.nivelComparado}): stats ${JSON.stringify(stats)} aoe=${a.ficha.tmAoe}`);
  for (const l of lin.slice(0, 3)) console.log(`   ${l.nome}@${l.nivel} ${fmt(l.xpPokemonH)}/h kph ${Math.round(l.kph)} xpKill ${Math.round(l.xpKill)} aoe ${!!l.aoe}`);
  assert.ok(Math.abs((lin[0]?.xpPokemonH ?? 0) - x.xpH) / Math.max(1, x.xpH) < 0.02, `o 1º não confere: análise ${fmt(x.xpH)} × direto ${fmt(lin[0]?.xpPokemonH ?? 0)}`);
}
// Sanidade do resultado.
for (const x of r.candidatos) {
  assert.ok(x.preco <= (x.moeda === 'orb' ? limite.orb : limite.gold), 'anúncio acima do limite');
  assert.ok(x.nota >= 0 && x.nota <= 10, 'nota fora da escala');
  if (r.tetoNivel) assert.ok(x.nivel <= r.tetoNivel, 'candidato acima do teto do treinador');
  if (x.subida && x.empate) assert.ok(x.empate.nivel >= x.nivel - 1 && x.empate.nivel <= x.nivelComparado + 1, 'empate fora da subida');
}
// --json <arquivo>: o resultado como o Painel recebe (para a prévia: tools/previa).
if (typeof args.json === 'string') {
  fs.writeFileSync(args.json, JSON.stringify({ ...r, conta: 'Teste', carteira: { ouro: 120e6, gemas: 12000 }, versao: 'teste' }));
  console.log('resultado gravado em', args.json);
}
console.log('\nOK');
