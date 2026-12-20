import { descreverAlocacao, n } from '../textos';
import { ordensRebalancear } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { alocacao, numero, opcao, parametros, ParamsDe } from '../parametros';

/* ---------- Rebalanceamento ---------- */

const PARAMS = parametros(
  {
    alocacao: alocacao({
      rotulo: 'Alocação-alvo',
      ajuda: 'O que faltar para 100% fica em caixa rendendo CDI.',
      padrao: [{ticker: 'BOVA11', percentual: 40}, {ticker: 'WRLD11', percentual: 40}],
    }),
    periodicidade: opcao({
      rotulo: 'Quando rebalancear', padrao: 'BANDA',
      opcoes: { BANDA: 'Ao sair da banda', MENSAL: 'Todo mês', TRIMESTRAL: 'Todo trimestre' },
    }),
    banda: numero({
      rotulo: 'Banda de tolerância', sufixo: 'p.p.', acimaDe: 0, max: 50, padrao: 5,
      ajuda: 'Só no modo "ao sair da banda".',
      efeito: 'Maior = menos operações, a carteira se afasta mais do alvo. Menor = mais operações (mais custos).',
      sugestoes: [2, 3, 5, 8, 10, 15],
    }),
  },
);
type ParamsReb = ParamsDe<typeof PARAMS>;

export const rebalanceamento: DefinicaoEstrategia<ParamsReb> = {
  tipo: 'REBALANCEAMENTO',
  nome: 'Rebalanceamento',
  descricao:
    'Mantém a alocação-alvo. Por banda: rebalanceia quando algum ativo se afasta do alvo mais que a banda. ' +
    'Mensal/trimestral: rebalanceia no primeiro pregão do período. Ativos fora da alocação são vendidos.',
  ...PARAMS,
  otimizacao: { rotulo: 'Rebalanceamento', marcada: false },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'Rebalancear mantém o risco escolhido; o ganho de retorno é pequeno. Bandas (ex.: 5 p.p.) operam menos que calendário com o mesmo controle de risco.',
    fontes: ['Jaconetti, Kinniry e Zilbering (Vanguard, 2010), "Best Practices for Portfolio Rebalancing"', 'Daryanani (2008), "Opportunistic Rebalancing"'],
  },
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const a0 = p.alocacao[0];
    const quando =
      p.periodicidade === 'BANDA'
        ? `A cada pregão confere o peso de cada ativo; se algum se afastar mais de ${n(p.banda)} p.p. do alvo, vende o que passou e compra o que ficou para trás, voltando todos ao alvo.`
        : `No primeiro pregão de cada ${p.periodicidade === 'MENSAL' ? 'mês' : 'trimestre'}, vende o que passou do alvo e compra o que ficou para trás.`;
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    return {
      regras: [
        `Alvo: ${descreverAlocacao(p.alocacao)}${soma < 99.99 ? ` e ${n(100 - soma)}% em caixa` : ''}.`,
        quando,
      ],
      exemplo: p.periodicidade === 'BANDA' && a0
        ? [`${a0.ticker} com alvo de ${n(a0.percentual)}%: nada acontece entre ${n(Math.max(0, a0.percentual - p.banda))}% e ${n(a0.percentual + p.banda)}%; fora disso, rebalanceia a carteira toda.`]
        : [`Se ${a0?.ticker ?? 'um ativo'} subir mais que os outros no ${p.periodicidade === 'MENSAL' ? 'mês' : 'trimestre'}, parte dele é vendida para comprar os demais.`],
      atencao: [
        'Ativos da carteira que não estão na alocação são vendidos no primeiro rebalanceamento.',
        ...(p.periodicidade === 'BANDA' && p.banda < 3 ? ['Banda pequena: muitas operações — confira os custos na aba Precisão.'] : []),
      ],
    };
  },
  decidir(ctx, p, mem) {
    if (!p.alocacao.some((a) => ctx.temPregao(a.ticker))) return [];
    if (p.alocacao.some((a) => !ctx.preco(a.ticker))) return [];
    const periodo = p.periodicidade === 'MENSAL' ? ctx.data.slice(0, 7) : `${ctx.data.slice(0, 4)}-T${Math.ceil(Number(ctx.data.slice(5, 7)) / 3)}`;
    let motivo: string | null = null;
    if (!mem.iniciada) motivo = 'Montagem inicial da carteira';
    else if (p.periodicidade !== 'BANDA' && mem.ultimoPeriodo !== periodo) motivo = `Rebalanceamento ${p.periodicidade === 'MENSAL' ? 'mensal' : 'trimestral'}`;
    else if (p.periodicidade === 'BANDA' && ctx.patrimonio > 0) {
      for (const a of p.alocacao) {
        const peso = (ctx.quantidade(a.ticker) * (ctx.preco(a.ticker) ?? 0)) / ctx.patrimonio * 100;
        if (Math.abs(peso - a.percentual) > p.banda) {
          motivo = `${a.ticker} em ${peso.toFixed(1)}% (alvo ${a.percentual}%, banda ${p.banda} p.p.)`;
          break;
        }
      }
    }
    if (!motivo) return [];
    mem.iniciada = true;
    mem.ultimoPeriodo = periodo;
    return ordensRebalancear(ctx, p.alocacao, motivo);
  },
};
