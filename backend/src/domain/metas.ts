import { ResultadoIR } from './imposto';
import { ResultadoCarteira } from './types';
import { round2 } from './util';

export interface Meta {
  ano: number;
  valor: number;
  incluiProventos: boolean;
  incluiLucroRealizado: boolean;
  descontaIR: boolean;
  descricao?: string | null;
}

export interface ProgressoMeta {
  ano: number;
  meta: Meta | null;
  proventos: number;
  lucroRealizado: number;
  irEstimado: number;
  realizado: number;
  faltante: number;
  percentual: number; // fração
  mesesRestantes: number;
  necessarioPorMes: number;
  projecaoAno: number;
  atingida: boolean;
  porMes: { mes: string; proventos: number; lucroRealizado: number; ir: number; acumulado: number }[];
}

export function calcularProgressoMeta(
  ano: number,
  meta: Meta | null,
  carteira: ResultadoCarteira,
  ir: ResultadoIR,
  hoje: string,
): ProgressoMeta {
  const incluiProv = meta?.incluiProventos ?? true;
  const incluiLucro = meta?.incluiLucroRealizado ?? true;
  const descontaIR = meta?.descontaIR ?? true;

  const porMes = Array.from({ length: 12 }, (_, i) => {
    const mes = `${ano}-${String(i + 1).padStart(2, '0')}`;
    const proventos = carteira.proventos
      .filter((p) => p.mes === mes && p.categoria !== 'AMORTIZACAO')
      .reduce((s, p) => s + p.valor, 0);
    const lucroRealizado = carteira.vendas.filter((v) => v.mes === mes).reduce((s, v) => s + v.lucro, 0);
    const irMes = ir.meses.find((m) => m.mes === mes)?.impostoTotal ?? 0;
    return { mes, proventos, lucroRealizado, ir: irMes, acumulado: 0 };
  });
  let acc = 0;
  for (const m of porMes) {
    acc += (incluiProv ? m.proventos : 0) + (incluiLucro ? m.lucroRealizado : 0) - (descontaIR && incluiLucro ? m.ir : 0);
    m.acumulado = round2(acc);
    m.proventos = round2(m.proventos);
    m.lucroRealizado = round2(m.lucroRealizado);
    m.ir = round2(m.ir);
  }

  const proventos = porMes.reduce((s, m) => s + m.proventos, 0);
  const lucroRealizado = porMes.reduce((s, m) => s + m.lucroRealizado, 0);
  const irEstimado = porMes.reduce((s, m) => s + m.ir, 0);
  const realizado = acc;
  const valorMeta = meta?.valor ?? 0;

  const [ah, mh, dh] = hoje.split('-').map(Number);
  let mesesRestantes: number;
  let fracaoAno: number;
  if (ano < ah) {
    mesesRestantes = 0;
    fracaoAno = 1;
  } else if (ano > ah) {
    mesesRestantes = 12;
    fracaoAno = 0;
  } else {
    mesesRestantes = 12 - mh + 1;
    fracaoAno = (mh - 1 + dh / 31) / 12;
  }
  const faltante = Math.max(0, valorMeta - realizado);

  return {
    ano,
    meta,
    proventos: round2(proventos),
    lucroRealizado: round2(lucroRealizado),
    irEstimado: round2(irEstimado),
    realizado: round2(realizado),
    faltante: round2(faltante),
    percentual: valorMeta > 0 ? realizado / valorMeta : 0,
    mesesRestantes,
    necessarioPorMes: mesesRestantes > 0 ? round2(faltante / mesesRestantes) : round2(faltante),
    projecaoAno: fracaoAno > 0 ? round2(realizado / fracaoAno) : 0,
    atingida: valorMeta > 0 && realizado >= valorMeta,
    porMes,
  };
}
