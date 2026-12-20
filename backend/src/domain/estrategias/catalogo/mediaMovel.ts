import { listaAtivos, n, pctTxt, pregoesEmTempo, reais } from '../textos';
import { acompanhados, EstadoSaida, ficarOuSair, mediaDe } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* Média móvel (Faber, 2007; regra de 200 dias) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    janela: numero({
      rotulo: 'Média de', sufixo: 'pregões', inteiro: true, min: 10, max: 400, padrao: 200,
      ajuda: '200 ≈ 10 meses (a regra clássica); 50 ≈ 2 meses e meio.',
      efeito: 'Maior = troca menos de lado e aguenta correções; menor = reage antes, com mais idas e vindas.',
      sugestoes: [50, 100, 150, 200],
    }),
    curta: numero({
      rotulo: 'Média curta', sufixo: 'pregões (0 = usa o preço)', inteiro: true, min: 0, max: 200, padrao: 0, seAusente: 0,
      ajuda: 'Ex.: 50 com a de 200 = "cruzamento dourado".',
      efeito: 'Maior = menos sinais falsos, mas sai e volta mais tarde.',
      sugestoes: [0, 10, 20, 50],
    }),
    banda: numero({
      rotulo: 'Folga em torno da média', sufixo: '%', min: 0, max: 20, padrao: 1, seAusente: 0,
      efeito: 'Maior = ignora cruzamentos pequenos (menos operações).',
      sugestoes: [0, 1, 2, 3],
    }),
    confirmacao: numero({
      rotulo: 'Confirmar por', sufixo: 'fechamentos', inteiro: true, min: 1, max: 20, padrao: 2, seAusente: 1,
      efeito: '1 = age no primeiro fechamento do outro lado; 2 ou 3 ignora sinais de um dia só.',
      sugestoes: [1, 2, 3],
    }),
  },
  (s) => s.refine((p) => p.curta < p.janela, { message: 'A média curta precisa ser menor que a longa.', path: ['curta'] }),
);
type ParamsMedia = ParamsDe<typeof PARAMS>;

export const mediaMovel: DefinicaoEstrategia<ParamsMedia> = {
  tipo: 'MEDIA_MOVEL',
  nome: 'Média móvel (fica acima, sai abaixo)',
  descricao:
    'Regra clássica de seguir tendência (Faber, 2007; "média de 200 dias"): fica no ativo enquanto o preço está acima da média ' +
    'dos últimos N fechamentos; quando fecha abaixo, vende tudo e espera no CDI; volta quando o preço passa de novo acima da média. ' +
    'Com "média curta", usa o cruzamento de duas médias no lugar do preço.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Média móvel', marcada: true },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'A regra da média longa reduz as grandes quedas em mais de um século de dados; conferida todo dia gera mais idas e vindas que a versão mensal do estudo.',
    fontes: ['Faber (2007), "A Quantitative Approach to Tactical Asset Allocation"', 'Brock, Lakonishok e LeBaron (1992)', 'Zakamulin (2017), "Market Timing with Moving Averages"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    const sinal = p.curta > 0 ? `a média dos últimos ${n(p.curta)} fechamentos` : 'o preço';
    const folga = p.banda > 0 ? ` (com folga de ${n(p.banda)}%)` : '';
    const confirma = p.confirmacao > 1 ? ` por ${p.confirmacao} fechamentos seguidos` : '';
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: calcula a média dos últimos ${n(p.janela)} fechamentos (${pregoesEmTempo(p.janela)}).`,
        `Se ${sinal} ficar abaixo da média${folga}${confirma}, vende tudo e o dinheiro fica no CDI.`,
        `Quando ${sinal} voltar acima da média${folga}${confirma}, recompra com o valor da venda.`,
      ],
      exemplo: [`Média de ${n(p.janela)} pregões em R$ 100: sai se fechar abaixo de ${reais(100 * (1 - p.banda / 100))}; volta acima de ${reais(100 * (1 + p.banda / 100))}.`],
      atencao: [
        'Estudos mostram que a regra reduz as grandes quedas (2008, 2020), mas em mercado de lado perde com idas e vindas.',
        'Precisa de histórico anterior ao início do tamanho da média para decidir desde o primeiro dia.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoSaida>);
    const ordens: Ordem[] = [];
    const caixa = { valor: ctx.caixa };
    for (const t of acompanhados(ctx, p.ativos, estados)) {
      if (!ctx.temPregao(t)) continue;
      const f = ctx.fechamentos(t, p.janela);
      if (f.length < p.janela) continue;
      const longa = mediaDe(f);
      const sinal = p.curta > 0 ? mediaDe(f.slice(-p.curta)) : f[f.length - 1];
      const e = (estados[t] ??= {});
      const contrario = e.fora ? sinal > longa * (1 + p.banda / 100) : sinal < longa * (1 - p.banda / 100);
      e.seguidos = contrario ? (e.seguidos ?? 0) + 1 : 0;
      if (e.seguidos < p.confirmacao) continue;
      const rel = sinal / longa - 1;
      ficarOuSair(ctx, t, e, !!e.fora, `${t}: ${p.curta ? `média de ${p.curta}` : 'preço'} ${rel >= 0 ? 'acima' : 'abaixo'} da média de ${p.janela} (${pctTxt(rel)})`, caixa, ordens);
    }
    return ordens;
  },
};
