// Confere a sintaxe do JavaScript do deck antes de compilar: o DeckScript.js (injetado nas contas) e o
// script do Panel.html. Um erro de sintaxe em qualquer um dos dois só apareceria com o deck aberto.
// Uso: node tools/checar-js.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'PokeIdleDeck');
const temp = mkdtempSync(join(tmpdir(), 'pokeidledeck-'));
const painel = readFileSync(join(raiz, 'Panel.html'), 'utf8');
const scriptPainel = [...painel.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
writeFileSync(join(temp, 'panel.js'), scriptPainel);
// O DeckScript como o deck injeta: com o ValeApena.js no lugar do marcador (ver DeckScript.cs).
const deck = readFileSync(join(raiz, 'DeckScript.js'), 'utf8');
if (!deck.includes('/*@VALE_APENA@*/')) { console.log('ERRO   DeckScript.js sem o marcador do ValeApena.js'); process.exit(1); }
writeFileSync(join(temp, 'deck.js'), deck.replace('/*@VALE_APENA@*/', () => readFileSync(join(raiz, 'ValeApena.js'), 'utf8'))
  .replace('/*@QUANTO_VALE@*/', () => readFileSync(join(raiz, 'QuantoVale.js'), 'utf8'))
  .replace('/*@SCOUT@*/', () => readFileSync(join(raiz, 'Scout.js'), 'utf8')));

let falhou = false;
for (const [nome, arquivo] of [['DeckScript.js (com o ValeApena.js e o QuantoVale.js)', join(temp, 'deck.js')], ['Panel.html (script)', join(temp, 'panel.js')]]) {
  const r = spawnSync(process.execPath, ['--check', arquivo], { encoding: 'utf8' });
  if (r.status === 0) console.log(`OK     ${nome}`);
  else { falhou = true; console.log(`ERRO   ${nome}\n${r.stderr}`); }
}
rmSync(temp, { recursive: true, force: true });
process.exit(falhou ? 1 : 0);
