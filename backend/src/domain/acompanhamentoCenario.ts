import { calcularMetricas, IndiceCdi, janelasRentabilidade, OperacaoVirtual, ordenarOps, PontoCota, rebasear } from './laboratorio';

export type SituacaoCenario = 'em_dia' | 'atrasado' | 'aguardando' | 'sem_estrategia' | 'arquivado';

interface DadosCenario {
  arquivada: boolean;
  criadoEm: string;
  processadoAte: string | null;
  ultimaExecucaoEm: string | null;
  historicoRecalculadoEm: string | null;
  estrategias: { id: number; nome: string; estrategiaId: number; ativa: boolean; memoria: { pendentes: unknown[] } | null }[];
}

function contar(ops: OperacaoVirtual[]) {
  return {
    total: ops.length,
    compras: ops.filter((o) => o.tipo === 'COMPRA').length,
    vendas: ops.filter((o) => o.tipo === 'VENDA').length,
    aportes: ops.filter((o) => o.tipo === 'APORTE').length,
  };
}

/** Lê o livro persistido, sem executar ou alterar a estratégia. Uma ordem pendente não é uma operação realizada. */
export function acompanharCenario(a: {
  cenario: DadosCenario;
  operacoes: OperacaoVirtual[];
  cotas: PontoCota[];
  cdi: IndiceCdi;
  hoje: string;
  ultimoPregao: string;
  cotacoesAtrasadas: { ticker: string; ultima: string | null }[];
  erro?: string | null;
}) {
  const c = a.cenario;
  const ativas = c.estrategias.filter((e) => e.ativa);
  const situacao: SituacaoCenario = c.arquivada ? 'arquivado' : !ativas.length ? 'sem_estrategia'
    : !c.processadoAte ? 'aguardando' : c.processadoAte < a.ultimoPregao ? 'atrasado' : 'em_dia';
  const automaticas = ordenarOps(a.operacoes.filter((o) => o.origem === 'ESTRATEGIA'));
  const nomes = new Map(c.estrategias.map((e) => [e.id, `E${e.estrategiaId} ${e.nome}`]));
  const recentes = automaticas.slice(-3).reverse().map((o) => ({
    id: o.id, data: o.data, tipo: o.tipo, ticker: o.ticker, quantidade: o.quantidade, valor: o.valor,
    motivo: o.motivo ?? null, estrategia: o.estrategiaId ? nomes.get(o.estrategiaId) ?? 'Estratégia removida' : 'Ajuste automático',
  }));
  const janelas = janelasRentabilidade(a.hoje).filter((j) => j.fim === null);
  const idPeriodo = (id: string) => id === 'inicio' ? 'tudo' : id;
  const periodos = Object.fromEntries(janelas.map((j) =>
    [idPeriodo(j.id), contar(automaticas.filter((o) => !j.base || o.data > j.base))],
  ));
  const desempenho = Object.fromEntries(janelas.map((j) => {
    const base = j.base && (a.cotas.filter((p) => p.data <= j.base!).at(-1)?.data ?? j.base);
    return [idPeriodo(j.id), { metricas: calcularMetricas(rebasear(a.cotas, base), a.cdi), cobreJanela: !j.base || (a.cotas[0]?.data ?? '9999') <= j.base }];
  }));
  // O corte é o mais recente entre a criação e o último recálculo. O dia do corte não conta como teste posterior.
  const corte = [c.criadoEm, c.historicoRecalculadoEm ?? ''].sort().at(-1)!.slice(0, 10);
  const cotasAcompanhadas = c.processadoAte ? a.cotas.filter((p) => p.data <= c.processadoAte!) : [];
  const pontoBase = cotasAcompanhadas.filter((p) => p.data <= corte).at(-1);
  const posterior = pontoBase ? rebasear(cotasAcompanhadas, pontoBase.data) : rebasear(cotasAcompanhadas, corte);
  const metricas = posterior.length > 1 && posterior.at(-1)!.data > corte ? calcularMetricas(posterior, a.cdi) : null;
  return {
    situacao, estrategiasAtivas: ativas.length, ultimoPregao: a.ultimoPregao, processadoAte: c.processadoAte,
    ultimaExecucaoEm: c.ultimaExecucaoEm, historicoRecalculadoEm: c.historicoRecalculadoEm, criadoEm: c.criadoEm,
    cotacoesAtrasadas: a.cotacoesAtrasadas, erro: situacao === 'atrasado' || situacao === 'aguardando' ? a.erro ?? null : null,
    pendentes: c.arquivada ? 0 : ativas.reduce((n, e) => n + (e.memoria?.pendentes?.length ?? 0), 0),
    periodos, desempenho, recentes,
    acompanhamento: { desde: corte, operacoes: contar(automaticas.filter((o) => o.data > corte)), metricas },
  };
}
