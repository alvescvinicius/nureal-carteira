/**
 * Estratégias parametrizáveis e o motor que as executa sobre uma carteira virtual.
 *
 * Um único laço serve para backtest e acompanhamento: ele percorre os dias úteis entre o último dia processado
 * e o último pregão fechado. Criar um cenário com data de início no passado = backtest; executar de novo amanhã =
 * acompanhamento. O que já foi processado nunca é recalculado (histórico imutável).
 *
 * Sem olhar o futuro: a estratégia decide com o fechamento do dia D e a ordem executa pelo fechamento do
 * próximo pregão do ativo (D+1 ou depois).
 */
import { z } from 'zod';
import { IndiceCdi, Livro, MOTIVO_AJUSTE_REAL, OperacaoVirtual, ordenarOps, TabelaPrecos, diasUteis } from './laboratorio';
import { round2, roundQ } from './util';
import { CarteiraFatiada, Fatia } from './fatias';

export interface Ordem {
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  /** Vazio no APORTE. */
  ticker: string;
  quantidade: number;
  /** Só no APORTE: quanto entra de dinheiro novo. */
  valor?: number;
  motivo: string;
}

/** Ordem de execução no pregão: o dinheiro novo entra primeiro, depois as vendas, por último as compras. */
const PRIORIDADE_ORDEM: Record<Ordem['tipo'], number> = { APORTE: 0, VENDA: 1, COMPRA: 2 };

export interface ContextoDecisao {
  data: string;
  caixa: number;
  patrimonio: number;
  quantidade(t: string): number;
  precoMedio(t: string): number;
  tickersEmCarteira(): string[];
  /** Último fechamento conhecido até hoje. */
  preco(t: string): number | null;
  /** Houve fechamento do ativo hoje (só decide com preço novo). */
  temPregao(t: string): boolean;
  /** Último fechamento até `data` (para olhar para trás; nunca para frente). */
  precoEm(t: string, data: string): number | null;
  /** Os últimos `n` fechamentos até hoje, do mais antigo ao mais novo. */
  fechamentos(t: string, n: number): number[];
  /** Rendimento do CDI (100%) entre `de` (exclusivo) e hoje: 0,031 = 3,1%. */
  rendimentoCdi(de: string): number;
  /** Rendimento do CDI (100%) entre `de` (exclusivo) e `ate` (inclusivo, no máximo hoje). */
  rendimentoCdiEntre(de: string, ate: string): number;
}

/**
 * Quando o dinheiro de uma venda em `data` volta a poder comprar: liquida em D+2 (dias úteis) e fica `dias` corridos
 * aplicado (ex.: 30, como num RDB, para não pagar IOF).
 */
export function liberacaoDaVenda(data: string, dias: number): string {
  let t = Date.parse(`${data}T12:00:00Z`);
  let falta = 2;
  while (falta > 0) {
    t += 86_400_000;
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) falta--;
  }
  return new Date(t + dias * 86_400_000).toISOString().slice(0, 10);
}

/** Dia útil (seg–sex) `n` pregões antes de `data`. Feriados contam como pregão: diferença de poucos dias na janela. */
export function pregoesAntes(data: string, n: number): string {
  let t = Date.parse(`${data}T12:00:00Z`);
  let falta = n;
  while (falta > 0) {
    t -= 86_400_000;
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) falta--;
  }
  return new Date(t).toISOString().slice(0, 10);
}

/** Quantos pregões (seg–sex) de `de` (exclusivo) até `ate` (inclusivo). */
export function pregoesEntre(de: string, ate: string): number {
  // Conta os dias úteis de `de` a `ate` sem montar a lista (as estratégias chamam isto a cada pregão)
  const t0 = Date.parse(de);
  const dias = Math.round((Date.parse(ate) - t0) / 86_400_000) + 1;
  if (!(dias > 0)) return 0;
  let uteis = Math.floor(dias / 7) * 5;
  const dow0 = new Date(t0).getUTCDay();
  for (let k = 0; k < dias % 7; k++) {
    const dow = (dow0 + k) % 7;
    if (dow !== 0 && dow !== 6) uteis++;
  }
  return Math.max(0, uteis - 1);
}

export type Memoria = Record<string, unknown>;

export interface Campo {
  chave: string;
  rotulo: string;
  tipo: 'numero' | 'ativos' | 'alocacao' | 'opcao' | 'data';
  ajuda?: string;
  sufixo?: string;
  opcoes?: { valor: string; rotulo: string }[];
  /** O que acontece ao aumentar / diminuir o valor. */
  efeito?: string;
  /** Valores típicos para "testar valores" (efeito do parâmetro no backtest). */
  sugestoes?: number[];
  /** Botões − / + : quanto cada toque muda e os limites (sem isso: passo pelo sufixo, mínimo 0). */
  passo?: number;
  minimo?: number;
  maximo?: number;
}

/** A estratégia em português, com os parâmetros dela: o que faz, um exemplo com números e cuidados. */
export interface Explicacao {
  regras: string[];
  exemplo: string[];
  atencao: string[];
}

export interface DefinicaoEstrategia<P = unknown> {
  tipo: string;
  nome: string;
  descricao: string;
  schema: z.ZodType<P>;
  padrao: P;
  campos: Campo[];
  tickers(p: P): string[];
  /** Pregões de cotação de que ela precisa ANTES do primeiro dia para já poder decidir. */
  aquecimento?(p: P): number;
  decidir(ctx: ContextoDecisao, p: P, mem: Memoria): Ordem[];
  explicar(p: P): Explicacao;
  /**
   * Ativos que a estratégia usa como "caixa estacionado" (ex.: ETF de Tesouro Selic). As outras estratégias da mesma
   * parte do cenário enxergam o valor deles como caixa, não os veem como posição, e o motor vende o necessário
   * quando uma delas vai comprar e falta caixa.
   */
  estacionamento?(p: P): string[];
}

/* ---------- Textos ---------- */

const n = (x: number, casas = 2) => x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });
const reais = (x: number) => `R$ ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const listaAtivos = (l: string[]) => (l.length ? (l.length === 1 ? l[0] : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`) : 'todos os ativos da carteira');
const descreverAlocacao = (l: { ticker: string; percentual: number }[]) => l.map((a) => `${n(a.percentual)}% em ${a.ticker}`).join(', ');
const plural = (v: number, um: string, varios: string) => `~${n(v, 1)} ${Math.round(v * 10) / 10 === 1 ? um : varios}`;
const pregoesEmTempo = (x: number) => (x >= 230 ? plural(x / 252, 'ano', 'anos') : x >= 19 ? plural(x / 21, 'mês', 'meses') : plural(x / 5, 'semana', 'semanas'));

/* ---------- Esquemas comuns ---------- */

const ticker = z.string().trim().min(1).transform((s) => s.toUpperCase());
const alocacao = z
  .array(z.object({ ticker, percentual: z.number().gt(0).max(100) }))
  .min(1)
  .refine((l) => l.reduce((s, a) => s + a.percentual, 0) <= 100.0001, 'A soma das alocações não pode passar de 100%. O que faltar fica em caixa.')
  .refine((l) => new Set(l.map((a) => a.ticker)).size === l.length, 'Ativo repetido na alocação.');
const ativos = z.array(ticker).min(1).refine((l) => new Set(l).size === l.length, 'Ativo repetido.');
/** Lista de ativos em que vazia quer dizer "todos os ativos que estiverem na carteira". */
const ativosOuTodos = z.array(ticker).refine((l) => new Set(l).size === l.length, 'Ativo repetido.');
const AJUDA_TODOS = 'Vazio = todos os ativos que estiverem na carteira.';

const qtdPorValor = (valor: number, preco: number) => (preco > 0 && valor > 0 ? Math.floor(valor / preco) : 0);

/** Ordens para levar a carteira à alocação-alvo (vendas primeiro). O resto fica em caixa. */
function ordensRebalancear(ctx: ContextoDecisao, alvo: { ticker: string; percentual: number }[], motivo: string): Ordem[] {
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

/* ---------- Buy and Hold ---------- */

type ParamsBH = { alocacao: { ticker: string; percentual: number }[] };

const buyAndHold: DefinicaoEstrategia<ParamsBH> = {
  tipo: 'BUY_AND_HOLD',
  nome: 'Buy and Hold',
  descricao: 'Monta a alocação uma vez e mantém as posições. O que não for alocado fica em caixa.',
  schema: z.object({ alocacao }),
  padrao: { alocacao: [{ ticker: 'BOVA11', percentual: 50 }, { ticker: 'WRLD11', percentual: 50 }] },
  campos: [{ chave: 'alocacao', rotulo: 'Alocação', tipo: 'alocacao', ajuda: 'Percentual do patrimônio em cada ativo.' }],
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    return {
      regras: [
        `No primeiro pregão em que todos tiverem cotação, compra para ficar com ${descreverAlocacao(p.alocacao)} do patrimônio.`,
        'Depois disso não faz mais nada: só mantém, deixando os pesos variarem com os preços.',
        ...(soma < 99.99 ? [`Os ${n(100 - soma)}% restantes ficam em caixa rendendo o % do CDI do cenário.`] : []),
      ],
      exemplo: [`Com R$ 100.000: ${p.alocacao.map((a) => `${reais(1000 * a.percentual)} em ${a.ticker}`).join(', ')}.`],
      atencao: ['Ativos que já estiverem na carteira e não estiverem na lista são mantidos como estão.'],
    };
  },
  decidir(ctx, p, mem) {
    if (mem.montada) return [];
    if (p.alocacao.some((a) => !ctx.preco(a.ticker))) return []; // espera todos terem cotação
    mem.montada = true;
    // Ativos fora da alocação (ex.: carteira clonada) são mantidos; só ajusta os da alocação.
    const naAlocacao = new Set(p.alocacao.map((a) => a.ticker));
    return ordensRebalancear(ctx, p.alocacao, 'Montagem inicial da carteira').filter((o) => naAlocacao.has(o.ticker));
  },
};

/* ---------- Rebalanceamento ---------- */

type ParamsReb = { alocacao: { ticker: string; percentual: number }[]; periodicidade: 'BANDA' | 'MENSAL' | 'TRIMESTRAL'; banda: number };

const rebalanceamento: DefinicaoEstrategia<ParamsReb> = {
  tipo: 'REBALANCEAMENTO',
  nome: 'Rebalanceamento',
  descricao:
    'Mantém a alocação-alvo. Por banda: rebalanceia quando algum ativo se afasta do alvo mais que a banda. ' +
    'Mensal/trimestral: rebalanceia no primeiro pregão do período. Ativos fora da alocação são vendidos.',
  schema: z.object({ alocacao, periodicidade: z.enum(['BANDA', 'MENSAL', 'TRIMESTRAL']), banda: z.number().gt(0).max(50) }),
  padrao: { alocacao: [{ ticker: 'BOVA11', percentual: 40 }, { ticker: 'WRLD11', percentual: 40 }], periodicidade: 'BANDA', banda: 5 },
  campos: [
    { chave: 'alocacao', rotulo: 'Alocação-alvo', tipo: 'alocacao', ajuda: 'O que faltar para 100% fica em caixa rendendo CDI.' },
    {
      chave: 'periodicidade', rotulo: 'Quando rebalancear', tipo: 'opcao',
      opcoes: [{ valor: 'BANDA', rotulo: 'Ao sair da banda' }, { valor: 'MENSAL', rotulo: 'Todo mês' }, { valor: 'TRIMESTRAL', rotulo: 'Todo trimestre' }],
    },
    {
      chave: 'banda', rotulo: 'Banda de tolerância', tipo: 'numero', sufixo: 'p.p.', ajuda: 'Só no modo "ao sair da banda".',
      efeito: 'Maior = menos operações, a carteira se afasta mais do alvo. Menor = mais operações (mais custos).', sugestoes: [2, 3, 5, 8, 10, 15],
    },
  ],
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const a0 = p.alocacao[0];
    const quando =
      p.periodicidade === 'BANDA'
        ? `A cada pregão confere o peso de cada ativo; se algum se afastar mais de ${n(p.banda)} p.p. do alvo, vende o que passou e compra o que ficou para trás, voltando todos ao alvo.`
        : `No primeiro pregão de cada ${p.periodicidade === 'MENSAL' ? 'mês' : 'trimestre'}, vende o que passou do alvo e compra o que ficou para trás.`;
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    return {
      regras: [
        `Alvo: ${descreverAlocacao(p.alocacao)}${soma < 99.99 ? ` e ${n(100 - soma)}% em caixa` : ''}.`,
        quando,
      ],
      exemplo: p.periodicidade === 'BANDA' && a0
        ? [`${a0.ticker} com alvo de ${n(a0.percentual)}%: nada acontece entre ${n(Math.max(0, a0.percentual - p.banda))}% e ${n(a0.percentual + p.banda)}%; fora disso, rebalanceia a carteira toda.`]
        : [`Se ${a0?.ticker ?? 'um ativo'} subir mais que os outros no ${p.periodicidade === 'MENSAL' ? 'mês' : 'trimestre'}, parte dele é vendida para comprar os demais.`],
      atencao: [
        'Ativos da carteira que não estão na alocação são vendidos no primeiro rebalanceamento.',
        ...(p.periodicidade === 'BANDA' && p.banda < 3 ? ['Banda pequena: muitas operações — confira os custos na aba Precisão.'] : []),
      ],
    };
  },
  decidir(ctx, p, mem) {
    if (!p.alocacao.some((a) => ctx.temPregao(a.ticker))) return [];
    if (p.alocacao.some((a) => !ctx.preco(a.ticker))) return [];
    const periodo = p.periodicidade === 'MENSAL' ? ctx.data.slice(0, 7) : `${ctx.data.slice(0, 4)}-T${Math.ceil(Number(ctx.data.slice(5, 7)) / 3)}`;
    let motivo: string | null = null;
    if (!mem.iniciada) motivo = 'Montagem inicial da carteira';
    else if (p.periodicidade !== 'BANDA' && mem.ultimoPeriodo !== periodo) motivo = `Rebalanceamento ${p.periodicidade === 'MENSAL' ? 'mensal' : 'trimestral'}`;
    else if (p.periodicidade === 'BANDA' && ctx.patrimonio > 0) {
      for (const a of p.alocacao) {
        const peso = (ctx.quantidade(a.ticker) * (ctx.preco(a.ticker) ?? 0)) / ctx.patrimonio * 100;
        if (Math.abs(peso - a.percentual) > p.banda) {
          motivo = `${a.ticker} em ${peso.toFixed(1)}% (alvo ${a.percentual}%, banda ${p.banda} p.p.)`;
          break;
        }
      }
    }
    if (!motivo) return [];
    mem.iniciada = true;
    mem.ultimoPeriodo = periodo;
    return ordensRebalancear(ctx, p.alocacao, motivo);
  },
};

/* ---------- Compra em quedas ---------- */

type ParamsQuedas = { ativos: string[]; queda: number; percentualDoCaixa: number; caixaMinimo: number; aportePorCompra: number };

