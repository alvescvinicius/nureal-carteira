/**
 * Laboratório: carteiras virtuais, série diária de patrimônio, cotas e métricas de comparação.
 * Tudo aqui é puro (sem banco), como o motor da carteira real.
 *
 * Convenções
 *  - Uma carteira virtual é um livro de operações imutável: APORTE, RETIRADA, COMPRA, VENDA, PROVENTO.
 *  - O caixa rende um % do CDI (o "RDB" do cenário). 0 = caixa parado.
 *  - Rentabilidade é medida por cotas (TWR) e é só de PREÇO: aportes, retiradas e proventos não contam como ganho.
 *      carteira virtual → fluxo externo = aportes − retiradas + proventos
 *      carteira real    → fluxo externo = compras − vendas (o caixa real fica fora do sistema; proventos ficam de fora)
 *    O rendimento do caixa (CDI) conta: ele é o retorno do "RDB" do cenário.
 *  - Os resultados são brutos de IR, iguais para todas as carteiras.
 */
import { ehPregao, pregaoAnterior } from './pregao';
import { ObsCdi } from './cdi';
import { round2, roundQ } from './util';

export type TipoOpVirtual = 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO';
export const TIPOS_OP_VIRTUAL: TipoOpVirtual[] = ['APORTE', 'RETIRADA', 'COMPRA', 'VENDA', 'PROVENTO'];
export type OrigemOpVirtual = 'MANUAL' | 'ESTRATEGIA' | 'CLONE';

export interface OperacaoVirtual {
  id?: number;
  data: string; // YYYY-MM-DD
  tipo: TipoOpVirtual;
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  /** COMPRA/VENDA: quantidade × preço (bruto). Demais: valor em R$. */
  valor: number;
  taxas: number;
  /**
   * Compra: custo contábil, quando difere do valor pago em caixa (clone: quantidade × preço médio real da carteira).
   * Ausente = valor + taxas.
   */
  custo?: number | null;
  origem: OrigemOpVirtual;
  /** Estratégia do cenário que gerou a operação (origem ESTRATEGIA). */
  estrategiaId?: number | null;
  motivo?: string | null;
}

const EPS = 1e-7;
const TOLERANCIA_CAIXA = 0.01;

/* ---------- Datas ---------- */

export const addDias = (data: string, n: number) => new Date(Date.parse(data) + n * 86_400_000).toISOString().slice(0, 10);

/** Dias de segunda a sexta entre `inicio` e `fim` (inclusive). Feriados ficam com preço/CDI do dia anterior. */
/** Dias úteis já calculados (as buscas pedem os mesmos períodos milhares de vezes). */
const cacheDiasUteis = new Map<string, readonly string[]>();
export function diasUteis(inicio: string, fim: string): string[] {
  const chave = `${inicio}|${fim}`;
  let dias = cacheDiasUteis.get(chave);
  if (!dias) {
    if (cacheDiasUteis.size > 2000) cacheDiasUteis.clear();
    dias = calcularDiasUteis(inicio, fim);
    cacheDiasUteis.set(chave, dias);
  }
  return dias.slice(); // cópia: quem chama pode mexer na lista
}
function calcularDiasUteis(inicio: string, fim: string): string[] {
  const out: string[] = [];
  let t = Date.parse(inicio);
  const f = Date.parse(fim);
  while (t <= f) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(new Date(t).toISOString().slice(0, 10));
    t += 86_400_000;
  }
  return out;
}

/** Último dia útil antes de `data` (o último pregão fechado quando `data` é hoje). */
export function diaUtilAnterior(data: string): string {
  let d = addDias(data, -1);
  while ([0, 6].includes(new Date(Date.parse(d)).getUTCDay())) d = addDias(d, -1);
  return d;
}

/* ---------- CDI acumulado (consulta em O(log n)) ---------- */

export interface IndiceCdi {
  /** Fator entre `de` (exclusivo) e `ate` (inclusivo); mesma convenção de `fatorCdi`. */
  fator(de: string, ate: string): number;
  ultimaData: string | null;
}

