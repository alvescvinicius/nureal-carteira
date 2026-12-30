import type { ResultadoBacktest } from '../core/laboratorio';

export type OpBacktest = Pick<ResultadoBacktest['operacoes'][number],
  'id' | 'data' | 'tipo' | 'ticker' | 'quantidade' | 'preco' | 'valor' | 'taxas' | 'estrategia' | 'lucro' | 'motivo'>;
type Posicao = ResultadoBacktest['posicoesFinais'][number];

/** Uma operação já com o que a lista mostra: preço de compra, resultado em % e o acumulado até ela. */
export interface LinhaOperacao<T extends OpBacktest = OpBacktest> {
  op: T;
  /** Vendas: preço médio de compra das cotas vendidas (com os custos de compra). */
  precoCompra: number | null;
  /** Vendas: lucro líquido ÷ custo das cotas vendidas. */
  percentual: number | null;
  /** Soma dos lucros e prejuízos das vendas até esta operação, inclusive. */
  acumulado: number;
  /** Vendas: data da última compra do ativo feita pelas estratégias antes desta venda. */
  ultimaCompra: string | null;
}

/** Custo das cotas vendidas: o servidor calcula lucro = valor − custos − preço médio × quantidade. */
const custoVendido = (o: OpBacktest) => (o.lucro === null ? null : o.valor - o.taxas - o.lucro);

/** Do mais antigo para o mais novo. */
export const cronologicas = <T extends OpBacktest>(ops: readonly T[]) => [...ops].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);

export function linhasOperacoes<T extends OpBacktest>(ops: readonly T[]): LinhaOperacao<T>[] {
  let acumulado = 0;
  const compras = new Map<string, string>();
  return cronologicas(ops).map((op) => {
    const custo = custoVendido(op);
    acumulado += op.lucro ?? 0;
    const linha: LinhaOperacao<T> = {
      op, acumulado,
      precoCompra: custo !== null && custo > 0 && op.quantidade > 0 ? custo / op.quantidade : null,
      percentual: custo !== null && custo > 0 ? op.lucro! / custo : null,
      ultimaCompra: op.tipo === 'VENDA' && op.ticker ? (compras.get(op.ticker) ?? null) : null,
    };
    if (op.tipo === 'COMPRA' && op.ticker) compras.set(op.ticker, op.data);
    return linha;
  });
}

export function resumoVendas(linhas: readonly LinhaOperacao[]) {
  const vendas = linhas.filter((l) => l.op.lucro !== null).map((l) => l.op.lucro!);
  const ganhos = vendas.filter((v) => v > 0);
  const perdas = vendas.filter((v) => v < 0);
  const soma = (v: number[]) => v.reduce((s, x) => s + x, 0);
  return {
    total: soma(vendas), vendas: vendas.length, comLucro: ganhos.length,
    acerto: vendas.length ? ganhos.length / vendas.length : null,
    ganhoMedio: ganhos.length ? soma(ganhos) / ganhos.length : null,
    perdaMedia: perdas.length ? soma(perdas) / perdas.length : null,
  };
}

/** O que as estratégias operaram e ainda está em carteira no fim da simulação. */
export function emCarteira(posicoes: readonly Posicao[], ops: readonly OpBacktest[]) {
  const operados = new Set(ops.map((o) => o.ticker));
  return posicoes.filter((p) => p.quantidade > 0 && operados.has(p.ticker)).map((p) => {
    const custo = p.precoMedio * p.quantidade;
    return { ticker: p.ticker, quantidade: p.quantidade, precoMedio: p.precoMedio, precoAtual: p.valor / p.quantidade, resultado: p.valor - custo, percentual: custo > 0 ? (p.valor - custo) / custo : null };
  });
}

/** Linha do acumulado das vendas num quadro de largura × altura: traçado e altura do zero. Precisa de 2 vendas. */
export function tracoAcumulado(linhas: readonly LinhaOperacao[], largura: number, altura: number): { d: string; zero: number } | null {
  const pontos = [0, ...linhas.filter((l) => l.op.lucro !== null).map((l) => l.acumulado)];
  if (pontos.length < 3) return null;
  const min = Math.min(...pontos);
  const faixa = Math.max(...pontos) - min || 1;
  const y = (v: number) => +(altura - 2 - ((v - min) / faixa) * (altura - 4)).toFixed(1);
  return { d: pontos.map((v, i) => `${i ? 'L' : 'M'}${+((i * largura) / (pontos.length - 1)).toFixed(1)} ${y(v)}`).join(' '), zero: y(0) };
}

/** O servidor escreve alguns motivos com ponto decimal ("alta de 1.0%"): mostra com vírgula, sem mexer em milhares. */
export const motivoBr = (m: string) => m.replace(/(?<![\d.,])(\d+)\.(\d{1,2})(?![\d.,]*\d)/g, '$1,$2');
