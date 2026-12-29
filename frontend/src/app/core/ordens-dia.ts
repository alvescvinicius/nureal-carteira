/** Textos e somas da tela Ordens do dia, sem Angular (testados em ordens-dia.spec.ts). */
import type { SinalEstrategia, SinalForaDaFila, SituacaoCenarioOrdens } from './sinais';

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** '2026-12-28' → 'seg, 28/12' */
export const diaCurto = (iso: string) => `${DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export interface TotaisDoDia { compras: number; vendas: number; nCompras: number; nVendas: number; lucroVendas: number | null; semDecisao: number; }

/** As ignoradas saem das somas: o total é o que ainda pode ser executado. */
export function totaisDoDia(l: SinalEstrategia[]): TotaisDoDia {
  const valem = l.filter((s) => s.decisao !== 'IGNORADA');
  const compras = valem.filter((s) => s.tipo === 'COMPRA'), vendas = valem.filter((s) => s.tipo === 'VENDA');
  const soma = (x: SinalEstrategia[]) => x.reduce((t, s) => t + (s.valorEstimado ?? 0), 0);
  const comLucro = vendas.filter((s) => s.estimativaVenda);
  return {
    compras: soma(compras), vendas: soma(vendas), nCompras: compras.length, nVendas: vendas.length,
    lucroVendas: comLucro.length ? comLucro.reduce((t, s) => t + s.estimativaVenda!.lucroLiquido, 0) : null,
    semDecisao: l.filter((s) => !s.decisao).length,
  };
}

export function explicarCausa(s: SinalForaDaFila): string {
  switch (s.causa) {
    case 'abaixo_do_minimo': return 'Valor abaixo do mínimo por operação do cenário';
    case 'sem_cotacao': return 'Sem cotação para estimar o valor';
    case 'posicao_insuficiente': return s.quantidadeAtual ? 'Maior que a posição da sua carteira real' : 'Sua carteira real não tem este ativo';
    case 'cota_residual': return 'O cenário mantém uma quantidade mínima deste ativo';
    case 'desempate': return `No desempate de 12 meses, ficou a ordem de ${s.preferida ?? 'outra estratégia'}`;
  }
}

/** Situação geral: responde se as regras rodaram, mesmo quando não há ordem nenhuma. */
export function resumoExecucao(cenarios: SituacaoCenarioOrdens[], ultimoPregao: string): { ok: boolean; texto: string } {
  const enviam = cenarios.filter((c) => c.enviaOrdens);
  if (!enviam.length) return { ok: false, texto: 'Nenhum cenário envia ordens' };
  const atrasados = enviam.filter((c) => c.situacao === 'atrasado').length;
  const n = `${enviam.length} ${enviam.length === 1 ? 'cenário' : 'cenários'}`;
  if (atrasados) return { ok: false, texto: `${atrasados} de ${n} aguardando o fechamento de ${diaCurto(ultimoPregao)}` };
  return { ok: true, texto: `${n} em dia, fechamento de ${diaCurto(ultimoPregao)}` };
}
