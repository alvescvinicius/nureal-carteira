/** Ajudantes que montam ordens: rebalancear, entrar e sair de ativos, levar a carteira a pesos-alvo. */
import { ContextoDecisao, Memoria, Ordem } from './tipos';
import { finsDeMes } from './calendario';

export const qtdPorValor = (valor: number, preco: number) => (preco > 0 && valor > 0 ? Math.floor(valor / preco) : 0);

/** Ordens para levar a carteira à alocação-alvo (vendas primeiro). O resto fica em caixa. */
export function ordensRebalancear(ctx: ContextoDecisao, alvo: { ticker: string; percentual: number }[], motivo: string): Ordem[] {
  const vendas: Ordem[] = [];
  const compras: Ordem[] = [];
  const alvos = new Map(alvo.map((a) => [a.ticker, a.percentual]));
  const tickers = new Set([...alvos.keys(), ...ctx.tickersEmCarteira()]);
  for (const t of tickers) {
    const p = ctx.preco(t);
    if (!p) continue;
    const desejada = qtdPorValor((ctx.patrimonio * (alvos.get(t) ?? 0)) / 100, p);
    const atual = Math.floor(ctx.quantidade(t));
    const dif = desejada - atual;
    if (dif > 0) compras.push({ tipo: 'COMPRA', ticker: t, quantidade: dif, motivo });
    if (dif < 0) vendas.push({ tipo: 'VENDA', ticker: t, quantidade: alvos.has(t) ? -dif : ctx.quantidade(t), motivo });
  }
  return [...vendas, ...compras];
}

/* ---------- Regras clássicas (sinal por ativo) ---------- */

export const mediaDe = (l: number[]) => l.reduce((s, x) => s + x, 0) / l.length;

export function viradaDoMes(ctx: ContextoDecisao, mem: Memoria, t: string): boolean {
  const meses = ((mem.mes ??= {}) as Record<string, string>);
  const m = ctx.data.slice(0, 7);
  if (meses[t] === m) return false;
  meses[t] = m;
  return true;
}
/** Os ativos da lista ou, com ela vazia, os da carteira e os que a estratégia vendeu e espera para voltar. */
export const acompanhados = (ctx: ContextoDecisao, lista: string[], estados: Record<string, unknown>) =>
  [...new Set(lista.length ? lista : [...ctx.tickersEmCarteira(), ...Object.keys(estados)])];

export interface EstadoSaida { fora?: boolean; valor?: number; seguidos?: number }
/**
 * Fica no ativo ou sai dele inteiro: ao sair guarda o valor da venda e, quando o sinal volta, recompra com esse valor
 * (limitado ao caixa). Enquanto está fora, o dinheiro rende o CDI no caixa.
 */
export function ficarOuSair(ctx: ContextoDecisao, t: string, e: EstadoSaida, ficar: boolean, motivo: string, caixa: { valor: number }, ordens: Ordem[]) {
  const preco = ctx.preco(t)!;
  const q = ctx.quantidade(t);
  if (e.fora && q > 0) Object.assign(e, { fora: false, valor: 0 }); // voltou a ter o ativo por fora
  if (!e.fora && !ficar && q > 0) {
    ordens.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo });
    Object.assign(e, { fora: true, valor: q * preco, seguidos: 0 });
  } else if (e.fora && ficar && (e.valor ?? 0) > 0) {
    const quantidade = qtdPorValor(Math.min(e.valor!, caixa.valor), preco);
    if (quantidade < 1) return;
    ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo });
    caixa.valor -= quantidade * preco;
    Object.assign(e, { fora: false, valor: 0, seguidos: 0 });
  }
}

/* ---------- Alocadores mensais (pesos-alvo) ---------- */

/**
 * Estas três decidem a CARTEIRA INTEIRA dos ativos delas (pesos-alvo), uma vez por mês, como nos estudos. Diferente
 * das regras acima, que só agem sobre posições que já existem, elas também investem o caixa: funcionam sozinhas,
 * partindo de caixa, da carteira real ou de um cenário. O capital delas é o caixa disponível + o valor dos ativos da
 * lista (use uma fatia para separar o dinheiro delas do das outras estratégias do cenário).
 */

/** Fechamentos de fim de mês (os dos `k` meses completos antes de hoje). Null se o histórico não chega lá. */
export function fechamentosMensais(ctx: ContextoDecisao, t: string, k: number): number[] | null {
  const out: number[] = [];
  for (const d of finsDeMes(ctx.data, k)) {
    const p = ctx.precoEm(t, d);
    if (!p) return null;
    out.push(p);
  }
  return out;
}

/** Primeiro pregão do mês (para a lista toda): decide uma vez por mês. */
export function primeiroPregaoDoMes(ctx: ContextoDecisao, mem: Memoria, universo: string[]): boolean {
  const m = ctx.data.slice(0, 7);
  if (mem.mes === m || !universo.some((t) => ctx.temPregao(t))) return false;
  mem.mes = m;
  return true;
}

/**
 * Ordens para levar os ativos de `universo` aos pesos `alvo` (fração do capital), com o resto no ativo seguro (se
 * houver) ou no caixa. Só mexe no que se afastou mais que `tolerancia` p.p. do capital (ou que deve ser zerado).
 * As compras cabem no caixa + o que as vendas liberam.
 */
export function ordensPesos(
  ctx: ContextoDecisao,
  universo: string[],
  alvo: Map<string, number>,
  seguro: string | undefined,
  tolerancia: number,
  motivo: (t: string, peso: number) => string,
): Ordem[] {
  const todos = [...new Set([...universo, ...(seguro ? [seguro] : [])])];
  const precos = new Map(todos.map((t) => [t, ctx.preco(t)]));
  let capital = ctx.caixa;
  for (const t of todos) capital += ctx.quantidade(t) * (precos.get(t) ?? 0);
  if (!(capital > 0)) return [];
  const pesos = new Map(alvo);
  if (seguro && precos.get(seguro)) {
    const usado = [...pesos.values()].reduce((s, x) => s + x, 0);
    pesos.set(seguro, (pesos.get(seguro) ?? 0) + Math.max(0, 1 - usado));
  }
  const folga = (capital * tolerancia) / 100;
  const vendas: Ordem[] = [];
  const compras: { t: string; valor: number; preco: number; peso: number }[] = [];
  let caixa = ctx.caixa;
  for (const t of todos) {
    const preco = precos.get(t);
    if (!preco) continue;
    const peso = pesos.get(t) ?? 0;
    const q = ctx.quantidade(t);
    const dif = capital * peso - q * preco;
    if (peso <= 0 && q > 0) {
      vendas.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo: motivo(t, 0) });
      caixa += q * preco;
    } else if (dif < -folga) {
      const quantidade = Math.min(q, Math.floor(-dif / preco));
      if (quantidade >= 1) {
        vendas.push({ tipo: 'VENDA', ticker: t, quantidade, motivo: motivo(t, peso) });
        caixa += quantidade * preco;
      }
    } else if (dif > folga && ctx.temPregao(t)) compras.push({ t, valor: dif, preco, peso });
  }
  // se não couber tudo, as compras diminuem na mesma proporção
  const total = compras.reduce((s, c) => s + c.valor, 0);
  const escala = total > caixa ? Math.max(0, caixa) / total : 1;
  const ordens = [...vendas];
  for (const c of compras) {
    const quantidade = qtdPorValor(c.valor * escala, c.preco);
    if (quantidade >= 1) ordens.push({ tipo: 'COMPRA', ticker: c.t, quantidade, motivo: motivo(c.t, c.peso) });
  }
  return ordens;
}
