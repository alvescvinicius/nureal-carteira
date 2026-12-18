import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/env', () => ({ env: { brapiToken: 'tok', brapiLote: 1, brapiLista: false, brapiPorMinuto: 1000 } }));
const fontes = [
  { id: 1, tipo: 'brapi', nome: 'brapi', token: null, ativa: true, ordem: 10, usarCotacao: true, usarHistorico: true },
  { id: 2, tipo: 'yahoo', nome: 'Yahoo Finance', token: null, ativa: true, ordem: 20, usarCotacao: true, usarHistorico: true },
];
vi.mock('../src/services/fontes.service', () => ({
  fontesPara: () => fontes.filter((f) => f.ativa),
  temFonte: () => true,
  tokenDe: () => 'tok',
}));
const salvas: [string, number, string][] = [];
const hist: [string, number, string][] = [];
let faixa: { primeira: string | null; ultima: string | null } = { primeira: null, ultima: null };
let cobertura: string | null = null;
vi.mock('../src/services/repositorio', () => ({
  salvarCotacao: async (t: string, p: number, f: string) => { salvas.push([t, p, f]); },
  listarCotacoesDetalhe: async () => [],
  salvarHistoricoCotacoes: async (t: string, pts: unknown[], f: string) => { hist.push([t, pts.length, f]); },
  faixaHistorico: async () => faixa,
  coberturaHistorico: async () => cobertura,
  salvarCoberturaHistorico: async (_t: string, d: string) => { cobertura = d; },
}));
vi.mock('../src/services/carteira.service', () => ({ registrarSnapshotHoje: async () => {} }));
vi.mock('../src/services/rendaFixa.service', () => ({ salvarCdi: async () => {} }));

import { atualizarCotacoes, atualizarHistorico, lacunasHistorico } from '../src/services/cotacoes.service';

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const yahooChart = (datas: string[], preco = 10) => json(200, {
  chart: { result: [{ meta: { regularMarketPrice: preco }, timestamp: datas.map((d) => Date.parse(`${d}T13:00:00Z`) / 1000), indicators: { quote: [{ close: datas.map(() => preco) }] } }] },
});

describe('várias fontes de cotações', () => {
  beforeEach(() => { salvas.length = 0; hist.length = 0; faixa = { primeira: null, ultima: null }; cobertura = null; fontes[0].ativa = true; });

  it('brapi recusa (cota mensal): o Yahoo traz o preço', async () => {
    const urls: string[] = [];
    const f = async (u: string) => {
      urls.push(u);
      if (u.includes('brapi')) return json(402);
      return yahooChart(['2026-12-17'], 38.5);
    };
    const r = await atualizarCotacoes(['PETR4'], f as unknown as typeof fetch);
    expect(r.atualizadas).toEqual([{ ticker: 'PETR4', preco: 38.5, fonte: 'Yahoo Finance' }]);
    expect(r.interrompidoPor).toBeUndefined();
    expect(salvas[0]).toEqual(['PETR4', 38.5, 'yahoo']);
    expect(urls.some((u) => u.includes('PETR4.SA'))).toBe(true);
  });

  it('fonte desligada não é chamada', async () => {
    fontes[0].ativa = false;
    const urls: string[] = [];
    await atualizarCotacoes(['PETR4'], (async (u: string) => { urls.push(u); return yahooChart(['2026-12-17']); }) as unknown as typeof fetch);
    expect(urls.every((u) => u.includes('yahoo'))).toBe(true);
  });

  it('todas falham: mostra o motivo de cada uma', async () => {
    const r = await atualizarCotacoes(['PETR4'], (async (u: string) => json(u.includes('brapi') ? 402 : 500)) as unknown as typeof fetch);
    expect(r.atualizadas).toHaveLength(0);
    expect(r.falhas[0].erro).toMatch(/Yahoo/);
  });
});

describe('base local primeiro', () => {
  beforeEach(() => { hist.length = 0; cobertura = null; });

  it('nada no banco: pede o período todo', async () => {
    faixa = { primeira: null, ultima: null };
    expect(await lacunasHistorico('PETR4', '2026-01-01', '2026-12-17')).toEqual([{ de: '2026-01-01', ate: '2026-12-17', comeco: true }]);
  });

  it('banco completo: nenhuma consulta', async () => {
    faixa = { primeira: '2025-12-01', ultima: '2026-12-16' };
    const agora = new Date('2026-12-17T15:00:00-03:00'); // meio do pregão: último fechamento é 16/12
    expect(await lacunasHistorico('PETR4', '2026-01-01', '2026-12-17', agora)).toEqual([]);
  });

  it('só as pontas que faltam: começo e dias novos', async () => {
    faixa = { primeira: '2026-06-01', ultima: '2026-12-10' };
    const agora = new Date('2026-12-17T15:00:00-03:00');
    const l = await lacunasHistorico('VALE3', '2026-01-01', '2026-12-17', agora);
    expect(l).toEqual([
      { de: '2026-01-01', ate: '2026-05-31', comeco: true },
      { de: '2026-12-11', ate: '2026-12-17', comeco: false },
    ]);
  });

  it('começo já respondido (ativo listado depois): não pede de novo', async () => {
    faixa = { primeira: '2026-06-01', ultima: '2026-12-16' };
    cobertura = '2025-01-01';
    expect(await lacunasHistorico('NOVO3', '2026-01-01', '2026-12-17', new Date('2026-12-17T15:00:00-03:00'))).toEqual([]);
  });

  it('brapi limitada pelo plano: o Yahoo completa o começo', async () => {
    faixa = { primeira: null, ultima: null };
    const f = async (u: string) => {
      if (u.includes('brapi') && u.includes('startDate')) return json(403);
      if (u.includes('brapi')) return json(200, { results: [{ data: { historicalDataPrice: [{ date: Date.parse('2026-10-01T13:00:00Z') / 1000, close: 10 }] } }] });
      return yahooChart(['2026-01-05', '2026-06-01']);
    };
    const r = await atualizarHistorico(['ITUB4'], '2026-01-01', '2026-12-17', f as unknown as typeof fetch);
    expect(hist.map((h) => h[2])).toEqual(['brapi', 'yahoo']);
    expect(r.atualizados[0].pontos).toBe(3);
    expect(cobertura).toBe('2026-01-01');
  });
});

describe('Yahoo em servidor', () => {
  it('429 sem sessão: pega cookie e crumb e tenta de novo', async () => {
    const urls: string[] = [];
    const f = async (u: string, init?: RequestInit) => {
      urls.push(u);
      if (u.startsWith('https://fc.yahoo.com')) return new Response('', { status: 404, headers: { 'set-cookie': 'A3=abc; Domain=.yahoo.com' } });
      if (u.includes('getcrumb')) return new Response('CRUMB1', { status: 200 });
      if (u.includes('crumb=CRUMB1') && (init?.headers as Record<string, string>).Cookie === 'A3=abc') return yahooChart(['2026-12-17'], 39);
      return new Response('Too Many Requests', { status: 429 });
    };
    const { cotacaoYahoo } = await import('../src/services/yahoo');
    expect(await cotacaoYahoo('PETR4', f as unknown as typeof fetch)).toBe(39);
    expect(urls.filter((u) => u.includes('chart'))).toHaveLength(2);
  });
});
