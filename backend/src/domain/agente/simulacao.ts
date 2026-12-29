/**
 * Perfil de pesquisa do motor: o mesmo `executarEstrategias` dos cenários e do backtest, sobre dados congelados e uma
 * janela com início e fim explícitos. A tabela de preços e o CDI terminam no fim da janela, então nenhuma simulação de
 * treino ou validação consegue enxergar o teste. Tudo em memória: não cadastra estratégia nem cenário.
 */
import { calcularMetricas, calcularCotas, comPontoDePartida, criarIndiceCdi, Livro, Metricas, OperacaoVirtual, ordenarOps, PontoCota, serieVirtual, TabelaPrecos } from '../laboratorio';
import { comEventosDaSerie, definicao, executarEstrategias } from '../estrategias';
import type { ObsCdi } from '../cdi';
import { aplicarImpostoEstimado } from '../impostoEstimado';
import type { Ativo, TipoAtivo } from '../types';
import { round2, roundQ } from '../util';
import { Candidato, Politicas } from './contratos';
import { Cobertura, coberturaDe, pregoesDaJanela } from './estatistica';

/** De onde a carteira parte em cada janela. Quantidades na base de cotas do dia da captura. */
export type Composicao =
  | { tipo: 'CAPITAL'; capital: number }
  | { tipo: 'ALOCACAO'; capital: number; alocacao: { ticker: string; percentual: number }[] }
  | { tipo: 'POSICOES'; caixa: number; posicoes: { ticker: string; quantidade: number }[]; origem: 'CENARIO' | 'REAL' };

/** Tudo o que uma pesquisa usa, congelado. */
export interface DadosPesquisa {
  capturadoEm: string;
  precos: Record<string, [data: string, preco: number][]>;
  cdi: [data: string, valor: number][];
  /** Desdobramentos vistos até a captura: convertem as quantidades de hoje para a base da data de início. */
  eventos: Record<string, { data: string; fator: number }[]>;
  tipos: Record<string, TipoAtivo>;
  composicao: Composicao;
}

export interface Periodo { inicio: string; fim: string }

export interface ResultadoSimulacao {
  metricas: Metricas;
  operacoes: OperacaoVirtual[];
  pontos: PontoCota[];
  compras: number;
  vendas: number;
  /** Compras e vendas por ano, em vezes o patrimônio médio (metade da soma). */
  giroAnual: number;
  pesoMaximo: { ticker: string; peso: number } | null;
  taxas: number;
  impostoEstimado: number;
  avisos: string[];
  /** A estratégia trouxe dinheiro novo: não é comparável com os outros candidatos. */
  trouxeDinheiro: boolean;
}

/** Fração mínima dos pregões com cotação para o resultado valer como evidência. */
export const COBERTURA_MINIMA = 0.95;

export class SimuladorPesquisa {
  private tabelas = new Map<string, TabelaPrecos>();
  private cdis = new Map<string, ObsCdi[]>();
  private ativos: Map<string, Ativo>;

  constructor(readonly dados: DadosPesquisa, private politicas: Politicas) {
    this.ativos = new Map(Object.entries(dados.tipos).map(([ticker, tipo]) => [ticker, { ticker, nome: ticker, tipo }]));
  }

  /** Cotações só até `fim`. */
  precosAte(fim: string): TabelaPrecos {
    let t = this.tabelas.get(fim);
    if (!t) this.tabelas.set(fim, (t = new TabelaPrecos(new Map(Object.entries(this.dados.precos).map(([k, l]) => [k, l.filter(([d]) => d <= fim).map(([data, preco]) => ({ data, preco }))])))));
    return t;
  }

  private cdiAte(fim: string): ObsCdi[] {
    let c = this.cdis.get(fim);
    if (!c) this.cdis.set(fim, (c = this.dados.cdi.filter(([d]) => d <= fim).map(([data, valor]) => ({ data, valor }))));
    return c;
  }