export function criarIndiceCdi(obs: ObsCdi[], percentual: number): IndiceCdi {
  const ord = [...obs].sort((a, b) => a.data.localeCompare(b.data));
  const datas: string[] = [];
  const acum: number[] = [];
  let f = 1;
  for (const o of ord) {
    f *= 1 + (o.valor / 100) * (percentual / 100);
    datas.push(o.data);
    acum.push(f);
  }
  const ate = (d: string) => {
    let lo = 0;
    let hi = datas.length - 1;
    let r = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (datas[m] <= d) {
        r = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    return r < 0 ? 1 : acum[r];
  };
  return {
    fator: (de, a) => (percentual <= 0 || a <= de ? 1 : ate(a) / ate(de)),
    ultimaData: datas.length ? datas[datas.length - 1] : null,
  };
}

/* ---------- Tabela de preços (fechamentos diários) ---------- */

/**
 * Junta a cotação atual (tabela `cotacoes`) ao histórico de fechamentos.
 *  - A cotação só vira o ponto de HOJE se foi gravada hoje. Uma cotação antiga (ex.: preço informado à mão semanas
 *    atrás) entra no dia em que foi gravada, e só se o histórico não tiver nada mais novo: antes ela era tratada como
 *    o preço de hoje e derrubava (ou subia) o ativo de uma vez no fim de todo backtest.
 *  - `preferirFechamento` (execução das estratégias): com fonte de histórico, só fechamentos.
 */
export function juntarCotacaoAtual(
  hist: Map<string, { data: string; preco: number }[]>,
  atuais: Map<string, { preco: number; data: string }>,
  hoje: string,
  preferirFechamento: boolean,
  temFonteHistorico: boolean,
): Map<string, { data: string; preco: number }[]> {
  for (const [t, c] of atuais) {
    if (!(c.preco > 0)) continue;
    const l = hist.get(t) ?? [];
    if (preferirFechamento && (temFonteHistorico || l.some((x) => x.data === hoje))) continue;
    const gravada = c.data && /^\d{4}-\d{2}-\d{2}$/.test(c.data) && c.data < hoje ? c.data : hoje;
    // Preço consultado em feriado ou fim de semana é o do último pregão: não pode virar um pregão que não existiu
    const dia = ehPregao(gravada) ? gravada : pregaoAnterior(gravada);
    const ultima = l.reduce((m, x) => (x.data > m ? x.data : m), '');
    if (dia < hoje && ultima >= dia) continue; // o histórico já tem fechamento igual ou mais novo
    // a cotação atual é mais nova que qualquer "fechamento" desse dia gravado no meio do pregão
    hist.set(t, [...l.filter((x) => x.data !== dia), { data: dia, preco: c.preco }]);
  }
  return hist;
}

/** Desdobramento (fator > 1) ou grupamento (fator < 1) visto na série: no dia `data` o preço já está na base nova. */
export interface EventoSerie {
  data: string;
  /** Cotas novas por cota antiga: 2 = desdobramento 1→2; 0,1 = grupamento 10→1. */
  fator: number;
}

const FATORES_EVENTO = [2, 3, 4, 5, 6, 8, 10, 20, 25, 50, 100];
/** Distância máxima entre o salto do dia e um fator exato para contar como evento (3%). */
const FOLGA_EVENTO = 0.03;

/**
 * Procura desdobramentos e grupamentos numa série SEM ajuste (fechamentos da B3, bolsai, ou histórico acumulado dia a
 * dia): um salto de um pregão para o outro que é quase exatamente 1/k ou k (k = 2, 3, 4, 5, 10...). Um ETF ou ação
 * líquida praticamente nunca cai 50% ou sobe 100% num dia; quando isso aparece com razão exata, é evento de B3.
 */
export function detectarEventos(datas: string[], precos: number[]): EventoSerie[] {
  const out: EventoSerie[] = [];
  for (let i = 1; i < precos.length; i++) {
    const r = precos[i] / precos[i - 1];
    if (!(r > 0) || (r > 0.6 && r < 1.65)) continue;
    for (const k of FATORES_EVENTO) {
      if (Math.abs(r * k - 1) <= FOLGA_EVENTO) {
        out.push({ data: datas[i], fator: k });
        break;
      }
      if (Math.abs(r / k - 1) <= FOLGA_EVENTO) {
        out.push({ data: datas[i], fator: 1 / k });
        break;
      }
    }
  }
  return out;
}

export class TabelaPrecos {
  private series = new Map<string, { datas: string[]; precos: number[] }>();
  private eventosPorAtivo = new Map<string, EventoSerie[]>();

  constructor(historico: Map<string, { data: string; preco: number }[]>) {
    for (const [t, pts] of historico) {
      const ord = [...pts].filter((p) => p.preco > 0).sort((a, b) => a.data.localeCompare(b.data));
      const s = { datas: ord.map((p) => p.data), precos: ord.map((p) => p.preco) };
      this.series.set(t, s);
      const ev = detectarEventos(s.datas, s.precos);
      if (ev.length) this.eventosPorAtivo.set(t, ev);
    }
  }

  private indice(t: string, d: string): number {
    const s = this.series.get(t);
    if (!s) return -1;
    let lo = 0;
    let hi = s.datas.length - 1;
    let r = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (s.datas[m] <= d) {
        r = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    return r;
  }

  /** Desdobramentos e grupamentos vistos na série do ativo (ver `detectarEventos`). */
  eventos(t: string): EventoSerie[] {
    return this.eventosPorAtivo.get(t) ?? [];
  }

  /** Ativos com evento exatamente em `d`. */
  eventosEm(d: string): { ticker: string; fator: number }[] {
    const out: { ticker: string; fator: number }[] = [];
    for (const [t, l] of this.eventosPorAtivo) for (const e of l) if (e.data === d) out.push({ ticker: t, fator: e.fator });
    return out;
  }

  /** Quantas cotas de hoje (`d`) vale uma cota de `x`: produto dos fatores dos eventos depois de `x` até `d`. */
  private fatorEntre(t: string, x: string, d: string): number {
    let f = 1;
    for (const e of this.eventosPorAtivo.get(t) ?? []) if (e.data > x && e.data <= d) f *= e.fator;
    return f;
  }

  /**
   * Como `ultimos`, mas na base de preço de `d`: fechamentos de antes de um desdobramento são divididos pelo fator.
   * É o que as estratégias devem olhar (médias, momento, volatilidade), senão um desdobramento parece uma queda.
   */
  ultimosAjustados(t: string, d: string, n: number): number[] {
    const i = this.indice(t, d);
    if (i < 0) return [];
    const s = this.series.get(t)!;
    const i0 = Math.max(0, i - n + 1);
    if (!this.eventosPorAtivo.has(t)) return s.precos.slice(i0, i + 1);
    const out: number[] = [];
    for (let k = i0; k <= i; k++) out.push(s.precos[k] / this.fatorEntre(t, s.datas[k], d));
    return out;
  }

  /** Último fechamento até `x`, na base de preço de `d` (x ≤ d). */
  emAjustado(t: string, x: string, d: string): number | null {
    const i = this.indice(t, x);
    if (i < 0) return null;
    const s = this.series.get(t)!;
    return s.precos[i] / this.fatorEntre(t, s.datas[i], d);
  }

  /** Último fechamento até `d` (inclusive). */
  em(t: string, d: string): number | null {
    const i = this.indice(t, d);
    return i < 0 ? null : this.series.get(t)!.precos[i];
  }

  /** Data do último fechamento até `d`. */
  dataEm(t: string, d: string): string | null {
    const i = this.indice(t, d);
    return i < 0 ? null : this.series.get(t)!.datas[i];
  }

  /** Fechamento exatamente em `d` (houve pregão com cotação nesse dia). */
  exato(t: string, d: string): number | null {
    const i = this.indice(t, d);
    const s = this.series.get(t);
    return i >= 0 && s!.datas[i] === d ? s!.precos[i] : null;
  }

  primeiraData(t: string): string | null {
    return this.series.get(t)?.datas[0] ?? null;
  }

  /** Os últimos `n` fechamentos até `d` (inclusive), do mais antigo ao mais novo; menos, se o histórico for curto. */
  ultimos(t: string, d: string, n: number): number[] {
    const i = this.indice(t, d);
    return i < 0 ? [] : this.series.get(t)!.precos.slice(Math.max(0, i - n + 1), i + 1);
  }

  /** Fechamentos gravados entre `de` e `ate` (inclusive). */
  pontos(t: string, de: string, ate: string): { data: string; preco: number }[] {
    const s = this.series.get(t);
    if (!s) return [];
    const out: { data: string; preco: number }[] = [];
    for (let i = 0; i < s.datas.length; i++) if (s.datas[i] >= de && s.datas[i] <= ate) out.push({ data: s.datas[i], preco: s.precos[i] });
    return out;
  }
}

/* ---------- Livro de operações ---------- */

/**
 * Ordem dentro do mesmo dia: entradas de dinheiro primeiro, depois compras e vendas NA ORDEM EM QUE FORAM FEITAS
 * (id), retiradas por último. Ex.: o clone de hoje compra KNCR11 e uma venda manual de hoje vem depois dele.
 */
/** Motivo das operações que acertam uma posição copiada da carteira real depois de um evento da B3 (desdobramento...). */
export const MOTIVO_AJUSTE_REAL = 'Da carteira real: ajuste de posição (evento na B3)';

const ORDEM_NO_DIA: Record<TipoOpVirtual, number> = { APORTE: 0, PROVENTO: 0, COMPRA: 1, VENDA: 1, RETIRADA: 2 };

export function ordenarOps<T extends OperacaoVirtual>(ops: T[]): T[] {
  return [...ops].sort(
    (a, b) =>
      a.data.localeCompare(b.data) ||
      ORDEM_NO_DIA[a.tipo] - ORDEM_NO_DIA[b.tipo] ||
      (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER),
  );
}

const formatoBrl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (n: number) => formatoBrl.format(n);

/** Estado de uma carteira virtual que avança no tempo: caixa (rendendo CDI) e posições a preço médio. */
export class Livro {
  caixa = 0;
  data: string | null = null;
  readonly posicoes = new Map<string, { quantidade: number; custo: number }>();
  aportes = 0;
  retiradas = 0;
  proventos = 0;
  taxas = 0;
  lucroRealizado = 0;
  rendimentoCaixa = 0;

  constructor(private cdi: IndiceCdi) {}

  avancar(d: string) {
    if (this.data === null || d <= this.data) {
      if (this.data === null) this.data = d;
      return;
    }
    const antes = this.caixa;
    if (this.caixa > 0) this.caixa *= this.cdi.fator(this.data, d);
    this.rendimentoCaixa += this.caixa - antes;
    this.data = d;
  }

  quantidade(t: string): number {
    return this.posicoes.get(t)?.quantidade ?? 0;
  }

  precoMedio(t: string): number {
    const p = this.posicoes.get(t);
    return p && p.quantidade > EPS ? p.custo / p.quantidade : 0;
  }

  /** Aplica a operação. Se for inválida devolve o motivo e não altera nada. */
  aplicar(op: OperacaoVirtual): string | null {
    this.avancar(op.data);
    const t = op.ticker ?? '';
    switch (op.tipo) {
      case 'APORTE':
        if (!(op.valor > 0)) return `${op.data}: aporte precisa de valor positivo.`;
        this.caixa += op.valor;
        this.aportes += op.valor;
        return null;
      case 'PROVENTO':
        if (!(op.valor > 0)) return `${op.data}: provento precisa de valor positivo.`;
        this.caixa += op.valor;
        this.proventos += op.valor;
        return null;
      case 'RETIRADA':
        if (!(op.valor > 0)) return `${op.data}: retirada precisa de valor positivo.`;
        if (op.valor > this.caixa + TOLERANCIA_CAIXA) {
          return `${op.data}: retirada de ${brl(op.valor)} maior que o caixa disponível (${brl(this.caixa)}).`;
        }
        this.caixa = Math.max(0, this.caixa - op.valor);
        this.retiradas += op.valor;
        return null;
      case 'COMPRA': {
        if (!t || !(op.quantidade > 0) || !(op.valor > 0)) return `${op.data}: compra precisa de ativo, quantidade e preço.`;
        const custo = op.valor + op.taxas;
        if (custo > this.caixa + TOLERANCIA_CAIXA) {
          return `${op.data} ${t}: compra de ${brl(custo)} maior que o caixa disponível (${brl(this.caixa)}).`;
        }
        const p = this.posicoes.get(t) ?? { quantidade: 0, custo: 0 };
        p.quantidade = roundQ(p.quantidade + op.quantidade);
        p.custo += op.custo ?? custo; // caixa sai pelo valor pago; a posição carrega o custo contábil
        this.posicoes.set(t, p);
        this.caixa = Math.max(0, this.caixa - custo);
        this.taxas += op.taxas;
        return null;
      }
      case 'VENDA': {
        if (!t || !(op.quantidade > 0) || !(op.valor > 0)) return `${op.data}: venda precisa de ativo, quantidade e preço.`;
        const p = this.posicoes.get(t);
        const qtd = p?.quantidade ?? 0;
        if (op.quantidade > qtd + EPS) return `${op.data} ${t}: venda de ${op.quantidade} com apenas ${qtd} em carteira.`;
        const baixa = (p!.custo / p!.quantidade) * op.quantidade;
        p!.quantidade = roundQ(p!.quantidade - op.quantidade);
        p!.custo = Math.max(0, p!.custo - baixa);
        if (p!.quantidade <= EPS) this.posicoes.delete(t);
        this.caixa += op.valor - op.taxas;
        this.taxas += op.taxas;
        this.lucroRealizado += op.valor - op.taxas - baixa;
        return null;
      }
    }
  }

  /** Valor das posições; sem cotação, vale o preço médio. */
  valorPosicoes(preco: (t: string) => number | null): number {
    let v = 0;
    for (const [t, p] of this.posicoes) v += p.quantidade * (preco(t) ?? p.custo / p.quantidade);
    return v;
  }

  patrimonio(preco: (t: string) => number | null): number {
    return this.caixa + this.valorPosicoes(preco);
  }
}

/** Reproduz o livro inteiro; o primeiro erro interrompe (usado para validar uma nova operação). */
export function reproduzir(ops: OperacaoVirtual[], cdi: IndiceCdi, ate?: string): { livro: Livro; erro: string | null } {
  const livro = new Livro(cdi);
  for (const op of ordenarOps(ops)) {
    const erro = livro.aplicar(op);
    if (erro) return { livro, erro };
  }
  if (ate) livro.avancar(ate);
  return { livro, erro: null };
}

/**
 * Quanto dá para gastar numa compra em `data`, em reais. `caixa` é o saldo do dia; `disponivel` é
 * o que pode sair dele sem deixar sem dinheiro as operações já registradas depois (compras e retiradas futuras).
 */
export function caixaParaCompra(ops: OperacaoVirtual[], cdi: IndiceCdi, data: string): { caixa: number; disponivel: number } {
  const { livro } = reproduzir(ops.filter((o) => o.data <= data && !(o.data === data && o.tipo === 'RETIRADA')), cdi, data);
  const teto = Math.max(0, Math.floor(livro.caixa * 100 + EPS));
  const cabe = (centavos: number) => {
    const valor = centavos / 100;
    const teste: OperacaoVirtual = { data, tipo: 'COMPRA', ticker: '?', quantidade: 1, preco: valor, valor, taxas: 0, origem: 'MANUAL' };
    return !reproduzir([...ops, teste], cdi).erro;
  };
  let lo = 0;
  let hi = teto;
  if (teto > 0 && cabe(teto)) lo = teto;
  while (lo < hi - 1) {
    const m = Math.floor((lo + hi) / 2);
    if (cabe(m)) lo = m;
    else hi = m;
  }
  return { caixa: teto / 100, disponivel: lo / 100 };
}

/* ---------- Série diária e cotas ---------- */

export interface PontoSerie {
  data: string;
  valor: number;
  /** Fluxo externo do dia (+ entrada, − saída). */
  fluxo: number;
  /** Custo (preço médio × quantidade) das posições abertas; só na carteira real. */
  custo?: number;
}

export interface PontoCota extends PontoSerie {
  cota: number;
}

export function serieVirtual(ops: OperacaoVirtual[], cdi: IndiceCdi, precos: TabelaPrecos, fim: string): PontoSerie[] {
  const ord = ordenarOps(ops);
  if (!ord.length) return [];
  const livro = new Livro(cdi);
  const out: PontoSerie[] = [];
  let i = 0;
  for (const d of diasUteis(ord[0].data, fim)) {
    let fluxo = 0;
    while (i < ord.length && ord[i].data <= d) {
      const op = ord[i++];
      if (livro.aplicar(op)) continue; // operações gravadas já foram validadas
      if (op.tipo === 'APORTE') fluxo += op.valor;
      if (op.tipo === 'PROVENTO') fluxo += op.valor; // provento entra no caixa mas não conta como rentabilidade
      if (op.tipo === 'RETIRADA') fluxo -= op.valor;
    }
    livro.avancar(d);
    out.push({ data: d, valor: livro.patrimonio((t) => precos.em(t, d)), fluxo });
  }
  return out;
}

/* ---------- Evolução por ativo ---------- */

export interface EvolucaoAtivos {
  datas: string[];
  /** Por ativo: valor na carteira (quantidade × fechamento) e resultado acumulado (valor + vendas − compras − custos). */
  ativos: { ticker: string; valor: number[]; resultado: number[]; preco: (number | null)[] }[];
  caixa: number[];
  /** Rendimento acumulado do caixa (CDI). */
  rendimentoCaixa: number[];
}

/**
 * Série dia a dia de cada ativo (amostrada em até `maxPontos` dias, sempre com o último e com o dia-base de cada
 * período da tela: assim "no mês", "3M"… saem exatos mesmo numa série longa).
 */
export function evolucaoAtivos(ops: OperacaoVirtual[], cdi: IndiceCdi, precos: TabelaPrecos, fim: string, maxPontos = 180): EvolucaoAtivos {
  const ord = ordenarOps(ops);
  const vazio: EvolucaoAtivos = { datas: [], ativos: [], caixa: [], rendimentoCaixa: [] };
  if (!ord.length) return vazio;
  const dias = diasUteis(ord[0].data, fim);
  const passo = Math.max(1, Math.ceil(dias.length / maxPontos));
  const manter = diasBase(dias, fim);
  const livro = new Livro(cdi);
  const fluxo = new Map<string, number>(); // vendas − compras − custos acumulados
  const tickers = [...new Set(ord.filter((o) => o.ticker && (o.tipo === 'COMPRA' || o.tipo === 'VENDA')).map((o) => o.ticker!))];
  const out: EvolucaoAtivos = { datas: [], ativos: tickers.map((t) => ({ ticker: t, valor: [], resultado: [], preco: [] })), caixa: [], rendimentoCaixa: [] };
  let i = 0;
  dias.forEach((d, k) => {
    while (i < ord.length && ord[i].data <= d) {
      const o = ord[i++];
      if (livro.aplicar(o) || !o.ticker) continue;
      if (o.tipo === 'COMPRA') fluxo.set(o.ticker, (fluxo.get(o.ticker) ?? 0) - o.valor - o.taxas);
      if (o.tipo === 'VENDA') fluxo.set(o.ticker, (fluxo.get(o.ticker) ?? 0) + o.valor - o.taxas);
    }
    livro.avancar(d);
    if (k % passo !== 0 && k !== dias.length - 1 && !manter.has(d)) return;
    out.datas.push(d);
    for (const a of out.ativos) {
      const q = livro.quantidade(a.ticker);
      const p = precos.em(a.ticker, d) ?? livro.precoMedio(a.ticker);
      const valor = q > EPS ? q * p : 0;
      a.valor.push(Math.round(valor * 100) / 100);
      a.resultado.push(Math.round((valor + (fluxo.get(a.ticker) ?? 0)) * 100) / 100);
      a.preco.push(precos.em(a.ticker, d));
    }
    out.caixa.push(Math.round(livro.caixa * 100) / 100);
    out.rendimentoCaixa.push(Math.round(livro.rendimentoCaixa * 100) / 100);
  });
  return out;
}

/* ---------- Decomposição do resultado (prova dos números) ---------- */

export interface ResultadoAtivo {
  ticker: string;
  compras: number;
  vendas: number;
  taxas: number;
  quantidadeFinal: number;
  valorFinal: number;
  /** valor final + vendas − compras − taxas: quanto o ativo rendeu na simulação (realizado + em aberto). */
  resultado: number;
}

export interface Decomposicao {
  capital: number;
  porAtivo: ResultadoAtivo[];
  rendimentoCaixa: number;
  caixaFinal: number;
  /** capital + Σ resultados dos ativos + rendimento do caixa (recalculado operação por operação). */
  patrimonioRecalculado: number;
}

/**
 * Refaz a conta de outro jeito, sem a série diária: para cada ativo soma compras, vendas, taxas e o valor final; o caixa
 * rende o CDI entre as operações. capital + Σ resultados + rendimento do caixa tem de bater com o patrimônio final.
 */
export function decomporResultado(ops: OperacaoVirtual[], cdi: IndiceCdi, precos: TabelaPrecos, fim: string): Decomposicao {
  const livro = new Livro(cdi);
  const por = new Map<string, ResultadoAtivo>();
  const linha = (t: string) => {
    let r = por.get(t);
    if (!r) por.set(t, (r = { ticker: t, compras: 0, vendas: 0, taxas: 0, quantidadeFinal: 0, valorFinal: 0, resultado: 0 }));
    return r;
  };
  for (const o of ordenarOps(ops)) {
    if (livro.aplicar(o)) continue;
    if (o.tipo === 'COMPRA' && o.ticker) Object.assign(linha(o.ticker), { compras: linha(o.ticker).compras + o.valor, taxas: linha(o.ticker).taxas + o.taxas });
    if (o.tipo === 'VENDA' && o.ticker) Object.assign(linha(o.ticker), { vendas: linha(o.ticker).vendas + o.valor, taxas: linha(o.ticker).taxas + o.taxas });
  }
  livro.avancar(fim);
  for (const r of por.values()) {
    const q = livro.quantidade(r.ticker);
    r.quantidadeFinal = q;
    r.valorFinal = q > EPS ? q * (precos.em(r.ticker, fim) ?? livro.precoMedio(r.ticker)) : 0;
    r.resultado = r.valorFinal + r.vendas - r.compras - r.taxas;
  }
  const capital = livro.aportes - livro.retiradas + livro.proventos;
  const porAtivo = [...por.values()];
  return {
    capital,
    porAtivo,
    rendimentoCaixa: livro.rendimentoCaixa,
    caixaFinal: livro.caixa,
    patrimonioRecalculado: capital + porAtivo.reduce((s, r) => s + r.resultado, 0) + livro.rendimentoCaixa,
  };
}

/* ---------- Conferência dos dados de uma simulação ---------- */

export interface ContribuicaoDia {
  ticker: string;
  /** Fechamento anterior e do dia usados no cálculo. */
  de: number;
  para: number;
  variacaoAtivo: number;
  /** Quanto o ativo moveu a carteira no dia (fração do patrimônio: 0,031 = 3,1 p.p.). */
  contribuicao: number;
}

export interface AuditoriaSimulacao {
  /** Dias de maior variação da carteira e os ativos que a causaram (para conferir com um gráfico de cotações). */
  maioresDias: { data: string; anterior: string; variacao: number; contribuicoes: ContribuicaoDia[] }[];
  /** Variações de um dia acima do limite num único ativo: desdobramento/grupamento ou erro de cotação. */
  saltos: { ticker: string; data: string; anterior: string; de: number; para: number; variacao: number }[];
  /** 3+ dias úteis seguidos sem cotação: o valor fica parado e "pula" quando a cotação volta. */
  lacunas: { ticker: string; de: string; ate: string; dias: number }[];
}

/**
 * Refaz a simulação dia a dia para explicar os movimentos: em cada dia, quanto cada ativo contribuiu
 * (quantidade do dia anterior × variação do preço ÷ patrimônio anterior). Aponta saltos e lacunas nas cotações.
 */
export function auditarSimulacao(
  ops: OperacaoVirtual[], cdi: IndiceCdi, precos: TabelaPrecos, fim: string,
  opcoes: { tickers?: string[]; limiteSalto?: number; dias?: number } = {},
): AuditoriaSimulacao {
  const ord = ordenarOps(ops);
  const vazio: AuditoriaSimulacao = { maioresDias: [], saltos: [], lacunas: [] };
  if (!ord.length) return vazio;
  const inicio = ord[0].data;
  const livro = new Livro(cdi);
  const dias: AuditoriaSimulacao['maioresDias'] = [];
  const usados = new Set(opcoes.tickers ?? []);
  let i = 0;
  let anterior: { data: string; valor: number; qtd: Map<string, number> } | null = null;
  for (const d of diasUteis(inicio, fim)) {
    let fluxo = 0;
    while (i < ord.length && ord[i].data <= d) {
      const op = ord[i++];
      if (op.ticker) usados.add(op.ticker);
      if (livro.aplicar(op)) continue;
      if (op.tipo === 'APORTE' || op.tipo === 'PROVENTO') fluxo += op.valor;
      if (op.tipo === 'RETIRADA') fluxo -= op.valor;
    }
    livro.avancar(d);
    const valor = livro.patrimonio((t) => precos.em(t, d));
    if (anterior && anterior.valor > EPS) {
      const variacao = (valor - fluxo) / anterior.valor - 1;
      const contribuicoes: ContribuicaoDia[] = [];
      for (const [t, q] of anterior.qtd) {
        const de = precos.em(t, anterior.data);
        const para = precos.em(t, d);
        if (!de || !para || de === para) continue;
        contribuicoes.push({ ticker: t, de, para, variacaoAtivo: para / de - 1, contribuicao: (q * (para - de)) / anterior.valor });
      }
      contribuicoes.sort((a, b) => Math.abs(b.contribuicao) - Math.abs(a.contribuicao));
      dias.push({ data: d, anterior: anterior.data, variacao, contribuicoes: contribuicoes.slice(0, 4) });
    }
    anterior = { data: d, valor, qtd: new Map([...livro.posicoes].map(([t, p]) => [t, p.quantidade])) };
  }
  const maioresDias = dias
    .sort((a, b) => Math.abs(b.variacao) - Math.abs(a.variacao))
    .slice(0, opcoes.dias ?? 6);

  const limite = opcoes.limiteSalto ?? 0.12;
  const saltos: AuditoriaSimulacao['saltos'] = [];
  const lacunas: AuditoriaSimulacao['lacunas'] = [];
  const ultimoPregao = diaUtilAnterior(fim);
  for (const t of [...usados].sort()) {
    const pts = precos.pontos(t, diaUtilAnterior(inicio), fim);
    for (let k = 1; k < pts.length; k++) {
      const v = pts[k].preco / pts[k - 1].preco - 1;
      if (Math.abs(v) >= limite) saltos.push({ ticker: t, data: pts[k].data, anterior: pts[k - 1].data, de: pts[k - 1].preco, para: pts[k].preco, variacao: v });
    }
    const p0 = precos.primeiraData(t);
    if (!p0) continue;
    let corrida: string[] = [];
    const fechar = () => {
      if (corrida.length >= 3) lacunas.push({ ticker: t, de: corrida[0], ate: corrida[corrida.length - 1], dias: corrida.length });
      corrida = [];
    };
    for (const d of diasUteis(p0 > inicio ? p0 : inicio, ultimoPregao)) {
      if (precos.exato(t, d) === null) corrida.push(d);
      else fechar();
    }
    fechar();
  }
  return { maioresDias, saltos, lacunas };
}

/**
 * Cotas (TWR): o fluxo do dia entra pelo valor aplicado, então só a variação de preço/rendimento move a cota.
 * cota_d = cota_{d−1} × (valor_d − fluxo_d) / valor_{d−1}. Dias antes de haver patrimônio são descartados.
 */
export function calcularCotas(serie: PontoSerie[]): PontoCota[] {
  const ini = serie.findIndex((p) => p.valor > EPS || Math.abs(p.fluxo) > EPS);
  if (ini < 0) return [];
  const out: PontoCota[] = [];
  let cota = 100;
  let anterior: number | null = null;
  for (const p of serie.slice(ini)) {
    if (anterior !== null && anterior > EPS) {
      const r = (p.valor - p.fluxo) / anterior;
      if (Number.isFinite(r) && r > 0) cota *= r;
    }
    anterior = p.valor;
    out.push({ ...p, cota });
  }
  return out;
}

/**
 * Conta também o resultado do primeiro dia: se o capital que entrou já terminou o dia valendo outra coisa (cenário
 * clonado com os preços do fechamento anterior, custos da primeira compra), a série passa a partir do capital, no dia
 * útil anterior. Sem isso a cota começava no valor do fim do dia e essa variação sumia da rentabilidade para sempre.
 */
export function comPontoDePartida(cotas: PontoCota[]): PontoCota[] {
  const p0 = cotas[0];
  if (!p0 || p0.fluxo <= EPS || p0.valor <= EPS || Math.abs(p0.valor - p0.fluxo) < 0.01) return cotas;
  const fator = p0.valor / p0.fluxo;
  return [
    { data: diaUtilAnterior(p0.data), valor: p0.fluxo, fluxo: 0, cota: p0.cota },
    ...cotas.map((p, i) => ({ ...p, fluxo: i ? p.fluxo : 0, cota: p.cota * fator })),
  ];
}

/** Recorta a partir de `de` e reescala a cota para 100 nesse ponto. */
export function rebasear(pontos: PontoCota[], de: string | null): PontoCota[] {
  const r = de ? pontos.filter((p) => p.data >= de) : pontos;
  if (!r.length) return [];
  const base = r[0].cota;
  return r.map((p) => ({ ...p, cota: (p.cota / base) * 100 }));
}

export interface Metricas {
  inicio: string;
  fim: string;
  diasUteis: number;
  patrimonioInicial: number;
  patrimonioFinal: number;
  fluxoLiquido: number;
  /** Ganho em R$ no período: patrimônio final − inicial − fluxos. */
  resultado: number;
  rentabilidade: number;
  rentabilidadeAnualizada: number | null;
  volatilidadeAnual: number;
  drawdownMaximo: number;
  cdiPeriodo: number;
  percentualCdi: number | null;
  /** (retorno anual − CDI anual) ÷ volatilidade anual. Maior = melhor retorno pelo risco. */
  retornoRisco: number | null;
}

const ANO_UTIL = 252;

export function calcularMetricas(pontos: PontoCota[], cdi100: IndiceCdi): Metricas | null {
  if (!pontos.length) return null;
  const p0 = pontos[0];
  const pf = pontos[pontos.length - 1];
  const n = pontos.length - 1;
  const rent = pf.cota / p0.cota - 1;
  const fluxo = pontos.slice(1).reduce((s, p) => s + p.fluxo, 0);

  let pico = p0.cota;
  let dd = 0;
  const rets: number[] = [];
  for (let i = 1; i < pontos.length; i++) {
    const c = pontos[i].cota;
    rets.push(c / pontos[i - 1].cota - 1);
    pico = Math.max(pico, c);
    dd = Math.min(dd, c / pico - 1);
  }
  const media = rets.length ? rets.reduce((s, r) => s + r, 0) / rets.length : 0;
  const varianca = rets.length > 1 ? rets.reduce((s, r) => s + (r - media) ** 2, 0) / (rets.length - 1) : 0;
  const vol = Math.sqrt(varianca) * Math.sqrt(ANO_UTIL);

  const cdi = cdi100.fator(p0.data, pf.data) - 1;
  const anual = (x: number) => (n >= 21 ? Math.pow(1 + x, ANO_UTIL / n) - 1 : null);
  const rentAnual = anual(rent);
  const cdiAnual = anual(cdi);
  return {
    inicio: p0.data,
    fim: pf.data,
    diasUteis: n,
    patrimonioInicial: round2(p0.valor),
    patrimonioFinal: round2(pf.valor),
    fluxoLiquido: round2(fluxo),
    resultado: round2(pf.valor - p0.valor - fluxo),
    rentabilidade: rent,
    rentabilidadeAnualizada: rentAnual,
    volatilidadeAnual: vol,
    drawdownMaximo: dd,
    cdiPeriodo: cdi,
    percentualCdi: cdi > 1e-9 ? rent / cdi : null,
    retornoRisco: vol > 1e-9 && rentAnual !== null && cdiAnual !== null ? (rentAnual - cdiAnual) / vol : null,
  };
}

/** Série do CDI em base 100 nos mesmos dias, para usar como referência no gráfico. */
export function serieCdi(cdi100: IndiceCdi, dias: string[]): { data: string; cota: number }[] {
  if (!dias.length) return [];
  return dias.map((d) => ({ data: d, cota: 100 * cdi100.fator(dias[0], d) }));
}

/** Reduz uma série longa para no máximo `max` pontos (mantém o primeiro, o último e os que `manter` pedir). */
export function amostrar<T>(pontos: T[], max = 600, manter?: (p: T) => boolean): T[] {
  if (pontos.length <= max) return pontos;
  const passo = (pontos.length - 1) / (max - 1);
  const indices = new Set<number>();
  for (let i = 0; i < max; i++) indices.add(Math.round(i * passo));
  if (manter) pontos.forEach((p, i) => manter(p) && indices.add(i));
  return [...indices].sort((a, b) => a - b).map((i) => pontos[i]);
}

/** Dia de onde parte cada período da tela (mês, 3M, 6M, 12M, ano): o último de `dias` até a data-base. */
export function diasBase(dias: string[], hoje: string): Set<string> {
  const out = new Set<string>();
  for (const { base } of janelasRentabilidade(hoje)) {
    const d = base && dias.filter((x) => x <= base).at(-1);
    if (d) out.add(d);
  }
  return out;
}

/* ---------- Séries de referência (ativos e índices) ---------- */

/** Preço de fechamento de um ativo como série (sem fluxos): a cota é o próprio preço reescalado. */
export function seriePreco(precos: TabelaPrecos, ticker: string, fim: string): PontoSerie[] {
  const ini = precos.primeiraData(ticker);
  if (!ini) return [];
  return diasUteis(ini, fim).map((d) => ({ data: d, valor: precos.em(ticker, d) ?? 0, fluxo: 0 }));
}

/** CDI acumulado a um percentual, a partir da primeira observação, como série de valor (base 100). */
export function serieIndiceCdi(obs: ObsCdi[], percentual: number, fim: string): PontoSerie[] {
  if (!obs.length) return [];
  const ord = [...obs].sort((a, b) => a.data.localeCompare(b.data));
  const idx = criarIndiceCdi(ord, percentual);
  const ini = ord[0].data;
  return diasUteis(ini, fim).map((d) => ({ data: d, valor: 100 * idx.fator(ini, d), fluxo: 0 }));
}

/** Apelidos de índices aceitos no comparador → código usado na brapi. */
export const INDICES: Record<string, { codigo: string; nome: string }> = {
  IBOV: { codigo: '^BVSP', nome: 'Ibovespa' },
  IBOVESPA: { codigo: '^BVSP', nome: 'Ibovespa' },
  '^BVSP': { codigo: '^BVSP', nome: 'Ibovespa' },
};

/* ---------- Rentabilidade por período e mês a mês ---------- */

export interface JanelaRentabilidade {
  id: 'mes' | 'mes_anterior' | '3m' | '6m' | '12m' | 'ano' | 'inicio';
  rotulo: string;
  /** Data-base (fechamento anterior ao período); null = desde o primeiro dia da série. */
  base: string | null;
  /** Último dia do período; null = até hoje. */
  fim: string | null;
}

const fimDoMes = (ano: number, mes1a12: number) => new Date(Date.UTC(ano, mes1a12, 0)).toISOString().slice(0, 10);
const menosMeses = (data: string, n: number) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
};

export function janelasRentabilidade(hoje: string): JanelaRentabilidade[] {
  const ano = Number(hoje.slice(0, 4));
  const mes = Number(hoje.slice(5, 7));
  return [
    { id: 'mes', rotulo: 'Mês atual', base: fimDoMes(ano, mes - 1), fim: null },
    { id: 'mes_anterior', rotulo: 'Mês anterior', base: fimDoMes(ano, mes - 2), fim: fimDoMes(ano, mes - 1) },
    { id: '3m', rotulo: '3 meses', base: menosMeses(hoje, 3), fim: null },
    { id: '6m', rotulo: '6 meses', base: menosMeses(hoje, 6), fim: null },
    { id: '12m', rotulo: '12 meses', base: menosMeses(hoje, 12), fim: null },
    { id: 'ano', rotulo: 'No ano', base: `${ano - 1}-12-31`, fim: null },
    { id: 'inicio', rotulo: 'Desde o início', base: null, fim: null },
  ];
}

/** Último ponto com data ≤ d. */
function pontoEm<T extends { data: string }>(pontos: T[], d: string): T | null {
  let r: T | null = null;
  for (const p of pontos) {
    if (p.data <= d) r = p;
    else break;
  }
  return r;
}

export interface ResultadoJanela {
  id: JanelaRentabilidade['id'];
  rotulo: string;
  rentabilidade: number | null;
  cdi: number | null;
  /** true quando a série começou depois da data-base: o valor é desde o início da série. */
  parcial: boolean;
}

/** Rentabilidade (pela cota) e CDI em cada janela, a partir do fechamento da data-base até o último ponto. */
export function rentabilidadePorJanela(cotas: PontoCota[], cdi100: IndiceCdi, hoje: string): ResultadoJanela[] {
  return janelasRentabilidade(hoje).map((j) => {
    const vazio = { id: j.id, rotulo: j.rotulo, rentabilidade: null, cdi: null, parcial: false };
    if (!cotas.length) return vazio;
    const fim = j.fim ? pontoEm(cotas, j.fim) : cotas[cotas.length - 1];
    if (!fim || (j.fim && fim.data <= (j.base ?? ''))) return vazio; // série ainda não existia no período
    const naBase = j.base ? pontoEm(cotas, j.base) : null;
    const ini = naBase ?? cotas[0];
    return {
      id: j.id,
      rotulo: j.rotulo,
      rentabilidade: fim.cota / ini.cota - 1,
      cdi: cdi100.fator(naBase ? j.base! : ini.data, fim.data) - 1,
      parcial: j.base !== null && !naBase,
    };
  });
}

/** Curvas e risco da mesma janela usada na rentabilidade, sem recalcular cotações. */
export function detalhesRentabilidadePorJanela(cotas: PontoCota[], cdi100: IndiceCdi, hoje: string) {
  return janelasRentabilidade(hoje).map((j) => {
    const naBase = j.base ? pontoEm(cotas, j.base) : null;
    const inicial = naBase ?? cotas[0];
    const final = j.fim ? pontoEm(cotas, j.fim) : cotas.at(-1);
    if (!inicial || !final || final.data < inicial.data || (j.fim && final.data <= (j.base ?? ''))) {
      return { id: j.id, pontos: [], metricas: null };
    }
    const recorte = cotas.filter((p) => p.data >= inicial.data && p.data <= final.data);
    const baseCdi = naBase ? j.base! : inicial.data;
    const pontos = amostrar(recorte, 400).map((p, i) => ({
      data: p.data, carteira: p.cota / inicial.cota - 1,
      cdi: i === 0 ? 0 : cdi100.fator(baseCdi, p.data) - 1,
    }));
    return { id: j.id, pontos, metricas: recorte.length > 1 ? calcularMetricas(recorte, cdi100) : null };
  });
}

/** Resultado por cota e fluxos do mês, incluindo valorização ainda não realizada. */
export function resultadoFinanceiroMensal(cotas: PontoCota[], cdi100: IndiceCdi) {
  if (!cotas.length) return [];
  const meses = [...new Set(cotas.map((p) => p.data.slice(0, 7)))];
  return meses.map((mes) => {
    const [ano, numero] = mes.split('-').map(Number);
    const base = pontoEm(cotas, fimDoMes(ano, numero - 1));
    const fim = pontoEm(cotas, fimDoMes(ano, numero))!;
    const inicial = base ?? cotas[0];
    const recorte = cotas.filter((p) => p.data >= inicial.data && p.data <= fim.data);
    const m = calcularMetricas(recorte, cdi100);
    return { mes, resultado: m?.resultado ?? null, parcial: !base };
  });
}

export interface AnoMensal {
  ano: number;
  /** Rentabilidade de cada mês (índice 0 = janeiro); null = sem dados no mês. */
  meses: (number | null)[];
  cdiMeses: (number | null)[];
  noAno: number | null;
  cdiNoAno: number | null;
  /** Acumulado desde o início da série até o fim do ano. */
  acumulado: number | null;
}

/** Tabela mês a mês: cada mês vai do último fechamento do mês anterior (ou do 1º dia da série) ao último do mês. */
export function rentabilidadeMensal(cotas: PontoCota[], cdi100: IndiceCdi): AnoMensal[] {
  if (!cotas.length) return [];
  const primeiro = cotas[0];
  const ultimo = cotas[cotas.length - 1];
  const anos: AnoMensal[] = [];
  for (let ano = Number(primeiro.data.slice(0, 4)); ano <= Number(ultimo.data.slice(0, 4)); ano++) {
    const linha: AnoMensal = { ano, meses: [], cdiMeses: [], noAno: null, cdiNoAno: null, acumulado: null };
    for (let m = 1; m <= 12; m++) {
      const fim = fimDoMes(ano, m);
      const inicioMes = `${ano}-${String(m).padStart(2, '0')}-01`;
      if (fim < primeiro.data || inicioMes > ultimo.data) {
        linha.meses.push(null);
        linha.cdiMeses.push(null);
        continue;
      }
      const base = pontoEm(cotas, fimDoMes(ano, m - 1)) ?? primeiro;
      const f = pontoEm(cotas, fim)!;
      linha.meses.push(f.cota / base.cota - 1);
      linha.cdiMeses.push(cdi100.fator(base === primeiro && primeiro.data > fimDoMes(ano, m - 1) ? primeiro.data : fimDoMes(ano, m - 1), f.data) - 1);
    }
    const baseAno = pontoEm(cotas, `${ano - 1}-12-31`) ?? primeiro;
    const fimAno = pontoEm(cotas, `${ano}-12-31`)!;
    linha.noAno = fimAno.cota / baseAno.cota - 1;
    linha.cdiNoAno = cdi100.fator(baseAno === primeiro ? primeiro.data : `${ano - 1}-12-31`, fimAno.data) - 1;
    linha.acumulado = fimAno.cota / primeiro.cota - 1;
    anos.push(linha);
  }
  return anos.reverse(); // ano mais recente primeiro
}

/** Variação da cotação de um ativo em cada janela (null se não houver cotação perto da data-base). */
export function variacaoAtivoPorJanela(precos: TabelaPrecos, ticker: string, hoje: string): (number | null)[] {
  return janelasRentabilidade(hoje).map((j) => {
    const dataFim = j.fim ?? hoje;
    const fim = precos.em(ticker, dataFim);
    const dFim = precos.dataEm(ticker, dataFim);
    if (!fim || !dFim || (j.fim && (Date.parse(j.fim) - Date.parse(dFim)) / 86_400_000 > 10)) return null;
    const base = j.base ?? precos.primeiraData(ticker);
    if (!base) return null;
    const dBase = precos.dataEm(ticker, base) ?? (j.base ? null : base);
    if (!dBase || (j.base && (Date.parse(j.base) - Date.parse(dBase)) / 86_400_000 > 10)) return null;
    const ini = precos.em(ticker, dBase);
    return ini ? fim / ini - 1 : null;
  });
}
