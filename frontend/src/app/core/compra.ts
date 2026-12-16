/** Compra por valor: quantas cotas inteiras cabem no dinheiro escolhido. */
export interface CompraPorValor {
  quantidade: number;
  /** Total que sai do bolso, já com custo e taxas. */
  total: number;
  custo: number;
  sobra: number;
  /** Quanto precisaria para levar uma cota. */
  minimo: number;
}

export type ModoCompra = 'valor' | 'quantidade';
export const MODOS_COMPRA: { id: ModoCompra; rotulo: string }[] = [{ id: 'valor', rotulo: 'Por valor (R$)' }, { id: 'quantidade', rotulo: 'Por quantidade' }];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** `custoPct` é o custo por operação do cenário; `taxas`, um valor fixo em reais. Os arredondamentos são os do servidor. */
export function comprarPorValor(valor: number, preco: number, custoPct = 0, taxas = 0): CompraPorValor | null {
  if (!(valor > 0) || !(preco > 0)) return null;
  const custo = (q: number) => r2((r2(q * preco) * custoPct) / 100) + taxas;
  const total = (q: number) => r2(r2(q * preco) + custo(q));
  let q = Math.max(0, Math.floor((valor - taxas) / (preco * (1 + custoPct / 100))) + 1);
  while (q > 0 && total(q) > valor + 1e-9) q--;
  return { quantidade: q, total: q ? total(q) : 0, custo: q ? r2(custo(q)) : 0, sobra: r2(valor - (q ? total(q) : 0)), minimo: total(1) };
}

/** Texto de um campo numérico -> número (null se vazio ou inválido). */
export const numero = (s: string): number | null => {
  const n = s.trim() === '' ? NaN : Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
