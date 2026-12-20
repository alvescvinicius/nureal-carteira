import { z } from 'zod';
import { descreverAlocacao, listaAtivos, n, reais } from '../textos';
import { qtdPorValor } from '../ordens';
import { ContextoDecisao, DefinicaoEstrategia, Ordem } from '../tipos';
import { alocacao, data, numero, opcao, parametros, ParamsDe, ticker } from '../parametros';

/* ---------- Aportes (mensal e estratégico) ---------- */

/** Como `ALOCACAO`, mas pode ficar vazia (com o dinheiro em caixa). */
const ALOCACAO_DO_APORTE = z
  .array(z.object({ ticker, percentual: z.number().gt(0).max(100) }))
  .refine((l) => l.reduce((s, a) => s + a.percentual, 0) <= 100.0001, 'A soma das alocações não pode passar de 100%.');

const PARAMS = parametros(
  {
    valorMensal: numero({
      rotulo: 'Aporte mensal', sufixo: 'R$', min: 0, padrao: 1000, otimizar: false,
      ajuda: '0 = sem aporte mensal.',
      efeito: 'Maior = mais dinheiro novo todo mês (o resultado em R$ cresce; a rentabilidade não conta o aporte).',
      sugestoes: [0, 500, 1000, 2000, 5000],
    }),
    diaDoMes: numero({
      rotulo: 'A partir do dia', inteiro: true, min: 1, max: 28, padrao: 5, seAusente: 1,
      ajuda: 'Aporta no primeiro pregão a partir desse dia do mês (ex.: dia do salário).',
    }),
    extraValor: numero({
      rotulo: 'Aporte estratégico', sufixo: 'R$', min: 0, padrao: 0, seAusente: 0, otimizar: false,
      ajuda: 'Valor maior, de vez em quando. 0 = sem.',
      sugestoes: [0, 5000, 10000, 20000, 50000],
    }),
    extraQuando: opcao({
      rotulo: 'Aporte estratégico quando', padrao: 'MES', seAusente: 'MES',
      opcoes: { MES: 'Todo ano, num mês (ex.: 13º)', DATA: 'Uma vez, numa data', QUEDA: 'Quando um ativo da alocação cair do topo' },
    }),
    extraMes: numero({
      rotulo: 'Mês do aporte estratégico', sufixo: '1 a 12', inteiro: true, min: 1, max: 12, padrao: 12, seAusente: 12,
      ajuda: 'Para "todo ano, num mês". 12 = dezembro.',
    }),
    extraData: data({ rotulo: 'Data do aporte estratégico', ajuda: 'Para "uma vez, numa data".', padrao: '', seAusente: '' }),
    extraQueda: numero({
      rotulo: 'Queda que dispara o aporte estratégico', sufixo: '% do topo', acimaDe: 0, max: 90, padrao: 15, seAusente: 15,
      efeito: 'Menor = aporta em quedas menores (mais vezes); maior = só em quedas fortes.',
      sugestoes: [5, 10, 15, 20, 30],
    }),
    destino: opcao({
      rotulo: 'O que fazer com o dinheiro', padrao: 'MAIS_ABAIXO', seAusente: 'CAIXA',
      opcoes: { CAIXA: 'Deixar em caixa (outras estratégias de compra usam)', ALOCACAO: 'Comprar pela alocação', MAIS_ABAIXO: 'Comprar o que está mais abaixo do alvo' },
    }),
    alocacao: alocacao({
      rotulo: 'Alocação', seAusente: [],
      ajuda: 'Para onde vai o aporte (e quais ativos o aporte na queda acompanha).',
      padrao: [{ticker: 'WRLD11', percentual: 50}, {ticker: 'BOVA11', percentual: 50}],
      schema: ALOCACAO_DO_APORTE,
    }),
  },
  (s) =>
    s
      .refine((p) => p.destino === 'CAIXA' || p.alocacao.length > 0, { message: 'Para investir o aporte, informe a alocação.', path: ['alocacao'] })
      .refine((p) => !(p.extraValor > 0 && p.extraQuando === 'QUEDA' && !p.alocacao.length), { message: 'O aporte na queda precisa da alocação (os ativos que ele acompanha).', path: ['alocacao'] }),
);
type ParamsAportes = ParamsDe<typeof PARAMS>;

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

