import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/db/pool', () => ({ pool: { query: async () => [{ affectedRows: 0 }] } }));
import { lerCotahist } from '../src/services/cotahist.service';

/** Monta uma linha do COTAHIST nas posições do layout da B3. */
function linha(data: string, ticker: string, tpmerc: string, preult: number, fator = 1) {
  const l = Array(245).fill(' ');
  const pos = (ini: number, txt: string) => txt.split('').forEach((c, i) => (l[ini + i] = c));
  pos(0, '01');
  pos(2, data.replace(/-/g, ''));
  pos(10, '02');
  pos(12, ticker.padEnd(12));
  pos(24, tpmerc);
  pos(108, String(Math.round(preult * 100)).padStart(13, '0'));
  pos(210, String(fator).padStart(7, '0'));
  return l.join('');
}

describe('COTAHIST da B3', () => {
  it('lê fechamentos do mercado à vista e ignora fracionário, cabeçalho e rodapé', () => {
    const txt = [
      '00COTAHIST.2026BOVESPA 20261217'.padEnd(245),
      linha('2026-12-17', 'PETR4', '010', 40.09),
      linha('2026-12-17', 'PETR4F', '020', 40.1),
      linha('2026-12-17', 'KNCR11', '010', 100.04),
      linha('2026-12-17', 'XPTO3', '010', 1234, 1000),
      '99COTAHIST.2026BOVESPA 20261217'.padEnd(245),
    ].join('\r\n');
    expect(lerCotahist(txt)).toEqual([
      { ticker: 'PETR4', data: '2026-12-17', preco: 40.09 },
      { ticker: 'KNCR11', data: '2026-12-17', preco: 100.04 },
      { ticker: 'XPTO3', data: '2026-12-17', preco: 1.234 },
    ]);
  });
});

describe('COTAHIST em .zip lido aos pedaços', () => {
  it('importa do .zip sem carregar o texto inteiro', async () => {
    const { default: JSZip } = await import('jszip');
    const { importarCotahist } = await import('../src/services/cotahist.service');
    const l = (d: string, t: string, m: string, p: number) => {
      const a = Array(245).fill(' ');
      const pos = (i: number, x: string) => x.split('').forEach((c, k) => (a[i + k] = c));
      pos(0, '01'); pos(2, d.replace(/-/g, '')); pos(12, t.padEnd(12)); pos(24, m);
      pos(108, String(Math.round(p * 100)).padStart(13, '0')); pos(210, '0000001');
      return a.join('');
    };
    const linhas = ['00COTAHIST'.padEnd(245)];
    for (let i = 0; i < 3000; i++) linhas.push(l('2025-06-02', `T${String(i).padStart(4, '0')}3`, i % 3 ? '010' : '070', 10 + i / 100));
    const z = new JSZip();
    z.file('COTAHIST_A2025.TXT', linhas.join('\r\n'));
    const buf = Buffer.from(await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    const r = await importarCotahist(buf, 'COTAHIST_A2025.ZIP');
    expect(r.ativos).toBe(2000);
    expect(r.desde).toBe('2025-06-02');
  });
});
