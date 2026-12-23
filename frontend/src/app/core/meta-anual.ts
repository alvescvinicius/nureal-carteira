import type { CarteiraResp, RelatorioIR } from './models';

const OPERACIONAIS = new Set(['ACAO', 'FII', 'ETF', 'BDR']);

/** Resultado de preço no ano. O IR hipotético considera a venda integral das posições atuais. */
export function calcularMetaAnual(carteira: CarteiraResp, ir: RelatorioIR) {
  const posicoes = [...carteira.posicoes, ...carteira.encerradas].filter(p => OPERACIONAIS.has(p.tipo));
  const faltantes = posicoes.filter(p => p.resultadoIndisponivel || (p.quantidade > 0 && (p.precoAproximado || p.cotacao === null))).map(p => p.ticker);
  const realizado = posicoes.reduce((s, p) => s + p.realizadoPeriodo, 0);
  const variacao = posicoes.reduce((s, p) => s + p.resultadoPeriodo, 0);
  // Imposto bruto devido, antes de abater IRRF: a retenção é antecipação, não custo adicional.
  const impostoRealizado = ir.meses.reduce((s, m) => s + m.impostoComum + m.impostoFII + m.impostoDayTrade, 0);
  const impostoHipotetico = posicoes.filter(p => p.quantidade > 0).reduce((s, p) => s + p.irEstimadoNaoRealizado, 0);
  const bruto = realizado + variacao;
  return { realizado, variacao, bruto, impostoRealizado, impostoHipotetico, liquido: bruto - impostoRealizado - impostoHipotetico, faltantes };
}
