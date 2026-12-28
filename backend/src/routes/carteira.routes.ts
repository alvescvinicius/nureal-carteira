import { Router } from 'express';
import { calcularTudo } from '../services/carteira.service';
import * as repo from '../services/repositorio';
import { anoQuery, HttpError, validar } from './http';
import { round2 } from '../domain/util';
import { z } from 'zod';
import { PERIODOS, resolverPeriodo, somarPorTicker } from '../domain/periodo';
import { desempenhoDoDia, desempenhoPeriodo, diaAnterior, estadoEm, resultadoDoMes, ultimoPregao } from '../domain/desempenho';
import { atualizarHistorico } from '../services/cotacoes.service';
import { Posicao } from '../domain/types';
import { amostrar } from '../domain/laboratorio';
import { serieReal } from '../domain/serieReal';
import { carregarPrecos, rentabilidadeDoMes } from '../services/laboratorio.service';

export const carteiraRoutes = Router();

const diasAntes = (data: string, n: number) => new Date(Date.parse(data) - n * 86_400_000).toISOString().slice(0, 10);

/** O pregão mais recente entre os ativos em carteira. */
function pregaoDaCarteira(posicoes: Posicao[], precos: Map<string, { data: string; preco: number }[]>, hoje: string): string | null {
  return posicoes
    .filter((p) => p.quantidade > 0 && p.cotacao !== null)
    .map((p) => ultimoPregao(precos.get(p.ticker) ?? [], hoje))
    .reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);
}

/**
 * Patrimônio dia a dia calculado na hora (operações ativas × fechamentos do histórico de cotações). Não usa fotografias
 * gravadas: excluir/reimportar extratos, mudar cotações ou ignorar um ativo refletem imediatamente.
 */
carteiraRoutes.get('/evolucao', async (_req, res) => {
  const { carteira, ctx } = await calcularTudo();
  const precos = await carregarPrecos(ctx.hoje);
  const serie = serieReal({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cdi: [], rendaFixa: null, fim: ctx.hoje });
  // Acumulados desde o começo: a tela tira a diferença entre dois pontos para dizer quanto entrou, saiu e rendeu no período
  let entradas = 0;
  let saidas = 0;
  let iProv = 0;
  let proventos = 0;
  const provs = [...carteira.proventos].sort((a, b) => a.data.localeCompare(b.data));
  const comAcumulados = serie.map((p) => {
    if (p.fluxo > 0) entradas += p.fluxo;
    else saidas -= p.fluxo;
    while (iProv < provs.length && provs[iProv].data <= p.data) proventos += provs[iProv++].valor;
    return { ...p, entradas, saidas, proventos };
  });
  const patrimonio = amostrar(comAcumulados.filter((p) => p.valor > 0 || (p.custo ?? 0) > 0), 400).map((p) => ({
    data: p.data, valorMercado: round2(p.valor), custo: round2(p.custo ?? 0),
    entradasAcum: round2(p.entradas), saidasAcum: round2(p.saidas), proventosAcum: round2(p.proventos),
  }));
  let provAcum = 0;
  let lucroAcum = 0;
  const mensal = carteira.mensal.map((m) => {
    provAcum += m.proventos;
    lucroAcum += m.lucroRealizado;
    return { ...m, proventosAcumulados: round2(provAcum), lucroRealizadoAcumulado: round2(lucroAcum) };
  });
  res.json({ mensal, patrimonio });
});

/**
 * `?periodo=mes|mes_anterior|3m|ano|total`. Em "total" valem os números atuais. Nos demais períodos, custo, valor e
 * resultado são os do FIM do período e o resultado é a variação desde o início (precisa do histórico de cotações;
 * sem ele usa o último preço de negociação e marca `precoAproximado`).
 */
