import { ObsCdi, taxaMensalEstimada, valorTituloCdi, aliquotaRegressiva } from './cdi';
import { round2 } from './util';

export interface TituloRF {
  id: number;
  nome: string;
  instituicao: string | null;
  tipo: string;
  indexador: 'MANUAL' | 'CDI';
  percentualCdi: number | null;
  isentoIr: boolean;
}

export interface RegistroRF {
  id: number;
  tituloId: number;
  data: string; // YYYY-MM-DD
  saldo: number;
  rendimentoMensalPct: number;
  irPct: number;
  aporte: number;
  observacao: string | null;
}

export interface ResumoTituloRF {
  saldoRegistrado: number;
  dataSaldo: string;
  saldoHoje: number;
  rendimentoMensalPct: number;
  irPct: number;
  rendimentoLiquidoMensalPct: number;
  /** Estimativas do próximo mês sobre o saldo de hoje. */
  rendimentoBrutoMes: number;
  irMes: number;
  rendimentoLiquidoMes: number;
  /** saldo de hoje − primeiro saldo − aportes (líquido de IR). */
  rendimentoLiquidoAcumulado: number;
  primeiraData: string;
  /** Só para títulos indexados ao CDI */
  cdi?: { percentual: number; saldoBruto: number; irAcumulado: number; aplicado: number; cdiAte: string | null; semCdi: boolean };
}

export interface PontoEvolucao {
  mes: string; // YYYY-MM
  saldo: number;
}

const DIAS_NO_MES = 30.4375;

const dias = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export const taxaLiquidaMensal = (r: Pick<RegistroRF, 'rendimentoMensalPct' | 'irPct'>) =>
  (r.rendimentoMensalPct / 100) * (1 - r.irPct / 100);

/**
 * Saldo estimado numa data: parte do último registro até ela e capitaliza a taxa mensal líquida de IR
 * (proporcional aos dias). Antes do primeiro registro não há saldo (null).
 * Um registro mais novo sempre corrige a projeção anterior.
 */
export function saldoEm(registros: RegistroRF[], data: string): number | null {
  let base: RegistroRF | undefined;
  for (const r of registros) if (r.data <= data) base = r; // ordenados por data
  if (!base) return null;
  const meses = dias(base.data, data) / DIAS_NO_MES;
  return base.saldo * Math.pow(1 + taxaLiquidaMensal(base), meses);
}

