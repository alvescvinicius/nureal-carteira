import { describe, expect, it } from 'vitest';
import { ateComFechamento, ehPregao, pregaoAnterior, proximoPregao } from '../src/domain/pregao';
import { juntarCotacaoAtual } from '../src/domain/laboratorio';
import { bloqueioDaOrdem } from '../src/domain/ordens';

describe('calendário da B3', () => {
  it('sem pregão em 24, 25 e 31/12, fins de semana e feriados', () => {
    for (const d of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2026-12-26', '2026-02-16', '2026-02-17', '2026-04-03', '2026-06-04', '2026-11-20']) expect(ehPregao(d), d).toBe(false);
    for (const d of ['2026-12-23', '2026-12-28', '2026-12-30', '2026-02-18', '2023-11-20']) expect(ehPregao(d), d).toBe(true);
  });
  it('pula o Natal e o Ano-Novo', () => {
    expect(pregaoAnterior('2026-12-28')).toBe('2026-12-23');
    expect(proximoPregao('2026-12-30')).toBe('2027-01-04');
  });
});

describe('preço repetido em feriado', () => {
  it('a cotação consultada em 25/12 não cria um pregão em 25/12', () => {
    const hist = () => new Map([['X', [{ data: '2026-12-22', preco: 9 }, { data: '2026-12-23', preco: 10 }]]]);
    for (const hoje of ['2026-12-25', '2026-12-28']) {
      const r = juntarCotacaoAtual(hist(), new Map([['X', { preco: 10, data: '2026-12-25' }]]), hoje, false, true).get('X')!;
      expect(r.map((p) => p.data)).toEqual(['2026-12-22', '2026-12-23']);
    }
  });
});

describe('avanço só com o fechamento', () => {
  const tem = (m: Record<string, string[]>) => (t: string, d: string) => m[t]?.includes(d) ?? false;
  it('com todos os preços, avança', () => {
    expect(ateComFechamento('2026-12-23', ['A'], tem({ A: ['2026-12-22', '2026-12-23'] }))).toBe('2026-12-23');
  });
  it('fonte fora do ar: espera no último pregão com fechamento', () => {
    expect(ateComFechamento('2026-12-23', ['A', 'B'], tem({ A: ['2026-12-18'], B: ['2026-12-18'] }))).toBe('2026-12-18');
  });
  it('um ativo parado não prende o cenário para sempre', () => {
    const m = { A: ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'], B: ['2026-12-22'] };
    expect(ateComFechamento('2026-12-23', ['A', 'B'], tem(m))).toBe('2026-12-22');
    expect(ateComFechamento('2026-12-23', ['A', 'B'], tem({ ...m, B: ['2026-12-18'] }))).toBe('2026-12-23');
  });
  it('ativo sem nenhuma cotação não impede o avanço', () => {
    expect(ateComFechamento('2026-12-23', ['CDI'], tem({}))).toBe('2026-12-23');
  });
});

it('diz por que a ordem ficou fora da fila', () => {
  expect(bloqueioDaOrdem('VENDA', 1, 22, 337, 100)).toBe('abaixo_do_minimo');
  expect(bloqueioDaOrdem('VENDA', 400, 22, 337, 100)).toBe('posicao_insuficiente');
  expect(bloqueioDaOrdem('COMPRA', 4, null, 0, 100)).toBe('sem_cotacao');
  expect(bloqueioDaOrdem('COMPRA', 5, 22, 0, 100)).toBeNull();
});
