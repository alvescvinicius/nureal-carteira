import { listaAtivos, n, pctTxt } from '../textos';
import { acompanhados, mediaDe, qtdPorValor, viradaDoMes } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* Volatilidade-alvo (Moreira e Muir, 2017) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    alvo: numero({
      rotulo: 'Volatilidade-alvo', sufixo: '% ao ano', acimaDe: 0, max: 100, padrao: 20,
      ajuda: 'Ibovespa costuma oscilar 20–25% ao ano; exterior em reais, 15–20%.',
      efeito: 'Maior = fica mais tempo 100% no ativo; menor = reduz com mais facilidade.',
      sugestoes: [10, 15, 20, 25, 30],
    }),
    janela: numero({
      rotulo: 'Medir a oscilação em', sufixo: 'pregões', inteiro: true, min: 10, max: 252, padrao: 21,
      efeito: 'Menor = reage antes ao nervosismo; maior = régua mais estável.',
      sugestoes: [21, 42, 63],
    }),
    minimo: numero({
      rotulo: 'Exposição mínima', sufixo: '% da posição', min: 0, max: 100, padrao: 25, seAusente: 0,
      efeito: 'Maior = nunca sai muito do ativo.',
      sugestoes: [0, 25, 50],
    }),
    tolerancia: numero({
      rotulo: 'Só ajusta se mudar mais de', sufixo: '% da posição', min: 0, max: 50, padrao: 10, seAusente: 10,
      efeito: 'Maior = menos operações pequenas.',
      sugestoes: [5, 10, 20],
    }),
  },
);
type ParamsVol = ParamsDe<typeof PARAMS>;

export const volatilidadeAlvo: DefinicaoEstrategia<ParamsVol> = {
  tipo: 'VOLATILIDADE_ALVO',
  nome: 'Volatilidade-alvo (reduz no nervosismo)',
  descricao:
    'Uma vez por mês mede o quanto cada ativo está oscilando e ajusta a exposição para manter o risco perto de um alvo ' +
    '(Moreira e Muir, 2017): quando o mercado fica nervoso, vende parte e guarda no CDI; quando acalma, recompra.',
  ...PARAMS,
  otimizacao: { rotulo: 'Volatilidade-alvo', marcada: true },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'Reduzir a exposição quando a oscilação sobe melhora o retorno por risco em ações; há debate sobre o ganho fora dos EUA.',
    fontes: ['Moreira e Muir (2017), "Volatility-Managed Portfolios", Journal of Finance', 'Cederburg et al. (2020), "On the Performance of Volatility-Managed Portfolios"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${listaAtivos(p.ativos)}: mede a oscilação anualizada dos últimos ${n(p.janela)} pregões.`,
        `Exposição = ${n(p.alvo)}% ÷ oscilação, entre ${n(p.minimo)}% e 100% do valor da posição (ativo + o que ela guardou no caixa).`,
        `Vende o excesso (fica no CDI) ou recompra o que falta, se a diferença passar de ${n(p.tolerancia)}% da posição.`,
      ],
      exemplo: [`Ativo oscilando ${n(p.alvo * 2)}% ao ano: fica com ${n(Math.max(p.minimo, 50))}% da posição. Oscilando ${n(p.alvo)}% ou menos: 100%.`],
      atencao: ['Reduz o tamanho das quedas, mas também deixa parte da recuperação de fora se ela vier rápida.'],
    };
  },
  decidir(ctx, p, mem) {
    const guardado = ((mem.ativos ??= {}) as Record<string, number>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of acompanhados(ctx, p.ativos, guardado)) {
      if (!ctx.temPregao(t) || !viradaDoMes(ctx, mem, t)) continue;
      const f = ctx.fechamentos(t, p.janela + 1);
      if (f.length < p.janela + 1) continue;
      const r = f.slice(1).map((x, i) => Math.log(x / f[i]));
      const md = mediaDe(r);
      const vol = Math.sqrt(r.reduce((s, x) => s + (x - md) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
      const exp = Math.min(1, Math.max(p.minimo / 100, vol > 0 ? p.alvo / 100 / vol : 1));
      const preco = ctx.preco(t)!;
      const q = Math.floor(ctx.quantidade(t));
      const fora = Math.min(guardado[t] ?? 0, caixa);
      const total = q * preco + fora;
      if (total <= 0) continue;
      const dif = Math.floor((exp * total) / preco) - q;
      if (Math.abs(dif) * preco < (total * p.tolerancia) / 100) continue;
      const motivo = `${t}: oscilação de ${pctTxt(vol)} ao ano → exposição de ${n(exp * 100, 0)}%`;
      if (dif < 0) {
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: -dif, motivo });
        guardado[t] = fora + -dif * preco;
      } else {
        const quantidade = Math.min(dif, qtdPorValor(fora, preco));
        if (quantidade < 1) continue;
        ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo });
        guardado[t] = fora - quantidade * preco;
        caixa -= quantidade * preco;
      }
    }
    return ordens;
  },
};
