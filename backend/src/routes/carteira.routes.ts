import { Router } from 'express';
import { calcularCarteira } from '../domain/carteira';
import { calcularTudo } from '../services/carteira.service';
import * as repo from '../services/repositorio';
import { anoQuery, HttpError, validar } from './http';
import { round2 } from '../domain/util';
import { z } from 'zod';
import { PERIODOS, resolverPeriodo, somarPorTicker } from '../domain/periodo';
import { desempenhoPeriodo, diaAnterior, estadoEm } from '../domain/desempenho';
import { atualizarHistorico } from '../services/cotacoes.service';
import { Posicao } from '../domain/types';
import { amostrar } from '../domain/laboratorio';
import { serieReal } from '../domain/serieReal';
import { carregarPrecos } from '../services/laboratorio.service';
import { idadeMaximaCotacao } from '../services/cotacoes.service';

export const carteiraRoutes = Router();

/**
 * Ativos "removidos da carteira" que têm movimentações. Removê-los tira os valores deles (e de conversões ligadas a
 * eles, como JBSS3 -> JBSS32) dos totais, do IR e das metas; o painel mostra o impacto para não esconder um resultado real.
 */
function resultadosIgnorados(ctx: Awaited<ReturnType<typeof calcularTudo>>['ctx'], atual: { valorMercado: number; lucroRealizado: number; proventos: number }) {
  const comMov = new Set(ctx.movimentacoes.map((m) => m.ticker));
  const tickers = [...ctx.ativos.values()].filter((a) => a.ignorado && comMov.has(a.ticker)).map((a) => a.ticker).sort();
  if (!tickers.length) return null;
  const todos = new Map([...ctx.ativos].map(([t, a]) => [t, { ...a, ignorado: false }]));
  const sem = calcularCarteira(ctx.movimentacoes, todos, ctx.cotacoes).totais;
  return {
    tickers,
    impacto: {
      valorMercado: round2(sem.valorMercado - atual.valorMercado),
      lucroRealizado: round2(sem.lucroRealizado - atual.lucroRealizado),
      proventos: round2(sem.proventos - atual.proventos),
    },
  };
}

/** Data da cotação mais antiga entre as posições abertas de renda variável e se ela já está velha. */
async function situacaoCotacoes(posicoes: Posicao[]) {
  const rv = posicoes.filter((p) => ['ACAO', 'FII', 'ETF', 'BDR'].includes(p.tipo));
  if (!rv.length) return null;
  const idades = await repo.idadeCotacoes();
  const limite = idadeMaximaCotacao();
  const comCot = rv.map((p) => ({ ticker: p.ticker, c: idades.get(p.ticker) })).filter((x) => x.c);
  const maisAntiga = comCot.sort((a, b) => b.c!.idadeSegundos - a.c!.idadeSegundos)[0];
  return {
    maisAntigaEm: maisAntiga?.c?.atualizadoEm ?? null,
    desatualizadas: comCot.filter((x) => x.c!.idadeSegundos > limite).map((x) => x.ticker),
    semCotacao: rv.filter((p) => !idades.has(p.ticker)).map((p) => p.ticker),
  };
}

