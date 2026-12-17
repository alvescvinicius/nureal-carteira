import { describe, expect, it } from 'vitest';
import { criarIndiceCdi, OperacaoVirtual, TabelaPrecos } from '../src/domain/laboratorio';
import { definicao, executarEstrategias } from '../src/domain/estrategias';
import { CarteiraFatiada, LIVRE, reproduzirFatiado, validarFatias } from '../src/domain/fatias';

const semCdi = criarIndiceCdi([], 100);
const op = (o: Partial<OperacaoVirtual> & Pick<OperacaoVirtual, 'data' | 'tipo'>): OperacaoVirtual =>
  ({ ticker: null, quantidade: 0, preco: null, valor: 0, taxas: 0, origem: 'MANUAL', ...o });
const aporte = (data: string, valor: number) => op({ data, tipo: 'APORTE', valor });
const precos = (m: Record<string, [string, number][]>) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, l]) => [t, l.map(([data, preco]) => ({ data, preco }))])));

describe('fatias do patrimônio', () => {
  it('valida: % até 100 no total e valores positivos', () => {
    expect(validarFatias([{ tipo: 'PCT', valor: 25 }, { tipo: 'PCT', valor: 75 }, null])).toBeNull();
    expect(validarFatias([{ tipo: 'PCT', valor: 25 }, { tipo: 'PCT', valor: 80 }])).toMatch(/105/);
    expect(validarFatias([{ tipo: 'VALOR', valor: 0 }])).toMatch(/maior que zero/);
  });

  it('paga a fatia no início e divide os aportes manuais seguintes pela %', () => {
    const c = reproduzirFatiado(
      [aporte('2026-01-02', 10000), aporte('2026-01-12', 1000)],
      semCdi, [{ id: 7, desde: '2026-01-02', tipo: 'PCT', valor: 25 }, { id: 8, desde: '2026-01-02', tipo: 'VALOR', valor: 1000 }], precos({}), '2026-01-15',
    );
    expect(c.partes.get(7)!.caixa).toBeCloseTo(2500 + 250);
    expect(c.partes.get(8)!.caixa).toBeCloseTo(1000); // em R$ não recebe os aportes seguintes
    expect(c.partes.get(LIVRE)!.caixa).toBeCloseTo(6500 + 750);
    expect(c.global.caixa).toBeCloseTo(11000);
  });

  it('cada estratégia com fatia só enxerga o caixa dela; a sem fatia usa o resto', () => {
    const tab = precos({ Y: [['2026-01-02', 20], ['2026-01-05', 20], ['2026-01-06', 20], ['2026-01-07', 19], ['2026-01-08', 19]] });
    const quedas = (ativo: string) => ({ ativos: [ativo], queda: 3, percentualDoCaixa: 100, caixaMinimo: 0 });
    const r = executarEstrategias({
      estrategias: [
        { id: 1, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: quedas('Y'), memoria: null, desde: '2026-01-02' },
        { id: 2, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: quedas('Y'), memoria: null, desde: '2026-01-02' },
      ],
      operacoes: [aporte('2026-01-02', 1000)],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-08', custoOperacaoPct: 0,
      fatias: [{ id: 1, desde: '2026-01-02', tipo: 'PCT', valor: 25 }],
    });
    // estratégia 1: 25% (250) / 19 = 13 cotas; estratégia 2 (parte livre): 750 / 19 = 39 cotas
    expect(r.novas.map((o) => [o.tipo, o.quantidade, o.estrategiaId])).toEqual([['COMPRA', 13, 1], ['COMPRA', 39, 2]]);

    const c = reproduzirFatiado([aporte('2026-01-02', 1000), ...r.novas], semCdi, [{ id: 1, desde: '2026-01-02', tipo: 'PCT', valor: 25 }], tab, '2026-01-08');
    expect(c.partes.get(1)!.quantidade('Y')).toBe(13);
    expect(c.partes.get(LIVRE)!.quantidade('Y')).toBe(39);
    expect(c.resumo(1, (t) => tab.em(t, '2026-01-08')).patrimonio).toBeCloseTo(250);
  });

  it('sem fatias o motor se comporta como antes (todas dividem o mesmo caixa)', () => {
    const tab = precos({ Y: [['2026-01-05', 20], ['2026-01-06', 20], ['2026-01-07', 19], ['2026-01-08', 19]] });
    const r = executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: { ativos: ['Y'], queda: 3, percentualDoCaixa: 100, caixaMinimo: 0 }, memoria: null, desde: '2026-01-02' }],
      operacoes: [aporte('2026-01-02', 1000)],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-08', custoOperacaoPct: 0,
    });
    expect(r.novas.map((o) => o.quantidade)).toEqual([52]);
  });

  it('venda manual de algo que está numa fatia sai da fatia; provento vai na proporção das cotas', () => {
    const c = new CarteiraFatiada(semCdi, [{ id: 3, desde: '2026-01-02', tipo: 'PCT', valor: 50 }], null);
    c.aplicar(aporte('2026-01-02', 1000));
    c.avancar('2026-01-02');
    c.aplicar(op({ data: '2026-01-05', tipo: 'COMPRA', ticker: 'X', quantidade: 50, preco: 10, valor: 500, origem: 'ESTRATEGIA', estrategiaId: 3 }));
    c.aplicar(op({ data: '2026-01-05', tipo: 'COMPRA', ticker: 'X', quantidade: 10, preco: 10, valor: 100 }));
    c.aplicar(op({ data: '2026-01-06', tipo: 'PROVENTO', ticker: 'X', valor: 60 }));
    expect(c.partes.get(3)!.caixa).toBeCloseTo(50);
    expect(c.partes.get(LIVRE)!.caixa).toBeCloseTo(410);
    c.aplicar(op({ data: '2026-01-07', tipo: 'VENDA', ticker: 'X', quantidade: 20, preco: 10, valor: 200 }));
    expect(c.partes.get(LIVRE)!.quantidade('X')).toBe(0);
    expect(c.partes.get(3)!.quantidade('X')).toBe(40);
    expect(c.global.quantidade('X')).toBe(40);
  });

  it('fatia maior que o caixa livre fica menor e avisa', () => {
    const c = reproduzirFatiado([aporte('2026-01-02', 100)], semCdi, [{ id: 1, desde: '2026-01-02', tipo: 'VALOR', valor: 500 }], null, '2026-01-05');
    expect(c.pagas.get(1)).toBe(100);
    expect(c.avisos[0]).toMatch(/recebeu R\$ 100,00/);
  });
});