const compraEmQuedas: DefinicaoEstrategia<ParamsQuedas> = {
  tipo: 'COMPRA_EM_QUEDAS',
  nome: 'Compra em quedas',
  descricao:
    'Acompanha o topo de cada ativo desde a última compra. Quando o preço cai a "queda" % abaixo do topo, compra com ' +
    'uma fatia do caixa e passa a medir a próxima queda a partir desse preço.',
  schema: z.object({
    ativos: ativosOuTodos, queda: z.number().gt(0).max(90), percentualDoCaixa: z.number().gt(0).max(100), caixaMinimo: z.number().min(0),
    aportePorCompra: z.number().min(0).default(0),
  }),
  padrao: { ativos: ['WRLD11'], queda: 3, percentualDoCaixa: 10, caixaMinimo: 0, aportePorCompra: 0 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'queda', rotulo: 'Queda a partir do topo', tipo: 'numero', sufixo: '%', efeito: 'Maior = compra menos vezes, só em quedas fundas. Menor = compra em qualquer recuo.', sugestoes: [2, 3, 5, 8, 10, 15] },
    { chave: 'percentualDoCaixa', rotulo: 'Fatia do caixa por compra', tipo: 'numero', sufixo: '%', efeito: 'Maior = gasta o caixa mais rápido (menos munição para quedas seguintes).', sugestoes: [5, 10, 20, 30, 50] },
    { chave: 'caixaMinimo', rotulo: 'Caixa mínimo preservado', tipo: 'numero', sufixo: 'R$' },
    {
      chave: 'aportePorCompra', rotulo: 'Aportar dinheiro novo a cada compra', tipo: 'numero', sufixo: 'R$',
      ajuda: '0 = compra com o caixa. Acima de 0: a cada queda aporta esse valor e compra com ele (não mexe no caixa).',
      efeito: 'Maior = compras maiores em cada queda (mais dinheiro novo).', sugestoes: [0, 500, 1000, 2000, 5000],
    },
  ],
  tickers: (p) => p.ativos,
  explicar(p) {
    const topo = 100;
    const c1 = topo * (1 - p.queda / 100);
    const usado5 = 1 - Math.pow(1 - p.percentualDoCaixa / 100, 5);
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: guarda o maior preço desde a última compra (o topo).`,
        p.aportePorCompra > 0
          ? `Quando o preço fica ${n(p.queda)}% abaixo do topo, aporta ${reais(p.aportePorCompra)} de dinheiro novo e compra com ele.`
          : `Quando o preço fica ${n(p.queda)}% abaixo do topo, compra com ${n(p.percentualDoCaixa)}% do caixa disponível${p.caixaMinimo > 0 ? `, preservando sempre ${reais(p.caixaMinimo)} em caixa` : ''}.`,
        'Depois de comprar, a próxima queda é medida a partir do preço dessa compra.',
      ],
      exemplo: [
        `Topo ${reais(topo)} → compra a ${reais(c1)} ou menos; a seguinte a ${reais(c1 * (1 - p.queda / 100))}.`,
        p.aportePorCompra > 0
          ? `Numa queda longa com 5 compras, aporta ${reais(5 * p.aportePorCompra)} no total.`
          : `Com R$ 10.000 em caixa: 1ª compra ${reais(100 * p.percentualDoCaixa)}; depois de 5 compras, ~${n(usado5 * 100, 0)}% do caixa foi usado.`,
      ],
      atencao: [
        p.aportePorCompra > 0
          ? 'Cada compra traz dinheiro novo: o patrimônio cresce com os aportes, que não contam como rentabilidade.'
          : 'Ela só compra: o caixa precisa existir (aporte, vendas ou outra estratégia — ex.: a estratégia "Aportes").',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(t)) continue;
      const preco = ctx.preco(t)!;
      const m = ((mem[t] as { topo?: number }) ??= {}) as { topo?: number };
      m.topo = Math.max(m.topo ?? preco, preco);
      if (preco <= m.topo * (1 - p.queda / 100)) {
        const motivo = `Queda de ${((1 - preco / m.topo) * 100).toFixed(1)}% desde ${m.topo.toFixed(2)}`;
        if (p.aportePorCompra > 0) {
          const q = qtdPorValor(p.aportePorCompra, preco);
          if (q > 0) {
            ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.aportePorCompra, motivo: `${motivo}: aporte para comprar ${t}` });
            ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo });
            m.topo = preco;
          }
          continue;
        }
        const valor = Math.min((caixa * p.percentualDoCaixa) / 100, caixa - p.caixaMinimo);
        const q = qtdPorValor(valor, preco);
        if (q > 0) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo });
          caixa -= q * preco;
          m.topo = preco;
        }
      }
    }
    return ordens;
  },
};

/* ---------- Venda escalonada ---------- */

type ParamsEscalonada = {
  ativos: string[];
  gatilhoInicial: number;
  incremento: number;
  percentualVenda: number;
  reinicio: number;
  recompraQueda: number;
  montarPosicao: number;
};

interface MemEscalonada {
  montada?: boolean;
  nivel: number;
  ultimaVenda: number | null;
  caixaVendas: number;
}

const vendaEscalonada: DefinicaoEstrategia<ParamsEscalonada> = {
  tipo: 'VENDA_ESCALONADA',
  nome: 'Venda escalonada',
  descricao:
    'Vende uma fração da posição a cada degrau de alta sobre o preço médio (ex.: +4%, +6%, +8%…). Um degrau por pregão. ' +
    'Os degraus voltam ao início quando a alta cai abaixo do nível de reinício. Opcional: recompra com o dinheiro das ' +
    'vendas quando o preço recua a partir da última venda.',
  schema: z.object({
    ativos: ativosOuTodos,
    gatilhoInicial: z.number().gt(0).max(500),
    incremento: z.number().gt(0).max(500),
    percentualVenda: z.number().gt(0).max(100),
    reinicio: z.number().min(-100).max(500),
    recompraQueda: z.number().min(0).max(90),
    montarPosicao: z.number().min(0).max(100).default(0),
  }),
  padrao: { ativos: ['WRLD11'], gatilhoInicial: 4, incremento: 2, percentualVenda: 25, reinicio: 0, recompraQueda: 0, montarPosicao: 0 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'gatilhoInicial', rotulo: 'Primeiro degrau', tipo: 'numero', sufixo: '% sobre o preço médio', efeito: 'Maior = espera uma alta maior antes de começar a vender.', sugestoes: [2, 4, 6, 10, 15, 20] },
    { chave: 'incremento', rotulo: 'Distância entre degraus', tipo: 'numero', sufixo: 'p.p.', efeito: 'Maior = degraus mais espaçados, vende menos vezes na mesma alta.', sugestoes: [1, 2, 3, 5, 10] },
    { chave: 'percentualVenda', rotulo: 'Venda por degrau', tipo: 'numero', sufixo: '% da posição', efeito: 'Maior = realiza mais rápido e fica com menos do ativo na alta.', sugestoes: [10, 20, 25, 33, 50, 100] },
    { chave: 'reinicio', rotulo: 'Reiniciar degraus abaixo de', tipo: 'numero', sufixo: '% sobre o preço médio', minimo: -100 },
    { chave: 'recompraQueda', rotulo: 'Recomprar após queda de', tipo: 'numero', sufixo: '% (0 = não recompra)', efeito: 'Maior = só recompra em recuos fundos; 0 = o dinheiro das vendas fica em caixa.', sugestoes: [0, 3, 5, 8, 10, 15] },
    {
      chave: 'montarPosicao', rotulo: 'Montar posição inicial', tipo: 'numero', sufixo: '% do patrimônio por ativo',
      ajuda: 'Se o ativo não estiver na carteira no primeiro pregão, compra esse % do patrimônio. 0 = usa a posição existente.',
    },
  ],
  tickers: (p) => p.ativos,
  explicar(p) {
    const degraus = [0, 1, 2, 3].map((k) => p.gatilhoInicial + k * p.incremento);
    const resta4 = Math.pow(1 - p.percentualVenda / 100, 4);
    return {
      regras: [
        ...(p.montarPosicao > 0 ? [`Se ${listaAtivos(p.ativos)} não estiver na carteira no início, compra ${n(p.montarPosicao)}% do patrimônio em cada um.`] : []),
        `Para ${listaAtivos(p.ativos)}: quando o preço passar de +${n(p.gatilhoInicial)}% sobre o preço médio, vende ${n(p.percentualVenda)}% da posição.`,
        `Próximos degraus a cada +${n(p.incremento)} p.p.: ${degraus.map((d) => `+${n(d)}%`).join(', ')}… (no máximo um por pregão).`,
        `Se a alta voltar para abaixo de ${n(p.reinicio)}% sobre o preço médio, os degraus recomeçam do primeiro.`,
        p.recompraQueda > 0
          ? `Recompra: quando o preço cair ${n(p.recompraQueda)}% abaixo da última venda, recompra com o dinheiro das vendas.`
          : 'Não recompra: o dinheiro das vendas fica em caixa rendendo o CDI.',
      ],
      exemplo: [
        `Preço médio ${reais(100)} → vende a ${degraus.map((d) => reais(100 + d)).join(', ')}…`,
        `Depois de 4 degraus sobra ~${n(resta4 * 100, 0)}% da posição.`,
      ],
      atencao: ['Os degraus são medidos sobre o preço médio: num cenário clonado é o preço médio real da sua carteira.'],
    };
  },
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    // Lista vazia: os ativos da carteira e os que ela vendeu e ainda pode recomprar
    const lista = p.ativos.length
      ? p.ativos
      : [...new Set([...ctx.tickersEmCarteira(), ...Object.keys(mem).filter((t) => ((mem[t] as MemEscalonada)?.caixaVendas ?? 0) > 0)])];
    for (const t of lista) {
      if (!ctx.temPregao(t)) continue;
      const preco = ctx.preco(t)!;
      const m = ((mem[t] as MemEscalonada) ??= { nivel: 0, ultimaVenda: null, caixaVendas: 0 }) as MemEscalonada;
      const qtd = Math.floor(ctx.quantidade(t));
      const pm = ctx.precoMedio(t);
      if (!m.montada) {
        m.montada = true;
        const q = qtd <= 0 && p.montarPosicao > 0 ? qtdPorValor((ctx.patrimonio * p.montarPosicao) / 100, preco) : 0;
        if (q > 0) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo: `Posição inicial (${p.montarPosicao}% do patrimônio)` });
          continue;
        }
      }

      if (p.recompraQueda > 0 && m.ultimaVenda && m.caixaVendas > 0 && preco <= m.ultimaVenda * (1 - p.recompraQueda / 100)) {
        const q = qtdPorValor(Math.min(m.caixaVendas, ctx.caixa), preco);
        if (q > 0) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo: `Recompra: ${p.recompraQueda}% abaixo da última venda (${m.ultimaVenda.toFixed(2)})` });
          m.caixaVendas = 0;
          m.ultimaVenda = null;
          m.nivel = 0;
          continue;
        }
      }
      if (qtd <= 0 || pm <= 0) continue;
      const alta = (preco / pm - 1) * 100;
      if (alta < p.reinicio) m.nivel = 0;
      const gatilho = p.gatilhoInicial + m.nivel * p.incremento;
      if (alta >= gatilho) {
        const q = Math.max(1, Math.floor((qtd * p.percentualVenda) / 100));
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: Math.min(q, qtd), motivo: `Degrau ${m.nivel + 1}: alta de ${alta.toFixed(1)}% (gatilho ${gatilho}%)` });
        m.nivel++;
        m.ultimaVenda = preco;
        m.caixaVendas += Math.min(q, qtd) * preco;
      }
    }
    return ordens;
  },
};

/* ---------- Catálogo ---------- */


/* ---------- Realizar o que passar do CDI ---------- */

type ParamsCdi = { ativos: string[]; janela: number; margem: number; carencia: number; valorMinimo: number; somenteComLucro: 'SIM' | 'NAO' };

const realizarAcimaCdi: DefinicaoEstrategia<ParamsCdi> = {
  tipo: 'REALIZAR_ACIMA_CDI',
  nome: 'Realizar o que passar do CDI',
  descricao:
    'Para cada ativo: se nos últimos N pregões ele rendeu mais que o CDI (mais a margem), vende só o excedente — o ' +
    'quanto a posição cresceu além do que teria crescido no CDI — e o dinheiro vai para o caixa, que rende o % do CDI ' +
    'do cenário (100% = um RDB 100% do CDI, sem IR). Abaixo do CDI não faz nada. Depois de realizar, o ativo é ' +
    'comparado com o CDI a partir daquele dia e só realiza de novo depois da carência.',
  schema: z.object({
    ativos: z.array(ticker).refine((l) => new Set(l).size === l.length, 'Ativo repetido.'),
    janela: z.number().int().min(5).max(756),
    margem: z.number().min(0).max(100),
    carencia: z.number().int().min(1).max(504),
    valorMinimo: z.number().min(0),
    somenteComLucro: z.enum(['SIM', 'NAO']).default('SIM'),
  }),
  padrao: { ativos: [], janela: 63, margem: 1, carencia: 21, valorMinimo: 200, somenteComLucro: 'SIM' },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: 'Vazio = todos os ativos que estiverem na carteira.' },
    { chave: 'janela', rotulo: 'Comparar nos últimos', tipo: 'numero', sufixo: 'pregões', ajuda: '21 ≈ 1 mês, 63 ≈ 3 meses, 126 ≈ 6 meses, 252 ≈ 1 ano.', efeito: 'Maior = olha um prazo mais longo (realiza menos, deixa a tendência correr).', sugestoes: [21, 42, 63, 126, 252] },
    { chave: 'margem', rotulo: 'Só realizar se passar do CDI em', tipo: 'numero', sufixo: 'p.p.', ajuda: 'Evita vender por diferenças pequenas.', efeito: 'Maior = só realiza ganhos bem acima do CDI.', sugestoes: [0, 1, 2, 3, 5, 10] },
    { chave: 'carencia', rotulo: 'Intervalo mínimo entre realizações', tipo: 'numero', sufixo: 'pregões', efeito: 'Maior = menos vendas do mesmo ativo.', sugestoes: [5, 10, 21, 42, 63] },
    { chave: 'valorMinimo', rotulo: 'Venda mínima', tipo: 'numero', sufixo: 'R$', ajuda: 'Excedente menor que isso fica para depois.' },
    {
      chave: 'somenteComLucro', rotulo: 'Abaixo do preço médio', tipo: 'opcao',
      opcoes: [{ valor: 'SIM', rotulo: 'Não realiza (só vende com lucro)' }, { valor: 'NAO', rotulo: 'Realiza mesmo assim' }],
    },
  ],
  tickers: (p) => p.ativos,
  explicar(p) {
    const cdiEx = 3;
    const ativoEx = Math.max(cdiEx + p.margem + 5, 8);
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: compara quanto cada ativo rendeu nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}) com o CDI do mesmo período.`,
        `Se passou do CDI em mais de ${n(p.margem)} p.p., vende só o excedente; o dinheiro fica no caixa rendendo o CDI.`,
        `Depois de realizar, espera ${n(p.carencia)} pregões (${pregoesEmTempo(p.carencia)}) para realizar de novo o mesmo ativo.`,
        p.somenteComLucro !== 'NAO' ? 'Não vende ativo abaixo do preço médio.' : 'Vende mesmo abaixo do preço médio.',
        ...(p.valorMinimo > 0 ? [`Excedentes menores que ${reais(p.valorMinimo)} ficam para depois.`] : []),
      ],
      exemplo: [
        `${reais(10000)} num ativo que subiu ${n(ativoEx)}% enquanto o CDI rendeu ${n(cdiEx)}%: a posição vale ${reais(10000 * (1 + ativoEx / 100))}; no CDI valeria ${reais(10000 * (1 + cdiEx / 100))} → vende ~${reais(10000 * (ativoEx - cdiEx) / 100)}.`,
      ],
      atencao: ['Só vende: em alta forte e longa ela vai tirando dinheiro do ativo que está subindo.'],
    };
  },
  decidir(ctx, p, mem) {
    const ultima = ((mem.ultima ??= {}) as Record<string, string>);
    const desde = ((mem.desde ??= {}) as Record<string, string>);
    const ordens: Ordem[] = [];
    const lista = p.ativos.length ? p.ativos : ctx.tickersEmCarteira();
    for (const t of lista) {
      const q = ctx.quantidade(t);
      if (!(q > 0)) {
        delete desde[t];
        continue;
      }
      desde[t] ??= ctx.data; // primeiro dia em que a estratégia viu o ativo na carteira
      if (!ctx.temPregao(t)) continue;
      if (ultima[t] && pregoesEntre(ultima[t], ctx.data) < p.carencia) continue;

      // Início da comparação: N pregões atrás, mas não antes de o ativo estar na carteira nem antes da última realização
      let inicio = pregoesAntes(ctx.data, p.janela);
      for (const x of [desde[t], ultima[t]]) if (x && x > inicio) inicio = x;
      if (inicio >= ctx.data) continue;
      const p0 = ctx.precoEm(t, inicio);
      const p1 = ctx.preco(t);
      if (!p0 || !p1) continue;
      if (p.somenteComLucro !== 'NAO' && p1 <= ctx.precoMedio(t)) continue;
      const ativo = p1 / p0 - 1;
      const cdi = ctx.rendimentoCdi(inicio);
      if (ativo - cdi <= p.margem / 100) continue;

      // Excedente: valor de hoje menos o que a posição valeria se tivesse rendido o CDI no período
      const excedente = q * p1 - q * p0 * (1 + cdi);
      const quantidade = Math.min(Math.floor(excedente / p1), Math.floor(q));
      if (quantidade < 1 || quantidade * p1 < p.valorMinimo) continue;
      const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')}%`;
      ordens.push({
        tipo: 'VENDA', ticker: t, quantidade,
        motivo: `${t} ${pct(ativo)} vs CDI ${pct(cdi)} desde ${inicio.split('-').reverse().join('/')}: realiza o excedente (~R$ ${(quantidade * p1).toFixed(2).replace('.', ',')}) para o caixa a % do CDI`,
      });
      ultima[t] = ctx.data;
    }
    return ordens;
  },
};

/* ---------- Seguir a tendência: sai na queda do pico, volta na subida do fundo ---------- */

type ParamsTendencia = { ativos: string[]; quedaDoPico: number; subidaDoFundo: number; confirmacao: number; valorEntrada: number };

interface EstadoTendencia {
  modo: 'COMPRADO' | 'FORA';
  /** Maior fechamento desde a compra (COMPRADO). */
  pico?: number;
  /** Menor fechamento desde a venda (FORA). */
  fundo?: number;
  /** Quanto recomprar (o que a venda rendeu, ou o valor de entrada). */
  valor?: number;
  /** Fechamentos seguidos que já confirmaram o sinal. */
  seguidos?: number;
}

const seguirTendencia: DefinicaoEstrategia<ParamsTendencia> = {
  tipo: 'SEGUIR_TENDENCIA',
  nome: 'Sair na queda do pico, voltar na subida do fundo',
  descricao:
    'Para cada ativo: enquanto está comprado, acompanha o maior fechamento (pico); quando o preço cai X% abaixo do pico, ' +
    'vende tudo — não pega o topo, mas não espera o fundo. Fora do ativo, acompanha o menor fechamento (fundo); quando o ' +
    'preço sobe Y% acima do fundo, recompra com o valor da venda — só entra quando a subida começou. Enquanto está fora, o ' +
    'dinheiro rende o % do CDI do caixa.',
  schema: z.object({
    ativos: z.array(ticker).refine((l) => new Set(l).size === l.length, 'Ativo repetido.'),
    quedaDoPico: z.number().gt(0).max(90),
    subidaDoFundo: z.number().gt(0).max(200),
    confirmacao: z.number().int().min(1).max(20).default(1),
    valorEntrada: z.number().min(0).default(0),
  }),
  padrao: { ativos: [], quedaDoPico: 8, subidaDoFundo: 5, confirmacao: 1, valorEntrada: 0 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: 'Vazio = todos os ativos que estiverem na carteira.' },
    { chave: 'quedaDoPico', rotulo: 'Vender quando cair do pico', tipo: 'numero', sufixo: '%', efeito: 'Menor = sai antes (mais vendas em quedas curtas); maior = aguenta mais oscilação.', sugestoes: [3, 5, 8, 10, 12, 15, 20] },
    { chave: 'subidaDoFundo', rotulo: 'Recomprar quando subir do fundo', tipo: 'numero', sufixo: '%', efeito: 'Menor = volta antes (mais idas e vindas); maior = espera a alta se confirmar.', sugestoes: [2, 3, 5, 8, 10, 15] },
    { chave: 'confirmacao', rotulo: 'Confirmar por', tipo: 'numero', sufixo: 'fechamentos', efeito: '1 = age no primeiro fechamento que cruzar; 2 ou 3 ignora sinais de um dia só.', sugestoes: [1, 2, 3, 5] },
    { chave: 'valorEntrada', rotulo: 'Entrada em ativo que não tenho', tipo: 'numero', sufixo: 'R$', ajuda: 'Só para ativos da lista fora da carteira: compra esse valor quando subir do fundo. 0 = não entra.' },
  ],
  tickers: (p) => p.ativos,
  explicar(p) {
    const pico = 100;
    const fundo = 80;
    const confirma = p.confirmacao > 1 ? ` por ${p.confirmacao} fechamentos seguidos` : '';
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}, enquanto comprado: guarda o maior fechamento (pico); se o preço ficar ${n(p.quedaDoPico)}% abaixo do pico${confirma}, vende tudo.`,
        `Fora do ativo: guarda o menor fechamento (fundo); quando subir ${n(p.subidaDoFundo)}% acima do fundo${confirma}, recompra com o valor da venda.`,
        ...(p.valorEntrada > 0 ? [`Ativos da lista que não estão na carteira entram com ${reais(p.valorEntrada)} na primeira subida do fundo.`] : []),
        'Enquanto está fora, o dinheiro rende o CDI no caixa.',
      ],
      exemplo: [
        `Pico ${reais(pico)} → vende ao fechar a ${reais(pico * (1 - p.quedaDoPico / 100))} ou menos.`,
        `Depois, fundo ${reais(fundo)} → volta a comprar a ${reais(fundo * (1 + p.subidaDoFundo / 100))} ou mais.`,
      ],
      atencao: [
        `Em mercado de lado, cada saída e volta custa perto de ${n(p.quedaDoPico + p.subidaDoFundo)}% do valor (vende ${n(p.quedaDoPico)}% abaixo do pico e recompra ${n(p.subidaDoFundo)}% acima do fundo).`,
      ],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoTendencia>);
    const ordens: Ordem[] = [];
    // Com ativos definidos, só eles (e o que foi acompanhado de outros ativos antes de a lista mudar é esquecido).
    // Com a lista vazia, os da carteira e os que ela vendeu e espera para recomprar.
    if (p.ativos.length) for (const t of Object.keys(estados)) if (!p.ativos.includes(t)) delete estados[t];
    const lista = new Set(p.ativos.length ? p.ativos : [...ctx.tickersEmCarteira(), ...Object.keys(estados)]);
    const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')}%`;
    const brl = (x: number) => x.toFixed(2).replace('.', ',');
    for (const t of lista) {
      const preco = ctx.preco(t);
      if (!preco || !ctx.temPregao(t)) continue;
      const q = ctx.quantidade(t);
      let e = estados[t];
      // Começo, ou a carteira mudou por fora (operação manual): alinha o estado com a posição
      if (!e || (e.modo === 'COMPRADO' && !(q > 0))) {
        if (q > 0) e = { modo: 'COMPRADO', pico: preco };
        else if (p.ativos.includes(t) && p.valorEntrada > 0) e = { modo: 'FORA', fundo: preco, valor: e?.valor ?? p.valorEntrada };
        else if (e) e = { modo: 'FORA', fundo: preco, valor: 0 };
        else continue;
      } else if (e.modo === 'FORA' && q > 0) {
        e = { modo: 'COMPRADO', pico: preco };
      }
      estados[t] = e;

      if (e.modo === 'COMPRADO') {
        e.pico = Math.max(e.pico ?? preco, preco);
        const queda = 1 - preco / e.pico;
        e.seguidos = queda >= p.quedaDoPico / 100 ? (e.seguidos ?? 0) + 1 : 0;
        if (e.seguidos >= p.confirmacao) {
          ordens.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo: `${t} caiu ${pct(queda)} do pico (R$ ${brl(e.pico)} → R$ ${brl(preco)}): sai e espera a volta` });
          estados[t] = { modo: 'FORA', fundo: preco, valor: q * preco };
        }
      } else {
        e.fundo = Math.min(e.fundo ?? preco, preco);
        const alta = preco / e.fundo - 1;
        e.seguidos = alta >= p.subidaDoFundo / 100 ? (e.seguidos ?? 0) + 1 : 0;
        if (e.seguidos >= p.confirmacao && (e.valor ?? 0) > 0) {
          const valor = Math.min(e.valor!, ctx.caixa);
          const quantidade = Math.floor(valor / preco);
          if (quantidade >= 1) {
            ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: `${t} subiu ${pct(alta)} do fundo (R$ ${brl(e.fundo)} → R$ ${brl(preco)}): volta a comprar` });
            estados[t] = { modo: 'COMPRADO', pico: preco };
          }
        }
      }
    }
    return ordens;
  },
};

