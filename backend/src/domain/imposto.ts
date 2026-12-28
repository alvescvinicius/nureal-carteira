import { Provento, TipoAtivo, VendaRealizada } from './types';
import { mesesEntre, round2 } from './util';

/**
 * Apuração mensal estimada de IR sobre renda variável (pessoa física, regras vigentes em 2026):
 *  - Ações (operação comum/swing): 15%. Isento quando o total de VENDAS de ações no mês é <= R$ 20.000.
 *    Lucro em mês isento não é tributado; prejuízo em mês isento continua compensável.
 *  - ETF de renda variável e BDR: 15%, sem isenção. Compartilham o "balde" de prejuízo das operações comuns.
 *  - FII/Fiagro: 20%, sem isenção, prejuízo compensável apenas com FII.
 *  - Day trade: 20%, sem isenção, prejuízo compensável apenas com day trade.
 *  - O limite de R$ 20 mil olha o valor bruto das alienações de ações (IN 1.585, art. 59, I), sem descontar taxas.
 *  - IRRF ("dedo-duro"): 0,005% sobre vendas comuns, dispensado quando a soma do mês é de até R$ 1,00 (IN 1.585, art. 63,
 *    §§ 4º e 5º; ou seja, até R$ 20 mil vendidos), e 1% sobre o resultado positivo de day trade; abate do imposto.
 *  - DARF abaixo de R$ 10,00 é acumulado para os meses seguintes.
 *  - Dividendos (Lei 15.270/2025): retenção de 10% na fonte quando uma mesma empresa paga > R$ 50 mil no mês.
 * Fontes: IN RFB 1.585/2015 (arts. 37, 56 a 65) e Perguntas e Respostas IRPF 2026 (perguntas 704 a 731).
 * É uma estimativa para planejamento — confira sempre com seu informe/contador.
 */

export interface ConfigIR {
  prejuizoInicialComum: number;
  prejuizoInicialFII: number;
  prejuizoInicialDT: number;
  limiteIsencaoAcoes: number;
}

export const CONFIG_IR_PADRAO: ConfigIR = {
  prejuizoInicialComum: 0,
  prejuizoInicialFII: 0,
  prejuizoInicialDT: 0,
  limiteIsencaoAcoes: 20000,
};

export const ALIQUOTAS = { comum: 0.15, fii: 0.2, dayTrade: 0.2, irrfComum: 0.00005, irrfDayTrade: 0.01, irrfDispensa: 1, darfMinimo: 10 };

/**
 * Alíquota de IR (fração) aplicável a um ativo.
 *  - Ação/ETF/BDR: 15%; FII: 20% (day trade 20% é tratado na apuração mensal).
 *  - Renda fixa, Tesouro e outros: a que o usuário cadastrou no ativo (0 se não informou).
 * Na simulação das ações vale a isenção de R$ 20 mil/mês, tratada à parte.
 */
export function aliquotaDoAtivo(tipo: TipoAtivo, informada?: number | null): number {
  if (tipo === 'ACAO' || tipo === 'ETF' || tipo === 'BDR') return ALIQUOTAS.comum;
  if (tipo === 'FII') return ALIQUOTAS.fii;
  return informada && informada > 0 ? informada : 0;
}

/** Renda fixa e Tesouro: IR retido na fonte pelo emissor/B3; não gera DARF, mas reduz o resultado. */
export const TIPOS_IR_NA_FONTE: TipoAtivo[] = ['RENDA_FIXA', 'TESOURO', 'OUTRO'];

export const LIMITE_DIVIDENDOS_MES = 50000;
export const ALIQUOTA_DIVIDENDOS_ALTA_RENDA = 0.1;

export interface ApuracaoMensal {
  mes: string;
  vendasAcoes: number;
  lucroAcoes: number;
  isentoAcoes: boolean;
  lucroIsento: number;
  margemIsencao: number; // quanto ainda dá para vender de ações no mês mantendo a isenção
  vendasEtfBdr: number;
  lucroEtfBdr: number;
  vendasFII: number;
  lucroFII: number;
  vendasDayTrade: number;
  lucroDayTrade: number;
  baseComum: number;
  baseFII: number;
  baseDayTrade: number;
  prejuizoCompensado: number;
  prejuizoAcumuladoComum: number;
  prejuizoAcumuladoFII: number;
  prejuizoAcumuladoDT: number;
  impostoComum: number;
  impostoFII: number;
  impostoDayTrade: number;
  irrf: number;
  irrfUtilizado: number;
  impostoDevido: number;
  /** Renda fixa/Tesouro: lucro realizado no mês e IR retido na fonte (alíquota cadastrada no ativo). */
  lucroRendaFixa: number;
  irRendaFixa: number;
  /** Total que reduz o resultado: IR da renda variável (após IRRF) + IR retido da renda fixa. */
  impostoTotal: number;
  darf: number;
  saldoAcumuladoAbaixoMinimo: number;
  vencimentoDarf: string | null;
  temSimulacao: boolean;
}