  /** Operações do primeiro dia da janela. */
  partida(p: Periodo, custoPct = this.politicas.custoOperacaoPct): { ops: OperacaoVirtual[]; avisos: string[] } {
    const precos = this.precosAte(p.fim);
    const c = this.dados.composicao;
    const avisos: string[] = [];
    const compras: OperacaoVirtual[] = [];
    let total: number;
    if (c.tipo === 'POSICOES') {
      for (const x of c.posicoes) {
        const preco = precos.em(x.ticker, p.inicio);
        if (!preco) {
          avisos.push(`${x.ticker}: sem cotação em ${p.inicio}; ficou fora da partida.`);
          continue;
        }
        const fator = (this.dados.eventos[x.ticker] ?? []).reduce((f, e) => (e.data > p.inicio ? f * e.fator : f), 1);
        const quantidade = roundQ(x.quantidade / fator);
        compras.push({ data: p.inicio, tipo: 'COMPRA', ticker: x.ticker, quantidade, preco, valor: round2(quantidade * preco), taxas: 0, origem: 'MANUAL', motivo: 'Posição de partida' });
      }
      total = round2(c.caixa + compras.reduce((s, o) => s + o.valor, 0));
    } else {
      total = c.capital;
      if (c.tipo === 'ALOCACAO') for (const a of c.alocacao) {
        const preco = precos.em(a.ticker, p.inicio);
        const quantidade = preco ? Math.floor((c.capital * a.percentual) / 100 / (preco * (1 + custoPct / 100))) : 0;
        if (!preco || quantidade < 1) {
          avisos.push(`${a.ticker}: ${preco ? `${a.percentual}% do capital não compra 1 cota` : `sem cotação em ${p.inicio}`}; ficou em caixa.`);
          continue;
        }
        const valor = round2(quantidade * preco);
        compras.push({ data: p.inicio, tipo: 'COMPRA', ticker: a.ticker, quantidade, preco, valor, taxas: round2((valor * custoPct) / 100), origem: 'MANUAL', motivo: 'Posição de partida' });
      }
    }
    if (!(total > 0)) throw Object.assign(new Error('A partida não tem posições nem caixa nesta janela.'), { status: 400 });
    const aporte: OperacaoVirtual = { data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'MANUAL', motivo: 'Capital de partida' };
    return { ops: [aporte, ...compras].map((o, i) => ({ ...o, id: i + 1 })), avisos };
  }

  /** Simula o candidato na janela; `null` = manter a partida parada. */
  simular(candidato: Pick<Candidato, 'estrategias'> | null, p: Periodo, o: { custoOperacaoPct?: number } = {}): ResultadoSimulacao {
    const custoPct = o.custoOperacaoPct ?? this.politicas.custoOperacaoPct;
    const precos = this.precosAte(p.fim);
    const obs = this.cdiAte(p.fim);
    const cdi = criarIndiceCdi(obs, this.politicas.caixaPctCdi);
    const cdi100 = criarIndiceCdi(obs, 100);
    const { ops, avisos } = this.partida(p, custoPct);
    let novas: OperacaoVirtual[] = [];
    let todas: OperacaoVirtual[];
    if (candidato) {
      const r = executarEstrategias({
        estrategias: candidato.estrategias.map((e, i) => ({ id: i + 1, definicao: definicao(e.tipo), parametros: e.parametros, ativosCompra: definicao(e.tipo).tickers(e.parametros), memoria: null, desde: p.inicio })),
        operacoes: ops, cdi, cdiReferencia: cdi100, precos, inicio: p.inicio, processadoAte: null, ate: p.fim,
        custoOperacaoPct: custoPct, carenciaVendaDias: this.politicas.carenciaVendaDias, valorMinimoOperacao: this.politicas.valorMinimoOperacao, cotaResidual: this.politicas.cotaResidual,
        fatias: candidato.estrategias.flatMap((e, i) => (e.fatia ? [{ id: i + 1, desde: p.inicio, ...e.fatia }] : [])),
      });
      novas = r.novas;
      avisos.push(...r.avisos);
      todas = [...r.operacoes, ...r.novas.map((x, i) => ({ ...x, id: ops.length + i + 1 }))];
    } else todas = comEventosDaSerie({ operacoes: ops, cdi, precos, inicio: p.inicio, ate: p.fim });
    const bruta = comPontoDePartida(calcularCotas(serieVirtual(todas, cdi, precos, p.fim)));
    const pontos = aplicarImpostoEstimado(bruta, todas, this.ativos);
    const metricas = calcularMetricas(pontos, cdi100);
    if (!metricas) throw Object.assign(new Error('Sem dados para medir a janela.'), { status: 400 });

    const negocios = novas.filter((x) => (x.tipo === 'COMPRA' || x.tipo === 'VENDA') && x.taxas >= 0 && !/ajuste de posição, valor igual/.test(x.motivo ?? ''));
    const medio = pontos.reduce((s, x) => s + x.valor, 0) / pontos.length;
    const anos = Math.max(metricas.diasUteis, 1) / 252;
    return {
      metricas, operacoes: todas, pontos,
      compras: negocios.filter((x) => x.tipo === 'COMPRA').length, vendas: negocios.filter((x) => x.tipo === 'VENDA').length,
      giroAnual: medio > 0 ? negocios.reduce((s, x) => s + x.valor, 0) / 2 / medio / anos : 0,
      pesoMaximo: maiorPeso(todas, cdi, precos, pontos.map((x) => x.data)),
      taxas: round2(todas.reduce((s, x) => s + x.taxas, 0)),
      impostoEstimado: round2(Math.max(0, bruta.at(-1)!.valor - pontos.at(-1)!.valor)),
      avisos: [...new Set(avisos)], trouxeDinheiro: novas.some((x) => x.tipo === 'APORTE'),
    };
  }

