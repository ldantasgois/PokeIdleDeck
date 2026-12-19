// Prévia do Painel com dados inventados, para testar mudanças de visual sem o deck nem as contas.
// Uso: node tools/previa/gerar.js  →  abra http://localhost:8765/ no navegador.
// No console da página, mandar({ t: 'conta', i, nome, cor, dados }) simula o que o deck envia.
const fs = require('fs');
const path = require('path');
let h = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'PokeIdleDeck', 'Panel.html'), 'utf8');
const pre = `<script>
const _et = new EventTarget(); window.chrome = { webview: { addEventListener: (t, f) => _et.addEventListener(t, f), postMessage: () => {} } };
window.mandar = (data) => { const e = new Event('message'); e.data = data; _et.dispatchEvent(e); };
</script>`;
h = h.replace('<script>', pre + '<script>');
const post = `<script>
const A = 'https://pokeidle.io';
const M = { ouro: A + '/assets/site/assets/ui/moeda-ouro.png', diamante: A + '/img/moeda-diamante.png', gema: A + '/img/moeda-gema.png' };
const bola = (id, nome, arq, qtd) => ({ id, nome, qtd, icone: A + arq, chance: 1 });
const bolas = [bola(1, 'Poké Ball', '/assets/site/assets/ui/ball-poke.png', 43), bola(2, 'Great Ball', '/assets/site/assets/ui/ball-great.png', 842), bola(4, 'Ultra Ball', '/assets/site/assets/ui/ball-ultra.png', 4656)];
const curas = [{ id: 200, nome: 'Small Potion', qtd: 50, icone: A + '/assets/site/assets/markitems/small_potion.png' }];
const revives = [{ id: 205, nome: 'Revive', qtd: 4, icone: A + '/assets/site/assets/markitems/revive.png' }];
const base = [{ id: 'vip', nome: 'VIP', tr: 1.5, pk: 1.5, restaMs: 22 * 864e5 }, { id: 'guildBoost', nome: 'Boost da Guild', tr: 1.1, pk: 1.1, restaMs: 7 * 864e5 }, { id: 'evento', nome: 'Evento', tr: 1.25, pk: 1.25, restaMs: 3 * 36e5 }];
const sessao = { ms: 2800000, xpTreinador: 18563820, xpTreinadorH: 23.8e6, xpPokemon: 18563820, xpPokemonH: 23.8e6, gold: 551132, goldH: 706e3, abates: 653, abatesH: 836, capturas: 3, shinies: 0, shiniesVistos: 0,
  drops: [{ nome: 'Bronze Boss Token', qtd: 1, icone: A + '/assets/site/assets/items/bronze_boss_token.png' }, { nome: 'Key Fragment', qtd: 0, icone: A + '/assets/site/assets/items/xx.png' }],
  shinyAqui: true, shinies: 0, shiniesVistos: 2, ultimoShiny: { nome: 'Smoochum', quando: Date.now() - 3600000, desfecho: 'fugiu' }, custos: { bolas: [{ nome: 'Ultra Ball', qtd: 53, icone: A + '/assets/site/assets/ui/ball-ultra.png' }], pocoes: [], revives: [], tokens: [], total: 59765, totalH: 77e3 }, lucro: 491367, lucroH: 629e3 };
function dados(n, extra) {
  return Object.assign({ pronto: true, nick: n, level: 492, xp: 5, xpNivel: 0, xpProximo: 10, gold: 162430000, diamantes: 7, gemas: 405, moedas: M, vip: true,
    hunt: { slug: 'ancient_pupitar', nome: 'Ancient Pupitar', area: 'outland', nivel: 150 }, outlandTier: 1, noCentro: false, travado: false,
    ativo: { nome: 'Venusaur', level: 492, hp: 6651, maxHp: 11892, xp: 5, xpNivel: 0, xpProximo: 10, shiny: false, tipos: ['GRASS', 'POISON'] },
    anuncios: [{ quando: Date.now() - 600000, tipo: 'shiny', nick: 'Velho', nome: 'Pidgey', pokemonId: 5 }], auto: { semParar: true, pocao: true, hpLimiar: 0.4, ballIds: [4], potionIds: [200], reviveIds: [205] },
    chips: { bolas, curas, revives }, estoque: { pocoes: [{ id: 205, nome: 'Revive', qtd: 4, tipo: 'revive', marcada: true }], bolas: [] }, sessao, capturas: [], menu: [],
    bonusXp: { tr: 2.0625, pk: 2.0625, partes: base, apagados: [{ id: 'boostXp', nome: 'XP Boost' }, { id: 'twitch', nome: 'Twitch' }, { id: 'kick', nome: 'Kick' }] },
    sugestao: { hunt: { slug: 'ancient_pupitar', nome: 'Ancient Pupitar', regiao: 'outland', nivel: 150, xpH: 27e6, ouroH: 8e5 }, farm: { slug: 'hard_golem', nome: 'Hard Golem', regiao: 'outland', nivel: 150, xpH: 2e7, ouroH: 921e3 } } }, extra);
}
mandar({ t: 'init', contas: 4, reserva: 1000000 });
const cfg = { autoRestock: true, pocaoMin: 100, pocaoCompra: 4900, bolaMin: 100, bolaCompra: 9900, reviveMin: 5, reviveCompra: 45 };
for (let i = 0; i < 4; i++) mandar({ t: 'config', i, cfg });
mandar({ t: 'conta', i: 0, nome: 'Conta 1', cor: '#3ecf5a', dados: dados('Ana') });
mandar({ t: 'conta', i: 1, nome: 'Conta 2', cor: '#3ecf5a', dados: dados('Beto', { chips: { bolas: [...bolas, ...bolas.map((b) => ({ ...b, id: b.id + 10 }))], curas: [...curas, ...curas.map((c) => ({ ...c, id: 201 })), ...curas.map((c) => ({ ...c, id: 202 }))], revives }, sugestao: { hunt: { slug: 'magma', nome: 'Magma Magcargo', regiao: 'outland', nivel: 150, xpH: 26.5e6, pulou: { nome: 'Psy Jynx' } }, farm: { slug: 'ancient_pupitar', nome: 'Ancient Pupitar', regiao: 'outland', nivel: 150, ouroH: 953e3 } } }) });
mandar({ t: 'conta', i: 2, nome: 'Conta 3', cor: '#3ecf5a', dados: dados('NickComprido', { sugestao: { erro: 'a extensão /hunt não está carregada nesta conta' } }) });
mandar({ t: 'conta', i: 3, nome: 'Conta 4', cor: '#3ecf5a', dados: dados('Duda', { sessao: null, sugestao: null }) });
</script>`;
{ const k = h.lastIndexOf('</body>'); h = h.slice(0, k) + post + h.slice(k); }
fs.writeFileSync(path.join(__dirname, 'painel-previa.html'), h);
require('http').createServer((q, r) => { const json = /^\/(oficial|vale|quanto|scout)\.json$/.exec(q.url); if (json && fs.existsSync(__dirname + q.url)) { r.setHeader('content-type', 'application/json'); return r.end(fs.readFileSync(__dirname + q.url)); } r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(__dirname + '/painel-previa.html')); }).listen(8765);
console.log('servindo');