/* ---------- Aportes (mensal e estratégico) ---------- */

type ParamsAportes = {
  valorMensal: number;
  diaDoMes: number;
  extraValor: number;
  extraQuando: 'MES' | 'DATA' | 'QUEDA';
  extraMes: number;
  extraData: string;
  extraQueda: number;
  destino: 'CAIXA' | 'ALOCACAO' | 'MAIS_ABAIXO';
  alocacao: { ticker: string; percentual: number }[];
};

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

interface MemAportes {
  ultimoMes?: string;
  extraAnos?: string[];
  extraDataFeito?: boolean;
  topos?: Record<string, { topo: number; armado: boolean }>;
}

/** Compras para investir `valor` conforme o destino (com os preços de hoje; a execução é no pregão seguinte). */
function comprasDoAporte(ctx: ContextoDecisao, p: ParamsAportes, valor: number, motivo: string, so?: string): Ordem[] {
  const alvo = (so ? p.alocacao.filter((a) => a.ticker === so) : p.alocacao).filter((a) => ctx.preco(a.ticker));
  if (p.destino === 'CAIXA' || !alvo.length || valor <= 0) return [];
  const soma = alvo.reduce((s, a) => s + a.percentual, 0) || 1;
  let partes = alvo.map((a) => ({ ticker: a.ticker, valor: (valor * a.percentual) / soma }));
  if (p.destino === 'MAIS_ABAIXO' && !so) {
    // Leva cada ativo para perto do alvo: o dinheiro vai para quem está mais abaixo do peso desejado
    const total = ctx.patrimonio + valor;
    const deficits = alvo.map((a) => ({
      ticker: a.ticker,
      falta: Math.max(0, (total * a.percentual) / 100 - ctx.quantidade(a.ticker) * (ctx.preco(a.ticker) ?? 0)),
    }));
    const totalFalta = deficits.reduce((s, x) => s + x.falta, 0);
    if (totalFalta > 0) partes = deficits.map((x) => ({ ticker: x.ticker, valor: (valor * x.falta) / totalFalta }));
  }
  return partes
    .map((x) => ({ tipo: 'COMPRA' as const, ticker: x.ticker, quantidade: qtdPorValor(x.valor, ctx.preco(x.ticker)!), motivo }))
    .filter((o) => o.quantidade > 0);
}

const aportes: DefinicaoEstrategia<ParamsAportes> = {
  tipo: 'APORTES',
  nome: 'Aportes (mensal e estratégico)',
  descricao:
    'Coloca dinheiro novo na carteira: um aporte todo mês e/ou um aporte estratégico maior (num mês do ano, numa data ' +
    'ou quando um ativo cair do topo). O dinheiro pode ficar em caixa para as outras estratégias de compra usarem, ser ' +
    'investido pela alocação ou ir para os ativos mais abaixo do alvo. Aportes não contam como rentabilidade.',
  schema: z.object({
    valorMensal: z.number().min(0),
    diaDoMes: z.number().int().min(1).max(28).default(1),
    extraValor: z.number().min(0).default(0),
    extraQuando: z.enum(['MES', 'DATA', 'QUEDA']).default('MES'),
    extraMes: z.number().int().min(1).max(12).default(12),
    extraData: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Data no formato AAAA-MM-DD').default(''),
    extraQueda: z.number().gt(0).max(90).default(15),
    destino: z.enum(['CAIXA', 'ALOCACAO', 'MAIS_ABAIXO']).default('CAIXA'),
    alocacao: z
      .array(z.object({ ticker, percentual: z.number().gt(0).max(100) }))
      .refine((l) => l.reduce((s, a) => s + a.percentual, 0) <= 100.0001, 'A soma das alocações não pode passar de 100%.')
      .default([]),
  }).refine((p) => p.destino === 'CAIXA' || p.alocacao.length > 0, { message: 'Para investir o aporte, informe a alocação.', path: ['alocacao'] })
    .refine((p) => !(p.extraValor > 0 && p.extraQuando === 'QUEDA' && !p.alocacao.length), { message: 'O aporte na queda precisa da alocação (os ativos que ele acompanha).', path: ['alocacao'] }),
  padrao: {
    valorMensal: 1000, diaDoMes: 5, extraValor: 0, extraQuando: 'MES', extraMes: 12, extraData: '', extraQueda: 15,
    destino: 'MAIS_ABAIXO', alocacao: [{ ticker: 'WRLD11', percentual: 50 }, { ticker: 'BOVA11', percentual: 50 }],
  },
  campos: [
    { chave: 'valorMensal', rotulo: 'Aporte mensal', tipo: 'numero', sufixo: 'R$', ajuda: '0 = sem aporte mensal.', efeito: 'Maior = mais dinheiro novo todo mês (o resultado em R$ cresce; a rentabilidade não conta o aporte).', sugestoes: [0, 500, 1000, 2000, 5000] },
    { chave: 'diaDoMes', rotulo: 'A partir do dia', tipo: 'numero', minimo: 1, maximo: 28, ajuda: 'Aporta no primeiro pregão a partir desse dia do mês (ex.: dia do salário).' },
    { chave: 'extraValor', rotulo: 'Aporte estratégico', tipo: 'numero', sufixo: 'R$', ajuda: 'Valor maior, de vez em quando. 0 = sem.', sugestoes: [0, 5000, 10000, 20000, 50000] },
    {
      chave: 'extraQuando', rotulo: 'Aporte estratégico quando', tipo: 'opcao',
      opcoes: [
        { valor: 'MES', rotulo: 'Todo ano, num mês (ex.: 13º)' },
        { valor: 'DATA', rotulo: 'Uma vez, numa data' },
        { valor: 'QUEDA', rotulo: 'Quando um ativo da alocação cair do topo' },
      ],
    },
    { chave: 'extraMes', rotulo: 'Mês do aporte estratégico', tipo: 'numero', sufixo: '1 a 12', minimo: 1, maximo: 12, ajuda: 'Para "todo ano, num mês". 12 = dezembro.' },
    { chave: 'extraData', rotulo: 'Data do aporte estratégico', tipo: 'data', ajuda: 'Para "uma vez, numa data".' },
    { chave: 'extraQueda', rotulo: 'Queda que dispara o aporte estratégico', tipo: 'numero', sufixo: '% do topo', efeito: 'Menor = aporta em quedas menores (mais vezes); maior = só em quedas fortes.', sugestoes: [5, 10, 15, 20, 30] },
    {
      chave: 'destino', rotulo: 'O que fazer com o dinheiro', tipo: 'opcao',
      opcoes: [
        { valor: 'CAIXA', rotulo: 'Deixar em caixa (outras estratégias de compra usam)' },
        { valor: 'ALOCACAO', rotulo: 'Comprar pela alocação' },
        { valor: 'MAIS_ABAIXO', rotulo: 'Comprar o que está mais abaixo do alvo' },
      ],
    },
    { chave: 'alocacao', rotulo: 'Alocação', tipo: 'alocacao', ajuda: 'Para onde vai o aporte (e quais ativos o aporte na queda acompanha).' },
  ],
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const destino =
      p.destino === 'CAIXA'
        ? 'O dinheiro fica em caixa rendendo o CDI, para outras estratégias de compra do cenário usarem (ex.: Compra em quedas).'
        : p.destino === 'ALOCACAO'
          ? `O dinheiro é investido pela alocação: ${descreverAlocacao(p.alocacao)}.`
          : `O dinheiro vai para os ativos mais abaixo do alvo (${descreverAlocacao(p.alocacao)}), aproximando a carteira dos pesos sem precisar vender.`;
    const extra =
      p.extraValor <= 0
        ? null
        : p.extraQuando === 'MES'
          ? `Aporte estratégico de ${reais(p.extraValor)} todo ano em ${MESES[p.extraMes - 1]}.`
          : p.extraQuando === 'DATA'
            ? p.extraData ? `Aporte estratégico de ${reais(p.extraValor)} uma vez, em ${p.extraData.split('-').reverse().join('/')}.` : 'Aporte estratégico numa data: informe a data.'
            : `Aporte estratégico de ${reais(p.extraValor)} quando ${listaAtivos(p.alocacao.map((a) => a.ticker))} cair ${n(p.extraQueda)}% do topo${p.destino === 'CAIXA' ? '' : ', comprando o ativo que caiu'}; volta a valer quando o ativo bater um topo novo.`;
    const meses12 = p.valorMensal * 12 + (p.extraValor > 0 && p.extraQuando === 'MES' ? p.extraValor : 0);
    return {
      regras: [
        ...(p.valorMensal > 0 ? [`Aporta ${reais(p.valorMensal)} todo mês, no primeiro pregão a partir do dia ${p.diaDoMes}.`] : []),
        ...(extra ? [extra] : []),
        ...(p.valorMensal <= 0 && !extra ? ['Nenhum aporte configurado: informe o aporte mensal e/ou o estratégico.'] : []),
        destino,
      ],
      exemplo: meses12 > 0 ? [`Em 12 meses entram ${reais(meses12)}${p.extraQuando !== 'MES' && p.extraValor > 0 ? ' mais o aporte estratégico' : ''}.`] : [],
      atencao: [
        'Aportes são dinheiro novo: o patrimônio final cresce com eles, mas a rentabilidade (cota) não conta aporte como ganho.',
        ...(p.destino === 'CAIXA' ? ['Sem outra estratégia de compra no cenário, o aporte fica parado em caixa (rendendo CDI).'] : []),
      ],
    };
  },
  decidir(ctx, p, memoria) {
    const mem = memoria as MemAportes;
    const ordens: Ordem[] = [];
    const mes = ctx.data.slice(0, 7);
    const dia = Number(ctx.data.slice(8, 10));
    // Mensal: primeiro pregão a partir do dia escolhido
    if (p.valorMensal > 0 && mem.ultimoMes !== mes && dia >= p.diaDoMes) {
      mem.ultimoMes = mes;
      const motivo = `Aporte mensal de ${reais(p.valorMensal)}`;
      ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.valorMensal, motivo });
      ordens.push(...comprasDoAporte(ctx, p, p.valorMensal, `${motivo} investido`));
    }
    // Estratégico
    if (p.extraValor > 0) {
      let motivo: string | null = null;
      let so: string | undefined;
      if (p.extraQuando === 'MES') {
        const ano = ctx.data.slice(0, 4);
        mem.extraAnos ??= [];
        if (Number(ctx.data.slice(5, 7)) === p.extraMes && dia >= p.diaDoMes && !mem.extraAnos.includes(ano)) {
          mem.extraAnos.push(ano);
          motivo = `Aporte estratégico de ${MESES[p.extraMes - 1]}`;
        }
      } else if (p.extraQuando === 'DATA') {
        if (p.extraData && ctx.data >= p.extraData && !mem.extraDataFeito) {
          mem.extraDataFeito = true;
          motivo = `Aporte estratégico (${p.extraData.split('-').reverse().join('/')})`;
        }
      } else {
        mem.topos ??= {};
        for (const a of p.alocacao) {
          if (!ctx.temPregao(a.ticker)) continue;
          const preco = ctx.preco(a.ticker)!;
          const t = (mem.topos[a.ticker] ??= { topo: preco, armado: true });
          if (preco >= t.topo) {
            t.topo = preco;
            t.armado = true;
          } else if (t.armado && !motivo && preco <= t.topo * (1 - p.extraQueda / 100)) {
            t.armado = false;
            so = a.ticker;
            motivo = `Aporte estratégico: ${a.ticker} caiu ${n((1 - preco / t.topo) * 100, 1)}% do topo (${reais(t.topo)} → ${reais(preco)})`;
          }
        }
      }
      if (motivo) {
        ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.extraValor, motivo });
        ordens.push(...comprasDoAporte(ctx, p, p.extraValor, `${motivo} investido`, so));
      }
    }
    return ordens;
  },
};

/* ---------- Força do movimento ---------- */

export interface MedidaForca {
  /** Variação no período: -0,062 = caiu 6,2%. */
  variacao: number;
  /** Variação média por pregão. */
  velocidade: number;
  /** Quantas vezes o movimento foi maior que o normal do ativo (negativo = queda). */
  forca: number;
}

const MIN_RETORNOS_FORCA = 10;

/**
 * Variação dos últimos `janela` pregões e a força dela: variação ÷ (desvio padrão dos retornos diários × √janela).
 * O desvio vem dos `base` pregões ANTERIORES ao movimento; se o próprio movimento entrasse na régua, ele a esticaria
 * e pareceria mais fraco do que foi. Sem histórico suficiente (ou com preço parado), não mede.
 */
export function medirForca(fechamentos: number[], janela: number, base: number): MedidaForca | null {
  const i0 = fechamentos.length - 1 - janela;
  if (i0 < MIN_RETORNOS_FORCA) return null;
  const retornos: number[] = [];
  for (let i = Math.max(1, i0 - base + 1); i <= i0; i++) retornos.push(fechamentos[i] / fechamentos[i - 1] - 1);
  if (retornos.length < MIN_RETORNOS_FORCA) return null;
  const media = retornos.reduce((s, r) => s + r, 0) / retornos.length;
  const desvio = Math.sqrt(retornos.reduce((s, r) => s + (r - media) ** 2, 0) / (retornos.length - 1));
  if (!(desvio > 1e-5)) return null;
  const variacao = fechamentos[fechamentos.length - 1] / fechamentos[i0] - 1;
  return { variacao, velocidade: variacao / janela, forca: variacao / (desvio * Math.sqrt(janela)) };
}

type ParamsForca = {
  ativos: string[]; janela: number; variacao: number; forca: number; base: number; percentualDoCaixa: number; percentualVenda: number; intervalo: number;
};