carteiraRoutes.get('/carteira', async (req, res) => {
  const { periodo: id } = validar(z.object({ periodo: z.enum(PERIODOS).default('total') }), req.query);
  const { carteira, ctx } = await calcularTudo();
  const periodo = resolverPeriodo(id, ctx.hoje);
  const realizado = somarPorTicker(carteira.vendas, periodo, (v) => v.lucro);
  const proventos = somarPorTicker(
    carteira.proventos.filter((p) => p.categoria !== 'AMORTIZACAO'), periodo, (p) => p.valor,
  );
  const tickers = [...new Set(ctx.movimentacoes.map((m) => m.ticker))];
  // Em "total" só as variações do dia e do mês usam o histórico: bastam o mês atual e o fechamento anterior a ele
  const [historicoPrecos, cotaMes] = await Promise.all([
    repo.listarHistoricoCotacoes(tickers, id === 'total' ? diasAntes(ctx.hoje, 45) : undefined),
    rentabilidadeDoMes(tickers),
  ]);
  const movsPorTicker = new Map<string, typeof ctx.movimentacoes>();
  for (const m of ctx.movimentacoes) {
    const l = movsPorTicker.get(m.ticker) ?? [];
    l.push(m);
    movsPorTicker.set(m.ticker, l);
  }

  const pregao = pregaoDaCarteira(carteira.posicoes, historicoPrecos, ctx.hoje);
  const comDia = <T extends Posicao>(p: T) => {
    const d = pregao === null ? null : desempenhoDoDia({
      tipo: p.tipo,
      historico: carteira.historicoPorAtivo[p.ticker] ?? [],
      movimentacoes: movsPorTicker.get(p.ticker) ?? [],
      precos: historicoPrecos.get(p.ticker) ?? [],
      cotacaoAtual: p.cotacao,
      realizadoNoDia: carteira.vendas.filter((v) => v.ticker === p.ticker && v.data >= pregao).reduce((s, v) => s + v.lucro, 0),
      pregao,
      hoje: ctx.hoje,
    });
    return { ...p, resultadoDia: d?.resultado ?? null, variacaoDia: d?.variacao ?? null, baseDia: d?.base ?? 0 };
  };

  const comPeriodo = <T extends Posicao>(p: T) => {
    const base = {
      realizadoPeriodo: id === 'total' ? p.lucroRealizado : realizado.get(p.ticker) ?? 0,
      proventosPeriodo: id === 'total' ? p.proventos : proventos.get(p.ticker) ?? 0,
    };
    if (id === 'total') {
      return {
        ...p, ...base, quantidadePeriodo: p.quantidade, custoPeriodo: p.custo, valorPeriodo: p.valorMercado,
        resultadoPeriodo: p.lucroNaoRealizado, rentabilidadePeriodo: p.rentabilidadeNaoRealizada, valorInicio: 0, precoAproximado: false, resultadoIndisponivel: false,
        basePeriodo: p.custo,
      };
    }
    const d = desempenhoPeriodo({
      tipo: p.tipo,
      historico: carteira.historicoPorAtivo[p.ticker] ?? [],
      movimentacoes: movsPorTicker.get(p.ticker) ?? [],
      precos: historicoPrecos.get(p.ticker) ?? [],
      cotacaoAtual: p.cotacao,
      realizadoPeriodo: base.realizadoPeriodo,
      periodo,
      hoje: ctx.hoje,
    });
    return {
      ...p, ...base, quantidadePeriodo: d.quantidadeFim, custoPeriodo: d.custoFim, valorPeriodo: d.valorFim,
      resultadoPeriodo: d.resultadoPeriodo, rentabilidadePeriodo: d.rentabilidadePeriodo, valorInicio: d.valorInicio,
      precoAproximado: d.precoAproximado, resultadoIndisponivel: d.resultadoIndisponivel,
      /** Base da rentabilidade do período: valor no início + compras no período (permite somar entre ativos). */
      basePeriodo: d.resultadoIndisponivel ? 0 : round2(d.valorInicio + d.comprasPeriodo),
    };
  };

  const mesAtual = resolverPeriodo('mes', ctx.hoje);
  const realizadoMes = somarPorTicker(carteira.vendas, mesAtual, (v) => v.lucro);
  const mes = resultadoDoMes([...carteira.posicoes, ...carteira.encerradas].map((p) => {
    const realizadoPeriodo = realizadoMes.get(p.ticker) ?? 0;
    const d = desempenhoPeriodo({
      tipo: p.tipo,
      historico: carteira.historicoPorAtivo[p.ticker] ?? [],
      movimentacoes: movsPorTicker.get(p.ticker) ?? [],
      precos: historicoPrecos.get(p.ticker) ?? [],
      cotacaoAtual: p.cotacao,
      realizadoPeriodo, periodo: mesAtual, hoje: ctx.hoje,
    });
    return { ...d, realizadoPeriodo };
  }), cotaMes);

  const todas = [...carteira.posicoes, ...carteira.encerradas].map(comDia).map(comPeriodo);
  // Aberta = tinha posição no FIM do período (em "mês anterior", inclui o que foi vendido todo depois)
  const aberta = (p: (typeof todas)[number]) => p.quantidadePeriodo > 0;
  const abertas = todas.filter(aberta);
  const totalValor = abertas.reduce((s, p) => s + p.valorPeriodo, 0);
  const doDia = todas.filter((p) => p.resultadoDia !== null);
  const baseDia = doDia.reduce((s, p) => s + p.baseDia, 0);
  const resultadoDia = round2(doDia.reduce((s, p) => s + (p.resultadoDia ?? 0), 0));
  res.json({
    periodo,
    /** Último pregão com cotação: resultado da carteira nele e quantos ativos ficaram sem preço do dia. */
    dia: pregao === null || baseDia <= 0 ? null : {
      data: pregao, resultado: resultadoDia, variacao: resultadoDia / baseDia,
      semCotacao: todas.filter((p) => p.quantidade > 0 && p.resultadoDia === null).length,
    },
    /** Mês atual até agora: o mesmo resultado e a mesma rentabilidade do quadro de Rentabilidade. */
    mes,
    posicoes: abertas.map((p) => ({ ...p, participacaoPeriodo: totalValor > 0 ? p.valorPeriodo / totalValor : 0 })),
    encerradas: todas.filter((p) => !aberta(p)),
    totais: carteira.totais,
    semHistorico: id === 'total' ? [] : abertas.filter((p) => p.resultadoIndisponivel).map((p) => p.ticker),
    avisos: carteira.avisos,
  });
});

