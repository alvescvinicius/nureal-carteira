/**
 * Ordem acatada que a pessoa executou na corretora: num cenário copiado da carteira real, ela aparece duas vezes, na
 * simulação da estratégia e na operação que veio do extrato. Aqui a operação do extrato é descontada do que a
 * estratégia já simulou, e o cenário fica com uma só (a simulada, que pertence à estratégia).
 */
import { MOTIVO_AJUSTE_REAL, OperacaoVirtual } from './laboratorio';
import { proximoPregao } from './pregao';

export interface OrdemAcatada { pregao: string; tipo: 'COMPRA' | 'VENDA'; ticker: string; quantidade: number }

/** Pregões depois do da ordem em que a operação ainda é tida como a execução dela (extrato pode vir com a data da liquidação). */
const PREGOES_DE_FOLGA = 5;
const EPS = 1e-6;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const roundQ = (n: number) => Math.round(n * 1e8) / 1e8;

const limiteDe = (pregao: string) => {
  let d = pregao;
  for (let i = 0; i < PREGOES_DE_FOLGA; i++) d = proximoPregao(d);
  return d;
};
/** Operações da estratégia que não são ordens dela: acerto de desdobramento e resgate do caixa estacionado. */
const contabil = (o: OperacaoVirtual) => /ajuste de posição|^Resgate do caixa/.test(o.motivo ?? '');

/**
 * `reais`: o que a carteira real fez depois da cópia, com o dinheiro que entrou (APORTE) ou saiu (RETIRADA) no dia.
 * `simuladas`: o que as estratégias do cenário operaram, mais as ordens que ainda vão executar.
 * O desconto é limitado à quantidade acatada, à simulada e à executada de verdade; o que passar disso continua entrando.
 */
export function descontarAcatadas(reais: OperacaoVirtual[], simuladas: OperacaoVirtual[], acatadas: OrdemAcatada[]): OperacaoVirtual[] {
  if (!acatadas.length) return reais;
  const resta = new Map<OperacaoVirtual, number>();
  for (const o of [...reais, ...simuladas]) resta.set(o, o.quantidade);
  const porData = (a: OperacaoVirtual, b: OperacaoVirtual) => a.data.localeCompare(b.data);
  for (const ordem of [...acatadas].sort((a, b) => a.pregao.localeCompare(b.pregao))) {
    const limite = limiteDe(ordem.pregao);
    const serve = (o: OperacaoVirtual) => o.tipo === ordem.tipo && o.ticker === ordem.ticker && o.data >= ordem.pregao && o.data <= limite && resta.get(o)! > EPS;
    const candidatas = simuladas.filter((o) => serve(o) && !contabil(o)).sort(porData);
    // Só o primeiro dia: uma ordem seguinte do mesmo ativo é outra decisão
    const daOrdem = candidatas.filter((o) => o.data === candidatas[0].data);
    let falta = Math.min(ordem.quantidade, daOrdem.reduce((s, o) => s + resta.get(o)!, 0));
    let usado = 0;
    for (const o of reais.filter((x) => serve(x) && x.motivo !== MOTIVO_AJUSTE_REAL).sort(porData)) {
      const q = Math.min(falta, resta.get(o)!);
      if (!(q > EPS)) break;
      resta.set(o, resta.get(o)! - q);
      falta -= q;
      usado += q;
    }
    for (const o of daOrdem) {
      const q = Math.min(usado, resta.get(o)!);
      resta.set(o, resta.get(o)! - q);
      usado -= q;
    }
  }

  // Dinheiro que entrou para a compra (ou saiu com a venda) acompanha a parte descontada
  const dinheiro = new Map<string, number>();
  const negocios = new Map<OperacaoVirtual, OperacaoVirtual | null>();
  for (const o of reais) {
    const q = resta.get(o)!;
    if (o.quantidade - q <= EPS) continue;
    const f = q > EPS ? q / o.quantidade : 0;
    const nova = f ? { ...o, quantidade: roundQ(q), valor: round2(o.valor * f), taxas: round2(o.taxas * f), ...(o.custo != null ? { custo: round2(o.custo * f) } : {}) } : null;
    negocios.set(o, nova);
    const caixa = (x: OperacaoVirtual | null) => (x ? (o.tipo === 'COMPRA' ? x.valor + x.taxas : x.valor - x.taxas) : 0);
    const chave = `${o.data}|${o.tipo === 'COMPRA' ? 'APORTE' : 'RETIRADA'}`;
    dinheiro.set(chave, (dinheiro.get(chave) ?? 0) + caixa(o) - caixa(nova));
  }
  return reais.flatMap((o) => {
    if (negocios.has(o)) return negocios.get(o) ?? [];
    const tira = o.tipo === 'APORTE' || o.tipo === 'RETIRADA' ? dinheiro.get(`${o.data}|${o.tipo}`) ?? 0 : 0;
    if (!tira) return [o];
    dinheiro.delete(`${o.data}|${o.tipo}`);
    const valor = round2(o.valor - tira);
    return valor > 0.005 ? [{ ...o, valor }] : [];
  });
}
