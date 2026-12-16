import { round2 } from './util';

/** CDI em % ao dia útil (unidade da série `cdi` da brapi: 0,054267 = 0,054267% por dia útil). */
export interface ObsCdi {
  data: string; // YYYY-MM-DD
  valor: number;
}

export interface Aplicacao {
  data: string;
  valor: number;
}

const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Fator acumulado do CDI entre `de` (exclusivo) e `ate` (inclusivo), aplicando `percentual` % do CDI.
 * Capitalização diária: ∏ (1 + CDI_dia × percentual/100). O dinheiro aplicado em D começa a render
 * pelo CDI do dia útil seguinte.
 */
export function fatorCdi(obs: ObsCdi[], de: string, ate: string, percentual: number): number {
  let f = 1;
  for (const o of obs) {
    if (o.data > de && o.data <= ate) f *= 1 + (o.valor / 100) * (percentual / 100);
  }
  return f;
}

/** Tabela regressiva de IR de renda fixa (CDB/RDB): 22,5% até 180 dias, 20%, 17,5% e 15% acima de 720. */
export function aliquotaRegressiva(diasCorridos: number): number {
  if (diasCorridos <= 180) return 0.225;
  if (diasCorridos <= 360) return 0.2;
  if (diasCorridos <= 720) return 0.175;
  return 0.15;
}

export interface ValorAplicacao {
  aplicado: number;
  bruto: number;
  rendimentoBruto: number;
  aliquota: number;
  ir: number;
  liquido: number;
}

export function valorAplicacao(
  ap: Aplicacao, obs: ObsCdi[], ate: string, percentual: number, isento: boolean,
): ValorAplicacao {
  const bruto = ap.valor * fatorCdi(obs, ap.data, ate, percentual);
  const rend = Math.max(0, bruto - ap.valor);
  const aliquota = isento ? 0 : aliquotaRegressiva(Math.max(0, diasEntre(ap.data, ate)));
  const ir = rend * aliquota;
  return {
    aplicado: ap.valor,
    bruto: round2(bruto),
    rendimentoBruto: round2(rend),
    aliquota,
    ir: round2(ir),
    liquido: round2(bruto - ir),
  };
}

/** Soma de várias aplicações do mesmo título numa data. */
export function valorTituloCdi(aps: Aplicacao[], obs: ObsCdi[], ate: string, percentual: number, isento: boolean) {
  const vals = aps.filter((a) => a.data <= ate).map((a) => valorAplicacao(a, obs, ate, percentual, isento));
  const soma = (f: (v: ValorAplicacao) => number) => round2(vals.reduce((s, v) => s + f(v), 0));
  return {
    aplicado: soma((v) => v.aplicado),
    bruto: soma((v) => v.bruto),
    rendimentoBruto: soma((v) => v.rendimentoBruto),
    ir: soma((v) => v.ir),
    liquido: soma((v) => v.liquido),
  };
}

/** Taxa mensal estimada (bruta, já com o % do CDI) pelos últimos ~21 dias úteis disponíveis. */
export function taxaMensalEstimada(obs: ObsCdi[], percentual: number): number {
  const ult = obs.slice(-21);
  if (!ult.length) return 0;
  const f = ult.reduce((p, o) => p * (1 + (o.valor / 100) * (percentual / 100)), 1);
  return f - 1;
}
