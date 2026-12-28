import { describe, expect, it } from 'vitest';
import {
  criarIndiceCdi, PontoCota, detalhesRentabilidadePorJanela, resultadoFinanceiroMensal, rentabilidadeMensal, rentabilidadePorJanela, TabelaPrecos, variacaoAtivoPorJanela,
} from '../src/domain/laboratorio';

const semCdi = criarIndiceCdi([], 100);
const c = (data: string, cota: number): PontoCota => ({ data, cota, valor: cota, fluxo: 0 });

describe('rentabilidade por período', () => {
  const cotas = [c('2026-06-15', 100), c('2026-09-15', 110), c('2026-11-30', 121), c('2026-12-15', 133.1)];

  it('cada janela parte do fechamento da data-base', () => {
    const j = Object.fromEntries(rentabilidadePorJanela(cotas, semCdi, '2026-12-15').map((x) => [x.id, x]));
    expect(j.mes.rentabilidade).toBeCloseTo(133.1 / 121 - 1); // desde 30/11
    expect(j.mes.rotulo).toBe('Mês atual');
    expect(j.mes_anterior.rentabilidade).toBeCloseTo(121 / 110 - 1); // 31/10 → 30/11 (31/10 usa o ponto de 15/09)
    expect(j['3m'].rentabilidade).toBeCloseTo(133.1 / 110 - 1); // desde 15/09
    expect(j['6m'].rentabilidade).toBeCloseTo(0.331); // 15/06 é exatamente a data-base
    expect(j['6m'].parcial).toBe(false);
    expect(j['12m'].parcial).toBe(true); // a série começou depois de 15/12/2025
    expect(j.inicio.rentabilidade).toBeCloseTo(0.331);
  });

  it('mês a mês: primeiro mês desde o início da série; o ano compõe os meses', () => {
    const [ano] = rentabilidadeMensal(cotas, semCdi);
    expect(ano.ano).toBe(2026);
    expect(ano.meses.slice(0, 5)).toEqual([null, null, null, null, null]);
    expect(ano.meses[5]).toBeCloseTo(0); // junho: só o ponto de 15/06
    expect(ano.meses[8]).toBeCloseTo(0.1); // setembro
    expect(ano.meses[10]).toBeCloseTo(0.1); // novembro
    expect(ano.meses[11]).toBeCloseTo(0.1); // dezembro
    const composto = ano.meses.filter((x): x is number => x !== null).reduce((p, x) => p * (1 + x), 1) - 1;
    expect(ano.noAno).toBeCloseTo(composto);
  });

  it('variação de um ativo: sem cotação perto da data-base, a janela fica vazia', () => {
    const tab = new TabelaPrecos(new Map([['X', [{ data: '2026-09-15', preco: 10 }, { data: '2026-11-30', preco: 11 }, { data: '2026-12-15', preco: 12 }]]]));
    const v = variacaoAtivoPorJanela(tab, 'X', '2026-12-15');
    expect(v[0]).toBeCloseTo(12 / 11 - 1); // mês atual
    expect(v[1]).toBeNull(); // mês anterior: sem cotação perto de 31/10
    expect(v[2]).toBeCloseTo(0.2); // 3 meses
    expect(v[3]).toBeNull(); // 6 meses: sem histórico
    expect(v[6]).toBeCloseTo(0.2); // desde o início do histórico
  });
});


describe('dashboard patrimonial', () => {
  const cotas: PontoCota[] = [
    { data: '2026-11-30', cota: 100, valor: 1000, fluxo: 0 },
    { data: '2026-12-01', cota: 105, valor: 2050, fluxo: 1000 },
    { data: '2026-12-02', cota: 103, valor: 2010, fluxo: 0 },
  ];
  it('série parte do fechamento anterior e mede drawdown e retorno no mesmo intervalo', () => {
    const d = detalhesRentabilidadePorJanela(cotas, semCdi, '2026-12-02').find(x => x.id === 'mes')!;
    expect(d.pontos[0].carteira).toBe(0);
    expect(d.pontos.at(-1)?.carteira).toBeCloseTo(0.03);
    expect(d.metricas?.drawdownMaximo).toBeCloseTo(103 / 105 - 1);
  });
  it('resultado mensal desconta aportes e mantém resultados não realizados', () => {
    const m = resultadoFinanceiroMensal(cotas, semCdi);
    expect(m[0].parcial).toBe(true);
    expect(m[1]).toEqual({ mes: '2026-12', resultado: 10, parcial: false });
  });
  it('não cria métricas para janela vazia', () => {
    expect(detalhesRentabilidadePorJanela([], semCdi, '2026-12-02').every(d => d.metricas === null)).toBe(true);
  });
});
