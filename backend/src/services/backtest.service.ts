/**
 * Simulações que não gravam nada: backtest, backtest do cartão de cada cenário, otimizador (procura parâmetros) e
 * combinador (procura combinações de estratégias). A configuração e os limites estão em `domain/backtest.ts`.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { pool } from '../db/pool';
import { calcularCarteira } from '../domain/carteira';
import { calcularIR } from '../domain/imposto';
import type { Ativo, Movimentacao } from '../domain/types';
import { ConfigFatia, Fatia, LIVRE, reproduzirFatiado, validarFatias } from '../domain/fatias';
import {
  ajustarUmAUm, camposOtimizaveis, comAtivos, comEventosDaSerie, definicao, DefinicaoEstrategia, Dimensao, executarEstrategias, gerarCombinacoes, papelEstrategia, TIPOS_OTIMIZAVEIS,
  valoresDoCampo,
} from '../domain/estrategias';
import {
  amostrar, auditarSimulacao, decomporResultado, evolucaoAtivos, calcularCotas, calcularMetricas, comPontoDePartida, criarIndiceCdi,
  diasUteis, diaUtilAnterior, Livro, OperacaoVirtual, ordenarOps, PontoCota, serieCdi, reproduzir, serieVirtual,
} from '../domain/laboratorio';
import { planoClone } from '../domain/serieReal';
import { hojeISO, round2 } from '../domain/util';
import {
  ajustesDaSimulacao, AjustesSimulacao, BUSCA, ConfigBacktest, indiceDoCorte, PADRAO_BACKTEST, PedidoBacktest, PeriodoBacktest,
  resolverInicio as inicioDaSimulacao,
} from '../domain/backtest';
import { conferirIndependente } from '../domain/verificacao';
import { carregarContexto } from './carteira.service';
import {
  ativas, Base, br, buscarCarteira, buscasHistorico, carregarBase, carregarRendaFixa, CarteiraVirtual, codigoEstrategia,
  descreverFatia, ESPERA_ATIVO_NOVO_MS, ESPERA_TELA_MS, fatiasPorVersao, garantirDados, inicioCotacoes, listarCarteiras, listarOps, ultimoPregaoFechado, versoesAtuais,
} from './laboratorio.service';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const json = <T>(v: unknown): T | null => (v === null || v === undefined ? null : typeof v === 'string' ? JSON.parse(v) : (v as T));

/* ---------- Backtest de simulação (não grava nada) ---------- */

export type { ConfigBacktest, PartidaBacktest, PedidoBacktest, PeriodoBacktest } from '../domain/backtest';

/** Data de início da simulação: a data escolhida ou hoje menos a janela. */
export const resolverInicio = (c: Pick<ConfigBacktest, 'periodo' | 'inicio'>, hoje = hojeISO()) => inicioDaSimulacao(c, hoje);

interface Preparacao extends AjustesSimulacao {
  versoes: RowDataPacket[];
  ops0: OperacaoVirtual[];
  base: Base;
  avisos: string[];
  todos: string[];
  ativos: Map<string, Ativo>;
}

/** Apura IR sobre as operações simuladas com a mesma regra mensal usada pela carteira. */
function aplicarImpostoEstimado(pontos: PontoCota[], operacoes: OperacaoVirtual[], ativos: Map<string, Ativo>): PontoCota[] {
  const movs: Movimentacao[] = operacoes.flatMap((o) => {
    if ((o.tipo !== 'COMPRA' && o.tipo !== 'VENDA') || !o.ticker || !o.preco) return [];
    return [{
      data: o.data, categoria: o.tipo, ticker: o.ticker, quantidade: o.quantidade, preco: o.preco,
      valor: o.valor, taxas: o.taxas, entradaSaida: o.tipo === 'COMPRA' ? 'DEBITO' : 'CREDITO', simulada: true,
    }];
  });
  if (!movs.length || !pontos.length) return pontos;
  const vendas = calcularCarteira(movs, ativos, new Map()).vendas;
  const apuracao = calcularIR(vendas, []);
  const porMes = new Map(apuracao.meses.map((m) => [m.mes, m.darf]));
  // O saldo abaixo do DARF mínimo continua sendo obrigação tributária no fechamento.
  const ultimoMes = apuracao.meses.at(-1)?.mes;
  if (ultimoMes && apuracao.meses.at(-1)!.saldoAcumuladoAbaixoMinimo > 0) {
    porMes.set(ultimoMes, (porMes.get(ultimoMes) ?? 0) + apuracao.meses.at(-1)!.saldoAcumuladoAbaixoMinimo);
  }
  let acumulado = 0;
  let fator = 1;
  const ultimoDiaMes = new Map<string, string>();
  for (const p of pontos) ultimoDiaMes.set(p.data.slice(0, 7), p.data);
  return pontos.map((p) => {
    const mes = p.data.slice(0, 7);
    if (ultimoDiaMes.get(mes) === p.data) {
      const imposto = porMes.get(mes) ?? 0;
      if (imposto > 0) {
        acumulado += imposto;
        fator *= Math.max(0, (p.valor - imposto) / Math.max(p.valor, 1));
      }
    }
    return { ...p, valor: round2(Math.max(0, p.valor - acumulado)), cota: p.cota * fator };
  });
}

/** Fatias das estratégias de uma simulação (cada estratégia é o id i + 1, todas desde o início). */
const fatiasSimulacao = (versoes: RowDataPacket[], inicio: string): Fatia[] =>
  versoes.flatMap((v, i) => (v.fatia ? [{ id: i + 1, desde: inicio, tipo: v.fatia.tipo, valor: v.fatia.valor }] : []));

/**
 * O motor sobre a partida preparada, com os ajustes da simulação: o mesmo para backtest, cartão, otimizador,
 * combinador e conferência. A estratégia `i` da lista vira o id i + 1 nas operações.
 */
function simulador(prep: Preparacao, inicio: string) {
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  const cdi = criarIndiceCdi(prep.base.cdiObs, prep.caixaPct);
  const serie = (ops: OperacaoVirtual[]) => comPontoDePartida(calcularCotas(serieVirtual(ops, cdi, prep.base.precos, hoje)));
  return {
    hoje, ate, cdi, serie,
    rodar: (estrategias: { definicao: DefinicaoEstrategia<unknown>; parametros: unknown }[], o: { fatias?: Fatia[]; carencia?: number; valorMinimo?: number } = {}) =>
      executarEstrategias({
        estrategias: estrategias.map((e, i) => ({ id: i + 1, definicao: e.definicao, parametros: e.parametros, ativosCompra: ativosPermitidos(e.parametros), memoria: null, desde: inicio })),
        operacoes: prep.ops0, cdi, cdiReferencia: prep.base.cdi100, precos: prep.base.precos, inicio, processadoAte: null, ate,
        custoOperacaoPct: prep.custoPct, carenciaVendaDias: o.carencia ?? prep.carencia, valorMinimoOperacao: o.valorMinimo ?? prep.valorMinimo, fatias: o.fatias,
      }),
    /** As estratégias salvas da simulação, cada uma com a sua fatia. */
    rodarVersoes: () => executarVersoes(),
    /** A partida parada (só com os acertos de desdobramento/grupamento vistos nas cotações). */
    semEstrategias: () => serie(comEventosDaSerie({ operacoes: prep.ops0, cdi, precos: prep.base.precos, inicio, ate })),
  };
  function executarVersoes() {
    return executarEstrategias({
      estrategias: prep.versoes.map((v, i) => ({ id: i + 1, definicao: definicao(v.tipo), parametros: json(v.parametros), ativosCompra: ativosPermitidos(v.parametros), memoria: null, desde: inicio })),
      operacoes: prep.ops0, cdi, cdiReferencia: prep.base.cdi100, precos: prep.base.precos, inicio, processadoAte: null, ate,
      custoOperacaoPct: prep.custoPct, carenciaVendaDias: prep.carencia, valorMinimoOperacao: prep.valorMinimo, fatias: fatiasSimulacao(prep.versoes, inicio),
    });
  }
}

/** Quanto uma simulação pedida na tela espera pela brapi antes de seguir com o que há no banco. */
const ESPERA_BACKTEST_MS = 10_000;
const ativosPermitidos = (parametros: unknown): string[] | null => {
  const p = (parametros ?? {}) as Record<string, unknown>;
  if (Array.isArray(p.ativos)) return [...new Set((p.ativos as string[]).map((t) => t.toUpperCase()))];
  if (Array.isArray(p.alocacao)) return [...new Set((p.alocacao as { ticker: string }[]).map((a) => a.ticker.toUpperCase()))];
  return null;
};

