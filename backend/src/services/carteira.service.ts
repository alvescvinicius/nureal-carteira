import { calcularCarteira } from '../domain/carteira';
import { calcularIR, ConfigIR } from '../domain/imposto';
import { Ativo, Movimentacao } from '../domain/types';
import { hojeISO, mesDe } from '../domain/util';
import * as repo from './repositorio';

export interface Contexto {
  movimentacoes: Movimentacao[];
  ativos: Map<string, Ativo>;
  cotacoes: Map<string, number>;
  configIR: ConfigIR;
  hoje: string;
}

/** Carrega tudo do banco e roda os motores. Para carteira pessoal (milhares de linhas) é rápido o suficiente. */
export async function carregarContexto(): Promise<Contexto> {
  const [movimentacoes, ativos, cotacoes, configIR] = await Promise.all([
    repo.listarTodasMovimentacoes(),
    repo.listarAtivos(),
    repo.listarCotacoes(),
    repo.buscarConfigIR(),
  ]);
  return { movimentacoes, ativos, cotacoes, configIR, hoje: hojeISO() };
}

export async function calcularTudo() {
  const ctx = await carregarContexto();
  const carteira = calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes);
  const ir = calcularIR(carteira.vendas, carteira.proventos, ctx.configIR, mesDe(ctx.hoje));
  return { ctx, carteira, ir };
}
