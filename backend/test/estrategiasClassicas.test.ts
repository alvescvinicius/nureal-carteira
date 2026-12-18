import { describe, expect, it } from 'vitest';
import { criarIndiceCdi, diasUteis, OperacaoVirtual, TabelaPrecos } from '../src/domain/laboratorio';
import { definicao, executarEstrategia, gerarCombinacoes, ifr } from '../src/domain/estrategias';

const semCdi = criarIndiceCdi([], 100);
const dias = diasUteis('2025-01-01', '2026-12-31');
/** Série com o preço dado por dia (índice do pregão). */
const tabela = (m: Record<string, (i: number) => number>) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, f]) => [t, dias.map((data, i) => ({ data, preco: f(i) }))])));
const partida = (inicio: string, compras: [string, number, number][], caixa = 0): OperacaoVirtual[] => {
  const ops: OperacaoVirtual[] = compras.map(([t, q, p]) => ({ data: inicio, tipo: 'COMPRA', ticker: t, quantidade: q, preco: p, valor: q * p, taxas: 0, origem: 'MANUAL' }));
  const total = ops.reduce((s, o) => s + o.valor, 0) + caixa;
  return [{ data: inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'MANUAL' }, ...ops];
};
const rodar = (tipo: string, parametros: unknown, precos: TabelaPrecos, ops: OperacaoVirtual[], inicio: string, ate = '2026-12-30') =>
  executarEstrategia({ definicao: definicao(tipo), parametros, memoria: null, operacoes: ops, cdi: semCdi, precos, inicio, processadoAte: null, ate, custoOperacaoPct: 0 }).novas;

// Sobe até o pregão 300, cai 30% até o 360, volta a subir
const ciclo = (i: number) => (i <= 300 ? 100 + i * 0.2 : i <= 360 ? 160 - (i - 300) : 100 + (i - 360) * 0.5);
const iInicio = 260;
const inicio = dias[iInicio];

describe('estratégias clássicas', () => {
  it('média móvel sai na queda e volta na alta', () => {
    const precos = tabela({ AAA: ciclo });
    const novas = rodar('MEDIA_MOVEL', { ativos: [], janela: 50, curta: 0, banda: 0, confirmacao: 1 }, precos, partida(inicio, [['AAA', 100, ciclo(iInicio)]]), inicio);
    expect(novas[0].tipo).toBe('VENDA');
    expect(novas[0].data > dias[300] && novas[0].data < dias[330]).toBe(true);
    expect(novas[0].quantidade).toBe(100);
    expect(novas.find((o) => o.tipo === 'COMPRA')!.data > dias[360]).toBe(true);
  });

  it('momento absoluto decide só na virada do mês e sai quando perde do CDI', () => {
    const precos = tabela({ AAA: ciclo });
    const novas = rodar('MOMENTO_ABSOLUTO', { ativos: [], janela: 63, margem: 0 }, precos, partida(inicio, [['AAA', 100, ciclo(iInicio)]]), inicio);
    const venda = novas.find((o) => o.tipo === 'VENDA')!;
    expect(venda).toBeTruthy();
    // decide no 1º pregão do mês e executa no seguinte
    const decidiu = dias[dias.indexOf(venda.data) - 1];
    expect(dias[dias.indexOf(decidiu) - 1].slice(0, 7)).not.toBe(decidiu.slice(0, 7));
  });

  it('rotação fica com o ativo que mais subiu', () => {
    const precos = tabela({ SOBE: (i) => 50 + i * 0.3, CAI: (i) => 200 - i * 0.2, LADO: () => 100 });
    const ops = partida(inicio, [['SOBE', 100, 50 + iInicio * 0.3], ['CAI', 50, 200 - iInicio * 0.2], ['LADO', 100, 100]]);
    const novas = rodar('ROTACAO_MOMENTO', { ativos: [], janela: 63, pular: 0, quantos: 1, filtroCdi: 'SIM', tolerancia: 5 }, precos, ops, inicio, dias[iInicio + 30]);
    expect(novas.filter((o) => o.tipo === 'VENDA').map((o) => o.ticker).sort()).toEqual(['CAI', 'LADO']);
    expect(novas.filter((o) => o.tipo === 'COMPRA').map((o) => o.ticker)).toEqual(['SOBE']);
  });

  it('volatilidade-alvo reduz a posição quando o ativo oscila demais', () => {
    const precos = tabela({ AGITADO: (i) => 100 * (i % 2 ? 1.04 : 0.97) });
    const novas = rodar('VOLATILIDADE_ALVO', { ativos: [], alvo: 15, janela: 21, minimo: 25, tolerancia: 5 }, precos, partida(inicio, [['AGITADO', 1000, 100]]), inicio, dias[iInicio + 30]);
    expect(novas[0].tipo).toBe('VENDA');
    expect(novas[0].quantidade).toBeGreaterThan(500);
    expect(novas[0].quantidade).toBeLessThanOrEqual(750);
  });

  it('IFR curto compra a queda exagerada com caixa e vende na volta', () => {
    expect(ifr([10, 9, 8])).toBe(0);
    expect(ifr([10, 11, 12])).toBe(100);
    // Sobe devagar; a cada 20 pregões, 3 dias de queda forte e recuperação
    const f = (i: number) => 100 + i * 0.1 + ([0, -3, -6, -9][i % 20] ?? 0);
    const precos = tabela({ AAA: f });
    const novas = rodar('IFR_CURTO', { ativos: ['AAA'], periodo: 2, entrada: 10, saida: 70, filtroMedia: 0, percentualDoCaixa: 50, maxDias: 10 }, precos, partida(inicio, [], 10000), inicio, dias[iInicio + 60]);
    expect(novas[0].tipo).toBe('COMPRA');
    expect(novas[1].tipo).toBe('VENDA');
    expect(novas[1].quantidade).toBe(novas[0].quantidade);
  });

  it('todas as novas têm variações de parâmetros para a busca', () => {
    for (const t of ['MEDIA_MOVEL', 'MOMENTO_ABSOLUTO', 'ROTACAO_MOMENTO', 'VOLATILIDADE_ALVO', 'IFR_CURTO']) {
      const d = definicao(t);
      expect(gerarCombinacoes(d, d.padrao as Record<string, unknown>, 60).length).toBeGreaterThan(5);
      expect(d.explicar(d.schema.parse(d.padrao)).regras.length).toBeGreaterThan(0);
    }
  });
});