/** Monta o ponto de partida (operações do primeiro dia) e garante cotações e CDI do período. */
async function prepararBacktest(p: PedidoBacktest, esperaMaxMs = ESPERA_BACKTEST_MS): Promise<Preparacao> {
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  if (p.inicio >= ate) throw erro(400, 'Escolha uma data de início anterior ao último pregão fechado.');
  const avisos: string[] = [];

  let versoes: RowDataPacket[] = [];
  if (p.versaoIds.length) {
    const ids = await versoesAtuais(p.versaoIds); // simulações salvas antigas podem citar versões anteriores
    [versoes] = await pool.query<RowDataPacket[]>(
      `SELECT v.id, v.versao, v.parametros, v.estrategia_id, e.nome, e.tipo FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE v.id IN (?)`,
      [ids],
    );
    const ordemPedida = (id: number) => ids.indexOf(id);
    versoes.sort((a, b) => ordemPedida(a.id) - ordemPedida(b.id));
    if (p.partida === 'CENARIO' && p.cenarioId) {
      const cv = await buscarCarteira(p.cenarioId);
      const locais = new Map(cv.estrategias.map((e) => [e.versaoId, e.parametros]));
      for (const v of versoes) if (locais.has(v.id)) v.parametros = locais.get(v.id);
    }
    // Ajustes só desta simulação (o pedido pode citar o id antigo ou o atual da estratégia)
    const pedidosAjuste = Object.entries(p.parametros ?? {}).flatMap(([k, v]) => {
      const id = Number(k);
      return Number.isInteger(id) && v !== undefined && v !== null ? [{ id, valor: v }] : [];
    });
    // Resolve todos os ids de versão em uma consulta; o antigo laço fazia uma ida ao banco por parâmetro.
    const idsAjuste = [...new Set(pedidosAjuste.map((x) => x.id))];
    const atuaisPorPedido = new Map<number, number>();
    if (idsAjuste.length) {
      const [linhas] = await pool.query<RowDataPacket[]>(
        `SELECT v.id AS pedido, (SELECT MAX(u.id) FROM estrategia_versoes u WHERE u.estrategia_id = v.estrategia_id) AS atual
         FROM estrategia_versoes v WHERE v.id IN (?)`,
        [idsAjuste],
      );
      for (const linha of linhas) atuaisPorPedido.set(Number(linha.pedido), Number(linha.atual));
    }
    const ajustes = new Map<number, unknown>(pedidosAjuste.flatMap((x) => {
      const atual = atuaisPorPedido.get(x.id);
      return atual ? [[atual, x.valor] as const] : [];
    }));
    for (const v of versoes) {
      if (!ajustes.has(v.id)) continue;
      const r = definicao(v.tipo).schema.safeParse(ajustes.get(v.id));
      if (!r.success) throw erro(400, `${v.nome}: ${r.error.issues.map((i) => `${i.path.join('.') || 'parâmetros'}: ${i.message}`).join('; ')}`);
      const salvo = JSON.stringify(definicao(v.tipo).schema.parse(json(v.parametros)));
      v.ajustada = JSON.stringify(r.data) !== salvo;
      v.parametros = r.data;
    }
    const ativosSimulacao = [...new Set((p.ativos ?? []).map((t) => t.trim().toUpperCase()).filter(Boolean))];
    if (ativosSimulacao.length) {
      for (const v of versoes) {
        const d = definicao(v.tipo);
        const atual = d.schema.parse(json(v.parametros)) as Record<string, unknown>;
        if (!Array.isArray(atual.ativos) && !Array.isArray(atual.alocacao)) continue;
        const novos = comAtivos(d, atual, ativosSimulacao);
        if (novos) v.parametros = novos;
        else avisos.push(`${v.nome}: não aceita a lista de ativos da simulação; rodou com os ativos dela.`);
      }
    }
    const fatias = await fatiasPorVersao(p.fatias);
    for (const v of versoes) v.fatia = fatias.get(v.id) ?? null;
    const ef = validarFatias(versoes.map((v) => v.fatia));
    if (ef) throw erro(400, ef);
  }

  // Configuração (do cenário, quando a partida é um cenário)
  let ajustes = ajustesDaSimulacao(p);
  let posicoesCenario: { ticker: string; quantidade: number }[] = [];
  let caixaCenario = 0;
  const partidaReal = p.partida === 'REAL';
  let base = await carregarBase();
  if (p.partida === 'CENARIO') {
    if (!p.cenarioId) throw erro(400, 'Informe o cenário de partida.');
    const cv = await buscarCarteira(p.cenarioId);
    ajustes = ajustesDaSimulacao(p, cv);
    const { livro } = reproduzir(await listarOps(cv.id), criarIndiceCdi(base.cdiObs, cv.caixaPctCdi), base.hoje);
    posicoesCenario = [...livro.posicoes.entries()].map(([ticker, x]) => ({ ticker, quantidade: x.quantidade }));
    caixaCenario = livro.caixa;
  }
  const alocacao = (p.alocacao ?? []).map((a) => ({ ticker: a.ticker.trim().toUpperCase(), percentual: a.percentual })).filter((a) => a.ticker && a.percentual > 0);
  if (p.partida === 'ALOCACAO') {
    if (!(p.capital && p.capital > 0)) throw erro(400, 'Informe o capital inicial.');
    if (!alocacao.length) throw erro(400, 'Inclua ao menos um ativo com percentual.');
    const soma = alocacao.reduce((s2, a) => s2 + a.percentual, 0);
    if (soma > 100.0001) throw erro(400, `Os percentuais somam ${soma.toFixed(2).replace('.', ',')}%: o máximo é 100%.`);
    if (new Set(alocacao.map((a) => a.ticker)).size !== alocacao.length) throw erro(400, 'Há ativo repetido na carteira montada.');
  }

  // Histórico de cotações e CDI desde o início (o que faltar é buscado)
  const ctx = await carregarContexto();
  // Carteira real: só os ativos que você ainda tem hoje (o que já foi vendido não entra no backtest)
  const naCarteiraHoje = new Set(
    calcularCarteira(ctx.movimentacoes, ctx.ativos, new Map()).posicoes
      .filter((x) => x.quantidade > 0 && !['RENDA_FIXA', 'TESOURO'].includes(x.tipo)).map((x) => x.ticker),
  );
  const tickersPartida = partidaReal
    ? calcularCarteira(ctx.movimentacoes.filter((m) => m.data <= p.inicio), ctx.ativos, new Map()).posicoes
      .filter((x) => !['RENDA_FIXA', 'TESOURO'].includes(x.tipo) && naCarteiraHoje.has(x.ticker)).map((x) => x.ticker)
    : p.partida === 'ALOCACAO' ? alocacao.map((a) => a.ticker) : posicoesCenario.map((x) => x.ticker);
  const tickersEstr = versoes.flatMap((v) => definicao(v.tipo).tickers(definicao(v.tipo).schema.parse(json(v.parametros))));
  const todos = [...new Set([...tickersPartida, ...tickersEstr, ...(p.ativos ?? [])])];
  const h = await garantirDados(todos, p.inicio, base, inicioCotacoes(p.inicio, versoes.map((v) => ({ tipo: v.tipo, parametros: json(v.parametros) }))), esperaMaxMs);
  avisos.push(...h.avisos);
  base = h.base;
  for (const t of todos) {
    const p0 = base.precos.primeiraData(t);
    if (!p0) avisos.push(`${t}: sem histórico de cotações no período — não pôde ser simulado.`);
    else if (p0 > p.inicio) avisos.push(`${t}: cotações só desde ${br(p0)} (limite do histórico); antes disso fica fora da simulação.`);
  }

  // Ponto de partida
  let ops0: OperacaoVirtual[];
  if (partidaReal) {
    // Carteira real na data (posições e renda fixa como caixa), só com os ativos que você ainda tem hoje
    const rf = await carregarRendaFixa();
    const [aporte, ...compras] = planoClone({
      movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos: base.precos, cotacoesAtuais: ctx.cotacoes, cdi: base.cdiObs,
      rendaFixa: rf, data: p.inicio, hoje, caixaExtra: 0,
    }).operacoes;
    const fora = compras.filter((c) => !naCarteiraHoje.has(c.ticker!));
    if (fora.length) avisos.push(`Fora do backtest por não estarem mais na carteira: ${fora.map((c) => c.ticker).join(', ')}.`);
    const mantidas = compras.filter((c) => naCarteiraHoje.has(c.ticker!));
    const valor = round2(aporte.valor - fora.reduce((s2, c) => s2 + c.valor, 0));
    if (valor <= 0) throw erro(400, 'Nenhum ativo que você tem hoje estava na carteira nessa data.');
    ops0 = [{ ...aporte, valor }, ...mantidas];
  } else if (p.partida === 'CENARIO') {
    const compras: OperacaoVirtual[] = [];
    let caixaExtra = caixaCenario;
    for (const x of posicoesCenario) {
      const preco = base.precos.em(x.ticker, p.inicio);
      if (!preco) {
        avisos.push(`${x.ticker}: sem cotação em ${p.inicio.split('-').reverse().join('/')}; ficou fora da partida.`);
        continue;
      }
      compras.push({ data: p.inicio, tipo: 'COMPRA', ticker: x.ticker, quantidade: x.quantidade, preco, valor: round2(x.quantidade * preco), taxas: 0, origem: 'CLONE' });
    }
    caixaExtra = round2(caixaExtra);
    const total = round2(compras.reduce((s2, c) => s2 + c.valor, 0) + caixaExtra);
    if (total <= 0) throw erro(400, 'O cenário não tem posições nem caixa para simular.');
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'CLONE' }, ...compras];
  } else if (p.partida === 'ALOCACAO') {
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: p.capital!, taxas: 0, origem: 'MANUAL', motivo: 'Capital inicial' }];
    for (const a of alocacao) {
      const p0 = base.precos.primeiraData(a.ticker);
      if (!p0) continue;
      // Sem cotação no início (ativo novo ou histórico curto): compra no primeiro pregão com cotação.
      const dia = p0 > p.inicio ? p0 : p.inicio;
      const preco = base.precos.em(a.ticker, dia)!;
      const alvo = (p.capital! * a.percentual) / 100;
      const quantidade = Math.floor(alvo / (preco * (1 + ajustes.custoPct / 100)));
      if (quantidade < 1) {
        avisos.push(`${a.ticker}: ${a.percentual}% do capital (${alvo.toFixed(2).replace('.', ',')}) não compra 1 cota a ${preco.toFixed(2).replace('.', ',')}; ficou em caixa.`);
        continue;
      }
      const valor = round2(quantidade * preco);
      ops0.push({ data: dia, tipo: 'COMPRA', ticker: a.ticker, quantidade, preco, valor, taxas: round2((valor * ajustes.custoPct) / 100), origem: 'MANUAL', motivo: `Carteira montada: ${a.percentual}%` });
    }
  } else {
    if (!(p.capital && p.capital > 0)) throw erro(400, 'Informe o capital inicial.');
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: p.capital, taxas: 0, origem: 'MANUAL' }];
  }
  ops0 = ops0.map((o, i) => ({ ...o, id: i + 1 }));
  return { versoes, ...ajustes, ops0, base, avisos, todos, ativos: ctx.ativos };
}

/**
 * Mostra como a carteira de partida e as estratégias teriam se comportado desde `inicio` até o último pregão,
 * comparando com "sem estratégia" (manter a partida) e com o CDI. Mesmo motor dos cenários (decide no fechamento,
 * executa no pregão seguinte), tudo em memória: nada é gravado.
 */