const forcaDoMovimento: DefinicaoEstrategia<ParamsForca> = {
  tipo: 'FORCA_MOVIMENTO',
  nome: 'Força da queda e da alta',
  descricao:
    'Mede a variação do ativo em N pregões e a força dela: quantas vezes o movimento foi maior que a oscilação normal ' +
    'daquele ativo. Compra quando a queda é grande E forte; realiza parte quando a alta é grande E forte.',
  schema: z.object({
    ativos: z.array(ticker).refine((l) => new Set(l).size === l.length, 'Ativo repetido.'),
    janela: z.number().int().min(1).max(126),
    variacao: z.number().min(0).max(90),
    forca: z.number().gt(0).max(10),
    base: z.number().int().min(MIN_RETORNOS_FORCA).max(252),
    percentualDoCaixa: z.number().min(0).max(100),
    percentualVenda: z.number().min(0).max(100),
    intervalo: z.number().int().min(1).max(252),
  }).refine((p) => p.percentualDoCaixa > 0 || p.percentualVenda > 0, { message: 'Informe quanto comprar na queda e/ou quanto vender na alta.', path: ['percentualDoCaixa'] }),
  padrao: { ativos: [], janela: 5, variacao: 3, forca: 2, base: 20, percentualDoCaixa: 25, percentualVenda: 25, intervalo: 5 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: 'Vazio = todos os ativos que estiverem na carteira.' },
    { chave: 'janela', rotulo: 'Medir o movimento em', tipo: 'numero', sufixo: 'pregões', ajuda: '5 ≈ 1 semana, 21 ≈ 1 mês.', efeito: 'Menor = pega movimentos rápidos; maior = movimentos que se formam aos poucos.', sugestoes: [3, 5, 10, 21] },
    { chave: 'variacao', rotulo: 'Queda ou alta mínima', tipo: 'numero', sufixo: '%', efeito: 'Maior = só age em movimentos grandes.', sugestoes: [2, 3, 5, 8] },
    {
      chave: 'forca', rotulo: 'Força mínima', tipo: 'numero', sufixo: 'x o normal', passo: 0.1,
      ajuda: '1 = movimento comum para o ativo; 2 = forte; 3 = raro.', efeito: 'Maior = menos operações, só em movimentos fora do comum.', sugestoes: [1, 1.5, 2, 2.5, 3],
    },
    { chave: 'base', rotulo: 'Oscilação normal medida em', tipo: 'numero', sufixo: 'pregões antes do movimento', efeito: 'Maior = régua mais estável; menor = se adapta mais rápido ao momento do ativo.', sugestoes: [20, 40, 60] },
    { chave: 'percentualDoCaixa', rotulo: 'Na queda forte, comprar com', tipo: 'numero', sufixo: '% do caixa', ajuda: '0 = não compra.', efeito: 'Maior = gasta o caixa mais rápido.', sugestoes: [10, 25, 50] },
    { chave: 'percentualVenda', rotulo: 'Na alta forte, vender', tipo: 'numero', sufixo: '% da posição', ajuda: '0 = não vende.', efeito: 'Maior = realiza mais e fica com menos do ativo na alta.', sugestoes: [10, 25, 50] },
    { chave: 'intervalo', rotulo: 'Intervalo mínimo entre operações', tipo: 'numero', sufixo: 'pregões', ajuda: 'Por ativo. Evita agir várias vezes no mesmo movimento.', sugestoes: [3, 5, 10, 21] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + p.base + 5, // folga para feriados
  explicar(p) {
    const raiz = Math.sqrt(p.janela);
    const normal = raiz; // ativo que oscila 1% por dia
    const preciso = Math.max(p.variacao, p.forca * normal);
    const pregoes = `${n(p.janela)} ${p.janela === 1 ? 'pregão' : 'pregões'}`;
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: mede quanto o preço variou em ${pregoes}.`,
        `Mede a força: essa variação dividida pela oscilação normal do ativo em ${pregoes} (calculada nos ${n(p.base)} pregões antes do movimento). Negativa na queda, positiva na alta.`,
        p.percentualDoCaixa > 0
          ? `Caiu ${n(p.variacao)}% ou mais E a força foi -${n(p.forca)} ou menor: compra com ${n(p.percentualDoCaixa)}% do caixa.`
          : 'Quedas fortes: não compra.',
        p.percentualVenda > 0
          ? `Subiu ${n(p.variacao)}% ou mais E a força foi +${n(p.forca)} ou maior: vende ${n(p.percentualVenda)}% da posição.`
          : 'Altas fortes: não vende.',
        `Depois de operar, espera ${n(p.intervalo)} ${p.intervalo === 1 ? 'pregão' : 'pregões'} para operar de novo o mesmo ativo.`,
      ],
      exemplo: [
        `Ativo que oscila 1% por dia: o normal em ${pregoes} é ~${n(normal, 1)}%. Só age a partir de ${n(preciso, 1)}% de queda ou alta.`,
        `Ativo que oscila 2% por dia: o normal é ~${n(2 * normal, 1)}%. Só age a partir de ${n(Math.max(p.variacao, 2 * p.forca * normal), 1)}%: a mesma queda vale menos num ativo mais agitado.`,
      ],
      atencao: [
        ...(p.percentualDoCaixa > 0 ? ['Para comprar precisa haver caixa (aporte, vendas ou outra estratégia).'] : []),
        'Queda forte não quer dizer fundo: o preço pode continuar caindo depois da compra.',
        'A força usa só os fechamentos; o volume negociado não entra na conta.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const ultima = ((mem.ultima ??= {}) as Record<string, string>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(t)) continue;
      if (ultima[t] && pregoesEntre(ultima[t], ctx.data) < p.intervalo) continue;
      const m = medirForca(ctx.fechamentos(t, p.janela + p.base + 1), p.janela, p.base);
      if (!m || Math.abs(m.variacao) * 100 < p.variacao || Math.abs(m.forca) < p.forca) continue;
      const preco = ctx.preco(t)!;
      const queda = m.variacao < 0;
      const medida =
        `${t}: ${queda ? 'queda' : 'alta'} de ${n(Math.abs(m.variacao) * 100, 1)}% em ${p.janela} ${p.janela === 1 ? 'pregão' : 'pregões'} ` +
        `(${n(Math.abs(m.velocidade) * 100, 1)}% por pregão), força ${queda ? '-' : '+'}${n(Math.abs(m.forca), 1)}`;
      if (queda) {
        const quantidade = qtdPorValor((caixa * p.percentualDoCaixa) / 100, preco);
        if (quantidade < 1) continue;
        ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: medida });
        caixa -= quantidade * preco;
      } else {
        const q = ctx.quantidade(t);
        const quantidade = p.percentualVenda >= 100 ? q : Math.floor((q * p.percentualVenda) / 100);
        if (!(quantidade > 0)) continue;
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade, motivo: medida });
      }
      ultima[t] = ctx.data;
    }
    return ordens;
  },
};

/* ---------- Estratégias clássicas: regras estudadas e usadas há décadas no mercado ---------- */

const mediaDe = (l: number[]) => l.reduce((s, x) => s + x, 0) / l.length;
const pctTxt = (x: number) => `${n(x * 100, 1)}%`;
/** Primeiro pregão do mês para o ativo: as estratégias mensais decidem só nele. */
function viradaDoMes(ctx: ContextoDecisao, mem: Memoria, t: string): boolean {
  const meses = ((mem.mes ??= {}) as Record<string, string>);
  const m = ctx.data.slice(0, 7);
  if (meses[t] === m) return false;
  meses[t] = m;
  return true;
}
/** Os ativos da lista ou, com ela vazia, os da carteira e os que a estratégia vendeu e espera para voltar. */
const acompanhados = (ctx: ContextoDecisao, lista: string[], estados: Record<string, unknown>) =>
  [...new Set(lista.length ? lista : [...ctx.tickersEmCarteira(), ...Object.keys(estados)])];

interface EstadoSaida { fora?: boolean; valor?: number; seguidos?: number }
/**
 * Fica no ativo ou sai dele inteiro: ao sair guarda o valor da venda e, quando o sinal volta, recompra com esse valor
 * (limitado ao caixa). Enquanto está fora, o dinheiro rende o CDI no caixa.
 */
function ficarOuSair(ctx: ContextoDecisao, t: string, e: EstadoSaida, ficar: boolean, motivo: string, caixa: { valor: number }, ordens: Ordem[]) {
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

/* Média móvel (Faber, 2007; regra de 200 dias) */
type ParamsMedia = { ativos: string[]; janela: number; curta: number; banda: number; confirmacao: number };
const mediaMovel: DefinicaoEstrategia<ParamsMedia> = {
  tipo: 'MEDIA_MOVEL',
  nome: 'Média móvel (fica acima, sai abaixo)',
  descricao:
    'Regra clássica de seguir tendência (Faber, 2007; "média de 200 dias"): fica no ativo enquanto o preço está acima da média ' +
    'dos últimos N fechamentos; quando fecha abaixo, vende tudo e espera no CDI; volta quando o preço passa de novo acima da média. ' +
    'Com "média curta", usa o cruzamento de duas médias no lugar do preço.',
  schema: z.object({
    ativos: ativosOuTodos, janela: z.number().int().min(10).max(400), curta: z.number().int().min(0).max(200).default(0),
    banda: z.number().min(0).max(20).default(0), confirmacao: z.number().int().min(1).max(20).default(1),
  }).refine((p) => p.curta < p.janela, { message: 'A média curta precisa ser menor que a longa.', path: ['curta'] }),
  padrao: { ativos: [], janela: 200, curta: 0, banda: 1, confirmacao: 2 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'janela', rotulo: 'Média de', tipo: 'numero', sufixo: 'pregões', ajuda: '200 ≈ 10 meses (a regra clássica); 50 ≈ 2 meses e meio.', efeito: 'Maior = troca menos de lado e aguenta correções; menor = reage antes, com mais idas e vindas.', sugestoes: [50, 100, 150, 200] },
    { chave: 'curta', rotulo: 'Média curta', tipo: 'numero', sufixo: 'pregões (0 = usa o preço)', ajuda: 'Ex.: 50 com a de 200 = "cruzamento dourado".', efeito: 'Maior = menos sinais falsos, mas sai e volta mais tarde.', sugestoes: [0, 10, 20, 50] },
    { chave: 'banda', rotulo: 'Folga em torno da média', tipo: 'numero', sufixo: '%', efeito: 'Maior = ignora cruzamentos pequenos (menos operações).', sugestoes: [0, 1, 2, 3] },
    { chave: 'confirmacao', rotulo: 'Confirmar por', tipo: 'numero', sufixo: 'fechamentos', efeito: '1 = age no primeiro fechamento do outro lado; 2 ou 3 ignora sinais de um dia só.', sugestoes: [1, 2, 3] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    const sinal = p.curta > 0 ? `a média dos últimos ${n(p.curta)} fechamentos` : 'o preço';
    const folga = p.banda > 0 ? ` (com folga de ${n(p.banda)}%)` : '';
    const confirma = p.confirmacao > 1 ? ` por ${p.confirmacao} fechamentos seguidos` : '';
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: calcula a média dos últimos ${n(p.janela)} fechamentos (${pregoesEmTempo(p.janela)}).`,
        `Se ${sinal} ficar abaixo da média${folga}${confirma}, vende tudo e o dinheiro fica no CDI.`,
        `Quando ${sinal} voltar acima da média${folga}${confirma}, recompra com o valor da venda.`,
      ],
      exemplo: [`Média de ${n(p.janela)} pregões em R$ 100: sai se fechar abaixo de ${reais(100 * (1 - p.banda / 100))}; volta acima de ${reais(100 * (1 + p.banda / 100))}.`],
      atencao: [
        'Estudos mostram que a regra reduz as grandes quedas (2008, 2020), mas em mercado de lado perde com idas e vindas.',
        'Precisa de histórico anterior ao início do tamanho da média para decidir desde o primeiro dia.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoSaida>);
    const ordens: Ordem[] = [];
    const caixa = { valor: ctx.caixa };
    for (const t of acompanhados(ctx, p.ativos, estados)) {
      if (!ctx.temPregao(t)) continue;
      const f = ctx.fechamentos(t, p.janela);
      if (f.length < p.janela) continue;
      const longa = mediaDe(f);
      const sinal = p.curta > 0 ? mediaDe(f.slice(-p.curta)) : f[f.length - 1];
      const e = (estados[t] ??= {});
      const contrario = e.fora ? sinal > longa * (1 + p.banda / 100) : sinal < longa * (1 - p.banda / 100);
      e.seguidos = contrario ? (e.seguidos ?? 0) + 1 : 0;
      if (e.seguidos < p.confirmacao) continue;
      const rel = sinal / longa - 1;
      ficarOuSair(ctx, t, e, !!e.fora, `${t}: ${p.curta ? `média de ${p.curta}` : 'preço'} ${rel >= 0 ? 'acima' : 'abaixo'} da média de ${p.janela} (${pctTxt(rel)})`, caixa, ordens);
    }
    return ordens;
  },
};

/* Momento absoluto / de série temporal (Moskowitz, Ooi e Pedersen, 2012; Antonacci) */
type ParamsMomento = { ativos: string[]; janela: number; margem: number };
const momentoAbsoluto: DefinicaoEstrategia<ParamsMomento> = {
  tipo: 'MOMENTO_ABSOLUTO',
  nome: 'Momento: fica se rendeu mais que o CDI',
  descricao:
    'Uma vez por mês compara quanto cada ativo rendeu nos últimos N pregões com o CDI do mesmo período ("momento absoluto", ' +
    'Moskowitz, Ooi e Pedersen, 2012). Se rendeu mais, fica; se rendeu menos, vende e espera no CDI; volta quando o ativo voltar a bater o CDI.',
  schema: z.object({ ativos: ativosOuTodos, janela: z.number().int().min(21).max(504), margem: z.number().min(-20).max(50).default(0) }),
  padrao: { ativos: [], janela: 252, margem: 0 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'janela', rotulo: 'Comparar nos últimos', tipo: 'numero', sufixo: 'pregões', ajuda: '252 ≈ 12 meses (o mais estudado), 126 ≈ 6, 63 ≈ 3.', efeito: 'Maior = troca menos; menor = reage antes às viradas.', sugestoes: [63, 126, 189, 252] },
    { chave: 'margem', rotulo: 'Precisa render acima do CDI', tipo: 'numero', sufixo: 'p.p.', minimo: -20, efeito: 'Maior = exige mais para ficar no ativo.', sugestoes: [0, 2, 5] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${listaAtivos(p.ativos)}: mede o rendimento dos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}).`,
        `Rendeu menos que o CDI do período${p.margem ? ` + ${n(p.margem)} p.p.` : ''}: vende tudo e fica no CDI.`,
        'Fora do ativo: no mês em que ele voltar a render mais que isso, recompra com o valor da venda.',
      ],
      exemplo: [`Ativo subiu 6% em ${pregoesEmTempo(p.janela)} e o CDI rendeu 11%: sai. Meses depois, subiu 15% contra 11%: volta.`],
      atencao: ['Decide só uma vez por mês: uma queda no meio do mês só é vista na virada.', 'Funciona melhor em tendências longas; em viradas rápidas entra e sai atrasado.'],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoSaida>);
    const ordens: Ordem[] = [];
    const caixa = { valor: ctx.caixa };
    for (const t of acompanhados(ctx, p.ativos, estados)) {
      if (!ctx.temPregao(t) || !viradaDoMes(ctx, mem, t)) continue;
      const f = ctx.fechamentos(t, p.janela + 1);
      if (f.length < p.janela + 1) continue;
      const ret = f[f.length - 1] / f[0] - 1;
      const cdi = ctx.rendimentoCdi(pregoesAntes(ctx.data, p.janela));
      const e = (estados[t] ??= {});
      ficarOuSair(ctx, t, e, ret - cdi >= p.margem / 100, `${t} rendeu ${pctTxt(ret)} em ${p.janela} pregões contra ${pctTxt(cdi)} do CDI`, caixa, ordens);
    }
    return ordens;
  },
};

/* Rotação por momento relativo (Jegadeesh e Titman, 1993; "momento duplo" de Antonacci) */
type ParamsRotacao = { ativos: string[]; janela: number; pular: number; quantos: number; filtroCdi: 'SIM' | 'NAO'; tolerancia: number };
const rotacaoMomento: DefinicaoEstrategia<ParamsRotacao> = {
  tipo: 'ROTACAO_MOMENTO',
  nome: 'Rotação: fica com os que mais subiram',
  descricao:
    'Uma vez por mês ordena os ativos pelo rendimento dos últimos N pregões e concentra o dinheiro, em partes iguais, nos K melhores ' +
    '(momento relativo, Jegadeesh e Titman, 1993). Com o filtro do CDI ("momento duplo", Antonacci), um ativo só entra se também ' +
    'rendeu mais que o CDI; a parte que sobrar fica no caixa.',
  schema: z.object({
    ativos: ativosOuTodos, janela: z.number().int().min(21).max(504), pular: z.number().int().min(0).max(63).default(0), quantos: z.number().int().min(1).max(20),
    filtroCdi: z.enum(['SIM', 'NAO']).default('SIM'), tolerancia: z.number().min(0).max(50).default(10),
  }),
  padrao: { ativos: [], janela: 126, pular: 0, quantos: 2, filtroCdi: 'SIM', tolerancia: 10 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos que concorrem', tipo: 'ativos', ajuda: 'Vazio = os ativos que estiverem na carteira.' },
    { chave: 'janela', rotulo: 'Medir o rendimento em', tipo: 'numero', sufixo: 'pregões', ajuda: '252 ≈ 12 meses, 126 ≈ 6, 63 ≈ 3.', efeito: 'Maior = troca menos; menor = segue as modas mais rápido.', sugestoes: [63, 126, 189, 252] },
    { chave: 'pular', rotulo: 'Ignorar os últimos', tipo: 'numero', sufixo: 'pregões', ajuda: 'A versão acadêmica "12−1" ignora o último mês (21), que tende a se reverter.', sugestoes: [0, 21] },
    { chave: 'quantos', rotulo: 'Ficar com os', tipo: 'numero', sufixo: 'melhores', efeito: 'Menor = mais concentrado (mais risco e mais potencial).', sugestoes: [1, 2, 3, 4] },
    {
      chave: 'filtroCdi', rotulo: 'Só entra se bater o CDI', tipo: 'opcao',
      opcoes: [{ valor: 'SIM', rotulo: 'Sim (momento duplo)' }, { valor: 'NAO', rotulo: 'Não: sempre fica com os K melhores' }],
    },
    { chave: 'tolerancia', rotulo: 'Só ajusta o peso se desviar mais de', tipo: 'numero', sufixo: '% da parte', efeito: 'Maior = menos compras e vendas pequenas.', sugestoes: [5, 10, 20] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + p.pular + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede o rendimento de ${listaAtivos(p.ativos)} nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)})${p.pular ? `, sem contar os últimos ${n(p.pular)}` : ''}.`,
        `Fica com os ${n(p.quantos)} melhores${p.filtroCdi === 'SIM' ? ' que também renderam mais que o CDI' : ''}, cada um com a mesma parte do dinheiro desses ativos.`,
        'Vende tudo dos que saíram do grupo e compra os que entraram.',
        ...(p.filtroCdi === 'SIM' ? ['Se menos ativos passarem no filtro, a parte que sobra fica no caixa rendendo CDI.'] : []),
      ],
      exemplo: [`Com R$ 90 mil em 4 ativos e ${p.quantos} melhores: cada escolhido fica com ~${reais(90000 / p.quantos)}.`],
      atencao: ['Concentra a carteira: um ativo fora do grupo é vendido inteiro (pode gerar IR).', 'Funciona melhor com ativos diferentes entre si (ações, exterior, imobiliário, ouro).'],
    };
  },
  decidir(ctx, p, mem) {
    const m = ctx.data.slice(0, 7);
    if (mem.mes === m) return [];
    const universo = new Set<string>([...((mem.universo as string[] | undefined) ?? []), ...(p.ativos.length ? p.ativos : ctx.tickersEmCarteira())]);
    if (p.ativos.length) for (const t of [...universo]) if (!p.ativos.includes(t)) universo.delete(t);
    const notas: { t: string; preco: number; ret: number }[] = [];
    for (const t of universo) {
      const f = ctx.fechamentos(t, p.janela + p.pular + 1);
      const preco = ctx.preco(t);
      if (f.length < p.janela + p.pular + 1 || !preco) continue;
      notas.push({ t, preco, ret: f[p.janela] / f[0] - 1 });
    }
    if (!notas.length || !notas.some((x) => ctx.temPregao(x.t))) return []; // espera um pregão com preço
    mem.mes = m;
    mem.universo = [...universo];
    // CDI do mesmo trecho medido nos ativos (com "ignorar os últimos", o trecho termina antes de hoje)
    const cdi = ctx.rendimentoCdiEntre(pregoesAntes(ctx.data, p.janela + p.pular), pregoesAntes(ctx.data, p.pular));
    notas.sort((a, b) => b.ret - a.ret);
    // Na primeira vez, o caixa disponível é da rotação (antes ela só usava o que ela mesma tinha vendido, e uma
    // carteira que começava em caixa nunca investia)
    if (mem.caixa === undefined) mem.caixa = ctx.caixa;
    const escolhidos = notas.slice(0, p.quantos).filter((x) => p.filtroCdi === 'NAO' || x.ret > cdi);
    const investido = notas.reduce((s, x) => s + ctx.quantidade(x.t) * x.preco, 0);
    const pote = investido + Math.min(Number(mem.caixa ?? 0), ctx.caixa);
    const parte = pote / p.quantos;
    const ordens: Ordem[] = [];
    let livre = Math.min(Number(mem.caixa ?? 0), ctx.caixa);
    const rotulo = (x: { t: string; ret: number }) => `${x.t} ${pctTxt(x.ret)}`;
    for (const x of notas) {
      const q = ctx.quantidade(x.t);
      if (escolhidos.includes(x) || !(q > 0)) continue;
      ordens.push({ tipo: 'VENDA', ticker: x.t, quantidade: q, motivo: `Rotação: ${rotulo(x)} em ${p.janela} pregões ficou fora dos ${p.quantos} melhores (CDI ${pctTxt(cdi)})` });
      livre += q * x.preco;
    }
    for (const x of escolhidos) {
      const dif = Math.floor(parte / x.preco) - Math.floor(ctx.quantidade(x.t));
      if (Math.abs(dif) * x.preco < (parte * p.tolerancia) / 100) continue;
      if (dif < 0) {
        ordens.push({ tipo: 'VENDA', ticker: x.t, quantidade: -dif, motivo: `Rotação: ${rotulo(x)}, volta ao peso de 1/${p.quantos}` });
        livre += -dif * x.preco;
      }
    }
    for (const x of escolhidos) {
      const dif = Math.floor(parte / x.preco) - Math.floor(ctx.quantidade(x.t));
      if (dif <= 0 || dif * x.preco < (parte * p.tolerancia) / 100) continue;
      const quantidade = Math.min(dif, qtdPorValor(livre, x.preco));
      if (quantidade < 1) continue;
      ordens.push({ tipo: 'COMPRA', ticker: x.t, quantidade, motivo: `Rotação: ${rotulo(x)} em ${p.janela} pregões, entre os ${p.quantos} melhores` });
      livre -= quantidade * x.preco;
    }
    mem.caixa = Math.max(0, livre);
    return ordens;
  },
};