carteiraRoutes.get('/dashboard', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { carteira, ir, meta, ano: anoRef, ctx } = await calcularTudo(ano);
  const prefixo = String(anoRef);

  const alocacao: Record<string, number> = {};
  for (const p of carteira.posicoes) alocacao[p.tipo] = round2((alocacao[p.tipo] ?? 0) + p.valorMercado);

  const irAno = ir.meses.filter((m) => m.mes.startsWith(prefixo));
  const mesAtual = ctx.hoje.slice(0, 7);
  const apuracaoMesAtual = ir.meses.find((m) => m.mes === mesAtual) ?? null;

  res.json({
    ano: anoRef,
    totais: carteira.totais,
    rentabilidadeNaoRealizada: carteira.totais.custo > 0 ? carteira.totais.lucroNaoRealizado / carteira.totais.custo : 0,
    meta,
    ir: {
      devidoAno: round2(irAno.reduce((s, m) => s + m.impostoTotal, 0)),
      darfsAno: irAno.filter((m) => m.darf > 0).map((m) => ({ mes: m.mes, valor: m.darf, vencimento: m.vencimentoDarf })),
      vendasAcoesMesAtual: apuracaoMesAtual?.vendasAcoes ?? 0,
      margemIsencaoMesAtual: apuracaoMesAtual?.margemIsencao ?? ctx.configIR.limiteIsencaoAcoes,
      prejuizoAcumulado: apuracaoMesAtual
        ? { comum: apuracaoMesAtual.prejuizoAcumuladoComum, fii: apuracaoMesAtual.prejuizoAcumuladoFII, dayTrade: apuracaoMesAtual.prejuizoAcumuladoDT }
        : null,
    },
    alocacao,
    topPosicoes: carteira.posicoes.slice(0, 8),
    semCotacao: carteira.posicoes.filter((p) => p.cotacao === null && !['TESOURO', 'RENDA_FIXA'].includes(p.tipo)).map((p) => p.ticker),
    avisos: carteira.avisos.slice(0, 50),
    totalAvisos: carteira.avisos.length,
    ignorados: resultadosIgnorados(ctx, carteira.totais),
    cotacoes: await situacaoCotacoes(carteira.posicoes),
  });
});

/**
 * Patrimônio dia a dia calculado na hora (operações ativas × fechamentos do histórico de cotações). Não usa fotografias
 * gravadas: excluir/reimportar extratos, mudar cotações ou ignorar um ativo refletem imediatamente.
 */
carteiraRoutes.get('/evolucao', async (_req, res) => {
  const { carteira, ctx } = await calcularTudo();
  const precos = await carregarPrecos(ctx.hoje);
  const serie = serieReal({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cdi: [], rendaFixa: null, fim: ctx.hoje });
  const patrimonio = amostrar(serie.filter((p) => p.valor > 0 || (p.custo ?? 0) > 0), 400).map((p) => ({
    data: p.data, valorMercado: round2(p.valor), custo: round2(p.custo ?? 0),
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
  const historicoPrecos = id === 'total' ? new Map() : await repo.listarHistoricoCotacoes([...new Set(ctx.movimentacoes.map((m) => m.ticker))]);
  const movsPorTicker = new Map<string, typeof ctx.movimentacoes>();
  for (const m of ctx.movimentacoes) {
    const l = movsPorTicker.get(m.ticker) ?? [];
    l.push(m);
    movsPorTicker.set(m.ticker, l);
  }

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

  const todas = [...carteira.posicoes, ...carteira.encerradas].map(comPeriodo);
  // Aberta = tinha posição no FIM do período (em "mês anterior", inclui o que foi vendido todo depois)
  const aberta = (p: (typeof todas)[number]) => p.quantidadePeriodo > 0;
  const abertas = todas.filter(aberta);
  const totalValor = abertas.reduce((s, p) => s + p.valorPeriodo, 0);
  res.json({
    periodo,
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
  res.json({
    ativo: ctx.ativos.get(ticker) ?? null,
    posicao,
    historico: carteira.historicoPorAtivo[ticker] ?? [],
    vendas: carteira.vendas.filter((v) => v.ticker === ticker),
    proventos: carteira.proventos.filter((p) => p.ticker === ticker),
    movimentacoes: ctx.movimentacoes.filter((m) => m.ticker === ticker).reverse(),
    avisos: carteira.avisos.filter((a) => a.includes(` ${ticker}:`)),
  });
});

carteiraRoutes.get('/proventos', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { carteira } = await calcularTudo(ano);
  const lista = carteira.proventos.filter((p) => !ano || p.mes.startsWith(String(ano)));
  res.json(lista.sort((a, b) => b.data.localeCompare(a.data)));
});

carteiraRoutes.get('/vendas', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { carteira } = await calcularTudo(ano);
  const lista = carteira.vendas.filter((v) => !ano || v.mes.startsWith(String(ano)));
  res.json(lista.sort((a, b) => b.data.localeCompare(a.data)));
});