export interface AlertaDividendo {
  mes: string;
  ticker: string;
  valor: number;
  retencaoEstimada: number;
}

export interface ResultadoIR {
  meses: ApuracaoMensal[];
  alertasDividendos: AlertaDividendo[];
}

/** Domingo de Páscoa (algoritmo de Meeus/Butcher), em UTC. */
function pascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(Date.UTC(ano, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
}

/** Dias sem expediente bancário: feriados nacionais, Carnaval, Sexta-feira Santa, Corpus Christi e 31/12. */
export function feriadosBancarios(ano: number): Set<string> {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const p = pascoa(ano).getTime();
  const rel = (dias: number) => iso(new Date(p + dias * 86_400_000));
  const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25', '12-31'].map((md) => `${ano}-${md}`);
  return new Set([...fixos, rel(-48), rel(-47), rel(-2), rel(60)]);
}

/** Último dia útil (seg-sex, sem feriados bancários) do mês seguinte ao de apuração. */
export function vencimentoDarf(mes: string): string {
  let [y, m] = mes.split('-').map(Number);
  m += 1;
  if (m > 12) {
    m = 1;
    y++;
  }
  const feriados = feriadosBancarios(y);
  const d = new Date(Date.UTC(y, m, 0)); // último dia do mês m
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || feriados.has(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function calcularIR(
  vendas: VendaRealizada[],
  proventos: Provento[],
  config: ConfigIR = CONFIG_IR_PADRAO,
  mesFinal?: string,
): ResultadoIR {
  const rv = vendas.filter((v) => ['ACAO', 'FII', 'ETF', 'BDR'].includes(v.tipo));
  const rf = vendas.filter((v) => TIPOS_IR_NA_FONTE.includes(v.tipo));
  const porMes = new Map<string, VendaRealizada[]>();
  const porMesRF = new Map<string, VendaRealizada[]>();
  for (const v of rf) {
    if (!porMesRF.has(v.mes)) porMesRF.set(v.mes, []);
    porMesRF.get(v.mes)!.push(v);
  }
  for (const v of rv) {
    if (!porMes.has(v.mes)) porMes.set(v.mes, []);
    porMes.get(v.mes)!.push(v);
  }
  const meses: ApuracaoMensal[] = [];
  const chaves = [...new Set([...porMes.keys(), ...porMesRF.keys()])].sort();
  if (chaves.length) {
    const fim = mesFinal && mesFinal > chaves[chaves.length - 1] ? mesFinal : chaves[chaves.length - 1];
    let pComum = config.prejuizoInicialComum;
    let pFII = config.prejuizoInicialFII;
    let pDT = config.prejuizoInicialDT;
    let saldoMin = 0;
    let irrfSaldo = 0;
    let anoAtual = chaves[0].slice(0, 4);

    for (const mes of mesesEntre(chaves[0], fim)) {
      // IRRF não utilizado só é compensável dentro do mesmo ano-calendário
      if (mes.slice(0, 4) !== anoAtual) {
        anoAtual = mes.slice(0, 4);
        irrfSaldo = 0;
      }
      const lista = porMes.get(mes) ?? [];
      const listaRF = porMesRF.get(mes) ?? [];
      // Prejuízo em renda fixa não se compensa com outras classes; só o lucro positivo de cada resgate é tributado
      const lucroRF = listaRF.reduce((s, v) => s + v.lucro, 0);
      const irRF = listaRF.reduce((s, v) => s + Math.max(0, v.lucro) * aliquotaDoAtivo(v.tipo, v.aliquotaIr), 0);
      const sum = (f: (v: VendaRealizada) => boolean, k: 'valorVenda' | 'lucro') =>
        lista.filter(f).reduce((s, v) => s + (k === 'lucro' ? v.lucro : (v.valorBruto ?? v.valorVenda)), 0);

      const swingAcao = (v: VendaRealizada) => !v.dayTrade && v.tipo === 'ACAO';
      const swingEtfBdr = (v: VendaRealizada) => !v.dayTrade && (v.tipo === 'ETF' || v.tipo === 'BDR');
      const fii = (v: VendaRealizada) => v.tipo === 'FII'; // FII em day trade também vai para o balde de FII (20%)
      const dt = (v: VendaRealizada) => v.dayTrade && v.tipo !== 'FII';

      const vendasAcoes = sum(swingAcao, 'valorVenda');
      const lucroAcoes = sum(swingAcao, 'lucro');
      const isento = round2(vendasAcoes) <= config.limiteIsencaoAcoes;
      const lucroIsento = isento && lucroAcoes > 0 ? lucroAcoes : 0;
      const vendasEtfBdr = sum(swingEtfBdr, 'valorVenda');
      const lucroEtfBdr = sum(swingEtfBdr, 'lucro');
      const vendasFII = sum(fii, 'valorVenda');
      const lucroFII = sum(fii, 'lucro');
      const vendasDT = sum(dt, 'valorVenda');
      const lucroDT = sum(dt, 'lucro');

      let compensado = 0;
      const compensar = (resultado: number, prejuizo: number): [number, number] => {
        if (resultado > 0) {
          const c = Math.min(prejuizo, resultado);
          compensado += c;
          return [resultado - c, prejuizo - c];
        }
        return [0, prejuizo - resultado];
      };

      const resultadoComum = (isento ? Math.min(lucroAcoes, 0) : lucroAcoes) + lucroEtfBdr;
      let baseComum: number, baseFII: number, baseDT: number;
      [baseComum, pComum] = compensar(resultadoComum, pComum);
      [baseFII, pFII] = compensar(lucroFII, pFII);
      [baseDT, pDT] = compensar(lucroDT, pDT);

      const impostoComum = baseComum * ALIQUOTAS.comum;
      const impostoFII = baseFII * ALIQUOTAS.fii;
      const impostoDT = baseDT * ALIQUOTAS.dayTrade;

      // IRRF: 0,005% das vendas comuns (todas as classes) + 1% dos resultados diários positivos de day trade
      const lucroDTPorDia = new Map<string, number>();
      for (const v of lista.filter((x) => x.dayTrade)) lucroDTPorDia.set(v.data, (lucroDTPorDia.get(v.data) ?? 0) + v.lucro);
      const irrfComum = sum((v) => !v.dayTrade, 'valorVenda') * ALIQUOTAS.irrfComum;
      const irrf =
        (irrfComum > ALIQUOTAS.irrfDispensa + 1e-9 ? irrfComum : 0) +
        [...lucroDTPorDia.values()].filter((x) => x > 0).reduce((s, x) => s + x, 0) * ALIQUOTAS.irrfDayTrade;
      irrfSaldo += irrf;

      const bruto = impostoComum + impostoFII + impostoDT;
      const irrfUtilizado = Math.min(irrfSaldo, bruto);
      irrfSaldo -= irrfUtilizado;
      const devido = bruto - irrfUtilizado;
      const totalComSaldo = devido + saldoMin;
      let darf = 0;
      if (round2(totalComSaldo) >= ALIQUOTAS.darfMinimo) {
        darf = totalComSaldo;
        saldoMin = 0;
      } else {
        saldoMin = totalComSaldo;
      }

      meses.push({
        mes,
        vendasAcoes: round2(vendasAcoes),
        lucroAcoes: round2(lucroAcoes),
        isentoAcoes: isento,
        lucroIsento: round2(lucroIsento),
        margemIsencao: round2(Math.max(0, config.limiteIsencaoAcoes - vendasAcoes)),
        vendasEtfBdr: round2(vendasEtfBdr),
        lucroEtfBdr: round2(lucroEtfBdr),
        vendasFII: round2(vendasFII),
        lucroFII: round2(lucroFII),
        vendasDayTrade: round2(vendasDT),
        lucroDayTrade: round2(lucroDT),
        baseComum: round2(baseComum),
        baseFII: round2(baseFII),
        baseDayTrade: round2(baseDT),
        prejuizoCompensado: round2(compensado),
        prejuizoAcumuladoComum: round2(pComum),
        prejuizoAcumuladoFII: round2(pFII),
        prejuizoAcumuladoDT: round2(pDT),
        impostoComum: round2(impostoComum),
        impostoFII: round2(impostoFII),
        impostoDayTrade: round2(impostoDT),
        irrf: round2(irrf),
        irrfUtilizado: round2(irrfUtilizado),
        impostoDevido: round2(devido),
        lucroRendaFixa: round2(lucroRF),
        irRendaFixa: round2(irRF),
        impostoTotal: round2(devido + irRF),
        darf: round2(darf),
        saldoAcumuladoAbaixoMinimo: round2(saldoMin),
        vencimentoDarf: darf > 0 ? vencimentoDarf(mes) : null,
        temSimulacao: lista.some((v) => v.simulada),
      });
    }
  }

  // Alerta de dividendos (Lei 15.270/2025) — por empresa (raiz do ticker) e mês
  const divPorEmpresaMes = new Map<string, { mes: string; ticker: string; valor: number }>();
  for (const p of proventos.filter((x) => x.categoria === 'DIVIDENDO')) {
    const raiz = p.ticker.slice(0, 4);
    const k = `${p.mes}|${raiz}`;
    const atual = divPorEmpresaMes.get(k) ?? { mes: p.mes, ticker: raiz, valor: 0 };
    atual.valor += p.valor;
    divPorEmpresaMes.set(k, atual);
  }
  const alertasDividendos = [...divPorEmpresaMes.values()]
    .filter((d) => d.mes >= '2026-01' && d.valor > LIMITE_DIVIDENDOS_MES)
    .map((d) => ({ ...d, valor: round2(d.valor), retencaoEstimada: round2(d.valor * ALIQUOTA_DIVIDENDOS_ALTA_RENDA) }));

  return { meses, alertasDividendos };
}