/* Volatilidade-alvo (Moreira e Muir, 2017) */
type ParamsVol = { ativos: string[]; alvo: number; janela: number; minimo: number; tolerancia: number };
const volatilidadeAlvo: DefinicaoEstrategia<ParamsVol> = {
  tipo: 'VOLATILIDADE_ALVO',
  nome: 'Volatilidade-alvo (reduz no nervosismo)',
  descricao:
    'Uma vez por mês mede o quanto cada ativo está oscilando e ajusta a exposição para manter o risco perto de um alvo ' +
    '(Moreira e Muir, 2017): quando o mercado fica nervoso, vende parte e guarda no CDI; quando acalma, recompra.',
  schema: z.object({
    ativos: ativosOuTodos, alvo: z.number().gt(0).max(100), janela: z.number().int().min(10).max(252),
    minimo: z.number().min(0).max(100).default(0), tolerancia: z.number().min(0).max(50).default(10),
  }),
  padrao: { ativos: [], alvo: 20, janela: 21, minimo: 25, tolerancia: 10 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'alvo', rotulo: 'Volatilidade-alvo', tipo: 'numero', sufixo: '% ao ano', ajuda: 'Ibovespa costuma oscilar 20–25% ao ano; exterior em reais, 15–20%.', efeito: 'Maior = fica mais tempo 100% no ativo; menor = reduz com mais facilidade.', sugestoes: [10, 15, 20, 25, 30] },
    { chave: 'janela', rotulo: 'Medir a oscilação em', tipo: 'numero', sufixo: 'pregões', efeito: 'Menor = reage antes ao nervosismo; maior = régua mais estável.', sugestoes: [21, 42, 63] },
    { chave: 'minimo', rotulo: 'Exposição mínima', tipo: 'numero', sufixo: '% da posição', efeito: 'Maior = nunca sai muito do ativo.', sugestoes: [0, 25, 50] },
    { chave: 'tolerancia', rotulo: 'Só ajusta se mudar mais de', tipo: 'numero', sufixo: '% da posição', efeito: 'Maior = menos operações pequenas.', sugestoes: [5, 10, 20] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${listaAtivos(p.ativos)}: mede a oscilação anualizada dos últimos ${n(p.janela)} pregões.`,
        `Exposição = ${n(p.alvo)}% ÷ oscilação, entre ${n(p.minimo)}% e 100% do valor da posição (ativo + o que ela guardou no caixa).`,
        `Vende o excesso (fica no CDI) ou recompra o que falta, se a diferença passar de ${n(p.tolerancia)}% da posição.`,
      ],
      exemplo: [`Ativo oscilando ${n(p.alvo * 2)}% ao ano: fica com ${n(Math.max(p.minimo, 50))}% da posição. Oscilando ${n(p.alvo)}% ou menos: 100%.`],
      atencao: ['Reduz o tamanho das quedas, mas também deixa parte da recuperação de fora se ela vier rápida.'],
    };
  },
  decidir(ctx, p, mem) {
    const guardado = ((mem.ativos ??= {}) as Record<string, number>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of acompanhados(ctx, p.ativos, guardado)) {
      if (!ctx.temPregao(t) || !viradaDoMes(ctx, mem, t)) continue;
      const f = ctx.fechamentos(t, p.janela + 1);
      if (f.length < p.janela + 1) continue;
      const r = f.slice(1).map((x, i) => Math.log(x / f[i]));
      const md = mediaDe(r);
      const vol = Math.sqrt(r.reduce((s, x) => s + (x - md) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
      const exp = Math.min(1, Math.max(p.minimo / 100, vol > 0 ? p.alvo / 100 / vol : 1));
      const preco = ctx.preco(t)!;
      const q = Math.floor(ctx.quantidade(t));
      const fora = Math.min(guardado[t] ?? 0, caixa);
      const total = q * preco + fora;
      if (total <= 0) continue;
      const dif = Math.floor((exp * total) / preco) - q;
      if (Math.abs(dif) * preco < (total * p.tolerancia) / 100) continue;
      const motivo = `${t}: oscilação de ${pctTxt(vol)} ao ano → exposição de ${n(exp * 100, 0)}%`;
      if (dif < 0) {
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: -dif, motivo });
        guardado[t] = fora + -dif * preco;
      } else {
        const quantidade = Math.min(dif, qtdPorValor(fora, preco));
        if (quantidade < 1) continue;
        ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo });
        guardado[t] = fora - quantidade * preco;
        caixa -= quantidade * preco;
      }
    }
    return ordens;
  },
};

/* IFR curto / reversão de curto prazo (Connors e Alvarez, IFR de 2 períodos) */
type ParamsIfr = { ativos: string[]; periodo: number; entrada: number; saida: number; filtroMedia: number; percentualDoCaixa: number; maxDias: number };
/** IFR (índice de força relativa) com médias simples dos ganhos e perdas dos últimos `periodo` fechamentos. */
export function ifr(f: number[]): number | null {
  if (f.length < 2) return null;
  let ganho = 0, perda = 0;
  for (let i = 1; i < f.length; i++) {
    const d = f[i] - f[i - 1];
    if (d > 0) ganho += d;
    else perda -= d;
  }
  if (ganho + perda === 0) return 50;
  return (100 * ganho) / (ganho + perda);
}
const ifrCurto: DefinicaoEstrategia<ParamsIfr> = {
  tipo: 'IFR_CURTO',
  nome: 'IFR curto: compra o exagero de queda',
  descricao:
    'Reversão de curto prazo (Connors e Alvarez, "IFR de 2 períodos"): quando o IFR de poucos dias fica muito baixo (queda exagerada) ' +
    'e o ativo ainda está acima da média longa, compra uma parte com o caixa; vende essa parte quando o IFR volta a subir ou depois de um prazo máximo.',
  schema: z.object({
    ativos: ativosOuTodos, periodo: z.number().int().min(2).max(14), entrada: z.number().min(1).max(50), saida: z.number().min(50).max(99),
    filtroMedia: z.number().int().min(0).max(300).default(200), percentualDoCaixa: z.number().gt(0).max(100), maxDias: z.number().int().min(1).max(60).default(10),
  }),
  padrao: { ativos: [], periodo: 2, entrada: 10, saida: 70, filtroMedia: 200, percentualDoCaixa: 25, maxDias: 10 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: AJUDA_TODOS },
    { chave: 'periodo', rotulo: 'IFR de', tipo: 'numero', sufixo: 'pregões', efeito: 'Menor = mais sinais e mais rápidos.', sugestoes: [2, 3, 4] },
    { chave: 'entrada', rotulo: 'Comprar quando o IFR ficar abaixo de', tipo: 'numero', efeito: 'Menor = só em quedas bem exageradas (menos operações).', sugestoes: [5, 10, 15, 25] },
    { chave: 'saida', rotulo: 'Vender quando o IFR passar de', tipo: 'numero', efeito: 'Maior = espera mais a recuperação.', sugestoes: [50, 65, 80] },
    { chave: 'filtroMedia', rotulo: 'Só comprar acima da média de', tipo: 'numero', sufixo: 'pregões (0 = sem filtro)', efeito: 'Evita comprar quedas de ativos em tendência de baixa.', sugestoes: [0, 200] },
    { chave: 'percentualDoCaixa', rotulo: 'Comprar com', tipo: 'numero', sufixo: '% do caixa', sugestoes: [10, 25, 50] },
    { chave: 'maxDias', rotulo: 'Vender no máximo depois de', tipo: 'numero', sufixo: 'pregões', sugestoes: [5, 10, 20] },
  ],
  tickers: (p) => p.ativos,
  aquecimento: (p) => Math.max(p.filtroMedia, p.periodo + 1) + 10,
  explicar(p) {
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: calcula o IFR dos últimos ${n(p.periodo)} pregões (0 = só caiu, 100 = só subiu).`,
        `IFR abaixo de ${n(p.entrada)}${p.filtroMedia ? ` e preço acima da média de ${n(p.filtroMedia)} pregões` : ''}: compra com ${n(p.percentualDoCaixa)}% do caixa.`,
        `Vende o que comprou quando o IFR passar de ${n(p.saida)} ou depois de ${n(p.maxDias)} pregões, o que vier primeiro.`,
      ],
      exemplo: ['Ativo em alta que cai 3 dias seguidos: IFR(2) perto de 5 → compra; dois dias de alta depois, IFR acima de 70 → vende.'],
      atencao: ['Precisa de caixa para comprar (aporte, vendas ou outra estratégia).', 'Muitas operações curtas: o custo por operação pesa no resultado.'],
    };
  },
  decidir(ctx, p, mem) {
    const lotes = ((mem.lotes ??= {}) as Record<string, { q: number; desde: string }>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of acompanhados(ctx, p.ativos, lotes)) {
      if (!ctx.temPregao(t)) continue;
      const f = ctx.fechamentos(t, Math.max(p.periodo + 1, p.filtroMedia));
      const x = ifr(f.slice(-(p.periodo + 1)));
      if (x === null) continue;
      const preco = ctx.preco(t)!;
      const lote = lotes[t];
      if (lote) {
        if (x > p.saida || pregoesEntre(lote.desde, ctx.data) >= p.maxDias) {
          const quantidade = Math.min(lote.q, ctx.quantidade(t));
          if (quantidade > 0) ordens.push({ tipo: 'VENDA', ticker: t, quantidade, motivo: `${t}: IFR(${p.periodo}) ${n(x, 0)}${x > p.saida ? ` acima de ${n(p.saida)}` : `, prazo de ${p.maxDias} pregões`}: vende o que comprou` });
          delete lotes[t];
        }
        continue;
      }
      if (x >= p.entrada) continue;
      if (p.filtroMedia && (f.length < p.filtroMedia || preco < mediaDe(f.slice(-p.filtroMedia)))) continue;
      const quantidade = qtdPorValor((caixa * p.percentualDoCaixa) / 100, preco);
      if (quantidade < 1) continue;
      ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: `${t}: IFR(${p.periodo}) ${n(x, 0)} abaixo de ${n(p.entrada)}: queda exagerada` });
      lotes[t] = { q: quantidade, desde: ctx.data };
      caixa -= quantidade * preco;
    }
    return ordens;
  },
};

/* ---------- Estacionar o caixa: renda fixa negociada em bolsa no lugar do CDI do cenário ---------- */

type ParamsEstacionar = { ativo: string[]; aposta: string[]; janela: number; margem: number; reservaPct: number; minimo: number };
const estacionarCaixa: DefinicaoEstrategia<ParamsEstacionar> = {
  tipo: 'ESTACIONAR_CAIXA',
  nome: 'Estacionar o caixa em renda fixa da bolsa',
  descricao:
    'Põe o caixa que sobra num ETF de renda fixa (ex.: LFTS11, que segue o Tesouro Selic) em vez de deixá-lo rendendo o % do CDI ' +
    'do cenário. Quando outra estratégia do cenário vai comprar e falta caixa, vende o necessário do ETF no mesmo pregão. ' +
    'Opcional: uma aposta de prazo (ex.: FIXA11, prefixado, ou IMAB11, IPCA+) usada enquanto ela rende mais que o CDI.',
  schema: z
    .object({
      ativo: ativos.refine((l) => l.length === 1, 'Informe um ativo só.'),
      aposta: ativosOuTodos.refine((l) => l.length <= 1, 'No máximo um ativo de aposta.').default([]),
      janela: z.number().int().min(21).max(504).default(63),
      margem: z.number().min(-20).max(50).default(0),
      reservaPct: z.number().min(0).max(100).default(2),
      minimo: z.number().min(0).default(500),
    })
    .refine((p) => p.aposta[0] !== p.ativo[0], { message: 'A aposta precisa ser outro ativo.', path: ['aposta'] }),
  padrao: { ativo: ['LFTS11'], aposta: [], janela: 63, margem: 0, reservaPct: 2, minimo: 500 },
  campos: [
    { chave: 'ativo', rotulo: 'Onde estacionar', tipo: 'ativos', ajuda: 'Um ETF de renda fixa de liquidez diária. Ex.: LFTS11 (Tesouro Selic), LFTB11, B5P211.' },
    {
      chave: 'aposta', rotulo: 'Aposta de prazo (opcional)', tipo: 'ativos',
      ajuda: 'Ex.: FIXA11 (prefixado) ou IMAB11 (IPCA+). Ganham quando os juros caem. Vazio = sem aposta.',
    },
    {
      chave: 'janela', rotulo: 'Aposta: comparar nos últimos', tipo: 'numero', sufixo: 'pregões', ajuda: 'Só com aposta. 63 ≈ 3 meses, 126 ≈ 6.',
      efeito: 'Maior = troca menos entre a aposta e o ativo principal.', sugestoes: [21, 63, 126, 252],
    },
    { chave: 'margem', rotulo: 'Aposta: precisa render acima do CDI', tipo: 'numero', sufixo: 'p.p.', minimo: -20, efeito: 'Maior = exige mais da aposta para ficar nela.', sugestoes: [0, 1, 2] },
    {
      chave: 'reservaPct', rotulo: 'Reserva sempre em caixa', tipo: 'numero', sufixo: '% do patrimônio',
      efeito: 'Maior = mais dinheiro no CDI do cenário, menos vendas do ETF para as compras.', sugestoes: [0, 2, 5, 10],
    },
    { chave: 'minimo', rotulo: 'Estacionar a partir de', tipo: 'numero', sufixo: 'R$', ajuda: 'Sobras menores ficam no caixa (evita operações pequenas).', sugestoes: [100, 500, 2000] },
  ],
  tickers: (p) => [...p.ativo, ...p.aposta],
  aquecimento: (p) => (p.aposta.length ? p.janela + 10 : 0),
  estacionamento: (p) => [...p.ativo, ...p.aposta],
  explicar(p) {
    const [a] = p.ativo;
    const ap = p.aposta[0];
    return {
      regras: [
        `Todo pregão, o caixa acima de ${n(p.reservaPct)}% do patrimônio (se passar de ${reais(p.minimo)}) compra ${ap ? `${a} ou ${ap}` : a}.`,
        'Quando outra estratégia do cenário vai comprar e falta caixa, vende o necessário no mesmo pregão, pelo fechamento, e a compra acontece.',
        'As outras estratégias enxergam o valor estacionado como caixa: "% do caixa" e alocações continuam funcionando como antes.',
        ...(ap
          ? [`No primeiro pregão de cada mês compara quanto ${ap} rendeu nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}) com o CDI${p.margem ? ` + ${n(p.margem)} p.p.` : ''}: se rendeu mais, o dinheiro estacionado vai para ${ap}; se rendeu menos, volta para ${a}.`]
          : []),
      ],
      exemplo: [
        `Patrimônio de R$ 100.000 com R$ 30.000 em caixa: ficam ${reais(1000 * p.reservaPct)} no caixa e o resto compra ${a}. ` +
          'Se a "Compra em quedas" decidir comprar R$ 5.000, o motor vende R$ 5.000 do ETF no mesmo pregão.',
      ],
      atencao: [
        'Cada compra e venda do ETF paga o custo por operação do cenário: com custo alto e muitas compras pequenas, pode render menos que o CDI.',
        'A rentabilidade é só de preço: use ETFs que reinvestem (LFTS11, FIXA11, IMAB11, B5P211). FIIs de papel pagam rendimento e sairiam prejudicados.',
        'Aposta de prazo tem risco: prefixado e IPCA+ caem quando os juros sobem.',
        'Os resultados são antes do IR, como nas outras estratégias.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const [principal] = p.ativo;
    const aposta = p.aposta[0];
    const ordens: Ordem[] = [];
    let destino = (mem.destino as string | undefined) ?? principal;
    let motivoDestino = (mem.motivoDestino as string | undefined) ?? 'caixa acima da reserva';
    if (!aposta) destino = principal;
    else if (ctx.temPregao(aposta) && viradaDoMes(ctx, mem, aposta)) {
      const f = ctx.fechamentos(aposta, p.janela + 1);
      if (f.length >= p.janela + 1) {
        const ret = f[f.length - 1] / f[0] - 1;
        const cdi = ctx.rendimentoCdi(pregoesAntes(ctx.data, p.janela));
        destino = ret - cdi >= p.margem / 100 ? aposta : principal;
        motivoDestino = `${aposta} rendeu ${pctTxt(ret)} em ${p.janela} pregões contra ${pctTxt(cdi)} do CDI`;
      }
    }
    mem.destino = destino;
    mem.motivoDestino = motivoDestino;
    const precoDestino = ctx.preco(destino);
    if (!precoDestino) return ordens;
    // troca o que estiver no outro ativo de estacionamento
    let troca = 0;
    for (const t of [principal, aposta].filter((x): x is string => !!x && x !== destino)) {
      const q = ctx.quantidade(t);
      const preco = ctx.preco(t);
      if (q > 0 && preco && ctx.temPregao(t)) {
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo: `Troca para ${destino}: ${motivoDestino}` });
        troca += q * preco;
      }
    }
    const sobra = ctx.caixa + troca - (ctx.patrimonio * p.reservaPct) / 100;
    if (sobra >= Math.max(p.minimo, precoDestino)) {
      const q = qtdPorValor(sobra, precoDestino);
      if (q > 0) ordens.push({ tipo: 'COMPRA', ticker: destino, quantidade: q, motivo: troca > 0 ? `Troca para ${destino}: ${motivoDestino}` : `Estaciona o caixa acima de ${n(p.reservaPct)}% em ${destino}` });
    }
    return ordens;
  },
};

/* ---------- Estratégias com evidência publicada: alocadores mensais (pesos-alvo) ---------- */

/**
 * Estas três decidem a CARTEIRA INTEIRA dos ativos delas (pesos-alvo), uma vez por mês, como nos estudos. Diferente
 * das regras acima, que só agem sobre posições que já existem, elas também investem o caixa: funcionam sozinhas,
 * partindo de caixa, da carteira real ou de um cenário. O capital delas é o caixa disponível + o valor dos ativos da
 * lista (use uma fatia para separar o dinheiro delas do das outras estratégias do cenário).
 */

/** Último dia do mês `mes` (1–12, pode passar de 12 ou ficar abaixo de 1) de `ano`. */
function fimDoMes(ano: number, mes: number): string {
  return new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
}

