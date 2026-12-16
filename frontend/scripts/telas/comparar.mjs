// Compara duas pastas geradas por fotografar.mjs.
// Estilos: compara o estilo calculado de cada elemento (diferença = algo mudou de verdade).
// Fotos: compara os bytes do PNG (pode acusar ruído de animação; confira a foto quando só ela mudar).
import fs from 'node:fs';
import path from 'node:path';

const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error('Uso: node scripts/telas/comparar.mjs fotos/antes fotos/depois');
let estilos = 0;
let fotos = 0;
for (const f of fs.readdirSync(a).sort()) {
  const pb = path.join(b, f);
  if (!fs.existsSync(pb)) { console.log(`falta em ${b}: ${f}`); estilos++; continue; }
  const xa = fs.readFileSync(path.join(a, f));
  const xb = fs.readFileSync(pb);
  if (xa.equals(xb)) continue;
  if (f.endsWith('.png')) { console.log(`foto diferente: ${f}`); fotos++; continue; }
  const la = xa.toString().split('\n');
  const lb = xb.toString().split('\n');
  const dif = la.map((l, i) => [l, lb[i]]).filter(([x, y]) => x !== y);
  console.log(`ESTILO diferente: ${f} (${dif.length} elementos${la.length !== lb.length ? `, ${la.length} → ${lb.length} elementos na tela` : ''})`);
  for (const [x, y] of dif.slice(0, 3)) console.log(`   antes:  ${x}\n   depois: ${y}`);
  estilos++;
}
console.log(`\n${estilos} telas com estilo diferente, ${fotos} fotos com pixels diferentes.`);
process.exitCode = estilos ? 1 : 0;