  /** Cotações disponíveis dos ativos na janela e no aquecimento que as regras pedem antes dela. */
  qualidade(tickers: string[], p: Periodo, aquecimento = 0): { ativos: Cobertura[]; problemas: string[] } {
    const precos = this.precosAte(p.fim);
    const problemas: string[] = [];
    const ativos = [...new Set(tickers)].map((t) => coberturaDe(precos, t, p.inicio, p.fim));
    for (const a of ativos) {
      if (a.cobertura < COBERTURA_MINIMA) problemas.push(`${a.ticker}: cotação em ${Math.floor(a.cobertura * 100)}% dos pregões de ${p.inicio} a ${p.fim}.`);
      const antes = precos.pontos(a.ticker, '1000-01-01', p.inicio).length;
      if (aquecimento > antes) problemas.push(`${a.ticker}: a regra olha ${aquecimento} pregões para trás e só há ${antes} antes de ${p.inicio}.`);
    }
    const esperados = pregoesDaJanela(p.inicio, p.fim).length;
    const comCdi = this.dados.cdi.filter(([d]) => d >= p.inicio && d <= p.fim).length;
    if (esperados && comCdi / esperados < COBERTURA_MINIMA) problemas.push(`CDI em ${Math.floor((comCdi / esperados) * 100)}% dos dias de ${p.inicio} a ${p.fim}.`);
    return { ativos, problemas };
  }

  /** Ativos que o candidato e a partida usam. */
  tickersDe(c: Pick<Candidato, 'estrategias'> | null): string[] {
    const k = this.dados.composicao;
    const partida = k.tipo === 'POSICOES' ? k.posicoes.map((x) => x.ticker) : k.tipo === 'ALOCACAO' ? k.alocacao.map((x) => x.ticker) : [];
    return [...new Set([...partida, ...(c?.estrategias ?? []).flatMap((e) => definicao(e.tipo).tickers(e.parametros))])];
  }
}

export const aquecimentoDe = (c: Pick<Candidato, 'estrategias'>): number =>
  Math.max(0, ...c.estrategias.map((e) => definicao(e.tipo).aquecimento?.(e.parametros) ?? 0));

function maiorPeso(ops: OperacaoVirtual[], cdi: ReturnType<typeof criarIndiceCdi>, precos: TabelaPrecos, dias: string[]): ResultadoSimulacao['pesoMaximo'] {
  const livro = new Livro(cdi);
  const ord = ordenarOps(ops);
  let i = 0;
  let maior: ResultadoSimulacao['pesoMaximo'] = null;
  for (const d of dias) {
    while (i < ord.length && ord[i].data <= d) livro.aplicar(ord[i++]);
    livro.avancar(d);
    const total = livro.patrimonio((t) => precos.em(t, d));
    if (!(total > 0)) continue;
    for (const [t, p] of livro.posicoes) {
      const peso = (p.quantidade * (precos.em(t, d) ?? 0)) / total;
      if (!maior || peso > maior.peso) maior = { ticker: t, peso };
    }
  }
  return maior;
}