/** Fins de mês dos `k` meses completos antes do mês de `data`, do mais antigo ao mais novo. */
export function finsDeMes(data: string, k: number): string[] {
  const ano = Number(data.slice(0, 4));
  const mes = Number(data.slice(5, 7));
  return Array.from({ length: k }, (_, i) => fimDoMes(ano, mes - k + i));
}

/** Fechamentos de fim de mês (os dos `k` meses completos antes de hoje). Null se o histórico não chega lá. */
function fechamentosMensais(ctx: ContextoDecisao, t: string, k: number): number[] | null {
  const out: number[] = [];
  for (const d of finsDeMes(ctx.data, k)) {
    const p = ctx.precoEm(t, d);
    if (!p) return null;
    out.push(p);
  }
  return out;
}

/** Primeiro pregão do mês (para a lista toda): decide uma vez por mês. */
function primeiroPregaoDoMes(ctx: ContextoDecisao, mem: Memoria, universo: string[]): boolean {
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

const seguroSchema = ativosOuTodos.refine((l) => l.length <= 1, 'No máximo um ativo seguro.').default([]);
const CAMPO_SEGURO: Campo = {
  chave: 'seguro', rotulo: 'Fora do risco, onde ficar', tipo: 'ativos',
  ajuda: 'Vazio = no caixa do cenário, rendendo o % do CDI. Ou um ETF de renda fixa (LFTS11, Tesouro Selic; IMAB11, IPCA+).',
};
const CAMPO_TOLERANCIA: Campo = {
  chave: 'tolerancia', rotulo: 'Só ajusta o que se afastar mais de', tipo: 'numero', sufixo: 'p.p. do capital',
  efeito: 'Maior = menos operações pequenas (menos custo), a carteira fica um pouco mais longe do alvo.', sugestoes: [1, 2, 5],
};
const ondeFica = (seguro: string[]) => (seguro.length ? `em ${seguro[0]}` : 'no caixa, rendendo o % do CDI do cenário');
const pesoTxt = (x: number) => `${n(x * 100, 1)}%`;

/* Tendência de 10 meses (Faber, 2007/2013) */
type ParamsTendMeses = { alocacao: { ticker: string; percentual: number }[]; meses: number; seguro: string[]; tolerancia: number };
const tendenciaMeses: DefinicaoEstrategia<ParamsTendMeses> = {
  tipo: 'TENDENCIA_MESES',
  nome: 'Alocação com tendência de 10 meses (Faber)',
  descricao:
    'Alocação tática de Mebane Faber ("A Quantitative Approach to Tactical Asset Allocation", 2007, revisto em 2013): no fim ' +
    'de cada mês, cada ativo fica com o seu peso se o fechamento do mês estiver acima da média dos últimos 10 fechamentos ' +
    'mensais; abaixo, o peso dele vai para a renda fixa. Nos estudos (1900–2012, vários países e classes), o retorno ficou ' +
    'parecido com o de manter, com cerca de metade da volatilidade e quedas máximas bem menores (2008: ~-10% contra ~-45%).',
  schema: z.object({ alocacao, meses: z.number().int().min(3).max(24), seguro: seguroSchema, tolerancia: z.number().min(0).max(20).default(2) }),
  padrao: { alocacao: [{ ticker: 'BOVA11', percentual: 34 }, { ticker: 'IVVB11', percentual: 33 }, { ticker: 'GOLD11', percentual: 33 }], meses: 10, seguro: [], tolerancia: 2 },
  campos: [
    { chave: 'alocacao', rotulo: 'Ativos e pesos', tipo: 'alocacao', ajuda: 'Peso de cada ativo quando está em tendência de alta. Use ativos diferentes entre si (Brasil, exterior, ouro, IPCA+).' },
    { chave: 'meses', rotulo: 'Média de', tipo: 'numero', sufixo: 'meses', ajuda: '10 meses é a regra do estudo (≈ média de 200 dias).', efeito: 'Maior = troca menos de lado; menor = reage antes, com mais idas e vindas.', sugestoes: [6, 8, 10, 12] },
    CAMPO_SEGURO,
    CAMPO_TOLERANCIA,
  ],
  tickers: (p) => [...p.alocacao.map((a) => a.ticker), ...p.seguro],
  aquecimento: (p) => p.meses * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${descreverAlocacao(p.alocacao)}: compara o fechamento do mês anterior com a média dos últimos ${n(p.meses)} fechamentos mensais.`,
        'Acima da média: o ativo fica com o peso dele. Abaixo: o peso vai para fora do risco.',
        `Fora do risco o dinheiro fica ${ondeFica(p.seguro)}.`,
        `Só compra ou vende o que estiver mais de ${n(p.tolerancia)} p.p. longe do alvo. As ordens executam no pregão seguinte.`,
      ],
      exemplo: [`Com R$ 100.000 e ${p.alocacao[0]?.ticker ?? 'um ativo'} abaixo da média: ${reais(1000 * (p.alocacao[0]?.percentual ?? 0))} vão para fora do risco; o resto segue nos outros ativos que estão acima.`],
      atencao: [
        'Em mercado de lado perde um pouco com entradas e saídas atrasadas; o ganho aparece nas quedas longas (2008, 2015, 2020).',
        `Precisa de ${n(p.meses)} meses de histórico antes do início para decidir desde o primeiro mês.`,
        'Use ETFs que reinvestem os proventos (BOVA11, IVVB11, SMAL11): a rentabilidade do app é só de preço.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const lista = p.alocacao.map((a) => a.ticker);
    if (!primeiroPregaoDoMes(ctx, mem, lista)) return [];
    const alvo = new Map<string, number>();
    const notas = new Map<string, string>();
    for (const a of p.alocacao) {
      const f = fechamentosMensais(ctx, a.ticker, p.meses);
      if (!f) {
        notas.set(a.ticker, 'sem histórico para a média');
        continue;
      }
      const media = mediaDe(f);
      const ultimo = f[f.length - 1];
      const acima = ultimo > media;
      notas.set(a.ticker, `fechou o mês ${acima ? 'acima' : 'abaixo'} da média de ${p.meses} meses (${pctTxt(ultimo / media - 1)})`);
      if (acima) alvo.set(a.ticker, a.percentual / 100);
    }
    return ordensPesos(ctx, lista, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      notas.has(t) ? `${t} ${notas.get(t)}: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};

/* Momento duplo (Antonacci, 2012/2014) */
type ParamsMomDuplo = { ativos: string[]; meses: number; quantos: number; seguro: string[]; tolerancia: number };
const momentoDuplo: DefinicaoEstrategia<ParamsMomDuplo> = {
  tipo: 'MOMENTO_DUPLO',
  nome: 'Momento duplo (Antonacci)',
  descricao:
    'Gary Antonacci ("Risk Premia Harvesting Through Dual Momentum", 2012; livro "Dual Momentum Investing", 2014): no fim de ' +
    'cada mês fica 100% no ativo que mais subiu nos últimos 12 meses (momento relativo), mas só se ele rendeu mais que a ' +
    'renda fixa no mesmo período (momento absoluto); senão, tudo vai para a renda fixa. Base: momento de série temporal ' +
    '(Moskowitz, Ooi e Pedersen, 2012) e relativo (Jegadeesh e Titman, 1993), testados em mais de um século de dados.',
  schema: z.object({
    ativos: ativos.refine((l) => l.length >= 1 && l.length <= 10, 'De 1 a 10 ativos.'), meses: z.number().int().min(1).max(24),
    quantos: z.number().int().min(1).max(5).default(1), seguro: seguroSchema, tolerancia: z.number().min(0).max(20).default(2),
  }).refine((p) => p.quantos <= p.ativos.length, { message: 'Ficar com mais ativos do que a lista tem.', path: ['quantos'] }),
  padrao: { ativos: ['BOVA11', 'IVVB11'], meses: 12, quantos: 1, seguro: [], tolerancia: 2 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos que concorrem', tipo: 'ativos', ajuda: 'O original usa ações dos EUA × ações do resto do mundo. Aqui: Brasil (BOVA11) × EUA em reais (IVVB11); dá para incluir SMAL11, GOLD11...' },
    { chave: 'meses', rotulo: 'Medir o rendimento em', tipo: 'numero', sufixo: 'meses', ajuda: '12 meses é o do estudo.', efeito: 'Menor = troca mais e reage antes; maior = menos trocas.', sugestoes: [6, 9, 12] },
    { chave: 'quantos', rotulo: 'Ficar com os', tipo: 'numero', sufixo: 'melhores', efeito: 'Maior = mais diversificado, menos concentrado no vencedor.', sugestoes: [1, 2] },
    CAMPO_SEGURO,
    CAMPO_TOLERANCIA,
  ],
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: (p) => p.meses * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede quanto ${listaAtivos(p.ativos)} renderam nos últimos ${n(p.meses)} meses (até o fim do mês anterior) e quanto o CDI rendeu no mesmo período.`,
        `Fica com ${p.quantos === 1 ? 'o melhor' : `os ${p.quantos} melhores`}, em partes iguais, desde que ${p.quantos === 1 ? 'ele tenha' : 'cada um tenha'} rendido mais que o CDI.`,
        `O que não passar no filtro do CDI fica ${ondeFica(p.seguro)}.`,
      ],
      exemplo: [`BOVA11 +8% e IVVB11 +20% em 12 meses, CDI +11%: fica 100% em IVVB11. Se fosse BOVA11 +8% e IVVB11 +5%: tudo ${ondeFica(p.seguro)}.`],
      atencao: [
        'Concentra: na maior parte do tempo fica num ativo só. Troca poucas vezes por ano.',
        'Nas viradas rápidas (ex.: março de 2020) entra e sai atrasado; o ganho do estudo vem de evitar as quedas longas.',
        'Use ETFs que reinvestem os proventos: a rentabilidade do app é só de preço.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const fins = finsDeMes(ctx.data, p.meses + 1);
    const cdi = ctx.rendimentoCdiEntre(fins[0], fins[fins.length - 1]);
    const notas: { t: string; ret: number }[] = [];
    for (const t of p.ativos) {
      const a = ctx.precoEm(t, fins[0]);
      const b = ctx.precoEm(t, fins[fins.length - 1]);
      if (a && b) notas.push({ t, ret: b / a - 1 });
    }
    if (!notas.length) return [];
    notas.sort((x, y) => y.ret - x.ret);
    const escolhidos = notas.slice(0, p.quantos).filter((x) => x.ret > cdi);
    const alvo = new Map(escolhidos.map((x) => [x.t, 1 / p.quantos]));
    const ret = new Map(notas.map((x) => [x.t, x.ret]));
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      ret.has(t) ? `${t} ${pctTxt(ret.get(t)!)} em ${p.meses} meses contra ${pctTxt(cdi)} do CDI: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};

/* Volatilidade-alvo da carteira (Moreira e Muir, 2017; Harvey et al., 2018) */
type ParamsVolCarteira = { alocacao: { ticker: string; percentual: number }[]; alvo: number; janela: number; maximo: number; seguro: string[]; tolerancia: number };
/** Volatilidade anualizada da carteira com os pesos `w` nos últimos `janela` retornos diários (null sem dados). */
export function volatilidadeCarteira(series: number[][], w: number[], janela: number): number | null {
  const L = Math.min(...series.map((f) => f.length)) - 1;
  if (!(L >= Math.min(20, janela))) return null;
  const k = Math.min(L, janela);
  const r: number[] = [];
  for (let j = 0; j < k; j++) {
    let x = 0;
    series.forEach((f, i) => {
      const a = f[f.length - 1 - k + j];
      const b = f[f.length - k + j];
      x += w[i] * (b / a - 1);
    });
    r.push(x);
  }
  const m = mediaDe(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
}
const volCarteira: DefinicaoEstrategia<ParamsVolCarteira> = {
  tipo: 'VOL_ALVO_CARTEIRA',
  nome: 'Carteira com volatilidade-alvo',
  descricao:
    'Mantém uma alocação, mas ajusta o tamanho dela todo mês para a oscilação da carteira ficar perto de um alvo: quando o ' +
    'mercado fica nervoso, reduz e guarda na renda fixa; quando acalma, volta. Moreira e Muir ("Volatility-Managed ' +
    'Portfolios", Journal of Finance, 2017) e Harvey et al. ("The Impact of Volatility Targeting", 2018) mostram que, em ações, ' +
    'isso melhora o retorno por unidade de risco e reduz as piores quedas, porque a oscilação alta tende a continuar e vem junto com quedas.',
  schema: z.object({
    alocacao, alvo: z.number().gt(0).max(60), janela: z.number().int().min(21).max(252), maximo: z.number().gt(0).max(100).default(100),
    seguro: seguroSchema, tolerancia: z.number().min(0).max(20).default(2),
  }),
  padrao: { alocacao: [{ ticker: 'BOVA11', percentual: 50 }, { ticker: 'IVVB11', percentual: 50 }], alvo: 12, janela: 63, maximo: 100, seguro: [], tolerancia: 2 },
  campos: [
    { chave: 'alocacao', rotulo: 'Alocação de referência', tipo: 'alocacao', ajuda: 'Os pesos quando a oscilação está no alvo ou abaixo.' },
    { chave: 'alvo', rotulo: 'Volatilidade-alvo', tipo: 'numero', sufixo: '% ao ano', ajuda: 'Ibovespa oscila ~22% ao ano; 50% Brasil + 50% EUA em reais, ~13%.', efeito: 'Maior = fica mais tempo com a alocação cheia; menor = reduz com mais facilidade.', sugestoes: [8, 10, 12, 15, 20] },
    { chave: 'janela', rotulo: 'Medir a oscilação em', tipo: 'numero', sufixo: 'pregões', ajuda: '21 ≈ 1 mês, 63 ≈ 3 meses.', efeito: 'Menor = reage antes; maior = régua mais estável, menos trocas.', sugestoes: [21, 42, 63, 126] },
    { chave: 'maximo', rotulo: 'Exposição máxima', tipo: 'numero', sufixo: '% da alocação', ajuda: 'Sem alavancagem: 100% é a alocação cheia.' },
    CAMPO_SEGURO,
    CAMPO_TOLERANCIA,
  ],
  tickers: (p) => [...p.alocacao.map((a) => a.ticker), ...p.seguro],
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede a oscilação anualizada de ${descreverAlocacao(p.alocacao)} nos últimos ${n(p.janela)} pregões.`,
        `Exposição = ${n(p.alvo)}% ÷ oscilação, no máximo ${n(p.maximo)}%: cada ativo fica com o peso dele × a exposição.`,
        `O que sobra fica ${ondeFica(p.seguro)}. Só ajusta o que se afastar mais de ${n(p.tolerancia)} p.p.`,
      ],
      exemplo: [`Oscilação de ${n(p.alvo * 2)}% ao ano: fica com metade da alocação. Oscilação de ${n(p.alvo)}% ou menos: alocação cheia.`],
      atencao: ['Reduz as piores quedas, mas numa recuperação em V volta atrasado.', 'Não alavanca: abaixo do alvo, fica só com a alocação cheia.'],
    };
  },
  decidir(ctx, p, mem) {
    const lista = p.alocacao.map((a) => a.ticker);
    if (!primeiroPregaoDoMes(ctx, mem, lista)) return [];
    const series = lista.map((t) => ctx.fechamentos(t, p.janela + 1));
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    const vol = volatilidadeCarteira(series, p.alocacao.map((a) => a.percentual / soma), p.janela);
    if (vol === null) return [];
    const exp = Math.min(p.maximo / 100, vol > 0 ? p.alvo / 100 / vol : 1);
    const alvo = new Map(p.alocacao.map((a) => [a.ticker, (a.percentual / 100) * exp]));
    return ordensPesos(ctx, lista, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      `Oscilação da carteira ${pctTxt(vol)} ao ano → exposição ${n(exp * 100, 0)}%: ${t} com ${pesoTxt(peso)}`);
  },
};

/* Paridade de risco com filtro de tendência (Qian, 2005; Asness, Frazzini e Pedersen, 2012; Faber, 2007) */
type ParamsParidade = { ativos: string[]; janela: number; filtroMeses: number; seguro: string[]; tolerancia: number };
/** Volatilidade anualizada dos retornos diários de uma série de fechamentos (null com menos de 20 retornos). */
function volatilidadeSerie(f: number[]): number | null {
  if (f.length < 21) return null;
  const r = f.slice(1).map((x, i) => x / f[i] - 1);
  const m = mediaDe(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
}
const paridadeRisco: DefinicaoEstrategia<ParamsParidade> = {
  tipo: 'PARIDADE_RISCO',
  nome: 'Paridade de risco com tendência',
  descricao:
    'Divide o dinheiro para que cada ativo contribua com o mesmo risco: quem oscila menos recebe mais (peso proporcional a ' +
    '1 ÷ volatilidade). Base: paridade de risco (Qian, 2005; Asness, Frazzini e Pedersen, "Leverage Aversion and Risk ' +
    'Parity", 2012), que nos estudos rende parecido com a carteira de pesos iguais com bem menos oscilação. Opcionalmente, ' +
    'como na regra de Faber (2007), o ativo abaixo da média de N meses fica de fora e o peso dele vai para a renda fixa.',
  schema: z.object({
    ativos: ativos.refine((l) => l.length >= 2 && l.length <= 10, 'De 2 a 10 ativos.'),
    janela: z.number().int().min(21).max(252), filtroMeses: z.number().int().min(0).max(24).default(10),
    seguro: seguroSchema, tolerancia: z.number().min(0).max(20).default(2),
  }),
  padrao: { ativos: ['BOVA11', 'IVVB11', 'GOLD11'], janela: 63, filtroMeses: 10, seguro: [], tolerancia: 2 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos', tipo: 'ativos', ajuda: 'Use ativos diferentes entre si: Brasil, exterior, ouro, IPCA+ (IMAB11).' },
    { chave: 'janela', rotulo: 'Medir a oscilação em', tipo: 'numero', sufixo: 'pregões', ajuda: '63 ≈ 3 meses.', efeito: 'Menor = pesos mudam mais rápido; maior = pesos mais estáveis.', sugestoes: [21, 63, 126, 252] },
    { chave: 'filtroMeses', rotulo: 'Filtro de tendência', tipo: 'numero', sufixo: 'meses (0 = sem filtro)', ajuda: 'O ativo abaixo da média dos últimos N fechamentos mensais fica de fora.', efeito: 'Com filtro: perde menos nas quedas longas, com algumas entradas atrasadas.', sugestoes: [0, 6, 10, 12] },
    CAMPO_SEGURO,
    CAMPO_TOLERANCIA,
  ],
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: (p) => Math.max(p.janela + 10, p.filtroMeses * 23 + 25),
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede a oscilação anualizada de ${listaAtivos(p.ativos)} nos últimos ${n(p.janela)} pregões.`,
        'Peso de cada ativo = (1 ÷ oscilação dele) ÷ soma de (1 ÷ oscilação) de todos: quem oscila menos recebe mais.',
        p.filtroMeses
          ? `Ativo com o fechamento do mês abaixo da média dos últimos ${n(p.filtroMeses)} meses fica de fora; o peso dele vai ${ondeFica(p.seguro)}.`
          : 'Sem filtro de tendência: todos ficam sempre com o peso de risco.',
        `Só ajusta o que se afastar mais de ${n(p.tolerancia)} p.p. As ordens executam no pregão seguinte.`,
      ],
      exemplo: ['BOVA11 oscilando 24% ao ano e IVVB11 12%: IVVB11 recebe o dobro do peso de BOVA11 (≈ 67% contra 33%).'],
      atencao: ['Favorece os ativos calmos: num ano de alta forte da bolsa brasileira, fica atrás de quem está só em BOVA11.', 'Use ETFs que reinvestem os proventos: a rentabilidade do app é só de preço.'],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const inv = new Map<string, number>();
    const notas = new Map<string, string>();
    for (const t of p.ativos) {
      const vol = volatilidadeSerie(ctx.fechamentos(t, p.janela + 1));
      if (!vol || !(vol > 0)) continue;
      inv.set(t, 1 / vol);
      notas.set(t, `oscila ${pctTxt(vol).replace('+', '')} ao ano`);
    }
    if (!inv.size) return [];
    const soma = [...inv.values()].reduce((s, x) => s + x, 0);
    const alvo = new Map<string, number>();
    for (const [t, x] of inv) {
      if (p.filtroMeses) {
        const f = fechamentosMensais(ctx, t, p.filtroMeses);
        if (!f || f[f.length - 1] <= mediaDe(f)) {
          notas.set(t, `${notas.get(t)}, ${f ? 'abaixo' : 'sem histórico para'} a média de ${p.filtroMeses} meses`);
          continue;
        }
      }
      alvo.set(t, x / soma);
    }
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      notas.has(t) ? `${t} ${notas.get(t)}: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};

/* Momento acelerado 13612W (Keller e Keuning, "Breadth Momentum and Vigilant Asset Allocation", 2017) */
type ParamsMomAcel = { ativos: string[]; quantos: number; seguro: string[]; tolerancia: number };
const momentoAcelerado: DefinicaoEstrategia<ParamsMomAcel> = {
  tipo: 'MOMENTO_ACELERADO',
  nome: 'Momento acelerado (13612W)',
  descricao:
    'Versão rápida do momento duplo: a nota de cada ativo mistura o rendimento de 1, 3, 6 e 12 meses, com mais peso no ' +
    'recente (12×1m + 4×3m + 2×6m + 1×12m). Fica com os melhores, desde que a nota deles bata a mesma nota do CDI; senão, ' +
    'renda fixa. Keller e Keuning ("Breadth Momentum and Vigilant Asset Allocation", 2017) mostram que essa nota reage ' +
    'antes nas viradas que a de 12 meses, com quedas máximas menores nos testes de 1925 a 2015.',
  schema: z.object({
    ativos: ativos.refine((l) => l.length >= 1 && l.length <= 10, 'De 1 a 10 ativos.'),
    quantos: z.number().int().min(1).max(5).default(1), seguro: seguroSchema, tolerancia: z.number().min(0).max(20).default(2),
  }).refine((p) => p.quantos <= p.ativos.length, { message: 'Ficar com mais ativos do que a lista tem.', path: ['quantos'] }),
  padrao: { ativos: ['BOVA11', 'IVVB11', 'GOLD11'], quantos: 1, seguro: [], tolerancia: 2 },
  campos: [
    { chave: 'ativos', rotulo: 'Ativos que concorrem', tipo: 'ativos', ajuda: 'Brasil (BOVA11, SMAL11), exterior (IVVB11, NASD11), ouro (GOLD11)...' },
    { chave: 'quantos', rotulo: 'Ficar com os', tipo: 'numero', sufixo: 'melhores', efeito: 'Maior = mais diversificado, menos concentrado no vencedor.', sugestoes: [1, 2, 3] },
    CAMPO_SEGURO,
    CAMPO_TOLERANCIA,
  ],
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: () => 12 * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: nota de cada um de ${listaAtivos(p.ativos)} = 12 × rendimento de 1 mês + 4 × 3 meses + 2 × 6 meses + 1 × 12 meses (até o fim do mês anterior).`,
        `Fica com ${p.quantos === 1 ? 'o de maior nota' : `os ${p.quantos} de maior nota, em partes iguais`}, se a nota bater a mesma conta feita com o CDI.`,
        `O que não passar fica ${ondeFica(p.seguro)}.`,
      ],
      exemplo: ['IVVB11 +2% em 1 mês, +5% em 3, +9% em 6 e +20% em 12: nota 12×2 + 4×5 + 2×9 + 20 = 82.'],
      atencao: ['Troca mais que o momento de 12 meses: veja os custos por operação do cenário.', 'Concentra nos vencedores recentes: numa virada brusca pode trocar no pior momento.'],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const fins = finsDeMes(ctx.data, 13); // fins[12] = fim do mês anterior; fins[12-k] = k meses antes
    const fim = fins[12];
    const nota = (ret: (k: number) => number | null) => {
      const r = [1, 3, 6, 12].map(ret);
      return r.some((x) => x === null) ? null : 12 * r[0]! + 4 * r[1]! + 2 * r[2]! + r[3]!;
    };
    const notaCdi = nota((k) => ctx.rendimentoCdiEntre(fins[12 - k], fim));
    const notas: { t: string; v: number }[] = [];
    for (const t of p.ativos) {
      const b = ctx.precoEm(t, fim);
      const v = b ? nota((k) => { const a = ctx.precoEm(t, fins[12 - k]); return a ? b / a - 1 : null; }) : null;
      if (v !== null) notas.push({ t, v });
    }
    if (!notas.length) return [];
    notas.sort((x, y) => y.v - x.v);
    const escolhidos = notas.slice(0, p.quantos).filter((x) => x.v > (notaCdi ?? 0));
    const alvo = new Map(escolhidos.map((x) => [x.t, 1 / p.quantos]));
    const nt = new Map(notas.map((x) => [x.t, x.v]));
    const txt = (v: number) => n(v * 100, 1);
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      nt.has(t) ? `${t} nota ${txt(nt.get(t)!)} contra ${txt(notaCdi ?? 0)} do CDI: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};

export const ESTRATEGIAS: DefinicaoEstrategia<any>[] = [
  buyAndHold, rebalanceamento, compraEmQuedas, forcaDoMovimento, vendaEscalonada, realizarAcimaCdi, seguirTendencia, aportes,
  mediaMovel, momentoAbsoluto, rotacaoMomento, volatilidadeAlvo, ifrCurto, estacionarCaixa,
  tendenciaMeses, momentoDuplo, volCarteira, paridadeRisco, momentoAcelerado,
]; // eslint-disable-line @typescript-eslint/no-explicit-any

export function definicao(tipo: string): DefinicaoEstrategia<unknown> {
  const d = ESTRATEGIAS.find((e) => e.tipo === tipo);
  if (!d) throw Object.assign(new Error(`Estratégia desconhecida: ${tipo}`), { status: 400 });
  return d as DefinicaoEstrategia<unknown>;
}

/* ---------- Motor ---------- */

/**
 * Estratégias de sinal com lista de ativos: compram só nos ativos escolhidos, mas a regra de VENDA vale também para os
 * outros ativos que estiverem na carteira. (Rotação e volatilidade-alvo dividem a carteira entre os escolhidos; compra
 * em quedas não vende.)
 */
const VENDE_FORA_DA_LISTA = new Set(['VENDA_ESCALONADA', 'REALIZAR_ACIMA_CDI', 'SEGUIR_TENDENCIA', 'FORCA_MOVIMENTO', 'MEDIA_MOVEL', 'MOMENTO_ABSOLUTO', 'IFR_CURTO']);

/** Ordens da estratégia: as dela e, para os ativos da carteira fora da lista dela, só as vendas. */
function decidirComVendas(d: DefinicaoEstrategia<unknown>, ctx: ContextoDecisao, params: unknown, mem: Memoria): Ordem[] {
  const ordens = d.decidir(ctx, params, mem);
  const lista = (params as { ativos?: unknown }).ativos;
  if (!VENDE_FORA_DA_LISTA.has(d.tipo) || !Array.isArray(lista) || !lista.length) return ordens;
  const outros = ctx.tickersEmCarteira().filter((t) => !lista.includes(t));
  if (!outros.length) return ordens;
  // memória à parte: a das escolhidas não se mistura (algumas limpam o estado de quem saiu da lista)
  const memOutros = (mem.vendaForaDaLista ??= {}) as Memoria;
  const vendas = d.decidir(ctx, { ...(params as object), ativos: outros }, memOutros).filter((o) => o.tipo === 'VENDA');
  return [...ordens, ...vendas];
}

export interface MemoriaExecucao {
  estado: Memoria;
  pendentes: Ordem[];
}

export interface EstrategiaEmExecucao {
  /** id da estratégia no cenário (vai para cada operação gerada). */
  id: number;
  definicao: DefinicaoEstrategia<unknown>;
  parametros: unknown;
  memoria: MemoriaExecucao | null;
  /** Primeiro pregão em que a estratégia decide. */
  desde: string;
}

export interface ResultadoExecucaoMultipla {
  novas: OperacaoVirtual[];
  /**
   * As operações recebidas como de fato entraram no cenário: as da carteira real depois do início são acertadas ao que
   * as estratégias já fizeram (ver `executarEstrategias`). Use esta lista, e não a recebida, para refazer o cenário.
   */
  operacoes: OperacaoVirtual[];
  memorias: Map<number, MemoriaExecucao>;
  processadoAte: string | null;
  diasProcessados: number;
  /** Avisos das fatias (ex.: fatia maior que o caixa livre). */
  avisos: string[];
}

/**
 * Executa várias estratégias sobre o MESMO cenário (mesmo caixa e posições), pregão a pregão:
 *   1) cada estratégia executa, no fechamento de hoje, as ordens que decidiu antes (vendas primeiro);
 *   2) cada estratégia (a partir do seu `desde`) decide com o fechamento de hoje; as ordens vão para o próximo pregão.
 * A ordem da lista define a prioridade quando duas disputam o mesmo caixa. Cada operação leva o id da estratégia.
 *
 * O que a carteira real fez depois do início (cenário que acompanha a real) entra sobre a posição DO CENÁRIO, que as
 * estratégias podem já ter mudado: uma venda da real só vende o que o cenário ainda tem (se uma estratégia já vendeu
 * tudo, não vende de novo); o acerto de um evento da B3 (desdobramento...) vale na proporção do que sobrou, sem
 * recriar a posição vendida; o dinheiro que saiu da real sai igual (limitado ao caixa), como em "sem estratégias".
 */
export function executarEstrategias(a: {
  estrategias: EstrategiaEmExecucao[];
  operacoes: OperacaoVirtual[];
  cdi: IndiceCdi;
  /** CDI 100% para as estratégias compararem (o `cdi` acima é o rendimento do caixa, que pode ser outro %). */
  cdiReferencia?: IndiceCdi;
  precos: TabelaPrecos;
  inicio: string;
  processadoAte: string | null;
  ate: string;
  custoOperacaoPct: number;
  /**
   * Carência do dinheiro das vendas (0 = sem): o valor de cada venda só volta a comprar depois de liquidar (D+2) e
   * ficar esses dias corridos no caixa rendendo CDI. Até lá as estratégias não o enxergam como caixa para compras.
   */
  carenciaVendaDias?: number;
  /**
   * Valor mínimo (R$) de cada compra ou venda das estratégias (0 = sem): ordens menores são descartadas, para não
   * encher o cenário de operações pequenas (ruído). A venda que zera a posição passa sempre (senão sobraria um resto
   * que nunca sai). Resgates do caixa estacionado e aportes não entram na regra.
   */
  valorMinimoOperacao?: number;
  /**
   * Fatias do patrimônio (de todas as estratégias do cenário que têm uma, ativas ou não). Cada estratégia com fatia
   * decide e opera só com o caixa e as posições dela; as sem fatia dividem o resto (a parte livre).
   */
  fatias?: Fatia[];
}): ResultadoExecucaoMultipla {
  const cdiRef = a.cdiReferencia ?? a.cdi;
  const est = a.estrategias.map((e) => ({
    ...e,
    params: e.definicao.schema.parse(e.parametros),
    mem: e.memoria
      ? { estado: structuredClone(e.memoria.estado ?? {}), pendentes: [...(e.memoria.pendentes ?? [])] }
      : ({ estado: {}, pendentes: [] } as MemoriaExecucao),
  }));
  const ops = ordenarOps(a.operacoes);
  const carteira = new CarteiraFatiada(a.cdi, a.fatias ?? [], a.precos);
  const novas: OperacaoVirtual[] = [];
  let i = 0;
  let processadoAte = a.processadoAte;
  let diasProcessados = 0;
  const fatorCusto = 1 + a.custoOperacaoPct / 100;
  const carencia = a.carenciaVendaDias ?? 0;
  const minimo = a.valorMinimoOperacao ?? 0;
  const vendas: { parte: number; libera: string; valor: number }[] = [];
  // Estratégias que estacionam o caixa num ativo: o valor estacionado conta como caixa para as outras da mesma parte
  const estac = est
    .filter((e) => e.definicao.estacionamento)
    .map((e) => ({ id: e.id, tickers: new Set(e.definicao.estacionamento!(e.params)) }));
  const idsEstac = new Set(estac.map((x) => x.id));
  const estacDaParte = (estrategiaId: number) => {
    const parte = carteira.dono(estrategiaId);
    return estac.filter((x) => x.id !== estrategiaId && carteira.dono(x.id) === parte);
  };
  const tickersEstacionados = (estrategiaId: number) => new Set(estacDaParte(estrategiaId).flatMap((x) => [...x.tickers]));
  const valorEstacionado = (d: string, estrategiaId: number) => {
    const livro = carteira.livroDe(estrategiaId);
    let v = 0;
    for (const t of tickersEstacionados(estrategiaId)) v += livro.quantidade(t) * (a.precos.em(t, d) ?? 0);
    return v;
  };
  /** Operações recebidas que mudaram (ou saíram: null) ao entrar no cenário. */
  const ajustadas = new Map<OperacaoVirtual, OperacaoVirtual | null>();
  const real = { dia: '', fracao: new Map<string, number>(), vendido: 0, mantido: 0 };
  const escalar = (o: OperacaoVirtual, q: number): OperacaoVirtual | null => {
    if (!(q > 1e-6)) return null;
    if (Math.abs(q - o.quantidade) <= 1e-6) return o;
    const f = q / o.quantidade;
    return {
      ...o, quantidade: roundQ(q), valor: Math.max(0.01, round2(o.valor * f)), taxas: round2(o.taxas * f),
      ...(o.custo != null ? { custo: round2(o.custo * f) } : {}),
    };
  };
  /** Acerta uma operação da carteira real (depois do início) à posição e ao caixa atuais do cenário. */
  const ajustarReal = (o: OperacaoVirtual): OperacaoVirtual | null => {
    if (o.tipo === 'RETIRADA' && o.data > a.inicio) {
      // o dinheiro sai do caixa; o que faltar vem do caixa estacionado; sem caixa nenhum, sai só o que houver
      const v = Math.min(o.valor, Math.floor(carteira.global.caixa * 100 + 1e-6) / 100);
      return v > 0.005 ? (v === o.valor ? o : { ...o, valor: round2(v) }) : null;
    }
    if (o.origem !== 'CLONE' || o.data <= a.inicio) return o;
    if (o.data !== real.dia) Object.assign(real, { dia: o.data, fracao: new Map(), vendido: 0, mantido: 0 });
    const t = o.ticker ?? '';
    const ajuste = o.motivo === MOTIVO_AJUSTE_REAL;
    if (o.tipo === 'VENDA') {
      const tem = carteira.global.quantidade(t);
      if (!ajuste) return escalar(o, Math.min(o.quantidade, tem));
      // evento da B3: o acerto vale para tudo o que o cenário tem do ativo (mais ou menos que a carteira real)
      const f = o.quantidade > 0 ? tem / o.quantidade : 0;
      real.fracao.set(t, f);
      real.vendido += o.valor;
      real.mantido += o.valor * f;
      return escalar(o, tem);
    }
    if (o.tipo === 'COMPRA' && ajuste) {
      // mesma proporção do acerto de venda do ativo (ou, numa conversão, dos acertos de venda do dia)
      const f = real.fracao.get(t) ?? (real.vendido > 0 ? real.mantido / real.vendido : 1);
      return escalar(o, o.quantidade * f);
    }
    return o;
  };
  const anotarVenda = (o: OperacaoVirtual) => {
    // o resgate do caixa estacionado não tem carência: é o próprio caixa mudando de lugar
    // vendas da carteira real (cenário que acompanha a real): o dinheiro sai do cenário no mesmo dia
    if (carencia > 0 && o.tipo === 'VENDA' && o.origem !== 'CLONE' && !(o.estrategiaId != null && idsEstac.has(o.estrategiaId))) vendas.push({ parte: carteira.dono(o.estrategiaId), libera: liberacaoDaVenda(o.data, carencia), valor: o.valor - o.taxas });
  };
  /** Caixa que a estratégia pode usar em compras em `d`: o da parte dela menos o das vendas ainda na carência. */
  const caixaLivre = (d: string, estrategiaId: number) => {
    const parte = carteira.dono(estrategiaId);
    const caixa = carteira.livroDe(estrategiaId).caixa;
    if (!carencia) return caixa;
    const preso = vendas.reduce((s, v) => (v.parte === parte && v.libera > d ? s + v.valor : s), 0);
    return Math.max(0, caixa - preso);
  };
  /** Vende do caixa estacionado (da mesma parte) o que falta para a compra de `estrategiaId` em `d`. */
  const resgatar = (d: string, estrategiaId: number, falta: number, motivo: string) => {
    for (const x of estacDaParte(estrategiaId)) {
      const livro = carteira.livroDe(x.id);
      for (const t of x.tickers) {
        if (!(falta > 0.005)) return;
        const tem = livro.quantidade(t);
        const preco = a.precos.exato(t, d);
        if (!(tem > 0) || preco === null) continue;
        const q = Math.min(tem, Math.ceil(falta / (preco * (1 - a.custoOperacaoPct / 100))));
        const valor = round2(q * preco);
        const op: OperacaoVirtual = {
          data: d, tipo: 'VENDA', ticker: t, quantidade: q, preco, valor,
          taxas: round2((valor * a.custoOperacaoPct) / 100), origem: 'ESTRATEGIA', estrategiaId: x.id, motivo,
        };
        if (!carteira.aplicar(op)) {
          novas.push(op);
          falta -= op.valor - op.taxas;
        }
      }
    }
  };

  /** A carteira real trouxe o acerto de um evento da B3 para o ativo perto de `d` (até 10 dias corridos). */
  const ajustesReais = a.operacoes.filter((o) => o.motivo === MOTIVO_AJUSTE_REAL && o.ticker);
  const temAjusteReal = (t: string, d: string) => {
    const t0 = Date.parse(d);
    return ajustesReais.some((o) => o.ticker === t && Math.abs(Date.parse(o.data) - t0) <= 10 * 86_400_000);
  };
  const diaAnterior = (d: string) => new Date(Date.parse(d) - 86_400_000).toISOString().slice(0, 10);

  for (const d of diasUteis(a.inicio, a.ate)) {
    while (i < ops.length && ops[i].data <= d) {
      const original = ops[i++];
      if (original.tipo === 'RETIRADA' && estac.length) {
        const falta = original.valor - carteira.global.caixa;
        if (falta > 0.005) resgatar(d, original.estrategiaId ?? 0, falta, 'Resgate do caixa estacionado para a retirada');
      }
      const op = ajustarReal(original);
      if (op !== original) ajustadas.set(original, op);
      if (!op) continue;
      anotarVenda(op);
      carteira.aplicar(op);
    }
    carteira.avancar(d);
    if (processadoAte && d <= processadoAte) continue;

    // 0) desdobramento/grupamento visto na série de preços: ajusta as cotas do cenário (o valor não muda) e as ordens
    //    pendentes. Se a carteira real já trouxe o acerto do evento (cenário que acompanha a real), não faz de novo.
    for (const ev of a.precos.eventosEm(d)) {
      const t = ev.ticker;
      if (temAjusteReal(t, d)) continue;
      const antes = a.precos.em(t, diaAnterior(d));
      if (!antes) continue;
      const rotulo = ev.fator >= 1 ? `desdobramento 1→${n(ev.fator)}` : `grupamento ${n(1 / ev.fator)}→1`;
      const motivo = `${t}: ${rotulo} visto na cotação (ajuste de posição, valor igual)`;
      for (const [parte, livro] of carteira.partes) {
        const q = livro.quantidade(t);
        if (!(q > 1e-6)) continue;
        const valor = round2(q * antes);
        if (!(valor > 0)) continue;
        const custo = round2(livro.precoMedio(t) * q);
        const qNova = roundQ(q * ev.fator);
        const estrategiaId = parte === 0 ? null : parte;
        const venda: OperacaoVirtual = { data: d, tipo: 'VENDA', ticker: t, quantidade: q, preco: antes, valor, taxas: 0, origem: 'ESTRATEGIA', estrategiaId, motivo };
        const compra: OperacaoVirtual = { data: d, tipo: 'COMPRA', ticker: t, quantidade: qNova, preco: valor / qNova, valor, taxas: 0, custo, origem: 'ESTRATEGIA', estrategiaId, motivo };
        if (!carteira.aplicar(venda)) {
          novas.push(venda);
          if (!carteira.aplicar(compra)) novas.push(compra);
        }
      }
      for (const e of est) for (const o of e.mem.pendentes) if (o.ticker === t && o.tipo !== 'APORTE') o.quantidade = Math.max(1, Math.floor(o.quantidade * ev.fator));
    }

    // 1) execução das ordens pendentes de todas as estratégias: aportes, depois vendas, depois compras
    const fila = est.flatMap((e) => e.mem.pendentes.map((o, k) => ({ e, o, k })));
    // as compras de quem estaciona o caixa vão por último: as outras estratégias têm prioridade sobre o dinheiro
    const ultima = (x: { e: (typeof est)[number]; o: Ordem }) => (x.o.tipo === 'COMPRA' && idsEstac.has(x.e.id) ? 1 : 0);
    fila.sort((x, y) => PRIORIDADE_ORDEM[x.o.tipo] - PRIORIDADE_ORDEM[y.o.tipo] || ultima(x) - ultima(y) || est.indexOf(x.e) - est.indexOf(y.e) || x.k - y.k);
    const aindaPendentes = new Map(est.map((e) => [e, [] as Ordem[]]));
    for (const { e, o } of fila) {
      {
        if (o.tipo === 'APORTE') {
          const valor = round2(o.valor ?? 0);
          if (valor > 0) {
            const op: OperacaoVirtual = {
              data: d, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor, taxas: 0, origem: 'ESTRATEGIA', estrategiaId: e.id, motivo: o.motivo,
            };
            if (!carteira.aplicar(op)) novas.push(op);
          }
          continue;
        }
        const preco = a.precos.exato(o.ticker, d);
        if (preco === null) {
          aindaPendentes.get(e)!.push(o);
          continue;
        }
        // compra que nem pedindo tudo chega ao mínimo: descarta antes de resgatar caixa estacionado à toa
        if (minimo > 0 && o.tipo === 'COMPRA' && Math.floor(o.quantidade) * preco < minimo) continue;
        if (o.tipo === 'COMPRA' && !idsEstac.has(e.id)) {
          const falta = Math.floor(o.quantidade) * preco * fatorCusto - caixaLivre(d, e.id);
          if (falta > 0) resgatar(d, e.id, falta, `Resgate do caixa estacionado para a compra de ${o.ticker}`);
        }
        const q =
          o.tipo === 'VENDA'
            ? Math.min(o.quantidade, carteira.livroDe(e.id).quantidade(o.ticker)) // vender tudo pode envolver fração (carteira clonada)
            : Math.min(Math.floor(o.quantidade), Math.floor(caixaLivre(d, e.id) / (preco * fatorCusto)));
        if (!(q > 0)) continue;
        const valor = round2(q * preco);
        if (valor < minimo && !(o.tipo === 'VENDA' && q >= carteira.livroDe(e.id).quantidade(o.ticker) - 1e-6)) continue;
        const op: OperacaoVirtual = {
          data: d, tipo: o.tipo, ticker: o.ticker, quantidade: q, preco, valor,
          taxas: round2((valor * a.custoOperacaoPct) / 100), origem: 'ESTRATEGIA', estrategiaId: e.id, motivo: o.motivo,
        };
        if (!carteira.aplicar(op)) {
          novas.push(op);
          anotarVenda(op);
        }
      }
    }
    for (const e of est) e.mem.pendentes = aindaPendentes.get(e)!;

    // 2) decisões com o fechamento de hoje
    for (const e of est) {
      if (d < e.desde) continue;
      const livro = carteira.livroDe(e.id);
      const escondidos = tickersEstacionados(e.id);
      const ctx: ContextoDecisao = {
        data: d,
        caixa: caixaLivre(d, e.id) + valorEstacionado(d, e.id),
        patrimonio: livro.patrimonio((t) => a.precos.em(t, d)),
        quantidade: (t) => livro.quantidade(t),
        precoMedio: (t) => livro.precoMedio(t),
        tickersEmCarteira: () => [...livro.posicoes.keys()].filter((t) => !escondidos.has(t)),
        preco: (t) => a.precos.em(t, d),
        temPregao: (t) => a.precos.exato(t, d) !== null,
        // séries na base de preço de hoje: um desdobramento não parece queda para as médias, o momento e a volatilidade
        precoEm: (t, x) => a.precos.emAjustado(t, x <= d ? x : d, d),
        fechamentos: (t, k) => a.precos.ultimosAjustados(t, d, k),
        rendimentoCdi: (de) => cdiRef.fator(de, d) - 1,
        rendimentoCdiEntre: (de, ate) => cdiRef.fator(de, ate <= d ? ate : d) - 1,
      };
      e.mem.pendentes.push(...decidirComVendas(e.definicao, ctx, e.params, e.mem.estado));
    }
    processadoAte = d;
    diasProcessados++;
  }
  const operacoes = a.operacoes.flatMap((o) => {
    const x = ajustadas.has(o) ? ajustadas.get(o)! : o;
    return x ? [x] : [];
  });
  return { novas, operacoes, memorias: new Map(est.map((e) => [e.id, e.mem])), processadoAte, diasProcessados, avisos: [...new Set(carteira.avisos)] };
}

export interface ResultadoExecucao {
  novas: OperacaoVirtual[];
  memoria: MemoriaExecucao;
  processadoAte: string | null;
  diasProcessados: number;
}

/** Uma estratégia só (mantido para testes e usos simples). */
export function executarEstrategia(a: {
  definicao: DefinicaoEstrategia<unknown>;
  parametros: unknown;
  memoria: MemoriaExecucao | null;
  operacoes: OperacaoVirtual[]; // já gravadas (todas as origens)
  cdi: IndiceCdi;
  precos: TabelaPrecos;
  inicio: string;
  processadoAte: string | null;
  ate: string; // último pregão fechado
  custoOperacaoPct: number;
}): ResultadoExecucao {
  const r = executarEstrategias({
    estrategias: [{ id: 0, definicao: a.definicao, parametros: a.parametros, memoria: a.memoria, desde: a.inicio }],
    operacoes: a.operacoes, cdi: a.cdi, precos: a.precos, inicio: a.inicio, processadoAte: a.processadoAte,
    ate: a.ate, custoOperacaoPct: a.custoOperacaoPct,
  });
  return {
    novas: r.novas.map(({ estrategiaId: _id, ...o }) => o),
    memoria: r.memorias.get(0)!,
    processadoAte: r.processadoAte,
    diasProcessados: r.diasProcessados,
  };
}

/* ---------- Otimização: combinações de parâmetros ---------- */

export interface Combinacao {
  parametros: Record<string, unknown>;
  /** Posição de cada parâmetro variado na lista de valores (para achar vizinhos). */
  indices: Record<string, number>;
}

/**
 * Todas as combinações dos valores sugeridos dos parâmetros numéricos (os outros ficam como em `base`).
 * Acima de `maximo`, escolhe uma amostra espalhada e determinística (sempre a mesma).
 */
/** Parâmetros que trazem dinheiro novo: não entram na busca (o otimizador compara estratégias com o mesmo capital). */
const NAO_OTIMIZAR = new Set(['aportePorCompra', 'valorMensal', 'extraValor', 'valorEntrada', /* ajuste fino da força */ 'base', 'intervalo']);

export function gerarCombinacoes(d: DefinicaoEstrategia<unknown>, base: Record<string, unknown>, maximo = 400): Combinacao[] {
  const variar = d.campos.filter((c) => c.tipo === 'numero' && c.sugestoes && c.sugestoes.length > 1 && !NAO_OTIMIZAR.has(c.chave));
  let combos: Combinacao[] = [{ parametros: { ...base }, indices: {} }];
  for (const c of variar) {
    const prox: Combinacao[] = [];
    for (const k of combos) c.sugestoes!.forEach((v, i) => prox.push({ parametros: { ...k.parametros, [c.chave]: v }, indices: { ...k.indices, [c.chave]: i } }));
    combos = prox;
  }
  const validas = combos.filter((k) => d.schema.safeParse(k.parametros).success);
  if (validas.length <= maximo) return validas;
  // amostra espalhada: passo fixo com deslocamento (determinístico)
  const passo = validas.length / maximo;
  return Array.from({ length: maximo }, (_, i) => validas[Math.floor(i * passo + passo / 2)]);
}


/**
 * As operações de partida mais os acertos de desdobramento/grupamento vistos na série de preços: é a carteira "sem
 * estratégias" (manter a partida). Sem isso, um desdobramento derrubaria a linha de comparação pela metade.
 */
export function comEventosDaSerie(a: { operacoes: OperacaoVirtual[]; cdi: IndiceCdi; precos: TabelaPrecos; inicio: string; ate: string }): OperacaoVirtual[] {
  const r = executarEstrategias({ estrategias: [], operacoes: a.operacoes, cdi: a.cdi, precos: a.precos, inicio: a.inicio, processadoAte: null, ate: a.ate, custoOperacaoPct: 0 });
  if (!r.novas.length) return a.operacoes;
  const maxId = a.operacoes.reduce((m, o) => Math.max(m, o.id ?? 0), 0);
  return [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: maxId + i + 1 }))];
}

/* ---------- O que os estudos dizem de cada tipo ---------- */

export interface Evidencia {
  /** FORTE: décadas de dados, vários mercados, publicada e replicada. MODERADA: publicada, com ressalvas. FRACA: só testes
   *  de praticantes ou resultados que somem com custos. CONTRA: os estudos apontam para o lado oposto. */
  nivel: 'FORTE' | 'MODERADA' | 'FRACA' | 'CONTRA';
  resumo: string;
  fontes: string[];
}

export const EVIDENCIAS: Record<string, Evidencia> = {
  BUY_AND_HOLD: {
    nivel: 'FORTE',
    resumo: 'Manter uma carteira diversificada é a referência difícil de bater: a maioria dos gestores ativos perde para o índice em 10 anos.',
    fontes: ['S&P SPIVA Latin America Scorecard (anual)', 'Fama e French (2010), "Luck versus Skill in the Cross-Section of Mutual Fund Returns"'],
  },
  REBALANCEAMENTO: {
    nivel: 'MODERADA',
    resumo: 'Rebalancear mantém o risco escolhido; o ganho de retorno é pequeno. Bandas (ex.: 5 p.p.) operam menos que calendário com o mesmo controle de risco.',
    fontes: ['Jaconetti, Kinniry e Zilbering (Vanguard, 2010), "Best Practices for Portfolio Rebalancing"', 'Daryanani (2008), "Opportunistic Rebalancing"'],
  },
  COMPRA_EM_QUEDAS: {
    nivel: 'FRACA',
    resumo: 'Esperar quedas com dinheiro parado costuma render menos que investir logo: o mercado sobe na maior parte do tempo.',
    fontes: ['Vanguard (2012), "Dollar-cost averaging just means taking risk later"', 'Ben Carlson (2017), "Even God Couldn\'t Beat Dollar-Cost Averaging"'],
  },
  FORCA_MOVIMENTO: {
    nivel: 'FRACA',
    resumo: 'Reversão de curto prazo existe em ações individuais, mas é pequena e quase toda consumida pelos custos; em ETFs de índice é fraca.',
    fontes: ['Lehmann (1990), "Fads, Martingales, and Market Efficiency"', 'Avramov, Chordia e Goyal (2006), "Liquidity and Autocorrelations in Individual Stock Returns"'],
  },
  VENDA_ESCALONADA: {
    nivel: 'CONTRA',
    resumo: 'Vender o que subiu e segurar o que caiu é o "efeito disposição": os ativos vendidos com lucro continuam rendendo mais que os mantidos (momento).',
    fontes: ['Shefrin e Statman (1985), "The Disposition to Sell Winners Too Early"', 'Odean (1998), "Are Investors Reluctant to Realize Their Losses?"'],
  },
  REALIZAR_ACIMA_CDI: {
    nivel: 'CONTRA',
    resumo: 'Tira dinheiro do ativo justamente quando ele está em tendência de alta, o oposto do que os estudos de momento indicam.',
    fontes: ['Moskowitz, Ooi e Pedersen (2012), "Time Series Momentum"', 'Odean (1998)'],
  },
  SEGUIR_TENDENCIA: {
    nivel: 'MODERADA',
    resumo: 'Saídas por queda a partir do pico ajudam quando os retornos seguem tendência e atrapalham em mercado de lado.',
    fontes: ['Kaminski e Lo (2014), "When Do Stop-Loss Rules Stop Losses?"'],
  },
  MEDIA_MOVEL: {
    nivel: 'MODERADA',
    resumo: 'A regra da média longa reduz as grandes quedas em mais de um século de dados; conferida todo dia gera mais idas e vindas que a versão mensal do estudo.',
    fontes: ['Faber (2007), "A Quantitative Approach to Tactical Asset Allocation"', 'Brock, Lakonishok e LeBaron (1992)', 'Zakamulin (2017), "Market Timing with Moving Averages"'],
  },
  MOMENTO_ABSOLUTO: {
    nivel: 'FORTE',
    resumo: 'Ativos que renderam mais que a renda fixa nos últimos 12 meses tendem a continuar; resultado visto em 58 mercados e em mais de 100 anos.',
    fontes: ['Moskowitz, Ooi e Pedersen (2012), "Time Series Momentum", Journal of Financial Economics', 'Hurst, Ooi e Pedersen (2017), "A Century of Evidence on Trend-Following Investing"'],
  },
  ROTACAO_MOMENTO: {
    nivel: 'FORTE',
    resumo: 'Os que mais subiram em 3 a 12 meses tendem a seguir à frente; documentado em ações e classes de ativos de vários países, inclusive no Brasil.',
    fontes: ['Jegadeesh e Titman (1993), Journal of Finance', 'Asness, Moskowitz e Pedersen (2013), "Value and Momentum Everywhere"'],
  },
  VOLATILIDADE_ALVO: {
    nivel: 'MODERADA',
    resumo: 'Reduzir a exposição quando a oscilação sobe melhora o retorno por risco em ações; há debate sobre o ganho fora dos EUA.',
    fontes: ['Moreira e Muir (2017), "Volatility-Managed Portfolios", Journal of Finance', 'Cederburg et al. (2020), "On the Performance of Volatility-Managed Portfolios"'],
  },
  IFR_CURTO: {
    nivel: 'FRACA',
    resumo: 'Baseado em testes de praticantes; os ganhos diminuíram depois de publicados e o custo das muitas operações pesa.',
    fontes: ['Connors e Alvarez (2008), "Short Term Trading Strategies That Work"'],
  },
  TENDENCIA_MESES: {
    nivel: 'FORTE',
    resumo: 'Mesmo retorno de manter, com cerca de metade da volatilidade e quedas máximas muito menores, em 1900–2012 e em várias classes de ativos.',
    fontes: ['Faber (2007, revisto 2013), "A Quantitative Approach to Tactical Asset Allocation", Journal of Wealth Management', 'Hurst, Ooi e Pedersen (2017)'],
  },
  MOMENTO_DUPLO: {
    nivel: 'FORTE',
    resumo: 'Juntar o momento relativo (o melhor ativo) com o absoluto (só se bater a renda fixa) manteve o retorno das ações com quedas bem menores desde 1974.',
    fontes: ['Antonacci (2012), "Risk Premia Harvesting Through Dual Momentum"', 'Antonacci (2014), "Dual Momentum Investing"', 'Moskowitz, Ooi e Pedersen (2012)'],
  },
  VOL_ALVO_CARTEIRA: {
    nivel: 'FORTE',
    resumo: 'Em ações e carteiras com ações, mirar uma volatilidade constante reduz as piores quedas e melhora o retorno por risco.',
    fontes: ['Harvey et al. (2018), "The Impact of Volatility Targeting", Journal of Portfolio Management', 'Moreira e Muir (2017), Journal of Finance'],
  },
  PARIDADE_RISCO: {
    nivel: 'MODERADA',
    resumo: 'Pesar pelo inverso do risco deu retorno parecido com pesos iguais e bem menos oscilação em décadas de dados; o filtro de tendência reduz as quedas longas.',
    fontes: ['Qian (2005), "Risk Parity Portfolios"', 'Asness, Frazzini e Pedersen (2012), "Leverage Aversion and Risk Parity", Financial Analysts Journal', 'Faber (2007)'],
  },
  MOMENTO_ACELERADO: {
    nivel: 'MODERADA',
    resumo: 'A nota que mistura 1, 3, 6 e 12 meses reagiu antes nas viradas e teve quedas menores que o momento de 12 meses em 1925–2015; publicada, mas com menos replicações independentes.',
    fontes: ['Keller e Keuning (2017), "Breadth Momentum and Vigilant Asset Allocation (VAA)", SSRN 3002624', 'Antonacci (2014)'],
  },
};