export async function backtest(p: PedidoBacktest) {
  const prep = await prepararBacktest(p);
  const { versoes, custoPct, ops0, base, avisos, todos } = prep;
  const sim = simulador(prep, p.inicio);
  const { hoje, cdi } = sim;
  const r = sim.rodarVersoes();
  // as operações da carteira real entram como o motor as aplicou (acertadas ao que as estratégias já tinham feito)
  const opsCom = [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))];

  // Lucro de cada venda e resumo por estratégia
  const lucro = new Map<number, number>();
  const livro = new Livro(cdi);
  for (const o of ordenarOps(opsCom)) {
    const pm = o.tipo === 'VENDA' && o.ticker ? livro.precoMedio(o.ticker) : 0;
    if (!livro.aplicar(o) && o.tipo === 'VENDA') lucro.set(o.id!, round2(o.valor - o.taxas - pm * o.quantidade));
  }
  livro.avancar(hoje);
  const fatias = fatiasSimulacao(versoes, p.inicio);
  const fatiado = fatias.length ? reproduzirFatiado(opsCom, cdi, fatias, base.precos, hoje) : null;
  if (fatiado) avisos.push(...fatiado.avisos);
  const precoHoje = (t: string) => base.precos.em(t, hoje);
  const parte = (id: number) => {
    if (!fatiado) return null;
    const ops = fatiado.ops.get(id) ?? [];
    const c = aplicarImpostoEstimado(calcularCotas(serieVirtual(ops, cdi, base.precos, hoje)), ops, prep.ativos);
    return { ...fatiado.resumo(id, precoHoje), pago: fatiado.pagas.get(id) ?? null, metricas: calcularMetricas(c, base.cdi100) };
  };
  const nomes = new Map(versoes.map((v, i) => [i + 1, v.estrategia_id ? `${codigoEstrategia(v.estrategia_id)} ${v.nome}` : (v.nome as string)]));
  const estrategias = versoes.map((v, i) => {
    const dela = opsCom.filter((o) => o.estrategiaId === i + 1);
    return {
      versaoId: v.id, codigo: v.estrategia_id ? codigoEstrategia(v.estrategia_id) : null, nome: v.nome, versao: v.versao, tipo: v.tipo, nomeTipo: definicao(v.tipo).nome,
      parametros: json(v.parametros), ajustada: !!v.ajustada,
      fatia: (v.fatia ?? null) as ConfigFatia | null, descricaoFatia: v.fatia ? descreverFatia(v.fatia) : null, parte: v.fatia ? parte(i + 1) : null,
      operacoes: dela.length, compras: dela.filter((o) => o.tipo === 'COMPRA').length, vendas: dela.filter((o) => o.tipo === 'VENDA').length,
      lucroRealizado: round2(dela.reduce((s2, o) => s2 + (lucro.get(o.id!) ?? 0), 0)),
      pendentes: r.memorias.get(i + 1)?.pendentes ?? [],
    };
  });

  const comBruta = sim.serie(opsCom);
  const com = aplicarImpostoEstimado(comBruta, opsCom, prep.ativos);
  const sem = sim.semEstrategias();
  const preco = (t: string) => base.precos.em(t, hoje);
  const patrimonio = livro.patrimonio(preco);
  const pontos = (c: PontoCota[]) => amostrar(c).map((x) => ({ data: x.data, cota: x.cota, valor: round2(x.valor) }));
  return {
    inicio: p.inicio, fim: com[com.length - 1]?.data ?? null, partida: p.partida,
    capitalInicial: round2(ops0[0].valor),
    comEstrategias: { metricas: calcularMetricas(com, base.cdi100), pontos: pontos(com) },
    semEstrategias: { metricas: calcularMetricas(sem, base.cdi100), pontos: pontos(sem) },
    cdi: amostrar(serieCdi(base.cdi100, com.map((x) => x.data))),
    estrategias,
    parteLivre: parte(LIVRE),
    posicoesFinais: [...livro.posicoes.entries()].map(([ticker, x]) => {
      const cot = preco(ticker);
      const valor = x.quantidade * (cot ?? x.custo / x.quantidade);
      return { ticker, quantidade: x.quantidade, precoMedio: x.custo / x.quantidade, valor: round2(valor), peso: patrimonio > 0 ? valor / patrimonio : 0 };
    }).sort((a, b) => b.valor - a.valor),
    caixaFinal: round2(livro.caixa),
    patrimonioFinal: round2(com[com.length - 1]?.valor ?? patrimonio),
    auditoria: auditarSimulacao(opsCom, cdi, base.precos, hoje, { tickers: todos }),
    evolucaoAtivos: evolucaoAtivos(opsCom, cdi, base.precos, hoje),
    precisao: precisaoBacktest({ opsCom, ops0, novas: r.novas, lucro, ativos: prep.ativos, cdi, base, hoje, inicio: p.inicio, todos, custoPct, finalSerie: comBruta[comBruta.length - 1]?.valor ?? null }),
    cdiDesde: base.cdiObs[0]?.data ?? null,
    operacoes: r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1, estrategia: nomes.get(o.estrategiaId!) ?? '', lucro: lucro.get(ops0.length + i + 1) ?? null })).reverse(),
    avisos: [...new Set(avisos)],
  };
}

/** Só as métricas do backtest (com e sem estratégias), sem auditoria, gráficos e operações: barato para muitos cenários. */
async function backtestResumido(p: PedidoBacktest) {
  const prep = await prepararBacktest(p, ESPERA_TELA_MS); // cartões: nunca esperam a brapi
  const { versoes, ops0, base } = prep;
  await new Promise((ok) => setImmediate(ok));
  const sim = simulador(prep, p.inicio);
  const r = sim.rodarVersoes();
  const operacoes = [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))];
  const com = calcularMetricas(aplicarImpostoEstimado(sim.serie(operacoes), operacoes, prep.ativos), base.cdi100);
  const sem = versoes.length ? calcularMetricas(sim.semEstrategias(), base.cdi100) : com;
  return { inicio: p.inicio, com, sem };
}

export interface BacktestAnual {
  id: number;
  inicio: string | null;
  fim: string | null;
  /** Período usado (o mesmo da tela de backtest do cenário; padrão 12 meses). */
  periodo: PeriodoBacktest;
  /** Com as estratégias ativas do cenário, partindo das posições e do caixa de hoje há 12 meses. */
  rentabilidade: number | null;
  /** As mesmas posições paradas (sem estratégia). */
  semEstrategias: number | null;
  cdi: number | null;
  percentualCdi: number | null;
  drawdownMaximo: number | null;
  erro?: string;
}

/**
 * A simulação do cartão do cenário: a mesma configuração da tela de backtest dele; sem ela, a janela padrão com as
 * estratégias ativas, partindo das posições de hoje do cenário.
 */
function configDoCartao(cv: CarteiraVirtual): ConfigBacktest {
  if (cv.configBacktest) return { ...cv.configBacktest, cenarioId: cv.configBacktest.partida === 'CENARIO' ? cv.id : cv.configBacktest.cenarioId };
  const lista = ativas(cv);
  return {
    periodo: PADRAO_BACKTEST.periodo, partida: 'CENARIO', cenarioId: cv.id, versaoIds: lista.map((e) => e.versaoId),
    fatias: Object.fromEntries(lista.filter((e) => e.fatia).map((e) => [String(e.versaoId), e.fatia])),
  };
}

const cacheBacktestAnual = new Map<number, { chave: string; r: BacktestAnual }>();
let backtestAnualEmAndamento: Promise<BacktestAnual[]> | null = null;

/**
 * "Backtest 12 meses" de cada cenário, para comparar no cartão: a carteira de hoje do cenário (posições e caixa) com as
 * estratégias ativas dele, rodada nos últimos 12 meses (o mesmo que a tela de Backtest faz com "Partida: cenário").
 * Guardado em memória até mudar o pregão, as estratégias/parâmetros ou as operações do cenário.
 */
export function backtestAnual(): Promise<BacktestAnual[]> {
  backtestAnualEmAndamento ??= (async () => {
    const out: BacktestAnual[] = [];
    const pregao = ultimoPregaoFechado();
    for (const cv of await listarCarteiras()) {
      // Na chave: recalcula quando chegam cotações que faltavam (não guarda o dia todo um resultado com dados incompletos)
      const buscados = [...buscasHistorico.values()].filter((b) => b.ate >= pregao).length;
      const lista = ativas(cv);
      const ops = await listarOps(cv.id);
      const chave = JSON.stringify([pregao, buscados, cv.configBacktest, lista.map((e) => [e.versaoId, e.parametros, e.fatia]), ops.map((o) => [o.id, o.data, o.tipo, o.ticker, o.quantidade, o.preco, o.valor]), cv.caixaPctCdi, cv.custoOperacaoPct, cv.carenciaVendaDias, cv.valorMinimoOperacao]);
      const salvo = cacheBacktestAnual.get(cv.id);
      if (salvo?.chave === chave) {
        out.push(salvo.r);
        continue;
      }
      let r: BacktestAnual;
      let periodo: PeriodoBacktest = cv.configBacktest?.periodo ?? PADRAO_BACKTEST.periodo;
      try {
        // A mesma configuração da tela de backtest do cenário; sem ela, 12 meses com as estratégias ativas
        const config = configDoCartao(cv);
        periodo = config.periodo ?? 'data';
        // o valor mínimo por operação é sempre o do cenário (mesmo partindo da carteira real ou de capital)
        const b = await backtestResumido({ ...config, valorMinimoOperacao: cv.valorMinimoOperacao, inicio: resolverInicio(config) });
        const m = b.com;
        r = {
          id: cv.id, inicio: b.inicio, fim: m?.fim ?? null, periodo, rentabilidade: m?.rentabilidade ?? null, semEstrategias: b.sem?.rentabilidade ?? null,
          cdi: m?.cdiPeriodo ?? null, percentualCdi: m?.percentualCdi ?? null, drawdownMaximo: m?.drawdownMaximo ?? null,
        };
      } catch (e) {
        r = { id: cv.id, inicio: null, fim: null, periodo, rentabilidade: null, semEstrategias: null, cdi: null, percentualCdi: null, drawdownMaximo: null, erro: mensagemDeErro(e) };
      }
      cacheBacktestAnual.set(cv.id, { chave, r });
      out.push(r);
      await new Promise((ok) => setImmediate(ok)); // deixa a API atender outras telas entre um cenário e outro
    }
    return out;
  })().finally(() => {
    backtestAnualEmAndamento = null;
  });
  return backtestAnualEmAndamento;
}

/**
 * Quanto confiar no backtest: de onde veio a diferença (ativo por ativo, com × sem estratégias), a prova dos números
 * (patrimônio final recalculado operação por operação × série diária) e o que fica de fora, com valores estimados.
 */
