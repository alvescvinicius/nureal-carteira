/**
 * O motor que executa as estratégias sobre uma carteira virtual.
 *
 * Um único laço serve para backtest e acompanhamento: ele percorre os dias úteis entre o último dia processado
 * e o último pregão fechado. Criar um cenário com data de início no passado = backtest; executar de novo amanhã =
 * acompanhamento. O que já foi processado nunca é recalculado (histórico imutável).
 *
 * Sem olhar o futuro: a estratégia decide com o fechamento do dia D e a ordem executa pelo fechamento do
 * próximo pregão do ativo (D+1 ou depois).
 */
import { IndiceCdi, MOTIVO_AJUSTE_REAL, OperacaoVirtual, ordenarOps, TabelaPrecos, diasUteis } from '../laboratorio';
import { round2, roundQ } from '../util';
import { CarteiraFatiada, Fatia } from '../fatias';
import { liberacaoDaVenda } from './calendario';
import { n } from './textos';
import { ordemTemValor, quantidadeVendavel } from '../ordens';
import { ContextoDecisao, DefinicaoEstrategia, Memoria, Ordem } from './tipos';

/** Ordem de execução no pregão: o dinheiro novo entra primeiro, depois as vendas, por último as compras. */
const PRIORIDADE_ORDEM: Record<Ordem['tipo'], number> = { APORTE: 0, VENDA: 1, COMPRA: 2 };

/** Ordens da estratégia: as dela e, se ela `vendeForaDaLista`, as vendas dos outros ativos da carteira. */
function decidirComVendas(d: DefinicaoEstrategia<unknown>, ctx: ContextoDecisao, params: unknown, mem: Memoria): Ordem[] {
  const ordens = d.decidir(ctx, params, mem);
  const lista = (params as { ativos?: unknown }).ativos;
  if (!d.vendeForaDaLista || !Array.isArray(lista) || !lista.length) return ordens;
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
  /** null = sem restrição; [] = não pode comprar; lista = só pode comprar esses ativos. */
  ativosCompra?: string[] | null;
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
   * Cotas de cada ativo que as estratégias nunca vendem (0 = sem). Conta a posição do cenário inteiro; ajustes de
   * eventos da B3 e o que veio da carteira real não entram na regra.
   */
  cotaResidual?: number;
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
    ativosCompra: e.ativosCompra == null ? null : new Set(e.ativosCompra.map((t) => t.toUpperCase())),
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
  const residual = a.cotaResidual ?? 0;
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
  // Chamado a cada pregão para cada estratégia: guarda o conjunto e só refaz quando as partes do cenário mudam
  const nenhum: ReadonlySet<string> = new Set();
  const cacheEstac = new Map<number, ReadonlySet<string>>();
  let partesVistas = -1;
  const tickersEstacionados = (estrategiaId: number): ReadonlySet<string> => {
    if (!estac.length) return nenhum;
    if (carteira.partes.size !== partesVistas) {
      cacheEstac.clear();
      partesVistas = carteira.partes.size;
    }
    let s = cacheEstac.get(estrategiaId);
    if (!s) cacheEstac.set(estrategiaId, (s = new Set(estacDaParte(estrategiaId).flatMap((x) => [...x.tickers]))));
    return s;
  };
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
        const tem = quantidadeVendavel(livro.quantidade(t), carteira.global.quantidade(t), residual);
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
        if (o.tipo === 'COMPRA' && e.ativosCompra !== null && !e.ativosCompra.has(o.ticker.toUpperCase())) continue;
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
            ? quantidadeVendavel(Math.min(o.quantidade, carteira.livroDe(e.id).quantidade(o.ticker)), carteira.global.quantidade(o.ticker), residual) // vender tudo pode envolver fração (carteira clonada)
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
      // Uma restrição de compra não impede regras de saída de avaliar ativos já mantidos.
      const params = { ...(e.params as Record<string, unknown>) };
      if (e.ativosCompra !== null && Array.isArray(params.ativos)) {
        params.ativos = [...new Set([...(params.ativos as string[]), ...livro.posicoes.keys(), ...e.ativosCompra])];
      }
      const ctx: ContextoDecisao = {
        data: d,
        caixa: caixaLivre(d, e.id) + valorEstacionado(d, e.id),
        patrimonio: livro.patrimonio((t) => a.precos.em(t, d)),
        valorMinimoOperacao: minimo,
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
      const decididas = decidirComVendas(e.definicao, ctx, params, e.mem.estado).flatMap((o) => {
        if (!(residual > 0) || o.tipo !== 'VENDA') return [o];
        const quantidade = quantidadeVendavel(Math.min(o.quantidade, livro.quantidade(o.ticker)), carteira.global.quantidade(o.ticker), residual);
        return quantidade > 0 ? [{ ...o, quantidade }] : [];
      });
      e.mem.pendentes.push(...decididas.filter((o) =>
        (o.tipo !== 'COMPRA' || e.ativosCompra === null || e.ativosCompra.has(o.ticker.toUpperCase())) &&
        (minimo <= 0 || ordemTemValor(o.tipo, o.quantidade, ctx.preco(o.ticker), ctx.quantidade(o.ticker), minimo)),
      ));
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
