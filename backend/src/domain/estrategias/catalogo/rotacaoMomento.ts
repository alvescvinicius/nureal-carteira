import { pregoesAntes } from '../calendario';
import { listaAtivos, n, pctTxt, pregoesEmTempo, reais } from '../textos';
import { qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { listaDeAtivos, numero, opcao, parametros, ParamsDe } from '../parametros';

/* Rotação por momento relativo (Jegadeesh e Titman, 1993; "momento duplo" de Antonacci) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos que concorrem', ajuda: 'Vazio = os ativos que estiverem na carteira.', padrao: [] }),
    janela: numero({
      rotulo: 'Medir o rendimento em', sufixo: 'pregões', inteiro: true, min: 21, max: 504, padrao: 126,
      ajuda: '252 ≈ 12 meses, 126 ≈ 6, 63 ≈ 3.',
      efeito: 'Maior = troca menos; menor = segue as modas mais rápido.',
      sugestoes: [63, 126, 189, 252],
    }),
    pular: numero({
      rotulo: 'Ignorar os últimos', sufixo: 'pregões', inteiro: true, min: 0, max: 63, padrao: 0, seAusente: 0,
      ajuda: 'A versão acadêmica "12−1" ignora o último mês (21), que tende a se reverter.',
      sugestoes: [0, 21],
    }),
    quantos: numero({
      rotulo: 'Ficar com os', sufixo: 'melhores', inteiro: true, min: 1, max: 20, padrao: 2,
      efeito: 'Menor = mais concentrado (mais risco e mais potencial).',
      sugestoes: [1, 2, 3, 4],
    }),
    filtroCdi: opcao({
      rotulo: 'Só entra se bater o CDI', padrao: 'SIM', seAusente: 'SIM',
      opcoes: { SIM: 'Sim (momento duplo)', NAO: 'Não: sempre fica com os K melhores' },
    }),
    tolerancia: numero({
      rotulo: 'Só ajusta o peso se desviar mais de', sufixo: '% da parte', min: 0, max: 50, padrao: 10, seAusente: 10,
      efeito: 'Maior = menos compras e vendas pequenas.',
      sugestoes: [5, 10, 20],
    }),
  },
);
type ParamsRotacao = ParamsDe<typeof PARAMS>;

export const rotacaoMomento: DefinicaoEstrategia<ParamsRotacao> = {
  tipo: 'ROTACAO_MOMENTO',
  nome: 'Rotação: fica com os que mais subiram',
  descricao:
    'Uma vez por mês ordena os ativos pelo rendimento dos últimos N pregões e concentra o dinheiro, em partes iguais, nos K melhores ' +
    '(momento relativo, Jegadeesh e Titman, 1993). Com o filtro do CDI ("momento duplo", Antonacci), um ativo só entra se também ' +
    'rendeu mais que o CDI; a parte que sobrar fica no caixa.',
  ...PARAMS,
  otimizacao: { rotulo: 'Rotação pelos que mais subiram', marcada: false },
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Os que mais subiram em 3 a 12 meses tendem a seguir à frente; documentado em ações e classes de ativos de vários países, inclusive no Brasil.',
    fontes: ['Jegadeesh e Titman (1993), Journal of Finance', 'Asness, Moskowitz e Pedersen (2013), "Value and Momentum Everywhere"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + p.pular + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede o rendimento de ${listaAtivos(p.ativos)} nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)})${p.pular ? `, sem contar os últimos ${n(p.pular)}` : ''}.`,
        `Fica com os ${n(p.quantos)} melhores${p.filtroCdi === 'SIM' ? ' que também renderam mais que o CDI' : ''}, cada um com a mesma parte do dinheiro desses ativos.`,
        'Vende tudo dos que saíram do grupo e compra os que entraram.',
        ...(p.filtroCdi === 'SIM' ? ['Se menos ativos passarem no filtro, a parte que sobra fica no caixa rendendo CDI.'] : []),
      ],
      exemplo: [`Com R$ 90 mil em 4 ativos e ${p.quantos} melhores: cada escolhido fica com ~${reais(90000 / p.quantos)}.`],
      atencao: ['Concentra a carteira: um ativo fora do grupo é vendido inteiro (pode gerar IR).', 'Funciona melhor com ativos diferentes entre si (ações, exterior, imobiliário, ouro).'],
    };
  },
  decidir(ctx, p, mem) {
    const m = ctx.data.slice(0, 7);
    if (mem.mes === m) return [];
    const universo = new Set<string>([...((mem.universo as string[] | undefined) ?? []), ...(p.ativos.length ? p.ativos : ctx.tickersEmCarteira())]);
    if (p.ativos.length) for (const t of [...universo]) if (!p.ativos.includes(t)) universo.delete(t);
    const notas: { t: string; preco: number; ret: number }[] = [];
    for (const t of universo) {
      const f = ctx.fechamentos(t, p.janela + p.pular + 1);
      const preco = ctx.preco(t);
      if (f.length < p.janela + p.pular + 1 || !preco) continue;
      notas.push({ t, preco, ret: f[p.janela] / f[0] - 1 });
    }
    if (!notas.length || !notas.some((x) => ctx.temPregao(x.t))) return []; // espera um pregão com preço
    mem.mes = m;
    mem.universo = [...universo];
    // CDI do mesmo trecho medido nos ativos (com "ignorar os últimos", o trecho termina antes de hoje)
    const cdi = ctx.rendimentoCdiEntre(pregoesAntes(ctx.data, p.janela + p.pular), pregoesAntes(ctx.data, p.pular));
    notas.sort((a, b) => b.ret - a.ret);
    // Na primeira vez, o caixa disponível é da rotação (antes ela só usava o que ela mesma tinha vendido, e uma
    // carteira que começava em caixa nunca investia)
    if (mem.caixa === undefined) mem.caixa = ctx.caixa;
    const escolhidos = notas.slice(0, p.quantos).filter((x) => p.filtroCdi === 'NAO' || x.ret > cdi);
    const investido = notas.reduce((s, x) => s + ctx.quantidade(x.t) * x.preco, 0);
    const pote = investido + Math.min(Number(mem.caixa ?? 0), ctx.caixa);
    const parte = pote / p.quantos;
    const ordens: Ordem[] = [];
    let livre = Math.min(Number(mem.caixa ?? 0), ctx.caixa);
    const rotulo = (x: { t: string; ret: number }) => `${x.t} ${pctTxt(x.ret)}`;
    for (const x of notas) {
      const q = ctx.quantidade(x.t);
      if (escolhidos.includes(x) || !(q > 0)) continue;
      ordens.push({ tipo: 'VENDA', ticker: x.t, quantidade: q, motivo: `Rotação: ${rotulo(x)} em ${p.janela} pregões ficou fora dos ${p.quantos} melhores (CDI ${pctTxt(cdi)})` });
      livre += q * x.preco;
    }
    for (const x of escolhidos) {
      const dif = Math.floor(parte / x.preco) - Math.floor(ctx.quantidade(x.t));
      if (Math.abs(dif) * x.preco < (parte * p.tolerancia) / 100) continue;
      if (dif < 0) {
        ordens.push({ tipo: 'VENDA', ticker: x.t, quantidade: -dif, motivo: `Rotação: ${rotulo(x)}, volta ao peso de 1/${p.quantos}` });
        livre += -dif * x.preco;
      }
    }
    for (const x of escolhidos) {
      const dif = Math.floor(parte / x.preco) - Math.floor(ctx.quantidade(x.t));
      if (dif <= 0 || dif * x.preco < (parte * p.tolerancia) / 100) continue;
      const quantidade = Math.min(dif, qtdPorValor(livre, x.preco));
      if (quantidade < 1) continue;
      ordens.push({ tipo: 'COMPRA', ticker: x.t, quantidade, motivo: `Rotação: ${rotulo(x)} em ${p.janela} pregões, entre os ${p.quantos} melhores` });
      livre -= quantidade * x.preco;
    }
    mem.caixa = Math.max(0, livre);
    return ordens;
  },
};