function precisaoBacktest(a: {
  opsCom: OperacaoVirtual[]; ops0: OperacaoVirtual[]; novas: OperacaoVirtual[]; lucro: Map<number, number>; ativos: Map<string, Ativo>;
  cdi: ReturnType<typeof criarIndiceCdi>; base: Base; hoje: string; inicio: string; todos: string[]; custoPct: number; finalSerie: number | null;
}) {
  const com = decomporResultado(a.opsCom, a.cdi, a.base.precos, a.hoje);
  const sem = decomporResultado(a.ops0, a.cdi, a.base.precos, a.hoje);
  const serieBruta = comPontoDePartida(calcularCotas(serieVirtual(a.opsCom, a.cdi, a.base.precos, a.hoje)));
  const serieLiquida = aplicarImpostoEstimado(serieBruta, a.opsCom, a.ativos);
  const impostoEstimado = Math.max(0, (serieBruta.at(-1)?.valor ?? 0) - (serieLiquida.at(-1)?.valor ?? 0));
  const tickers = [...new Set([...com.porAtivo, ...sem.porAtivo].map((x) => x.ticker))];
  const operacoesPor = new Map<string, number>();
  for (const o of a.novas) if (o.ticker) operacoesPor.set(o.ticker, (operacoesPor.get(o.ticker) ?? 0) + 1);
  const linhas = tickers.map((t) => {
    const c = com.porAtivo.find((x) => x.ticker === t);
    const s0 = sem.porAtivo.find((x) => x.ticker === t);
    const rc = c?.resultado ?? 0;
    const rs = s0?.resultado ?? 0;
    return {
      ticker: t, com: round2(rc), sem: round2(rs), diferenca: round2(rc - rs), operacoes: operacoesPor.get(t) ?? 0,
      quantidadeFinalCom: c?.quantidadeFinal ?? 0, quantidadeFinalSem: s0?.quantidadeFinal ?? 0,
      variacaoPreco: (() => {
        const p0 = a.base.precos.em(t, a.inicio) ?? (a.base.precos.primeiraData(t) ? a.base.precos.em(t, a.base.precos.primeiraData(t)!) : null);
        const p1 = a.base.precos.em(t, a.hoje);
        return p0 && p1 ? p1 / p0 - 1 : null;
      })(),
    };
  }).sort((x, y) => Math.abs(y.diferenca) - Math.abs(x.diferenca));

  // O que fica de fora
  const negocios = a.novas.filter((o) => o.tipo === 'COMPRA' || o.tipo === 'VENDA');
  const giro = negocios.reduce((s, o) => s + o.valor, 0);
  const aportes = a.novas.filter((o) => o.tipo === 'APORTE').reduce((s, o) => s + o.valor, 0);
  const lucros = a.novas.map((o, i) => a.lucro.get(a.ops0.length + i + 1) ?? 0);
  const lucroPositivo = lucros.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const lucroLiquido = lucros.reduce((s, x) => s + x, 0);
  const capital = com.capital || 1;
  const semCotacaoNoInicio = a.todos.filter((t) => {
    const p0 = a.base.precos.primeiraData(t);
    return !p0 || p0 > a.inicio;
  });
  return {
    porAtivo: linhas,
    caixa: { com: round2(com.rendimentoCaixa), sem: round2(sem.rendimentoCaixa), diferenca: round2(com.rendimentoCaixa - sem.rendimentoCaixa) },
    /** Diferença de resultado (sem contar o dinheiro novo dos aportes das estratégias). */
    diferencaTotal: round2(com.patrimonioRecalculado - com.capital - (sem.patrimonioRecalculado - sem.capital)),
    aportesEstrategias: round2(aportes),
    conferencia: {
      patrimonioSerie: a.finalSerie === null ? null : round2(a.finalSerie),
      patrimonioRecalculado: round2(com.patrimonioRecalculado),
      diferenca: a.finalSerie === null ? null : round2(com.patrimonioRecalculado - a.finalSerie),
    },
    foraDoCalculo: {
      operacoes: negocios.length,
      giro: round2(giro),
      custoConfigurado: a.custoPct,
      /** Quanto custaria se cada operação custasse 0,1% / 0,5% (corretagem, emolumentos, spread). */
      custo01: round2(giro * 0.001),
      custo05: round2(giro * 0.005),
      custo01pp: (giro * 0.001) / capital,
      custo05pp: (giro * 0.005) / capital,
      lucroRealizado: round2(lucroLiquido),
      impostoEstimado: round2(impostoEstimado),
      /** IR de 15% (ações/ETF) a 20% (FII) sobre as vendas com lucro, sem compensar prejuízos nem isenção de R$ 20 mil. */
      irMin: round2(lucroPositivo * 0.15),
      irMax: round2(lucroPositivo * 0.2),
      irMaxPp: (lucroPositivo * 0.2) / capital,
      semCotacaoNoInicio,
      ativos: a.todos.length,
    },
  };
}

/* ---------- Otimizador: procurar a estratégia que mais rendeu ---------- */

export interface PedidoOtimizacao {
  config: ConfigBacktest;
  tipos: string[];
  /** Ativos que as estratégias operam (ex.: WRLD11). */
  ativos: string[];
  maximoPorTipo?: number;
}

/**
 * Roda o backtest para cada combinação de parâmetros de cada tipo e ordena pelo resultado. Para não premiar sorte:
 * mede cada combinação nas duas metades do período (tem de bater o "manter" nas duas) e a média dos vizinhos
 * (combinações com um parâmetro um passo acima ou abaixo). Nada é gravado.
 */
