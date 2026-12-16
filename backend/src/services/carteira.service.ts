import { calcularCarteira } from '../domain/carteira';
import { calcularIR } from '../domain/imposto';
import { calcularProgressoMeta } from '../domain/metas';
import { Contexto } from '../domain/simulacao';
import { hojeISO, mesDe } from '../domain/util';
import * as repo from './repositorio';

/** Carrega tudo do banco e roda os motores. Para carteira pessoal (milhares de linhas) é rápido o suficiente. */
export async function carregarContexto(ano?: number): Promise<Contexto> {
  const anoMeta = ano ?? new Date().getFullYear();
  const [movimentacoes, ativos, cotacoes, configIR, meta] = await Promise.all([
    repo.listarTodasMovimentacoes(),
    repo.listarAtivos(),
    repo.listarCotacoes(),
    repo.buscarConfigIR(),
    repo.buscarMeta(anoMeta),
  ]);
  return { movimentacoes, ativos, cotacoes, configIR, meta, hoje: hojeISO() };
}

export async function calcularTudo(ano?: number) {
  const ctx = await carregarContexto(ano);
  const carteira = calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes);
  const ir = calcularIR(carteira.vendas, carteira.proventos, ctx.configIR, mesDe(ctx.hoje));
  const anoRef = ano ?? Number(ctx.hoje.slice(0, 4));
  const meta = calcularProgressoMeta(anoRef, ctx.meta, carteira, ir, ctx.hoje);
  return { ctx, carteira, ir, meta, ano: anoRef };
}

/** Grava o patrimônio do dia (usado para o gráfico de evolução a valor de mercado). */
export async function registrarSnapshotHoje() {
  const { carteira, ctx } = await calcularTudo();
  if (carteira.posicoes.length) {
    await repo.salvarSnapshotPatrimonio(ctx.hoje, carteira.totais.valorMercado, carteira.totais.custo);
  }
  return carteira.totais;
}
