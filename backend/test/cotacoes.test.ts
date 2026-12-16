import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/env', () => ({ env: { brapiToken: 'tok', brapiLote: 1 } }));
const salvas: [string, number][] = [];
const historicoSalvo: [string, number][] = [];
vi.mock('../src/services/repositorio', () => ({
  salvarCotacao: async (t: string, p: number) => { salvas.push([t, p]); },
  listarCotacoesDetalhe: async () => [],
  salvarHistoricoCotacoes: async (t: string, pts: { data: string; preco: number }[]) => { historicoSalvo.push([t, pts.length]); },
}));
vi.mock('../src/services/carteira.service', () => ({ registrarSnapshotHoje: async () => {} }));

import { atualizarCotacoesBrapi, atualizarHistoricoBrapi } from '../src/services/cotacoes.service';

const resp = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const ok = (symbol: string, preco: number) => resp(200, { results: [{ symbol, regularMarketPrice: preco }] });

describe('atualizarCotacoesBrapi', () => {
  it('429: espera o Retry-After e tenta de novo', async () => {
    let n = 0;
    const f = async () => (n++ === 0 ? new Response('{}', { status: 429, headers: { 'retry-after': '7' } }) : ok('BBAS3', 20));
    const esperas: number[] = [];
    const r = await atualizarCotacoesBrapi(['BBAS3'], f as unknown as typeof fetch, async (ms) => { esperas.push(ms); });
    expect(esperas).toEqual([7000]);
    expect(r.atualizadas).toHaveLength(1);
  });

  beforeEach(() => { salvas.length = 0; });

  it('grava preços e envia o token no header', async () => {
    const f = vi.fn(async (url: string) => ok(url.split('/').pop()!, 10.5));
    const r = await atualizarCotacoesBrapi(['BBAS3', 'bbas3', 'ITUB4'], f as unknown as typeof fetch);
    expect(r.atualizadas.map((a) => a.ticker).sort()).toEqual(['BBAS3', 'ITUB4']);
    expect(salvas).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(2); // duplicado removido
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('ticker 404 vira falha sem derrubar os demais', async () => {
    const f = async (url: string) => (url.endsWith('XXXX3') ? resp(404) : ok(url.split('/').pop()!, 5));
    const r = await atualizarCotacoesBrapi(['BBAS3', 'XXXX3'], f as unknown as typeof fetch);
    expect(r.atualizadas).toHaveLength(1);
    expect(r.falhas).toEqual([{ ticker: 'XXXX3', erro: 'ticker não encontrado na brapi' }]);
    expect(r.interrompidoPor).toBeUndefined();
  });

  it('401/402/429 interrompem o restante', async () => {
    const f = async () => resp(402);
    const r = await atualizarCotacoesBrapi(['A1', 'B2', 'C3', 'D4', 'E5'], f as unknown as typeof fetch);
    expect(r.atualizadas).toHaveLength(0);
    expect(r.interrompidoPor).toMatch(/Limite mensal/);
    expect(r.falhas).toHaveLength(5);
    expect(salvas).toHaveLength(0);
  });

  it('preço ausente ou zero é falha, não grava', async () => {
    const f = async () => resp(200, { results: [{ symbol: 'ZERO3', regularMarketPrice: 0 }] });
    const r = await atualizarCotacoesBrapi(['ZERO3'], f as unknown as typeof fetch);
    expect(r.falhas[0].erro).toMatch(/sem preço/);
    expect(salvas).toHaveLength(0);
  });
});

describe('atualizarHistoricoBrapi', () => {
  const hist = (n: number) =>
    new Response(JSON.stringify({ results: [{ data: { historicalDataPrice: Array.from({ length: n }, (_, i) => ({ date: 1781233200 + i * 86400, close: 10 + i })) } }] }), { status: 200 });

  it('grava a série diária e converte a data para o fuso de São Paulo', async () => {
    historicoSalvo.length = 0;
    const urls: string[] = [];
    const f = async (u: string) => { urls.push(u); return hist(5); };
    const r = await atualizarHistoricoBrapi(['BBAS3'], '2026-01-01', '2026-11-16', f as unknown as typeof fetch);
    expect(historicoSalvo).toEqual([['BBAS3', 5]]);
    expect(r.atualizados[0]).toMatchObject({ ticker: 'BBAS3', pontos: 5, desde: '2026-06-12' });
    expect(urls[0]).toContain('startDate=2026-01-01');
    expect(r.limitadoPeloPlano).toBe(false);
  });

  it('plano gratuito: recusa a data antiga e refaz com range=3mo', async () => {
    historicoSalvo.length = 0;
    const urls: string[] = [];
    const f = async (u: string) => { urls.push(u); return u.includes('startDate') ? resp(403) : hist(3); };
    const r = await atualizarHistoricoBrapi(['BBAS3'], '2025-01-01', '2026-11-16', f as unknown as typeof fetch);
    expect(r.limitadoPeloPlano).toBe(true);
    expect(urls[1]).toContain('range=3mo');
    expect(r.atualizados).toHaveLength(1);
  });

  it('401 interrompe; ticker sem dados vira falha', async () => {
    const r1 = await atualizarHistoricoBrapi(['A1', 'B2'], '2026-01-01', '2026-11-16', (async () => resp(401)) as unknown as typeof fetch);
    expect(r1.interrompidoPor).toMatch(/Token/);
    const r2 = await atualizarHistoricoBrapi(['A1'], '2026-01-01', '2026-11-16', (async () => hist(0)) as unknown as typeof fetch);
    expect(r2.falhas[0].erro).toMatch(/sem dados/);
  });
});