export async function otimizar(p: PedidoOtimizacao) {
  const inicio = resolverInicio(p.config);
  const prep = await prepararBacktest({ ...p.config, inicio, versaoIds: [], parametros: {} }, ESPERA_ATIVO_NOVO_MS);
  const ativosAlvo = [...new Set(p.ativos.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  if (!ativosAlvo.length) throw erro(400, 'Informe ao menos um ativo para as estratégias operarem.');
  const desde = inicioCotacoes(inicio, p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t)).map((t) => ({ tipo: t, parametros: definicao(t).padrao })));
  const faltam = ativosAlvo.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (faltam.length) {
    const g = await garantirDados(faltam, inicio, prep.base, desde);
    prep.base = g.base;
    prep.avisos.push(...g.avisos);
  }
  const sim = simulador(prep, inicio);
  const { serie } = sim;
  const sem = sim.semEstrategias();
  if (sem.length < 10) throw erro(400, 'Período curto demais ou sem cotações para otimizar.');
  const meio = sem[indiceDoCorte(sem.length, BUSCA.corteOtimizador)].data;
  const metade = (c: PontoCota[]) => {
    const iMeio = c.findIndex((x) => x.data >= meio);
    const a = c[0].cota, m = c[iMeio].cota, f = c[c.length - 1].cota;
    return { h1: m / a - 1, h2: f / m - 1 };
  };
  const mSem = calcularMetricas(sem, prep.base.cdi100)!;
  const hSem = metade(sem);

  type Resultado = {
    tipo: string; nomeTipo: string; parametros: Record<string, unknown>; indices: Record<string, number>;
    rentabilidade: number; h1: number; h2: number; drawdown: number; operacoes: number; vizinhos: number | null; robusta: boolean;
    regras?: { tipo: string; nomeTipo: string; parametros: Record<string, unknown> }[];
    /** Melhor ponto achado pelo ajuste um a um (cada parâmetro testado em toda a faixa, um por vez). */
    ajustada?: boolean;
  };
  const resultados: Resultado[] = [];
  const tiposOtimizados = p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t));
  const tiposConcluidos = new Set<string>();
  let simulacoes = 0;
  const t0 = Date.now();
  const tempoAcabou = () => Date.now() - t0 > BUSCA.limiteOtimizadorMs;
  let interrompida = false;
  let ajustes = 0;
  for (const tipo of tiposOtimizados) {
    const d = definicao(tipo);
    let base: Record<string, unknown> = { ...(d.padrao as Record<string, unknown>) };
    if ('alocacao' in base) base.alocacao = ativosAlvo.map((t) => ({ ticker: t, percentual: Math.floor((100 / ativosAlvo.length) * 100) / 100 }));
    if ('ativos' in base) {
      // ex.: "ficar com os 2 melhores" com 1 ativo só vira "ficar com 1"; o que não fechar, fica de fora com um aviso
      const ajustada = comAtivos(d, base, ativosAlvo);
      if (!ajustada) { prep.avisos.push(`${d.nome}: não dá para testar com ${ativosAlvo.join(', ')}.`); continue; }
      base = ajustada;
    }
    const doTipo: Resultado[] = [];
    // Uma simulação por conjunto de parâmetros (a busca um a um repete pontos)
    const cache = new Map<string, Resultado | null>();
    const avaliar = async (parametros: Record<string, unknown>, indices: Record<string, number> = {}): Promise<Resultado | null> => {
      const k = JSON.stringify(parametros);
      if (cache.has(k)) return cache.get(k)!;
      if (!d.schema.safeParse(parametros).success) return cache.set(k, null), null; // combinação que a estratégia não aceita
      const r = sim.rodar([{ definicao: d, parametros }]);
      if (++simulacoes % BUSCA.loteSimulacoes === 0) await new Promise((ok) => setImmediate(ok)); // cede o event loop entre lotes
      const operacoes = [...r.operacoes, ...r.novas];
      const com = aplicarImpostoEstimado(serie(operacoes), operacoes, prep.ativos);
      const m = calcularMetricas(com, prep.base.cdi100);
      let x: Resultado | null = null;
      if (m) {
        const h = metade(com);
        x = {
          tipo, nomeTipo: d.nome, parametros: d.schema.parse(parametros) as Record<string, unknown>, indices,
          rentabilidade: m.rentabilidade, h1: h.h1, h2: h.h2, drawdown: m.drawdownMaximo, operacoes: r.novas.length, vizinhos: null,
          robusta: h.h1 >= hSem.h1 - 1e-9 && h.h2 >= hSem.h2 - 1e-9 && m.drawdownMaximo >= mSem.drawdownMaximo - 1e-9 && r.novas.length > 0 && m.rentabilidade > mSem.rentabilidade,
        };
        doTipo.push(x);
      }
      cache.set(k, x);
      return x;
    };
    // 1) Grade com os valores sugeridos (dá a visão geral e os vizinhos de cada combinação)
    for (const k of gerarCombinacoes(d, base, p.maximoPorTipo ?? BUSCA.combinacoesPorTipo)) {
      if (tempoAcabou()) { interrompida = true; break; }
      await avaliar(k.parametros, k.indices);
    }
    // 2) Ajuste um a um: cada parâmetro testado em toda a faixa, um por vez, saindo do padrão e dos melhores da grade.
    //    Escolhe olhando só a 1ª metade do período; a 2ª fica como prova (ver `robusta`).
    const campos = camposOtimizaveis(d);
    const dimensoes: Dimensao<Record<string, unknown>>[] = campos.map((c) => ({
      rotulo: c.rotulo, campo: c, valor: (x) => Number(x[c.chave]),
      com: (x, v) => (d.schema.safeParse({ ...x, [c.chave]: v }).success ? { ...x, [c.chave]: v } : null),
    }));
    const partidas = [...doTipo]
      .filter((x) => x.operacoes > 0 && x.h1 > hSem.h1 + 1e-9)
      .sort((a, b) => b.h1 - a.h1)
      .map((x) => x.parametros)
      .filter((x, i, l) => l.findIndex((y) => JSON.stringify(y) === JSON.stringify(x)) === i).slice(0, BUSCA.partidasUmAUm);
    for (const inicial of dimensoes.length && !interrompida ? partidas : []) {
      const r = await ajustarUmAUm({ inicial, dimensoes, parar: tempoAcabou, nota: async (x) => (await avaliar(x))?.h1 ?? null });
      ajustes++;
      const melhor = cache.get(JSON.stringify(r.melhor));
      // partidas diferentes podem chegar ao mesmo resultado (empate): marca só uma
      const igual = (a: Resultado, b: Resultado) => a.rentabilidade === b.rentabilidade && a.h1 === b.h1 && a.h2 === b.h2 && a.operacoes === b.operacoes;
      if (melhor && !doTipo.some((y) => y.ajustada && igual(y, melhor))) melhor.ajustada = true;
      if (r.interrompida) { interrompida = true; break; }
    }
    // Vizinhos dos melhores pontos do ajuste: cada parâmetro um ponto da varredura acima e abaixo
    for (const x of doTipo.filter((y) => y.ajustada)) {
      const viz: number[] = [];
      for (const c of campos) {
        const vals = valoresDoCampo(c, [Number(x.parametros[c.chave])]);
        const i = vals.indexOf(Number(x.parametros[c.chave]));
        for (const v of [vals[i - 1], vals[i + 1]]) {
          if (v === undefined || !d.schema.safeParse({ ...x.parametros, [c.chave]: v }).success) continue;
          const y = await avaliar({ ...x.parametros, [c.chave]: v });
          if (y) viz.push(y.rentabilidade);
        }
      }
      x.vizinhos = viz.length ? viz.reduce((a, b) => a + b, 0) / viz.length : null;
    }
    // Vizinhos: um parâmetro um passo para cima ou para baixo
    const chave = (ix: Record<string, number>) => JSON.stringify(Object.entries(ix).sort());
    const porIndice = new Map(doTipo.map((x) => [chave(x.indices), x]));
    for (const x of doTipo.filter((y) => !y.ajustada && Object.keys(y.indices).length)) {
      const viz: number[] = [];
      for (const [c, i] of Object.entries(x.indices)) {
        for (const dlt of [-1, 1]) {
          const v = porIndice.get(chave({ ...x.indices, [c]: i + dlt }));
          if (v) viz.push(v.rentabilidade);
        }
      }
      x.vizinhos = viz.length ? viz.reduce((a, b) => a + b, 0) / viz.length : null;
    }
    resultados.push(...doTipo);
    tiposConcluidos.add(tipo);
    if (interrompida) break;
  }
  // Além de medir cada regra isolada, testa pares de entrada e saída juntos. Para manter a busca rápida,
  // combina até três configurações promissoras de cada lado; a carteira e o caixa são compartilhados no motor.
  if (!interrompida) {
    const entradas = p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t) && papelEstrategia(t) === 'COMPRA');
    const saidas = p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t) && papelEstrategia(t) === 'VENDA');
    const candidatasDoTipo = (tipo: string) => resultados.filter((x) => x.tipo === tipo)
      .sort((a, b) => Number(b.robusta) - Number(a.robusta) || b.h1 - a.h1 || b.rentabilidade - a.rentabilidade).slice(0, 3);
    for (const entrada of entradas) for (const saida of saidas) {
      const configsEntrada = candidatasDoTipo(entrada), configsSaida = candidatasDoTipo(saida);
      for (const cEntrada of configsEntrada) for (const cSaida of configsSaida) {
        if (tempoAcabou()) { interrompida = true; break; }
        const r = sim.rodar([
          { definicao: definicao(entrada), parametros: cEntrada.parametros },
          { definicao: definicao(saida), parametros: cSaida.parametros },
        ]);
        simulacoes++;
        const ops = [...r.operacoes, ...r.novas];
        const pontos = aplicarImpostoEstimado(serie(ops), ops, prep.ativos);
        const m = calcularMetricas(pontos, prep.base.cdi100);
        if (!m) continue;
        const h = metade(pontos);
        const nomeEntrada = definicao(entrada).nome;
        const nomeSaida = definicao(saida).nome;
        resultados.push({
          tipo: 'PAR_COMPRA_VENDA', nomeTipo: `${nomeEntrada} + ${nomeSaida}`, parametros: {}, indices: {},
          regras: [
            { tipo: entrada, nomeTipo: nomeEntrada, parametros: cEntrada.parametros },
            { tipo: saida, nomeTipo: nomeSaida, parametros: cSaida.parametros },
          ],
          rentabilidade: m.rentabilidade, h1: h.h1, h2: h.h2, drawdown: m.drawdownMaximo, operacoes: r.novas.length, vizinhos: null,
          robusta: h.h1 >= hSem.h1 - 1e-9 && h.h2 >= hSem.h2 - 1e-9 && m.drawdownMaximo >= mSem.drawdownMaximo - 1e-9 && r.novas.length > 0 && m.rentabilidade > mSem.rentabilidade,
        });
      }
      if (interrompida) break;
    }
    if (entradas.length && saidas.length) prep.avisos.push('Os pares usam até três configurações promissoras de cada lado. Para refinar os parâmetros em conjunto, leve o par ao cenário e use o Combinador.');
  }
  if (interrompida) {
    const faltamTipos = tiposOtimizados.filter((t) => !tiposConcluidos.has(t)).map((t) => definicao(t).nome);
    prep.avisos.push(`A busca atingiu ${Math.round(BUSCA.limiteOtimizadorMs / 60000)} minutos após ${simulacoes} simulações. ${faltamTipos.length ? `Tipos ainda não avaliados: ${faltamTipos.join(', ')}.` : 'Os tipos individuais terminaram; alguns pares podem ter ficado pendentes.'}`);
  }
  resultados.sort((a, b) => Number(b.robusta) - Number(a.robusta) || b.h2 - a.h2 || b.rentabilidade - a.rentabilidade);
  // A prova fora da amostra decide a recomendação; retorno total não deve escolher quem acabou de ser testado.
  const robustas = resultados.filter((x) => x.robusta);
  const recomendada = [...robustas].sort((a, b) => b.h2 - a.h2 || b.rentabilidade - a.rentabilidade || b.drawdown - a.drawdown)[0] ?? null;
  const limpar = (x: (typeof resultados)[number]) => ({ ...x, indices: undefined });
  return {
    inicio, fim: sem[sem.length - 1].data, meio, simulacoes, ativos: ativosAlvo,
    manter: { rentabilidade: mSem.rentabilidade, h1: hSem.h1, h2: hSem.h2, drawdown: mSem.drawdownMaximo },
    cdi: mSem.cdiPeriodo,
    melhores: [...resultados.slice(0, 25), ...resultados.filter((x, i) => x.ajustada && i >= 25)].map(limpar),
    /** Buscas um a um feitas (cada uma ajusta todos os parâmetros de um tipo, a partir de um ponto de partida). */
    ajustes,
    quantasBatem: resultados.filter((x) => x.rentabilidade > mSem.rentabilidade).length,
    quantasRobustas: robustas.length,
    recomendada: recomendada ? limpar(recomendada) : null,
    avisos: prep.avisos,
  };
}

/* ---------- Combinador: todas as combinações das estratégias salvas (e dos parâmetros delas) ---------- */

export interface PedidoCombinacao {
  config: ConfigBacktest;
  /** Estratégias salvas (versões) que entram nas combinações. */
  versaoIds: number[];
  /** Troca os ativos de cada estratégia pelos ativos da carteira de partida (as que têm campo "Ativos"). */
  aplicarAosAtivos: boolean;
  /** Também testa variações dos parâmetros de cada estratégia. */
  ajustarParametros?: boolean;
  /** Também testa a configuração do cenário que é escolha (valor mínimo por operação e carência das vendas). */
  ajustarCenario?: boolean;
  /** Combinação que está no cenário hoje (para comparar). */
  atuais?: number[];
}

export interface ProgressoBusca { fase: string; feitas: number; total: number }

type Params = Record<string, unknown>;
/** Configuração do cenário que a busca pode variar: são escolhas, não fatos (o custo e o % do CDI ficam como estão). */
interface ConfigBusca { valorMinimo: number; carencia: number }

interface CombinacaoAvaliada {
  /** Estratégias da combinação e, das que tiveram os parâmetros trocados na busca, os parâmetros usados. */
  versaoIds: number[];
  parametros: Record<number, Params>;
  /** Valor mínimo por operação e carência das vendas usados nesta simulação. */
  valorMinimo: number;
  carencia: number;
  rentabilidade: number;
  /** Rendimento no período de escolha (2/3 iniciais) e no de prova (1/3 final). */
  escolha: number;
  prova: number;
  drawdown: number;
  operacoes: number;
  /** Média do resultado com cada parâmetro trocado um passo acima ou abaixo (só na busca com parâmetros). */
  vizinhos: number | null;
  /** Bateu o "manter" na escolha e na prova. */
  robusta: boolean;
  /** Melhor ponto do ajuste um a um de todos os parâmetros das estratégias desta combinação. */
  ajustada?: boolean;
}

/**
 * Testa as combinações das estratégias escolhidas sobre o mesmo ponto de partida e período. Sem ajustar parâmetros,
 * roda todos os subconjuntos. Com ajuste: avalia cada regra isolada, preserva finalistas eficientes e algumas
 * alternativas, testa pares e combina progressivamente os melhores conjuntos quando a grade completa é grande.
 * Refinamento de parâmetros só é feito nos conjuntos promissores. O período é dividido para escolha e prova. Nada é gravado.
 */