const fimDoMes = (mes: string) => {
  const [y, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

function mesesEntre(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [yf, mf] = b.split('-').map(Number);
  while (y < yf || (y === yf && m <= mf)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function resumirTitulo(registros: RegistroRF[], hoje: string): ResumoTituloRF | null {
  if (!registros.length) return null;
  const ord = [...registros].sort((a, b) => a.data.localeCompare(b.data));
  const ultimo = ord[ord.length - 1];
  const primeiro = ord[0];
  const saldoHoje = saldoEm(ord, hoje) ?? ultimo.saldo; // registro com data futura: usa o registrado
  const bruto = saldoHoje * (ultimo.rendimentoMensalPct / 100);
  const ir = bruto * (ultimo.irPct / 100);
  const aportes = ord.slice(1).reduce((s, r) => s + r.aporte, 0);
  return {
    saldoRegistrado: round2(ultimo.saldo),
    dataSaldo: ultimo.data,
    saldoHoje: round2(saldoHoje),
    rendimentoMensalPct: ultimo.rendimentoMensalPct,
    irPct: ultimo.irPct,
    rendimentoLiquidoMensalPct: round2(taxaLiquidaMensal(ultimo) * 100 * 100) / 100,
    rendimentoBrutoMes: round2(bruto),
    irMes: round2(ir),
    rendimentoLiquidoMes: round2(bruto - ir),
    rendimentoLiquidoAcumulado: round2(saldoHoje - primeiro.saldo - aportes),
    primeiraData: primeiro.data,
  };
}

/** Saldo ao fim de cada mês (o mês corrente até hoje), do primeiro registro até o mês atual. */
export function evolucaoMensal(registros: RegistroRF[], hoje: string): PontoEvolucao[] {
  if (!registros.length) return [];
  const ord = [...registros].sort((a, b) => a.data.localeCompare(b.data));
  const meses = mesesEntre(ord[0].data.slice(0, 7), hoje.slice(0, 7));
  const pontos: PontoEvolucao[] = [];
  for (const mes of meses) {
    const ref = fimDoMes(mes) < hoje ? fimDoMes(mes) : hoje;
    const s = saldoEm(ord, ref);
    if (s !== null) pontos.push({ mes, saldo: round2(s) });
  }
  return pontos;
}

/** Soma a evolução de vários títulos mês a mês. */
export function evolucaoTotal(porTitulo: PontoEvolucao[][]): PontoEvolucao[] {
  const mapa = new Map<string, number>();
  for (const serie of porTitulo) for (const p of serie) mapa.set(p.mes, (mapa.get(p.mes) ?? 0) + p.saldo);
  return [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mes, saldo]) => ({ mes, saldo: round2(saldo) }));
}

/* ---------- Títulos indexados ao CDI ---------- */

/** Em títulos CDI cada registro é uma aplicação: `saldo` = valor aplicado na data. */
const aplicacoes = (regs: RegistroRF[]) => regs.map((r) => ({ data: r.data, valor: r.saldo }));

export function resumirTituloCdi(t: TituloRF, registros: RegistroRF[], obs: ObsCdi[], hoje: string): ResumoTituloRF | null {
  if (!registros.length) return null;
  const ord = [...registros].sort((a, b) => a.data.localeCompare(b.data));
  const pct = t.percentualCdi ?? 100;
  const cdiAte = obs.length ? obs[obs.length - 1].data : null;
  // Sem CDI até hoje, o saldo vale o que foi aplicado (não inventa rendimento)
  const ate = cdiAte && cdiAte < hoje ? cdiAte : hoje;
  const v = valorTituloCdi(aplicacoes(ord), obs, ate, pct, t.isentoIr);
  const taxaMes = taxaMensalEstimada(obs, pct);
  const bruto = v.bruto * taxaMes;
  const ultima = ord[ord.length - 1];
  const aliqAtual = t.isentoIr ? 0 : aliquotaRegressiva(Math.round((Date.parse(ate) - Date.parse(ord[0].data)) / 86_400_000));
  const ir = bruto * aliqAtual;
  return {
    saldoRegistrado: round2(ord.reduce((s, r) => s + r.saldo, 0)),
    dataSaldo: ultima.data,
    saldoHoje: v.liquido,
    rendimentoMensalPct: round2(taxaMes * 100 * 100) / 100,
    irPct: round2(aliqAtual * 100 * 100) / 100,
    rendimentoLiquidoMensalPct: round2(taxaMes * (1 - aliqAtual) * 100 * 100) / 100,
    rendimentoBrutoMes: round2(bruto),
    irMes: round2(ir),
    rendimentoLiquidoMes: round2(bruto - ir),
    rendimentoLiquidoAcumulado: round2(v.liquido - v.aplicado),
    primeiraData: ord[0].data,
    cdi: { percentual: pct, saldoBruto: v.bruto, irAcumulado: v.ir, aplicado: v.aplicado, cdiAte, semCdi: obs.length === 0 },
  };
}

export function evolucaoMensalCdi(t: TituloRF, registros: RegistroRF[], obs: ObsCdi[], hoje: string): PontoEvolucao[] {
  if (!registros.length) return [];
  const ord = [...registros].sort((a, b) => a.data.localeCompare(b.data));
  const pct = t.percentualCdi ?? 100;
  const cdiAte = obs.length ? obs[obs.length - 1].data : null;
  const limite = cdiAte && cdiAte < hoje ? cdiAte : hoje;
  const pontos: PontoEvolucao[] = [];
  for (const mes of mesesEntre(ord[0].data.slice(0, 7), hoje.slice(0, 7))) {
    const fim = fimDoMes(mes);
    const ref = fim < limite ? fim : limite;
    if (ref < ord[0].data) continue;
    pontos.push({ mes, saldo: valorTituloCdi(aplicacoes(ord), obs, ref, pct, t.isentoIr).liquido });
  }
  return pontos;
}
