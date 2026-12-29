/** IR estimado das vendas simuladas, com a mesma apuração mensal da carteira real. Usado no backtest e nas pesquisas. */
import { calcularCarteira } from './carteira';
import { calcularIR } from './imposto';
import type { OperacaoVirtual, PontoCota } from './laboratorio';
import type { Ativo, Movimentacao } from './types';
import { round2 } from './util';

/** Apura IR sobre as operações simuladas com a mesma regra mensal usada pela carteira. */
export function aplicarImpostoEstimado(pontos: PontoCota[], operacoes: OperacaoVirtual[], ativos: Map<string, Ativo>): PontoCota[] {
  const movs: Movimentacao[] = operacoes.flatMap((o) => {
    if ((o.tipo !== 'COMPRA' && o.tipo !== 'VENDA') || !o.ticker || !o.preco) return [];
    return [{
      data: o.data, categoria: o.tipo, ticker: o.ticker, quantidade: o.quantidade, preco: o.preco,
      valor: o.valor, taxas: o.taxas, entradaSaida: o.tipo === 'COMPRA' ? 'DEBITO' : 'CREDITO', simulada: true,
    }];
  });
  if (!movs.length || !pontos.length) return pontos;
  const vendas = calcularCarteira(movs, ativos, new Map()).vendas;
  const apuracao = calcularIR(vendas, []);
  const porMes = new Map(apuracao.meses.map((m) => [m.mes, m.darf]));
  // O saldo abaixo do DARF mínimo continua sendo obrigação tributária no fechamento.
  const ultimoMes = apuracao.meses.at(-1)?.mes;
  if (ultimoMes && apuracao.meses.at(-1)!.saldoAcumuladoAbaixoMinimo > 0) {
    porMes.set(ultimoMes, (porMes.get(ultimoMes) ?? 0) + apuracao.meses.at(-1)!.saldoAcumuladoAbaixoMinimo);
  }
  let acumulado = 0;
  let fator = 1;
  const ultimoDiaMes = new Map<string, string>();
  for (const p of pontos) ultimoDiaMes.set(p.data.slice(0, 7), p.data);
  return pontos.map((p) => {
    const mes = p.data.slice(0, 7);
    if (ultimoDiaMes.get(mes) === p.data) {
      const imposto = porMes.get(mes) ?? 0;
      if (imposto > 0) {
        acumulado += imposto;
        fator *= Math.max(0, (p.valor - imposto) / Math.max(p.valor, 1));
      }
    }
    return { ...p, valor: round2(Math.max(0, p.valor - acumulado)), cota: p.cota * fator };
  });
}