/** Busca na brapi os fechamentos diários do período escolhido para os ativos que estiveram em carteira nele. */
carteiraRoutes.post('/cotacoes/historico', async (req, res) => {
  const { periodo: id } = validar(z.object({ periodo: z.enum(PERIODOS).default('mes') }), req.body ?? {});
  const { carteira, ctx } = await calcularTudo();
  const periodo = resolverPeriodo(id, ctx.hoje);
  if (!periodo.inicio) {
    res.json({ atualizados: [], falhas: [], limitadoPeloPlano: false, aviso: 'No período "Total" o início é zero; não é preciso histórico.' });
    return;
  }
  const ini = diaAnterior(periodo.inicio);
  const tickers = [...carteira.posicoes, ...carteira.encerradas]
    .filter((p) => ['ACAO', 'FII', 'ETF', 'BDR'].includes(p.tipo))
    .filter((p) => {
      const h = carteira.historicoPorAtivo[p.ticker] ?? [];
      return estadoEm(h, ini).quantidade > 0 || estadoEm(h, periodo.fim ?? ctx.hoje).quantidade > 0;
    })
    .map((p) => p.ticker);
  // folga de alguns dias antes do início para achar o último pregão
  const desde = new Date(Date.parse(ini) - 7 * 86_400_000).toISOString().slice(0, 10);
  res.json(await atualizarHistorico(tickers, desde, ctx.hoje));
});

carteiraRoutes.get('/carteira/:ticker', async (req, res) => {
  const ticker = String(req.params.ticker).toUpperCase();
  const { carteira, ctx } = await calcularTudo();
  const posicao = [...carteira.posicoes, ...carteira.encerradas].find((p) => p.ticker === ticker);
  if (!posicao) throw new HttpError(404, `Ativo ${ticker} sem movimentações.`);
  const movimentacoes = ctx.movimentacoes.filter((m) => m.ticker === ticker);
  const precos = (await repo.listarHistoricoCotacoes([ticker], diasAntes(ctx.hoje, 400))).get(ticker) ?? [];
  const pregao = posicao.quantidade > 0 ? ultimoPregao(precos, ctx.hoje) : null;
  const dia = pregao === null ? null : desempenhoDoDia({
    tipo: posicao.tipo, historico: carteira.historicoPorAtivo[ticker] ?? [], movimentacoes, precos, cotacaoAtual: posicao.cotacao,
    realizadoNoDia: carteira.vendas.filter((v) => v.ticker === ticker && v.data >= pregao).reduce((s, v) => s + v.lucro, 0),
    pregao, hoje: ctx.hoje,
  });
  res.json({
    ativo: ctx.ativos.get(ticker) ?? null,
    posicao,
    dia: dia && { data: pregao, resultado: dia.resultado, variacao: dia.variacao },
    /** Fechamentos dos últimos 13 meses, para o gráfico de preço contra o preço médio. */
    precos,
    historico: carteira.historicoPorAtivo[ticker] ?? [],
    vendas: carteira.vendas.filter((v) => v.ticker === ticker),
    proventos: carteira.proventos.filter((p) => p.ticker === ticker),
    movimentacoes: [...movimentacoes].reverse(),
    avisos: carteira.avisos.filter((a) => a.includes(` ${ticker}:`)),
  });
});

carteiraRoutes.get('/proventos', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { carteira } = await calcularTudo();
  const lista = carteira.proventos.filter((p) => !ano || p.mes.startsWith(String(ano)));
  res.json(lista.sort((a, b) => b.data.localeCompare(a.data)));
});

carteiraRoutes.get('/vendas', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { carteira } = await calcularTudo();
  const lista = carteira.vendas.filter((v) => !ano || v.mes.startsWith(String(ano)));
  res.json(lista.sort((a, b) => b.data.localeCompare(a.data)));
});