interface MemAportes {
  ultimoMes?: string;
  extraAnos?: string[];
  extraDataFeito?: boolean;
  topos?: Record<string, { topo: number; armado: boolean }>;
}

/** Compras para investir `valor` conforme o destino (com os preços de hoje; a execução é no pregão seguinte). */
function comprasDoAporte(ctx: ContextoDecisao, p: ParamsAportes, valor: number, motivo: string, so?: string): Ordem[] {
  const alvo = (so ? p.alocacao.filter((a) => a.ticker === so) : p.alocacao).filter((a) => ctx.preco(a.ticker));
  if (p.destino === 'CAIXA' || !alvo.length || valor <= 0) return [];
  const soma = alvo.reduce((s, a) => s + a.percentual, 0) || 1;
  let partes = alvo.map((a) => ({ ticker: a.ticker, valor: (valor * a.percentual) / soma }));
  if (p.destino === 'MAIS_ABAIXO' && !so) {
    // Leva cada ativo para perto do alvo: o dinheiro vai para quem está mais abaixo do peso desejado
    const total = ctx.patrimonio + valor;
    const deficits = alvo.map((a) => ({
      ticker: a.ticker,
      falta: Math.max(0, (total * a.percentual) / 100 - ctx.quantidade(a.ticker) * (ctx.preco(a.ticker) ?? 0)),
    }));
    const totalFalta = deficits.reduce((s, x) => s + x.falta, 0);
    if (totalFalta > 0) partes = deficits.map((x) => ({ ticker: x.ticker, valor: (valor * x.falta) / totalFalta }));
  }
  return partes
    .map((x) => ({ tipo: 'COMPRA' as const, ticker: x.ticker, quantidade: qtdPorValor(x.valor, ctx.preco(x.ticker)!), motivo }))
    .filter((o) => o.quantidade > 0);
}

