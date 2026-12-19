import { describe, it, expect, vi, beforeEach } from 'vitest';
import JSZip from 'jszip';

/* Banco em memória: só o que o download automático usa (b3_arquivos, configuracoes, cotacoes_historico, MIN das datas). */
const banco = vi.hoisted(() => ({ arquivos: new Map<string, { pontos: number; ate: string | null }>(), desde: '2026-03-10', cotacoes: 0 }));
vi.mock('../src/db/pool', () => ({
  pool: {
    query: async (sql: string, args: unknown[] = []) => {
      if (sql.startsWith('SELECT chave, pontos, ate FROM b3_arquivos')) return [[...banco.arquivos].map(([chave, v]) => ({ chave, ...v }))];
      if (sql.startsWith('INSERT INTO b3_arquivos')) {
        const [chave, pontos, ate] = args as [string, number, string | null];
        banco.arquivos.set(chave, { pontos, ate });
        return [{}];
      }
      if (sql.includes('LEAST(')) return [[{ desde: banco.desde }]];
      if (sql.startsWith('INSERT INTO cotacoes_historico')) {
        banco.cotacoes += (args as unknown[]).length / 3;
        return [{ affectedRows: (args as unknown[]).length / 3, info: 'Records: 1  Duplicates: 0' }];
      }
      return [[]];
    },
  },
}));
import { planejarArquivos, sincronizarB3, ultimoDiaPublicavel, urlArquivo, _reiniciarEstadoB3 } from '../src/services/b3Automatico.service';

function linha(data: string, ticker: string, preult: number) {
  const l = Array(245).fill(' ');
  const pos = (ini: number, txt: string) => txt.split('').forEach((c, i) => (l[ini + i] = c));
  pos(0, '01');
  pos(2, data.replace(/-/g, ''));
  pos(12, ticker.padEnd(12));
  pos(24, '010');
  pos(108, String(Math.round(preult * 100)).padStart(13, '0'));
  pos(210, '0000001');
  return l.join('');
}
async function zipCom(datas: string[]) {
  const z = new JSZip();
  z.file('COTAHIST.TXT', datas.map((d) => linha(d, 'PETR4', 40)).join('\r\n'));
  return Buffer.from(await z.generateAsync({ type: 'uint8array' }));
}

describe('download automático da B3: plano', () => {
  it('dias recentes no diário, meses do ano no mensal e anos fechados no anual', () => {
    const p = planejarArquivos('2024-01-01', '2026-12-18', new Set());
    expect(p.slice(0, 3)).toEqual(['D18122026', 'D17122026', 'D16122026']);
    expect(p).not.toContain('D13122026');
    expect(p.at(-1)).toBe('A2024');
    expect(p).toContain('A2025');
    expect(p).toContain('M102026');
    expect(p).not.toContain('M112026'); // novembro ainda dentro da janela diária (35 dias)
    expect(p).toContain('D03112026'); // a janela começa no dia 1º do mês
    expect(p).not.toContain('D30102026');
  });

  it('não pede de novo o que já foi importado', () => {
    const p = planejarArquivos('2025-06-01', '2026-12-18', new Set(['A2025', 'M012026', 'D18122026', 'M112026']));
    expect(p).not.toContain('A2025');
    expect(p).not.toContain('M012026');
    expect(p).not.toContain('D18122026');
    expect(p).not.toContain('D20112026'); // coberto pelo mensal de novembro
    expect(p).toContain('M022026');
  });

  it('no começo do ano, dezembro do ano anterior ainda vem dia a dia', () => {
    const p = planejarArquivos('2025-01-01', '2026-01-09', new Set());
    expect(p).toContain('D30122025');
    expect(p).toContain('M112025');
    expect(p).not.toContain('A2025');
  });

  it('arquivo do dia só depois das 20h de São Paulo', () => {
    expect(ultimoDiaPublicavel(new Date('2026-12-18T22:00:00Z'))).toBe('2026-12-17'); // 19h em SP
    expect(ultimoDiaPublicavel(new Date('2026-12-18T23:30:00Z'))).toBe('2026-12-18');
    expect(ultimoDiaPublicavel(new Date('2026-12-20T15:00:00Z'))).toBe('2026-12-18'); // domingo
    expect(urlArquivo('D18122026', 'https://x/SerHist/')).toBe('https://x/SerHist/COTAHIST_D18122026.ZIP');
  });
});

describe('download automático da B3: execução', () => {
  beforeEach(() => {
    banco.arquivos.clear();
    banco.cotacoes = 0;
    banco.desde = '2026-12-01'; // → desde 2025-01-01
    _reiniciarEstadoB3();
  });
  const agora = new Date('2026-12-19T15:00:00Z'); // sábado; último pregão publicável: sexta 18/12

  it('baixa o que falta, marca feriado só quando um dia depois dele tem arquivo e não avisa nada', async () => {
    const pedidos: string[] = [];
    const baixar = async (url: string) => {
      pedidos.push(url);
      const chave = /COTAHIST_(\w+)\.ZIP/.exec(url)![1];
      if (chave === 'D18122026') return { status: 404, corpo: null }; // ainda não publicado
      if (chave === 'D25112026') return { status: 404, corpo: null }; // "feriado"
      const d = /^D(\d\d)(\d\d)(\d{4})$/.exec(chave);
      return { status: 200, corpo: await zipCom([d ? `${d[3]}-${d[2]}-${d[1]}` : '2025-06-02']) };
    };
    const r = await sincronizarB3({ baixar, agora });
    expect(r.erro).toBeNull();
    expect(pedidos[0]).toContain('COTAHIST_D18122026.ZIP');
    expect(r.pendentes).toEqual(['D18122026']);
    expect(r.semPregao).toEqual(['D25112026']);
    expect(r.baixados).toContain('A2025');
    expect(r.baixados).toContain('M102026');
    expect(banco.arquivos.get('D25112026')).toEqual({ pontos: 0, ate: null });
    expect(banco.arquivos.has('D18122026')).toBe(false);

    // Segunda volta: nada é baixado de novo (o dia 18 espera 30 min antes de tentar outra vez)
    pedidos.length = 0;
    await sincronizarB3({ baixar, agora });
    expect(pedidos).toEqual([]);
  });

  it('avisa quando o site da B3 não responde', async () => {
    const r = await sincronizarB3({ baixar: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }, agora });
    expect(r.erro).toMatch(/Não consegui falar com o site da B3 \(ENOTFOUND/);
    expect(banco.arquivos.size).toBe(0);
  });

  it('avisa quando nenhum arquivo é encontrado (endereço mudou) e não marca os dias como feriado', async () => {
    const r = await sincronizarB3({ baixar: async () => ({ status: 404, corpo: null }), agora });
    expect(r.erro).toMatch(/endereço das séries históricas pode ter mudado/);
    expect(r.semPregao).toEqual([]);
    expect(banco.arquivos.size).toBe(0);
  });

  it('página HTML no lugar do .zip conta como arquivo ausente', async () => {
    const r = await sincronizarB3({ baixar: async () => ({ status: 200, corpo: Buffer.from('<html>erro</html>') }), agora });
    expect(r.erro).toMatch(/veio uma página no lugar do \.zip|pode ter mudado/);
  });
});
