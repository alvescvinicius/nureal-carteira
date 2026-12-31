import { listaAtivos, n, reais } from '../textos';
import { qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/*
 * ---------- Carneiro d'água ----------
 * A bomba que sobe água sem energia externa: muita água cai pouco, o golpe empurra um pouquinho para o alto, a válvula
 * não deixa voltar e o resto segue o rio. Aqui a água é o caixa: compra na queda, vende na recuperação só as cotas que
 * devolvem o dinheiro gasto, e as que sobram ficam guardadas para sempre. O mesmo dinheiro faz a próxima batida.
 */

const PARAMS = parametros({
  ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
  queda: numero({
    rotulo: 'Queda que abre a batida', sufixo: '%', acimaDe: 0, max: 90, padrao: 5,
    ajuda: 'Desde o maior preço. Com uma batida já aberta no ativo, conta desde a compra aberta mais barata.',
    efeito: 'Maior = bate menos vezes e compra mais barato; menor = bate mais e gasta o caixa mais cedo numa queda longa.',
    sugestoes: [3, 5, 8, 10, 15],
  }),
  subida: numero({
    rotulo: 'Subida que fecha a batida', sufixo: '%', acimaDe: 0, max: 500, padrao: 10,
    ajuda: 'Ganho da compra a partir do qual vende só o que devolve o dinheiro gasto.',
    efeito: 'Maior = guarda mais cotas por batida, mas demora mais para o dinheiro voltar.',
    sugestoes: [5, 8, 10, 15, 20],
  }),
  agua: numero({
    rotulo: 'Dinheiro por batida', sufixo: '% do PL', acimaDe: 0, max: 100, padrao: 5,
    ajuda: 'Sai do caixa que já existe; nunca pede dinheiro novo.',
    efeito: 'Maior = guarda mais cotas por batida e esvazia o caixa mais rápido.',
    sugestoes: [2, 5, 10, 20],
  }),
  abertas: numero({
    rotulo: 'Batidas abertas por ativo', sufixo: 'no máximo', inteiro: true, min: 1, max: 50, padrao: 3,
    efeito: 'Maior = continua comprando em quedas longas; menor = para antes e preserva o caixa.',
    sugestoes: [1, 2, 3, 5],
  }),
});
type Params = ParamsDe<typeof PARAMS>;

/** Uma compra ainda não paga: o dinheiro gasto e as cotas que vieram. */
interface Batida { custo: number; cotas: number }
interface Estado {
  topo: number;
  /** Último pregão visto: para reconhecer desdobramentos e o que a ordem de fato comprou. */
  data: string;
  preco: number;
  tinha: number;
  custoTotal: number;
  /** Cotas pedidas no último pregão, à espera da execução. */
  pedido: number;
  batidas: Batida[];
}

export const carneiro: DefinicaoEstrategia<Params> = {
  tipo: 'CARNEIRO',
  nome: "Carneiro d'água",
  descricao:
    'Compra na queda com uma parte do caixa. Quando essa compra sobe X%, vende só o suficiente para o dinheiro voltar e ' +
    'guarda as cotas que sobraram. O mesmo dinheiro repete o ciclo, sem aporte novo, e as cotas guardadas não são vendidas.',
  ...PARAMS,
  otimizacao: { rotulo: "Carneiro d'água (precisa de caixa)", marcada: true },
  evidencia: {
    nivel: 'FRACA',
    resumo: 'Comprar na queda e vender na alta funciona melhor em mercado que oscila sem direção. Em alta longa o caixa parado rende menos que estar investido, e em queda longa o dinheiro fica preso.',
    fontes: ['Perold e Sharpe (1988), "Dynamic Strategies for Asset Allocation"', 'Vanguard (2012), "Dollar-cost averaging just means taking risk later"'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const gasto = 5000;
    const compra = 100 * (1 - p.queda / 100);
    const cotas = Math.floor(gasto / compra);
    const alvo = compra * (1 + p.subida / 100);
    const vende = Math.min(cotas, Math.ceil((cotas * compra) / alvo - 1e-9));
    return {
      regras: [
        `A água cai: quando ${p.ativos.length === 1 ? p.ativos[0] : `um ativo (${listaAtivos(p.ativos)})`} cai ${n(p.queda)}%, compra com ${n(p.agua)}% do patrimônio, tirados do caixa.`,
        `Se continuar caindo, abre outra batida a cada ${n(p.queda)}%, até ${n(p.abertas)} por ativo.`,
        `O golpe: quando uma compra sobe ${n(p.subida)}%, vende só as cotas que devolvem o dinheiro gasto nela.`,
        'A válvula: as cotas que sobraram ficam guardadas, e esta estratégia não as vende mais.',
        'O dinheiro que voltou ao caixa faz a próxima batida.',
      ],
      exemplo: [
        `Topo ${reais(100)} → compra ${cotas} cotas a ${reais(compra)}. A ${reais(alvo)}, vende ${vende} e guarda ${cotas - vende}, que saíram de graça.`,
      ],
      atencao: [
        'Precisa de caixa para começar: sem caixa, não há água para bater.',
        'Não tem stop: se o ativo não se recuperar, o dinheiro da batida fica preso nele.',
        'Só fecha a batida quando sobra ao menos 1 cota inteira. Com pouco dinheiro por batida ou cota cara, espera subir mais.',
        'A ordem sai no pregão seguinte, então o dinheiro que volta pode variar um pouco.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, Estado>);
    const minimo = ctx.valorMinimoOperacao ?? 0;
    const ordens: Ordem[] = [];
    const quedas: { t: string; preco: number; ref: number; queda: number }[] = [];

    // Quem saiu da carteira continua acompanhado enquanto estiver na memória (a lista vazia só vê o que está em carteira)
    const lista = p.ativos.length ? p.ativos : [...new Set([...ctx.tickersEmCarteira(), ...Object.keys(estados)])];
    for (const t of lista) {
      const preco = ctx.preco(t);
      if (!ctx.temPregao(t) || !preco) continue;
      const tem = ctx.quantidade(t);
      const custoTotal = tem * ctx.precoMedio(t);
      const e = (estados[t] ??= { topo: preco, data: ctx.data, preco, tinha: tem, custoTotal, pedido: 0, batidas: [] });

      // Desdobramento: o preço de ontem na base de hoje mudou → as cotas e o topo mudam na mesma proporção
      const antes = ctx.precoEm(t, e.data);
      const fator = antes ? e.preco / antes : 1;
      if (Math.abs(fator - 1) > 0.05) {
        e.topo /= fator;
        e.tinha *= fator;
        e.pedido = Math.floor(e.pedido * fator);
        for (const b of e.batidas) b.cotas *= fator;
      }

      // A compra pedida executou no fechamento de hoje: vale o que entrou de fato (o caixa pode não ter dado para tudo)
      if (e.pedido > 0) {
        const veio = Math.min(e.pedido, Math.floor(tem - e.tinha + 1e-6));
        if (veio > 0) {
          const soEla = Math.abs(tem - e.tinha - veio) < 1e-6;
          e.batidas.push({ cotas: veio, custo: Math.max(veio * preco, soEla ? custoTotal - e.custoTotal : 0) });
        }
        e.pedido = 0;
      }

      // Alguém vendeu cotas das batidas (outra estratégia, venda manual): fica só o que ainda existe
      let resta = tem;
      e.batidas = e.batidas.flatMap((b) => {
        const cotas = Math.min(b.cotas, resta);
        resta -= cotas;
        return cotas > 1e-6 ? [{ cotas, custo: (b.custo * cotas) / b.cotas }] : [];
      });

      // O golpe: vende o que devolve o dinheiro; o resto sobe para o reservatório
      const fecham = e.batidas.filter((b) => b.cotas * preco >= b.custo * (1 + p.subida / 100) * (1 - 1e-9) && b.cotas - Math.ceil(b.custo / preco - 1e-9) >= 1);
      const vende = fecham.reduce((s, b) => s + Math.ceil(b.custo / preco - 1e-9), 0);
      if (vende > 0 && vende * preco >= minimo) {
        const guarda = Math.floor(fecham.reduce((s, b) => s + b.cotas, 0) - vende + 1e-6);
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: vende, motivo: `Golpe do carneiro: devolve ${reais(vende * preco)} ao caixa e guarda ${n(guarda)} ${guarda === 1 ? 'cota' : 'cotas'} de ${t}` });
        e.batidas = e.batidas.filter((b) => !fecham.includes(b));
        e.topo = preco;
      }

      e.topo = Math.max(e.topo, preco);
      Object.assign(e, { data: ctx.data, preco, tinha: tem, custoTotal });
      const ref = e.batidas.length ? Math.min(...e.batidas.map((b) => b.custo / b.cotas)) : e.topo;
      if (e.batidas.length < p.abertas && preco <= ref * (1 - p.queda / 100) * (1 + 1e-9)) quedas.push({ t, preco, ref, queda: 1 - preco / ref });
    }

    // Se o caixa não dá para todos, a maior queda bate primeiro
    let caixa = ctx.caixa;
    for (const x of quedas.sort((a, b) => b.queda - a.queda)) {
      const quantidade = qtdPorValor(Math.min(caixa, (ctx.patrimonio * p.agua) / 100), x.preco);
      if (!(quantidade > 0) || quantidade * x.preco < minimo) continue;
      ordens.push({ tipo: 'COMPRA', ticker: x.t, quantidade, motivo: `Batida do carneiro: ${x.t} caiu ${n(x.queda * 100, 1)}% desde ${reais(x.ref)}` });
      estados[x.t].pedido = quantidade;
      caixa -= quantidade * x.preco;
    }
    return ordens;
  },
};