export const aportes: DefinicaoEstrategia<ParamsAportes> = {
  tipo: 'APORTES',
  nome: 'Aportes (mensal e estratégico)',
  descricao:
    'Coloca dinheiro novo na carteira: um aporte todo mês e/ou um aporte estratégico maior (num mês do ano, numa data ' +
    'ou quando um ativo cair do topo). O dinheiro pode ficar em caixa para as outras estratégias de compra usarem, ser ' +
    'investido pela alocação ou ir para os ativos mais abaixo do alvo. Aportes não contam como rentabilidade.',
  ...PARAMS,
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const destino =
      p.destino === 'CAIXA'
        ? 'O dinheiro fica em caixa rendendo o CDI, para outras estratégias de compra do cenário usarem (ex.: Compra em quedas).'
        : p.destino === 'ALOCACAO'
          ? `O dinheiro é investido pela alocação: ${descreverAlocacao(p.alocacao)}.`
          : `O dinheiro vai para os ativos mais abaixo do alvo (${descreverAlocacao(p.alocacao)}), aproximando a carteira dos pesos sem precisar vender.`;
    const extra =
      p.extraValor <= 0
        ? null
        : p.extraQuando === 'MES'
          ? `Aporte estratégico de ${reais(p.extraValor)} todo ano em ${MESES[p.extraMes - 1]}.`
          : p.extraQuando === 'DATA'
            ? p.extraData ? `Aporte estratégico de ${reais(p.extraValor)} uma vez, em ${p.extraData.split('-').reverse().join('/')}.` : 'Aporte estratégico numa data: informe a data.'
            : `Aporte estratégico de ${reais(p.extraValor)} quando ${listaAtivos(p.alocacao.map((a) => a.ticker))} cair ${n(p.extraQueda)}% do topo${p.destino === 'CAIXA' ? '' : ', comprando o ativo que caiu'}; volta a valer quando o ativo bater um topo novo.`;
    const meses12 = p.valorMensal * 12 + (p.extraValor > 0 && p.extraQuando === 'MES' ? p.extraValor : 0);
    return {
      regras: [
        ...(p.valorMensal > 0 ? [`Aporta ${reais(p.valorMensal)} todo mês, no primeiro pregão a partir do dia ${p.diaDoMes}.`] : []),
        ...(extra ? [extra] : []),
        ...(p.valorMensal <= 0 && !extra ? ['Nenhum aporte configurado: informe o aporte mensal e/ou o estratégico.'] : []),
        destino,
      ],
      exemplo: meses12 > 0 ? [`Em 12 meses entram ${reais(meses12)}${p.extraQuando !== 'MES' && p.extraValor > 0 ? ' mais o aporte estratégico' : ''}.`] : [],
      atencao: [
        'Aportes são dinheiro novo: o patrimônio final cresce com eles, mas a rentabilidade (cota) não conta aporte como ganho.',
        ...(p.destino === 'CAIXA' ? ['Sem outra estratégia de compra no cenário, o aporte fica parado em caixa (rendendo CDI).'] : []),
      ],
    };
  },
  decidir(ctx, p, memoria) {
    const mem = memoria as MemAportes;
    const ordens: Ordem[] = [];
    const mes = ctx.data.slice(0, 7);
    const dia = Number(ctx.data.slice(8, 10));
    // Mensal: primeiro pregão a partir do dia escolhido
    if (p.valorMensal > 0 && mem.ultimoMes !== mes && dia >= p.diaDoMes) {
      mem.ultimoMes = mes;
      const motivo = `Aporte mensal de ${reais(p.valorMensal)}`;
      ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.valorMensal, motivo });
      ordens.push(...comprasDoAporte(ctx, p, p.valorMensal, `${motivo} investido`));
    }
    // Estratégico
    if (p.extraValor > 0) {
      let motivo: string | null = null;
      let so: string | undefined;
      if (p.extraQuando === 'MES') {
        const ano = ctx.data.slice(0, 4);
        mem.extraAnos ??= [];
        if (Number(ctx.data.slice(5, 7)) === p.extraMes && dia >= p.diaDoMes && !mem.extraAnos.includes(ano)) {
          mem.extraAnos.push(ano);
          motivo = `Aporte estratégico de ${MESES[p.extraMes - 1]}`;
        }
      } else if (p.extraQuando === 'DATA') {
        if (p.extraData && ctx.data >= p.extraData && !mem.extraDataFeito) {
          mem.extraDataFeito = true;
          motivo = `Aporte estratégico (${p.extraData.split('-').reverse().join('/')})`;
        }
      } else {
        mem.topos ??= {};
        for (const a of p.alocacao) {
          if (!ctx.temPregao(a.ticker)) continue;
          const preco = ctx.preco(a.ticker)!;
          const t = (mem.topos[a.ticker] ??= { topo: preco, armado: true });
          if (preco >= t.topo) {
            t.topo = preco;
            t.armado = true;
          } else if (t.armado && !motivo && preco <= t.topo * (1 - p.extraQueda / 100)) {
            t.armado = false;
            so = a.ticker;
            motivo = `Aporte estratégico: ${a.ticker} caiu ${n((1 - preco / t.topo) * 100, 1)}% do topo (${reais(t.topo)} → ${reais(preco)})`;
          }
        }
      }
      if (motivo) {
        ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.extraValor, motivo });
        ordens.push(...comprasDoAporte(ctx, p, p.extraValor, `${motivo} investido`, so));
      }
    }
    return ordens;
  },
};
