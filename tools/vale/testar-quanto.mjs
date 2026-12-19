// Banco de testes do "Quanto vale?" (src/PokeIdleDeck/QuantoVale.js), fora do jogo.
// Monta uma Tabela de preços de mentira em que o preço segue uma regra CONHECIDA (potência, qualidade, IV,
// nível, ruído) e confere se a estimativa chega perto do preço certo, a comissão, o shiny só em gemas, as
// regras de anúncio e a concorrência.
// Uso: node tools/vale/testar-quanto.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const criarQuantoVale = new Function(fs.readFileSync(path.join(raiz, 'src', 'PokeIdleDeck', 'QuantoVale.js'), 'utf8') + '\nreturn criarQuantoVale;')();
const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
let semente = Number(process.env.SEMENTE ?? 11);
const rnd = () => ((semente = (semente * 16807) % 2147483647) / 2147483647);
const ivs = (soma) => Object.fromEntries(STATS.map((k) => [k, Math.round(soma / 6)]));
const AGORA = Date.UTC(2026, 9, 20, 12);

// A regra do preço (ouro): base × potência × qualidade × IV × nível, com ±10% de ruído.
const MULT_P = [0, 1, 1.4, 2, 3.2, 7];
const precoCerto = ({ p, q, iv, nv }) => 20e6 * MULT_P[p] * (1 + (q - 1) * 1.5) * (1 + (iv - 96) / 120) * (1 + Math.log10(nv / 100) * 0.4);
const SCIZOR = 2212, OUTRO = 2213;
function venda(esp, t, moeda, diasAtras) {
  const preco = precoCerto(t) * (0.9 + rnd() * 0.2) / (moeda === 'orb' ? 1e6 / 4 : 1);
  return { tipo: 'pokemon', moeda, bruto: Math.round(preco), qtd: 1, em: AGORA - diasAtras * 864e5, vendedor: 'V', comprador: 'C',
    ficha: { speciesId: esp, nome: 'Furious Scizor', level: t.nv, potencia: t.p, quality: t.q, ivs: ivs(t.iv), shiny: !!t.shiny } };
}
const vendas = [];
for (let i = 0; i < 90; i++) {
  const t = { p: 1 + Math.floor(rnd() * 5), q: 0.9 + rnd() * 0.9, iv: 60 + Math.round(rnd() * 100), nv: Math.round(100 + rnd() * 600) };
  vendas.push(venda(SCIZOR, t, rnd() < 0.6 ? 'gold' : 'orb', rnd() * 30));
}
for (let i = 0; i < 20; i++) vendas.push(venda(OUTRO, { p: 5, q: 1.8, iv: 180, nv: 900 }, 'gold', 1)); // "Mega Scizor": nome parecido, outra espécie
const anuncios = [
  { id: 1, preco: 150e6, moeda: 'gold', estado: 'aberto', vendedor: 'A', ficha: { speciesId: SCIZOR, level: 380, potencia: 4, quality: 1.78, ivs: ivs(128) } },
  { id: 2, preco: 900e6, moeda: 'gold', estado: 'aberto', vendedor: 'B', ficha: { speciesId: SCIZOR, level: 100, potencia: 5, quality: 1.4, ivs: ivs(110) } },
];
const mercado = {
  async historico({ moeda, pagina }) {
    const l = vendas.filter((v) => v.moeda === moeda).sort((a, b) => b.em - a.em);
    return { aba: 'historicoGlobal', linhas: l.slice(pagina * 30, pagina * 30 + 30), temMais: l.length > (pagina + 1) * 30 };
  },
  async listar({ moeda }) { return { aba: 'vitrine', linhas: anuncios.filter((a) => a.moeda === moeda) }; },
};
const q = criarQuantoVale({ mercado, esperar: async () => {}, agora: () => AGORA });

