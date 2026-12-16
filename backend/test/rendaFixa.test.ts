import { describe, expect, it } from 'vitest';
import { evolucaoMensal, evolucaoTotal, RegistroRF, resumirTitulo, saldoEm, taxaLiquidaMensal } from '../src/domain/rendaFixa';

let id = 1;
const reg = (data: string, saldo: number, rend: number, ir: number, aporte = 0): RegistroRF => ({
  id: id++, tituloId: 1, data, saldo, rendimentoMensalPct: rend, irPct: ir, aporte, observacao: null,
});

describe('renda fixa', () => {
  it('taxa líquida = rendimento × (1 − IR)', () => {
    expect(taxaLiquidaMensal({ rendimentoMensalPct: 1, irPct: 17.5 })).toBeCloseTo(0.00825);
  });

  it('projeta o saldo mês a mês com a taxa líquida', () => {
    const r = [reg('2026-01-01', 10000, 1, 20)]; // 0,8% líquido ao mês
    expect(saldoEm(r, '2025-12-31')).toBeNull();
    expect(saldoEm(r, '2026-01-01')).toBeCloseTo(10000);
    // ~1 mês depois (30 dias ≈ 1 mês)
    const umMes = new Date(Date.parse('2026-01-01') + 30.4375 * 86_400_000).toISOString().slice(0, 10);
    expect(saldoEm(r, umMes)).toBeGreaterThan(10078);
    expect(saldoEm(r, umMes)).toBeLessThan(10081);
  });

  it('um registro novo corrige a projeção anterior', () => {
    const r = [reg('2026-01-01', 10000, 1, 20), reg('2026-03-01', 10200, 0.9, 15)];
    expect(saldoEm(r, '2026-03-01')).toBeCloseTo(10200);
    expect(saldoEm(r, '2026-02-01')).toBeGreaterThan(10000);
  });

  it('resumo: rendimento do mês, IR descontado e acumulado sem contar aportes', () => {
    const r = [reg('2026-01-01', 10000, 1, 20), reg('2026-02-01', 15100, 1, 20, 5000)];
    const s = resumirTitulo(r, '2026-02-01')!;
    expect(s.saldoHoje).toBe(15100);
    expect(s.rendimentoBrutoMes).toBeCloseTo(151);
    expect(s.irMes).toBeCloseTo(30.2);
    expect(s.rendimentoLiquidoMes).toBeCloseTo(120.8);
    expect(s.rendimentoLiquidoAcumulado).toBeCloseTo(100); // 15100 − 10000 − 5000
    expect(resumirTitulo([], '2026-02-01')).toBeNull();
  });

  it('evolução mensal vai do primeiro registro até o mês atual e soma os títulos', () => {
    const a = evolucaoMensal([reg('2026-01-15', 1000, 1, 0)], '2026-04-10');
    expect(a.map((p) => p.mes)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(a[1].saldo).toBeGreaterThan(a[0].saldo);
    const b = evolucaoMensal([reg('2026-03-01', 500, 0, 0)], '2026-04-10');
    const t = evolucaoTotal([a, b]);
    expect(t.map((p) => p.mes)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(t[0].saldo).toBeCloseTo(a[0].saldo);
    expect(t[3].saldo).toBeCloseTo(a[3].saldo + 500);
  });
});
