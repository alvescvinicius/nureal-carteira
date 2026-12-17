import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../src/config/env', () => ({ env: { brapiToken: 'tok', brapiLote: 1, brapiLista: true, brapiPorMinuto: 1000 } }));
const salvas: [string, number][] = [];
vi.mock('../src/services/repositorio', () => ({
  salvarCotacao: async (t: string, p: number) => { salvas.push([t, p]); },
  listarCotacoesDetalhe: async () => [],
  salvarHistoricoCotacoes: async () => {},
}));
vi.mock('../src/services/carteira.service', () => ({ registrarSnapshotHoje: async () => {} }));
vi.mock('../src/services/rendaFixa.service', () => ({ salvarCdi: async () => {} }));

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe('cotações pela lista completa da brapi', () => {
  beforeEach(() => { salvas.length = 0; vi.resetModules(); });
  afterEach(() => vi.unstubAllGlobals());

  it('uma consulta cobre todos; quem não vier na lista é buscado sozinho', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes('/quote/list')) return json(200, { stocks: [{ stock: 'PETR4', close: 30 }, { stock: 'HGLG11', close: 160 }], hasNextPage: false });
      return json(200, { results: [{ symbol: 'XPTO3', regularMarketPrice: 5 }] });
    }));
    const { atualizarCotacoesBrapi } = await import('../src/services/cotacoes.service');
    const r = await atualizarCotacoesBrapi(['PETR4', 'HGLG11', 'XPTO3']);
    expect(r.atualizadas.map((a) => a.ticker).sort()).toEqual(['HGLG11', 'PETR4', 'XPTO3']);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toMatch(/quote\/XPTO3$/);
  });

  it('não pede a 2ª página quando a 1ª já trouxe todos', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(u);
      return json(200, { stocks: [{ stock: 'IVVB11', close: 455 }, { stock: 'KNCR11', close: 100 }], hasNextPage: true });
    }));
    const { atualizarCotacoesBrapi } = await import('../src/services/cotacoes.service');
    const r = await atualizarCotacoesBrapi(['IVVB11', 'KNCR11']);
    expect(r.atualizadas).toHaveLength(2);
    expect(urls).toHaveLength(1);
  });

  it('plano sem a lista (403): volta a buscar um por vez', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes('/quote/list')) return json(403);
      const t = u.split('/').pop()!;
      return json(200, { results: [{ symbol: t, regularMarketPrice: 1 }] });
    }));
    const { atualizarCotacoesBrapi } = await import('../src/services/cotacoes.service');
    const r = await atualizarCotacoesBrapi(['A1', 'B2']);
    expect(r.atualizadas).toHaveLength(2);
    expect(r.interrompidoPor).toBeUndefined();
    // segunda rodada nem tenta a lista
    urls.length = 0;
    await atualizarCotacoesBrapi(['A1', 'B2']);
    expect(urls.some((u) => u.includes('/quote/list'))).toBe(false);
  });

  it('cota mensal esgotada (402) aparece no status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(402)));
    const { atualizarCotacoesBrapi, statusCotacoes } = await import('../src/services/cotacoes.service');
    const r = await atualizarCotacoesBrapi(['A1', 'B2']);
    expect(r.interrompidoPor).toMatch(/Limite mensal/);
    expect((await statusCotacoes()).ultimoErro?.mensagem).toMatch(/Limite mensal/);
  });

  it('cotação passa à frente das buscas de histórico na fila', async () => {
    const ordem: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      ordem.push(u.includes('historical') ? `hist:${new URL(u).searchParams.get('symbols')}` : `cot:${u.split('/').pop()}`);
      await new Promise((r) => setTimeout(r, 5));
      if (u.includes('historical')) return json(200, { results: [{ data: { historicalDataPrice: [{ date: 1781233200, close: 10 }] } }] });
      return json(200, { results: [{ symbol: 'PETR4', regularMarketPrice: 30 }] });
    }));
    const { atualizarCotacoesBrapi, atualizarHistoricoBrapi } = await import('../src/services/cotacoes.service');
    const hist = atualizarHistoricoBrapi(['H1', 'H2', 'H3', 'H4'], null, '2026-12-17');
    await new Promise((r) => setTimeout(r, 1));
    await atualizarCotacoesBrapi(['PETR4']);
    await hist;
    expect(ordem.indexOf('cot:PETR4')).toBeLessThan(ordem.indexOf('hist:H3'));
  });

  it('429 no histórico pausa só o histórico: a cotação sai na hora', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes('historical')) return new Response('{"message":"limite"}', { status: 429, headers: { 'ratelimit-remaining': '20' } });
      return json(200, { results: [{ symbol: 'PETR4', regularMarketPrice: 30 }] });
    }));
    const { atualizarCotacoesBrapi, atualizarHistoricoBrapi } = await import('../src/services/cotacoes.service');
    const h = await atualizarHistoricoBrapi(['H1', 'H2'], null, '2026-12-17');
    expect(h.interrompidoPor).toMatch(/Muitas/);
    const t0 = Date.now();
    const r = await atualizarCotacoesBrapi(['PETR4']);
    expect(r.atualizadas).toHaveLength(1);
    expect(Date.now() - t0).toBeLessThan(1000);
    // histórico seguinte nem vai à brapi enquanto a pausa durar
    urls.length = 0;
    await atualizarHistoricoBrapi(['H3'], null, '2026-12-17');
    expect(urls).toHaveLength(0);
  });

  it('cota mensal esgotada no histórico: pausa até a data da brapi e explica', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Limite mensal de 1.000 requisições atingido no plano Gratuito.', code: 'MONTHLY_LIMIT_EXCEEDED' }), { status: 429, headers: { 'retry-after': '2072193' } })));
    const { atualizarHistoricoBrapi, ritmoBrapi } = await import('../src/services/cotacoes.service');
    const h = await atualizarHistoricoBrapi(['H1'], null, '2026-12-17');
    expect(h.interrompidoPor).toMatch(/Limite mensal de 1.000/);
    expect(h.interrompidoPor).toMatch(/Os preços do dia seguem/);
    const r = ritmoBrapi();
    expect(Date.parse(r.historicoPausadoAte!) - Date.now()).toBeGreaterThan(20 * 86_400_000);
  });
});