// 1. O Scizor da pergunta: Nv 390, P4, Q 1,80, IV 130.
const alvo = { p: 4, q: 1.8, iv: 130, nv: 390 };
const pk = { id: 77, nome: 'Furious Scizor', speciesId: SCIZOR, level: 390, potencia: 4, quality: 1.8, ivs: ivs(130), nota: 4.34 };
const r = await q.avaliar({ pk, especie: { id: SCIZOR, nome: 'Furious Scizor' } });
assert.ok(r.ok);
const certo = precoCerto(alvo);
const erro = Math.abs(r.ouro.valor - certo) / certo;
console.log(`Ouro: valor ${(r.ouro.valor / 1e6).toFixed(0)} M (certo ${(certo / 1e6).toFixed(0)} M, erro ${(erro * 100).toFixed(0)}%) · faixa ${r.ouro.faixa.map((v) => (v / 1e6).toFixed(0)).join('–')} M`
  + ` · rápido ${(r.ouro.rapido / 1e6).toFixed(0)} M · recebe ${(r.ouro.voceRecebe / 1e6).toFixed(0)} M · ${r.ouro.vendas} vendas · confiança ${r.ouro.confianca}`);
console.log(`Gemas: valor ${r.gemas.valor} · faixa ${r.gemas.faixa.join('–')} · recebe ${r.gemas.voceRecebe} · ${r.gemas.vendas} vendas`);
assert.ok(erro < 0.3, 'a estimativa em ouro devia ficar perto do preço certo');
assert.ok(r.ouro.faixa[0] <= r.ouro.valor && r.ouro.valor <= r.ouro.faixa[1], 'o valor dentro da faixa');
assert.ok(r.ouro.rapido <= r.ouro.valor, 'a venda rápida não passa do valor');
assert.ok(r.ouro.rapido <= 150e6 * 0.97 + 1e5, 'a venda rápida fica abaixo do anúncio parecido mais barato (150 M)');
assert.equal(r.ouro.maisBaratoParecido.id, 1);
assert.equal(r.ouro.voceRecebe, r.ouro.valor - Math.round(r.ouro.valor * 0.15), 'comissão de 15% em ouro');
assert.ok(r.ouro.parecidas.every((x) => x.nivel > 0), 'as parecidas são da espécie certa');
assert.ok(!vendas.filter((v) => v.ficha.speciesId === OUTRO).some((v) => r.ouro.parecidas.some((x) => x.iv === 180 && x.nivel === 900)), 'Mega Scizor fora');

// 2. Comissão em gemas, por faixa.
const { comissao, podeAnunciar, tracos } = q._interno;
assert.equal(comissao(400, 'orb'), 52);     // 13%
assert.equal(comissao(3000, 'orb'), 300);   // 10%
assert.equal(comissao(10000, 'orb'), 750);  // 7,5%
assert.equal(comissao(3, 'orb'), 1);        // a Gema é inteira: arredonda para cima

// 3. Shiny só em gemas; regras de anúncio.
const rs = await q.avaliar({ pk: { ...pk, shiny: true }, especie: { id: SCIZOR, nome: 'Furious Scizor' } });
assert.equal(rs.ouro, null);
assert.ok(rs.soGemas);
assert.equal(podeAnunciar({}, tracos({ level: 30, potencia: 2 }), 4, false).ok, false);
assert.equal(podeAnunciar({}, tracos({ level: 30, potencia: 5 }), 2, false).ok, true);
assert.equal(podeAnunciar({}, tracos({ level: 80, potencia: 2 }), 3.2, false).ok, false);
assert.equal(podeAnunciar({}, tracos({ level: 10, potencia: 1 }), 1, true).ok, true);

// 4. Sem vendas da espécie: sem valor, mas com a concorrência.
const r0 = await q.avaliar({ pk: { ...pk, speciesId: 9999 }, especie: { id: 9999, nome: 'Ninguém' } });
assert.equal(r0.ouro.valor, null);
if (process.argv.includes('--json')) fs.writeFileSync(path.join(raiz, 'tools', 'previa', 'quanto.json'), JSON.stringify(r));
console.log('\nOK');
