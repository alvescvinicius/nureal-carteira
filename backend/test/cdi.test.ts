import { describe, expect, it, vi } from 'vitest';
import { aliquotaRegressiva, fatorCdi, valorTituloCdi } from '../src/domain/cdi';
vi.mock('../src/config/env', () => ({ env: { brapiToken: 'x' } }));
vi.mock('../src/services/rendaFixa.service', () => ({ salvarCdi: vi.fn(async () => {}) }));
vi.mock('../src/services/carteira.service', () => ({ registrarSnapshotHoje: vi.fn() }));
import { atualizarCdi, atualizarCdiBcb, atualizarCdiBrapi } from '../src/services/cotacoes.service';

const obs = (n: number, v = 0.05) =>
  Array.from({ length: n }, (_, i) => ({ data: new Date(Date.UTC(2026, 0, 2 + i)).toISOString().slice(0, 10), valor: v }));

describe('cdi', () => {
  it('fator 100% e 120% do CDI', () => {
    const o = obs(10);
    expect(fatorCdi(o, '2026-01-01', '2026-12-31', 100)).toBeCloseTo(Math.pow(1.0005, 10), 10);
    expect(fatorCdi(o, '2026-01-01', '2026-12-31', 120)).toBeCloseTo(Math.pow(1.0006, 10), 10);
  });
  it('tabela regressiva', () => {
    expect([100, 200, 400, 800].map(aliquotaRegressiva)).toEqual([0.225, 0.2, 0.175, 0.15]);
  });
  it('valor do título: IR regressivo e isenção', () => {
    const o = obs(20);
    const ap = [{ data: '2026-01-01', valor: 1000 }];
    const t = valorTituloCdi(ap, o, '2026-01-31', 120, false);
    expect(t.rendimentoBruto).toBeGreaterThan(0);
    expect(t.liquido).toBeCloseTo(t.bruto - t.ir, 6);
    expect(valorTituloCdi(ap, o, '2026-01-31', 120, true).ir).toBe(0);
  });
  it('baixa o CDI da brapi', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ results: [{ observations: [{ date: '2026-01-02', value: 0.05 }, { date: '2026-01-05', value: '0.05' }] }] }), { status: 200 }));
    const r = await atualizarCdiBrapi('2026-01-01', '2026-01-10', fetchFn as never, async () => {});
    expect(r).toEqual({ pontos: 2, ate: '2026-01-05' });
  });
  it('baixa o CDI do Banco Central (dd/mm/aaaa, vírgula ou ponto) e quebra pedidos acima de 10 anos', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify([{ data: '15/12/2025', valor: '0,055131' }, { data: '16/12/2025', valor: '0.055131' }, { data: 'x', valor: '1' }]), { status: 200 });
    });
    const r = await atualizarCdiBcb('2025-12-15', '2026-12-15', fetchFn as never);
    expect(r).toMatchObject({ desde: '2025-12-15', ate: '2025-12-16', pontos: 2 });
    expect(urls[0]).toContain('bcdata.sgs.12');
    expect(urls[0]).toContain('dataInicial=15/12/2025&dataFinal=15/12/2026');
    urls.length = 0;
    await atualizarCdiBcb('2010-03-01', '2026-12-15', fetchFn as never);
    expect(urls.map((u) => u.split('dataInicial=')[1])).toEqual(['01/03/2010&dataFinal=31/12/2019', '01/01/2020&dataFinal=15/12/2026']);
  });
  it('Banco Central fora do ar: usa a brapi', async () => {
    const fetchFn = vi.fn(async (u: string) => u.includes('bcb.gov.br')
      ? new Response('erro', { status: 500 })
      : new Response(JSON.stringify({ results: [{ observations: [{ date: '2026-01-02', value: 0.05 }] }] }), { status: 200 }));
    const r = await atualizarCdi('2026-01-01', '2026-01-10', fetchFn as never);
    expect(r).toMatchObject({ fonte: 'brapi', pontos: 1 });
  });
});