export async function combinarEstrategias(p: PedidoCombinacao, progresso: (x: ProgressoBusca) => void = () => {}) {
  const t0 = Date.now();
  const inicio = resolverInicio(p.config);
  const ids = [...new Set(p.versaoIds)];
  if (!ids.length) throw erro(400, 'Escolha ao menos uma estratégia.');
  if (ids.length > BUSCA.maximoCombinar) throw erro(400, `Escolha no máximo ${BUSCA.maximoCombinar} estratégias (são ${2 ** BUSCA.maximoCombinar - 1} combinações).`);
  progresso({ fase: 'Preparando cotações', feitas: 0, total: 0 });
  // sem a lista de ativos aqui: a troca é feita abaixo, para "Usar" saber o que mudou em relação ao que está salvo
  const prep = await prepararBacktest({ ...p.config, ativos: undefined, inicio, versaoIds: ids, parametros: {}, fatias: {} }, ESPERA_ATIVO_NOVO_MS);
  // Ativos em que as estratégias operam: a lista "Ativos para comprar" da simulação, se houver; senão, com "aplicar aos ativos da carteira", os ativos da partida.
  const listaSimulacao = [...new Set((p.config.ativos ?? []).map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const ativosPartida = [...new Set(prep.ops0.filter((o) => o.tipo === 'COMPRA' && o.ticker).map((o) => o.ticker!))];
  const ativosCarteira = listaSimulacao.length ? listaSimulacao : p.aplicarAosAtivos ? ativosPartida : [];
  if (!listaSimulacao.length && p.aplicarAosAtivos && !ativosPartida.length) prep.avisos.push('A partida não tem ativos: as estratégias rodaram com os ativos salvos nelas.');

  const estrategias = prep.versoes.map((v) => {
    const d = definicao(v.tipo);
    const salvos = d.schema.parse(json(v.parametros)) as Params;
    let base = salvos;
    if (ativosCarteira.length && (Array.isArray(salvos.ativos) || Array.isArray(salvos.alocacao))) {
      const x = comAtivos(d, salvos, ativosCarteira) as Params | null;
      if (x) base = x;
      else prep.avisos.push(`${String(v.nome)}: não aceita os ativos ${ativosCarteira.join(', ')}; rodou com os dela.`);
    }
    const variacoes = p.ajustarParametros ? gerarCombinacoes(d, base, BUSCA.variacoesPorEstrategia).map((k) => ({ ...k, parametros: d.schema.parse(k.parametros) as Params })) : [];
    return {
      versaoId: Number(v.id), estrategiaId: Number(v.estrategia_id), codigo: codigoEstrategia(Number(v.estrategia_id)), nome: String(v.nome), tipo: String(v.tipo), nomeTipo: d.nome,
      salvos, base, ajustada: JSON.stringify(base) !== JSON.stringify(salvos), definicao: d, variacoes,
    };
  });
  // Variações com janelas maiores precisam de mais histórico antes do início
  const desde = inicioCotacoes(inicio, estrategias.flatMap((e) => [{ tipo: e.tipo, parametros: e.base }, ...e.variacoes.map((k) => ({ tipo: e.tipo, parametros: k.parametros }))]));
  const tickers = [...new Set([...ativosCarteira, ...estrategias.flatMap((e) => e.definicao.tickers(e.base))])];
  const curtos = tickers.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (curtos.length) {
    const g = await garantirDados(curtos, inicio, prep.base, desde, ESPERA_ATIVO_NOVO_MS);
    prep.base = g.base;
  }
  const semHistorico = curtos.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (semHistorico.length && estrategias.some((e) => e.definicao.aquecimento)) {
    prep.avisos.push(`${semHistorico.join(', ')}: o histórico não cobre o aquecimento das médias antes de ${br(inicio)}; as estratégias que olham para trás só começam a decidir depois.`);
  }

  const sim = simulador(prep, inicio);
  const { serie } = sim;
  const sem = sim.semEstrategias();
  if (sem.length < 30) throw erro(400, 'Período curto demais ou sem cotações para comparar.');
  const corte = sem[indiceDoCorte(sem.length, BUSCA.corteCombinador)].data;
  const partes = (c: PontoCota[]) => {
    const i = c.findIndex((x) => x.data >= corte);
    const a = c[0].cota, m = c[i].cota, f = c[c.length - 1].cota;
    return { escolha: m / a - 1, prova: f / m - 1 };
  };
  const mSem = calcularMetricas(sem, prep.base.cdi100)!;
  const pSem = partes(sem);

  // Uma simulação: as estratégias marcadas, cada uma com os parâmetros dados
  type Escolha = Map<number, Params>; // índice da estratégia → parâmetros
  const cache = new Map<string, CombinacaoAvaliada | null>();
  let simulacoes = 0;
  const cfgCenario: ConfigBusca = { valorMinimo: prep.valorMinimo, carencia: prep.carencia };
  const chaveDe = (x: Escolha, cfg: ConfigBusca = cfgCenario) => JSON.stringify([[...x.entries()].sort((a, b) => a[0] - b[0]), cfg.valorMinimo, cfg.carencia]);
  async function avaliar(x: Escolha, cfg: ConfigBusca = cfgCenario): Promise<CombinacaoAvaliada | null> {
    const k = chaveDe(x, cfg);
    if (cache.has(k)) return cache.get(k)!;
    const lista = [...x.entries()].sort((a, b) => a[0] - b[0]);
    const r = sim.rodar(lista.map(([i, par]) => ({ definicao: estrategias[i].definicao, parametros: par })), { carencia: cfg.carencia, valorMinimo: cfg.valorMinimo });
    const operacoes = [...r.operacoes, ...r.novas];
    const com = aplicarImpostoEstimado(serie(operacoes), operacoes, prep.ativos);
    const m = calcularMetricas(com, prep.base.cdi100);
    let res: CombinacaoAvaliada | null = null;
    if (m) {
      const pt = partes(com);
      res = {
        versaoIds: lista.map(([i]) => estrategias[i].versaoId),
        parametros: Object.fromEntries(lista.filter(([i, par]) => JSON.stringify(par) !== JSON.stringify(estrategias[i].salvos)).map(([i, par]) => [estrategias[i].versaoId, par])),
        valorMinimo: cfg.valorMinimo, carencia: cfg.carencia,
        rentabilidade: m.rentabilidade, escolha: pt.escolha, prova: pt.prova, drawdown: m.drawdownMaximo, operacoes: r.novas.length, vizinhos: null,
        robusta: pt.escolha >= pSem.escolha - 1e-9 && pt.prova >= pSem.prova - 1e-9 && m.drawdownMaximo >= mSem.drawdownMaximo - 1e-9 && r.novas.length > 0 && m.rentabilidade > mSem.rentabilidade,
      };
    }
    cache.set(k, res);
    if (++simulacoes % BUSCA.loteSimulacoes === 0) await new Promise((ok) => setImmediate(ok)); // cede o event loop entre lotes
    return res;
  }
  const tempoAcabou = () => Date.now() - t0 > BUSCA.limiteMs;
  let interrompida = false;

  // Etapa: todos os subconjuntos com os parâmetros como estão
  const N = estrategias.length;
  const totalSub = 2 ** N - 1;
  const totalPrevisto = totalSub + (p.ajustarParametros ? estrategias.reduce((s, e) => s + e.variacoes.length, 0) : 0);
  for (let mascara = 1; mascara <= totalSub; mascara++) {
    if (tempoAcabou()) { interrompida = true; break; }
    await avaliar(new Map(estrategias.flatMap((e, i) => (mascara & (1 << i) ? [[i, e.base] as const] : []))));
    if (mascara % 8 === 0) progresso({ fase: 'Combinando as estratégias como estão', feitas: mascara, total: totalSub });
  }

  const escolhaDaCombinacao = (c: CombinacaoAvaliada): Escolha =>
    new Map(c.versaoIds.map((v) => { const i = estrategias.findIndex((e) => e.versaoId === v); return [i, c.parametros[v] ?? estrategias[i].base] as const; }));
  let combinacoesAjustadas = 0;
  let combinacoesParaAjustar = 0;

  if (p.ajustarParametros && !interrompida) {
    // Os parâmetros das estratégias de uma combinação, um a um; a nota é o rendimento no período de escolha
    const dimensoesDe = (indices: number[]): Dimensao<Escolha>[] => indices.flatMap((i) => {
      const d = estrategias[i].definicao;
      return camposOtimizaveis(d).map((c) => ({
        rotulo: `${estrategias[i].codigo} ${c.rotulo}`, campo: c,
        valor: (x: Escolha) => Number(x.get(i)![c.chave]),
        com: (x: Escolha, v: number) => {
          const r = d.schema.safeParse({ ...x.get(i)!, [c.chave]: v });
          return r.success ? new Map([...x, [i, r.data as Params]]) : null;
        },
      }));
    });
    const notaEscolha = async (x: Escolha) => (await avaliar(x))?.escolha ?? null;
    const semRepetir = (l: Params[]) => l.filter((x, j) => l.findIndex((y) => JSON.stringify(y) === JSON.stringify(x)) === j);

    // 1ª etapa: mede cada estratégia isolada. Só candidatos que superam manter na janela de escolha
    // avançam para refinamento; isso evita gastar a busca combinada com parâmetros já fracos sozinhos.
    const finalistas: Params[][] = [];
    let feitas = 0;
    for (const [i, e] of estrategias.entries()) {
      const notas: { k: (typeof e.variacoes)[number]; r: CombinacaoAvaliada }[] = [];
      for (const k of e.variacoes) {
        if (tempoAcabou()) { interrompida = true; break; }
        const r = await avaliar(new Map([[i, k.parametros]]));
        if (r) notas.push({ k, r });
        progresso({ fase: `Testando parâmetros de ${e.codigo} ${e.nome}`, feitas: ++feitas, total: totalPrevisto - totalSub });
      }
      const chave = (ix: Record<string, number>) => JSON.stringify(Object.entries(ix).sort());
      const porIndice = new Map(notas.map((x) => [chave(x.k.indices), x.r.escolha]));
      const suavizada = (x: (typeof notas)[number]) => {
        const v = [x.r.escolha];
        for (const [c, ix] of Object.entries(x.k.indices)) for (const dl of [-1, 1]) {
          const y = porIndice.get(chave({ ...x.k.indices, [c]: ix + dl }));
          if (y !== undefined) v.push(y);
        }
        return v.reduce((s, y) => s + y, 0) / v.length;
      };
      const pontuacao = (x: (typeof notas)[number]) => suavizada(x);
      const ranqueadas = notas
        .filter((x) => x.r.operacoes > 0 && x.r.escolha > pSem.escolha + 1e-9)
        .sort((a, b) => pontuacao(b) - pontuacao(a));
      // Uma regra pode ser útil em conjunto mesmo que isolada não supere a carteira. Reserva uma vaga
      // para a melhor alternativa ativa, além das eficientes, para que a etapa de pares possa medir sinergia.
      const alternativas = notas.filter((x) => x.r.operacoes > 0).sort((a, b) => pontuacao(b) - pontuacao(a));
      const candidatas = semRepetir([
        ...ranqueadas.slice(0, BUSCA.finalistasPorEstrategia - 1).map((x) => x.k.parametros),
        ...alternativas.slice(0, 1).map((x) => x.k.parametros),
      ]);
      const ajustadas: Params[] = [];
      // Não ajusta o padrão sem evidência de eficiência; parte do melhor candidato aprovado.
      for (const inicial of interrompida ? [] : candidatas.slice(0, 1)) {
        progresso({ fase: `Ajustando um a um os parâmetros de ${e.codigo} ${e.nome}`, feitas: i + 1, total: N });
        const r = await ajustarUmAUm({ inicial: new Map([[i, inicial]]), dimensoes: dimensoesDe([i]), nota: notaEscolha, parar: tempoAcabou });
        ajustadas.push(r.melhor.get(i)!);
        if (r.interrompida) { interrompida = true; break; }
      }
      finalistas.push(semRepetir([...ajustadas, ...candidatas]).slice(0, BUSCA.finalistasPorEstrategia));
    }

    // 2ª etapa: estratégias sem variação eficiente mantêm apenas a opção salva.
    // A ausência continua disponível para cada uma, mas os parâmetros ruins não multiplicam a grade.
    const opcoes = estrategias.map((e, i) => [null, e.base, ...(finalistas[i] ?? [])]
      .filter((x, j, l) => !x || l.findIndex((y) => JSON.stringify(y) === JSON.stringify(x)) === j));
    const totalExaustivo = opcoes.reduce((s, o) => s * o.length, 1) - 1;
    const escolhaDe = (ix: number[]): Escolha => new Map(ix.flatMap((j, i) => (opcoes[i][j] ? [[i, opcoes[i][j]!] as const] : [])));
    if (totalExaustivo <= BUSCA.maximoExaustivo) {
      for (let c = 1, feitas2 = 0; c <= totalExaustivo; c++) {
        if (tempoAcabou()) { interrompida = true; break; }
        let resto = c;
        const ix = opcoes.map((o) => { const j = resto % o.length; resto = Math.floor(resto / o.length); return j; });
        if (ix.every((j) => j === 0)) continue;
        await avaliar(escolhaDe(ix));
        if (++feitas2 % 8 === 0) progresso({ fase: 'Combinando estratégias e parâmetros', feitas: feitas2, total: totalExaustivo });
      }
    } else {
      // Busca progressiva: mede todos os pares possíveis de finalistas e expande os melhores
      // conjuntos um nível de cada vez, em vez de explorar a grade cartesiana inteira.
      const comparar = (a: CombinacaoAvaliada, b: CombinacaoAvaliada) => b.escolha - a.escolha || b.prova - a.prova || a.drawdown - b.drawdown;
      const pares: CombinacaoAvaliada[] = [];
      let paresFeitos = 0;
      for (let i = 0; i < N && !interrompida; i++) {
        for (let j = i + 1; j < N && !interrompida; j++) {
          for (const pi of opcoes[i].slice(1)) {
            for (const pj of opcoes[j].slice(1)) {
              if (tempoAcabou()) { interrompida = true; break; }
              const r = await avaliar(new Map([[i, pi!], [j, pj!]]));
              if (r?.operacoes) pares.push(r);
            }
            if (interrompida) break;
          }
          paresFeitos++;
          progresso({ fase: 'Testando pares de estratégias', feitas: paresFeitos, total: N * (N - 1) / 2 });
        }
      }
      const manterDiversos = (candidatos: CombinacaoAvaliada[]) => {
        const grupos = new Map<string, CombinacaoAvaliada[]>();
        for (const c of [...candidatos].sort(comparar)) {
          const chave = [...c.versaoIds].sort((a, b) => a - b).join(',');
          const grupo = grupos.get(chave) ?? [];
          // Mantém até duas parametrizações por conjunto de regras para não perder sinergias distintas.
          if (grupo.length < 2) { grupo.push(c); grupos.set(chave, grupo); }
        }
        return [...grupos.values()].slice(0, BUSCA.larguraBuscaProgressiva).flat();
      };
      let fronteira = manterDiversos(pares);
      for (let tamanho = 3; tamanho <= N && fronteira.length && !interrompida; tamanho++) {
        const proximos: CombinacaoAvaliada[] = [];
        const vistos = new Set<string>();
        for (const c of fronteira) {
          const escolhida = escolhaDaCombinacao(c);
          for (let i = 0; i < N; i++) {
            if (escolhida.has(i)) continue;
            for (const par of opcoes[i].slice(1)) {
              if (tempoAcabou()) { interrompida = true; break; }
              const tentativa = new Map(escolhida);
              tentativa.set(i, par!);
              const assinatura = chaveDe(tentativa);
              if (vistos.has(assinatura)) continue;
              vistos.add(assinatura);
              const r = await avaliar(tentativa);
              if (r?.operacoes) proximos.push(r);
            }
            if (interrompida) break;
          }
          if (interrompida) break;
        }
        fronteira = manterDiversos(proximos);
        progresso({ fase: `Expandindo conjuntos com ${tamanho} estratégias`, feitas: N - tamanho + 1, total: N - 2 });
      }
    }

    // 3ª etapa: cada combinação de estratégias com todos os parâmetros de todas elas ajustados um a um, da mais
    // promissora para a menos, até o limite de tempo
    const melhorPorConjunto = new Map<string, CombinacaoAvaliada>();
    for (const c of cache.values()) {
      if (!c) continue;
      const k = [...c.versaoIds].sort((a, b) => a - b).join(',');
      const atual = melhorPorConjunto.get(k);
      if (!atual || c.escolha > atual.escolha) melhorPorConjunto.set(k, c);
    }
    const elegiveis = [...melhorPorConjunto.values()]
      .filter((c) => c.operacoes > 0 && c.escolha > pSem.escolha + 1e-9)
      .sort((a, b) => b.escolha - a.escolha);
    combinacoesParaAjustar = elegiveis.length;
    const fila = elegiveis.slice(0, BUSCA.conjuntosAjusteFino);
    for (const [n0, c] of fila.entries()) {
      if (interrompida || tempoAcabou()) { interrompida = true; break; }
      progresso({ fase: 'Ajustando um a um todos os parâmetros de cada combinação', feitas: n0, total: fila.length });
      const x = escolhaDaCombinacao(c);
      const r = await ajustarUmAUm({ inicial: x, dimensoes: dimensoesDe([...x.keys()]), nota: notaEscolha, parar: tempoAcabou });
      const melhor = cache.get(chaveDe(r.melhor));
      if (melhor) melhor.ajustada = true;
      if (r.interrompida) { interrompida = true; break; }
      combinacoesAjustadas++;
    }
    if (combinacoesAjustadas < combinacoesParaAjustar) {
      prep.avisos.push(`${combinacoesAjustadas} de ${combinacoesParaAjustar} combinações tiveram todos os parâmetros ajustados um a um (as mais promissoras primeiro); as outras ficaram com as variações das etapas anteriores.`);
    }
  }

  // Configuração do cenário: as melhores combinações com cada valor mínimo por operação e carência das vendas.
  // A escolha é feita, como o resto, olhando só o período de escolha.
  if (p.ajustarCenario && !interrompida) {
    const porEscolha = (a: CombinacaoAvaliada, b: CombinacaoAvaliada) => b.escolha - a.escolha;
    const topo = [...cache.values()]
      .filter((x): x is CombinacaoAvaliada => !!x && x.operacoes > 0 && x.escolha > pSem.escolha + 1e-9)
      .sort(porEscolha)
      .slice(0, BUSCA.combinacoesAjusteCenario);
    const grade = BUSCA.valoresMinimos.flatMap((valorMinimo) => BUSCA.carencias.map((carencia) => ({ valorMinimo, carencia })));
    const total = topo.length * grade.length;
    let feitas = 0;
    for (const c of topo) {
      for (const cfg of grade) {
        if (tempoAcabou()) { interrompida = true; break; }
        await avaliar(escolhaDaCombinacao(c), cfg);
        if (++feitas % 4 === 0) progresso({ fase: 'Testando valor mínimo por operação e carência das vendas', feitas, total });
      }
      if (interrompida) break;
    }
  }

  const todas = [...cache.values()].filter((x): x is CombinacaoAvaliada => !!x);
  // Exibe primeiro combinações robustas, ordenadas pela prova; o período total só desempata.
  todas.sort((a, b) => Number(b.robusta) - Number(a.robusta) || b.prova - a.prova || b.rentabilidade - a.rentabilidade || a.versaoIds.length - b.versaoIds.length || Number(!!b.ajustada) - Number(!!a.ajustada));
  // Parâmetros diferentes com o mesmo resultado (empate): mostra um só
  const assinatura = (c: CombinacaoAvaliada) => JSON.stringify([[...c.versaoIds].sort((a, b) => a - b), c.rentabilidade, c.escolha, c.prova, c.operacoes, c.valorMinimo, c.carencia]);
  const vistas = new Set<string>();
  const melhores = todas.filter((c) => !vistas.has(assinatura(c)) && vistas.add(assinatura(c))).slice(0, 30);

  // Recomendação: a de melhor resultado entre as que bateram o manter na escolha e na prova
  const recomendada = todas.filter((x) => x.robusta).sort((a, b) => b.prova - a.prova || b.rentabilidade - a.rentabilidade || b.drawdown - a.drawdown)[0] ?? null;
  if (recomendada && !melhores.includes(recomendada)) melhores.push(recomendada);

  // Sensibilidade das melhores com parâmetros trocados: cada parâmetro numérico um passo acima e abaixo
  if (p.ajustarParametros) {
    const medir = [...new Set([...(recomendada ? [recomendada] : []), ...melhores.slice(0, BUSCA.conjuntosSensibilidade)])];
    for (const [n0, c] of medir.entries()) {
      if (!Object.keys(c.parametros).length || tempoAcabou()) continue;
      progresso({ fase: 'Medindo a sensibilidade das melhores', feitas: n0, total: medir.length });
      const escolha = escolhaDaCombinacao(c);
      const cfg: ConfigBusca = { valorMinimo: c.valorMinimo, carencia: c.carencia };
      const vals: number[] = [];
      for (const [i, par] of escolha) {
        for (const campo of camposOtimizaveis(estrategias[i].definicao)) {
          const s = valoresDoCampo(campo, [par[campo.chave] as number]);
          const atual = s.indexOf(par[campo.chave] as number);
          if (atual < 0) continue;
          for (const dl of [-1, 1]) {
            const v = s[atual + dl];
            if (v === undefined || !estrategias[i].definicao.schema.safeParse({ ...par, [campo.chave]: v }).success) continue;
            const r = await avaliar(new Map([...escolha, [i, estrategias[i].definicao.schema.parse({ ...par, [campo.chave]: v }) as Params]]), cfg);
            if (r) vals.push(r.rentabilidade);
          }
        }
      }
      c.vizinhos = vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
    }
  }

  const atuais = estrategias.flatMap((e, i) => ((p.atuais ?? []).includes(e.versaoId) ? [[i, e.base] as const] : []));
  const atual = atuais.length ? (cache.get(chaveDe(new Map(atuais))) ?? null) : null;
  if (interrompida) prep.avisos.push(`A busca parou depois de ${Math.round(BUSCA.limiteMs / 60000)} minutos; os resultados são das ${simulacoes} simulações feitas até ali. Escolha menos estratégias para testar tudo.`);
  return {
    inicio, fim: sem[sem.length - 1].data, corte, simulacoes, ajustouParametros: !!p.ajustarParametros, ajustouCenario: !!p.ajustarCenario, combinacoesAjustadas, combinacoesParaAjustar,
    cenario: cfgCenario, ativos: ativosCarteira, aplicouAosAtivos: ativosCarteira.length > 0,
    manter: { rentabilidade: mSem.rentabilidade, escolha: pSem.escolha, prova: pSem.prova, drawdown: mSem.drawdownMaximo },
    cdi: mSem.cdiPeriodo,
    estrategias: estrategias.map((e) => ({
      versaoId: e.versaoId, estrategiaId: e.estrategiaId, codigo: e.codigo, nome: e.nome, tipo: e.tipo, nomeTipo: e.nomeTipo, parametros: e.base, ajustada: e.ajustada,
    })),
    melhores,
    atual,
    quantasBatem: todas.filter((x) => x.rentabilidade > mSem.rentabilidade).length,
    quantasRobustas: todas.filter((x) => x.robusta).length,
    recomendada,
    segundos: Math.round((Date.now() - t0) / 1000),
    avisos: [...new Set(prep.avisos)],
  };
}

export type ResultadoCombinacao = Awaited<ReturnType<typeof combinarEstrategias>>;

/* A busca roda em segundo plano: a tela pede, recebe um número e acompanha o progresso. */
interface BuscaEmAndamento { progresso: ProgressoBusca; resultado?: ResultadoCombinacao; erro?: { status: number; mensagem: string }; criadaEm: number }
const buscas = new Map<string, BuscaEmAndamento>();

export function iniciarCombinacao(p: PedidoCombinacao): string {
  for (const [k, b] of buscas) if (Date.now() - b.criadaEm > 60 * 60_000) buscas.delete(k);
  const id = randomUUID();
  const b: BuscaEmAndamento = { progresso: { fase: 'Começando', feitas: 0, total: 0 }, criadaEm: Date.now() };
  buscas.set(id, b);
  combinarEstrategias(p, (x) => { b.progresso = x; })
    .then((r) => { b.resultado = r; })
    .catch((e: unknown) => {
      const x = e as { status?: number; message?: string };
      b.erro = { status: e instanceof ZodError ? 400 : (x.status ?? 500), mensagem: mensagemDeErro(e) || 'Falha na busca.' };
    });
  return id;
}

export function estadoCombinacao(id: string) {
  const b = buscas.get(id);
  if (!b) throw erro(404, 'Busca não encontrada (o servidor pode ter reiniciado). Rode de novo.');
  return { pronta: !!(b.resultado || b.erro), progresso: b.progresso, resultado: b.resultado ?? null, erro: b.erro?.mensagem ?? null };
}

/** Guarda a configuração da tela de backtest do cenário (o cartão passa a mostrar o mesmo backtest). */
export async function salvarConfigBacktest(carteiraId: number, c: ConfigBacktest) {
  await buscarCarteira(carteiraId);
  await pool.query('UPDATE carteiras_virtuais SET config_backtest = ? WHERE id = ?', [JSON.stringify(c), carteiraId]);
  cacheBacktestAnual.delete(carteiraId);
}

/* ---------- Conferência independente dos backtests dos cenários (só leitura) ---------- */

export interface ConferenciaBacktest {
  id: number;
  nome: string;
  inicio: string | null;
  fim: string | null;
  partida: string | null;
  erro?: string;
  /** O número do cartão (motor) e o refeito pela conta independente, que não usa o motor. */
  rentabilidade: { motor: number | null; independente: number | null; semEstrategias: number | null; cdi: number | null };
  patrimonioFinal: { motor: number | null; independente: number | null };
  /** Maior diferença de patrimônio num dia entre o motor e a conta independente (R$). */
  maiorDiferencaDia: number;
  problemas: string[];
  operacoes: { ticker: string; compras: number; vendas: number; qtdComprada: number; qtdVendida: number; precoMedioCompra: number | null; precoMedioVenda: number | null; resultado: number }[];
  /** Quanto cada ativo usado variou no período só pela cotação (para comparar com um gráfico externo). */
  ativos: { ticker: string; primeira: string | null; precoInicio: number | null; precoFim: number | null; variacao: number | null; pregoesSemCotacao: number }[];
  saltos: { ticker: string; data: string; de: number; para: number; variacao: number }[];
}

/**
 * Refaz o backtest do cartão de cada cenário (a mesma configuração da aba Backtest; sem ela, 12 meses) e confere cada
 * número com uma conta independente: preços = fechamento do dia, caixa nunca negativo, nunca vende sem ter, patrimônio
 * de cada dia e rentabilidade. Mostra também quanto cada ativo variou só pela cotação e os saltos nas cotações.
 */
export async function conferirBacktests(): Promise<ConferenciaBacktest[]> {
  const out: ConferenciaBacktest[] = [];
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  for (const cv of await listarCarteiras()) {
    const config = configDoCartao(cv);
    const linha: ConferenciaBacktest = {
      id: cv.id, nome: cv.nome, inicio: null, fim: null, partida: config.partida,
      rentabilidade: { motor: null, independente: null, semEstrategias: null, cdi: null }, patrimonioFinal: { motor: null, independente: null },
      maiorDiferencaDia: 0, problemas: [], operacoes: [], ativos: [], saltos: [],
    };
    try {
      const p = { ...config, valorMinimoOperacao: cv.valorMinimoOperacao, inicio: resolverInicio(config) };
      linha.inicio = p.inicio;
      const prep = await prepararBacktest(p, ESPERA_TELA_MS);
      const { caixaPct, custoPct, ops0, base, todos } = prep;
      const sim = simulador(prep, p.inicio);
      const { cdi } = sim;
      const r = sim.rodarVersoes();
      const opsCom = [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))];
      const serieMotor = serieVirtual(opsCom, cdi, base.precos, hoje);
      const com = calcularMetricas(comPontoDePartida(calcularCotas(serieMotor)), base.cdi100);
      const sem = calcularMetricas(comPontoDePartida(calcularCotas(serieVirtual(ops0, cdi, base.precos, hoje))), base.cdi100);
      const ind = conferirIndependente(opsCom, base.cdiObs, caixaPct, base.precos, hoje, custoPct);
      const erroLivro = reproduzir(opsCom, cdi).erro;
      linha.problemas = [...(erroLivro ? [`Livro recusou: ${erroLivro}`] : []), ...ind.problemas];
      serieMotor.forEach((x, k) => {
        const d = Math.abs(x.valor - (ind.serie[k]?.valor ?? 0));
        if (d > linha.maiorDiferencaDia) linha.maiorDiferencaDia = round2(d);
      });
      // rentabilidade independente com o mesmo ponto de partida (capital do 1º dia)
      const p0 = ind.serie[0];
      const fator = p0 && p0.fluxo > 1e-7 && p0.valor > 1e-7 ? p0.valor / p0.fluxo : 1;
      linha.rentabilidade = {
        motor: com?.rentabilidade ?? null,
        independente: ind.cotas.length ? (ind.cotas.at(-1)! / ind.cotas[0]) * fator - 1 : null,
        semEstrategias: sem?.rentabilidade ?? null, cdi: com?.cdiPeriodo ?? null,
      };
      linha.fim = com?.fim ?? null;
      linha.patrimonioFinal = { motor: round2(serieMotor.at(-1)?.valor ?? 0), independente: round2(ind.serie.at(-1)?.valor ?? 0) };
      const dec = decomporResultado(opsCom, cdi, base.precos, hoje);
      const porTicker = new Map<string, ConferenciaBacktest['operacoes'][number]>();
      for (const o of r.novas) {
        if (!o.ticker || (o.tipo !== 'COMPRA' && o.tipo !== 'VENDA')) continue;
        const x = porTicker.get(o.ticker) ?? { ticker: o.ticker, compras: 0, vendas: 0, qtdComprada: 0, qtdVendida: 0, precoMedioCompra: null, precoMedioVenda: null, resultado: 0 };
        if (o.tipo === 'COMPRA') {
          x.precoMedioCompra = ((x.precoMedioCompra ?? 0) * x.qtdComprada + o.valor) / (x.qtdComprada + o.quantidade);
          x.compras++;
          x.qtdComprada += o.quantidade;
        } else {
          x.precoMedioVenda = ((x.precoMedioVenda ?? 0) * x.qtdVendida + o.valor) / (x.qtdVendida + o.quantidade);
          x.vendas++;
          x.qtdVendida += o.quantidade;
        }
        porTicker.set(o.ticker, x);
      }
      for (const x of porTicker.values()) x.resultado = round2(dec.porAtivo.find((a) => a.ticker === x.ticker)?.resultado ?? 0);
      linha.operacoes = [...porTicker.values()].map((x) => ({ ...x, precoMedioCompra: x.precoMedioCompra && round2(x.precoMedioCompra), precoMedioVenda: x.precoMedioVenda && round2(x.precoMedioVenda) }));
      linha.ativos = todos.map((t) => {
        const ini = base.precos.em(t, p.inicio);
        const fim = base.precos.em(t, ate);
        const semCot = diasUteis(p.inicio, ate).filter((d) => base.precos.exato(t, d) === null).length;
        return { ticker: t, primeira: base.precos.primeiraData(t), precoInicio: ini, precoFim: fim, variacao: ini && fim ? fim / ini - 1 : null, pregoesSemCotacao: semCot };
      });
      linha.saltos = auditarSimulacao(opsCom, cdi, base.precos, hoje, { tickers: todos }).saltos.map((s) => ({ ticker: s.ticker, data: s.data, de: s.de, para: s.para, variacao: s.variacao }));
    } catch (e) {
      linha.erro = mensagemDeErro(e);
    }
    out.push(linha);
  }
  return out;
}

/** Mensagem legível de um erro (parâmetros inválidos vêm do zod como uma lista em JSON). */
function mensagemDeErro(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => `${i.path.join('.') || 'parâmetros'}: ${i.message}`).join('; ');
  return (e as Error)?.message ?? String(e);
}
