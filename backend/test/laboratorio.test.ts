import { describe, expect, it } from 'vitest';
import {
  auditarSimulacao, caixaParaCompra, decomporResultado, evolucaoAtivos, calcularCotas, calcularMetricas, comPontoDePartida, criarIndiceCdi, diasUteis, diaUtilAnterior, OperacaoVirtual, rebasear, reproduzir,
  serieIndiceCdi, seriePreco, serieVirtual, TabelaPrecos,
} from '../src/domain/laboratorio';
import { executarEstrategia, executarEstrategias, definicao, gerarCombinacoes, liberacaoDaVenda, medirForca, pregoesAntes } from '../src/domain/estrategias';
import { movimentosReaisDepois, planoClone, serieReal } from '../src/domain/serieReal';
import { Ativo, Movimentacao } from '../src/domain/types';

const semCdi = criarIndiceCdi([], 100);
const aporte = (data: string, valor: number): OperacaoVirtual => ({ data, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor, taxas: 0, origem: 'MANUAL' });
const compra = (data: string, ticker: string, q: number, p: number, taxas = 0): OperacaoVirtual => ({ data, tipo: 'COMPRA', ticker, quantidade: q, preco: p, valor: q * p, taxas, origem: 'MANUAL' });
const venda_ = (data: string, ticker: string, q: number, p: number): OperacaoVirtual => ({ data, tipo: 'VENDA', ticker, quantidade: q, preco: p, valor: q * p, taxas: 0, origem: 'MANUAL' });
const precos = (m: Record<string, [string, number][]>) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, l]) => [t, l.map(([data, preco]) => ({ data, preco }))])));

describe('datas', () => {
  it('dias úteis ignoram fim de semana', () => {
    expect(diasUteis('2026-12-11', '2026-12-15')).toEqual(['2026-12-11', '2026-12-14', '2026-12-15']);
    expect(diaUtilAnterior('2026-12-14')).toBe('2026-12-11');
  });
});

describe('índice do CDI', () => {
  it('equivale à capitalização diária e respeita o % do CDI', () => {
    const obs = [{ data: '2026-01-02', valor: 0.05 }, { data: '2026-01-05', valor: 0.05 }];
    const i100 = criarIndiceCdi(obs, 100);
    expect(i100.fator('2026-01-01', '2026-01-05')).toBeCloseTo(1.0005 * 1.0005, 12);
    expect(i100.fator('2026-01-02', '2026-01-05')).toBeCloseTo(1.0005, 12);
    expect(criarIndiceCdi(obs, 50).fator('2026-01-01', '2026-01-02')).toBeCloseTo(1.00025, 12);
    expect(criarIndiceCdi(obs, 0).fator('2026-01-01', '2026-01-05')).toBe(1);
  });
});

describe('caixa para compra', () => {
  it('sem nada depois, é todo o caixa do dia', () => {
    expect(caixaParaCompra([aporte('2026-01-02', 1000), compra('2026-01-03', 'X', 10, 30.5)], semCdi, '2026-01-05')).toEqual({ caixa: 695, disponivel: 695 });
  });
  it('reserva o que as operações seguintes já gastam e não conta aporte futuro', () => {
    const ops = [aporte('2026-01-02', 1000), compra('2026-01-10', 'X', 10, 60), aporte('2026-01-20', 5000)];
    const r = caixaParaCompra(ops, semCdi, '2026-01-05');
    expect(r.caixa).toBe(1000);
    expect(r.disponivel).toBeCloseTo(400, 1);
    expect(reproduzir([...ops, compra('2026-01-05', 'Y', 1, r.disponivel)], semCdi).erro).toBeNull();
  });
  it('é zero antes do primeiro aporte', () => {
    expect(caixaParaCompra([aporte('2026-01-02', 1000)], semCdi, '2026-01-01')).toEqual({ caixa: 0, disponivel: 0 });
  });
});

describe('livro virtual', () => {
  it('compra debita caixa, venda credita e apura lucro pelo preço médio', () => {
    const { livro, erro } = reproduzir(
      [aporte('2026-01-02', 1000), compra('2026-01-02', 'X', 10, 50, 1), compra('2026-01-03', 'X', 10, 30), venda_('2026-01-05', 'X', 5, 60)],
      semCdi,
    );
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(15);
    expect(livro.precoMedio('X')).toBeCloseTo(40.05); // (501 + 300) / 20
    expect(livro.caixa).toBeCloseTo(1000 - 501 - 300 + 300);
    expect(livro.lucroRealizado).toBeCloseTo(300 - 5 * 40.05);
  });

  it('recusa compra sem caixa e venda sem posição', () => {
    expect(reproduzir([aporte('2026-01-02', 100), compra('2026-01-02', 'X', 10, 50)], semCdi).erro).toMatch(/maior que o caixa/);
    expect(reproduzir([aporte('2026-01-02', 1000), venda_('2026-01-02', 'X', 1, 50)], semCdi).erro).toMatch(/apenas 0/);
  });

  it('aporte é processado antes da compra no mesmo dia, independente da ordem gravada', () => {
    expect(reproduzir([compra('2026-01-02', 'X', 1, 50), aporte('2026-01-02', 50)], semCdi).erro).toBeNull();
  });

  it('no mesmo dia, compras e vendas seguem a ordem em que foram feitas (clone de hoje + venda manual de hoje)', () => {
    const clone = [{ ...aporte('2026-12-15', 33680.56), id: 1 }, { ...compra('2026-12-15', 'KNCR11', 334, 100.84), id: 2 }];
    const venda = { ...venda_('2026-12-15', 'KNCR11', 100, 100.84) };
    const r = reproduzir([...clone, venda], semCdi);
    expect(r.erro).toBeNull();
    expect(r.livro.quantidade('KNCR11')).toBe(234);
    // e uma venda feita ANTES da compra no mesmo dia continua sendo recusada
    expect(reproduzir([{ ...aporte('2026-12-15', 100), id: 1 }, { ...venda_('2026-12-15', 'X', 1, 10), id: 2 }, { ...compra('2026-12-15', 'X', 1, 10), id: 3 }], semCdi).erro).toMatch(/apenas 0/);
  });

  it('compra com custo contábil (clone): caixa sai pelo valor de mercado, preço médio e lucro pelo custo real', () => {
    const clone: OperacaoVirtual = { ...compra('2026-12-15', 'KNCR11', 334, 100.84), custo: 35039.44, origem: 'CLONE' };
    const { livro, erro } = reproduzir([aporte('2026-12-15', 33680.56), clone, venda_('2026-12-15', 'KNCR11', 334, 100.84)], semCdi);
    expect(erro).toBeNull();
    expect(livro.caixa).toBeCloseTo(33680.56); // vendeu pelo mesmo preço de mercado: o caixa volta inteiro
    expect(livro.lucroRealizado).toBeCloseTo(33680.56 - 35039.44); // prejuízo real: −1.358,88
  });

  it('caixa rende o % do CDI configurado', () => {
    const cdi = criarIndiceCdi([{ data: '2026-01-05', valor: 0.1 }], 100);
    const { livro } = reproduzir([aporte('2026-01-02', 1000)], cdi, '2026-01-06');
    expect(livro.caixa).toBeCloseTo(1001);
  });
});

describe('cotas e métricas', () => {
  it('provento lançado num cenário entra no caixa mas não vira rentabilidade', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 10]] });
    const prov: OperacaoVirtual = { data: '2026-01-06', tipo: 'PROVENTO', ticker: 'X', quantidade: 0, preco: null, valor: 50, taxas: 0, origem: 'MANUAL' };
    const cotas = calcularCotas(serieVirtual([aporte('2026-01-05', 1000), compra('2026-01-05', 'X', 100, 10), prov], semCdi, p, '2026-01-06'));
    expect(cotas[1].valor).toBe(1050);
    expect(cotas[1].cota).toBeCloseTo(100);
  });

  it('aporte não vira rentabilidade', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 11]] });
    const ops = [aporte('2026-01-05', 1000), compra('2026-01-05', 'X', 100, 10), aporte('2026-01-07', 1000)];
    const cotas = calcularCotas(serieVirtual(ops, semCdi, p, '2026-01-07'));
    expect(cotas.map((c) => c.valor)).toEqual([1000, 1100, 2100]);
    expect(cotas[1].cota).toBeCloseTo(110);
    expect(cotas[2].cota).toBeCloseTo(110); // dobrar o capital não mexe na cota
    const m = calcularMetricas(cotas, semCdi)!;
    expect(m.rentabilidade).toBeCloseTo(0.1);
    expect(m.resultado).toBeCloseTo(100);
  });

  it('conta a variação do primeiro dia (cenário clonado com o fechamento anterior)', () => {
    const p = precos({ X: [['2026-12-15', 149.3], ['2026-12-16', 150.1], ['2026-12-17', 151]] });
    const ops = [aporte('2026-12-16', 100000), compra('2026-12-16', 'X', 252, 149.3)];
    const serie = (fim: string) => comPontoDePartida(calcularCotas(serieVirtual(ops, semCdi, p, fim)));
    const dia1 = calcularMetricas(serie('2026-12-16'), semCdi)!;
    expect(dia1.resultado).toBeCloseTo(201.6);
    expect(dia1.rentabilidade).toBeCloseTo(0.002016);
    expect(serie('2026-12-16').map((c) => c.data)).toEqual(['2026-12-15', '2026-12-16']);
    const dia2 = calcularMetricas(serie('2026-12-17'), semCdi)!;
    expect(dia2.resultado).toBeCloseTo(252 * 1.7);
    expect(dia2.rentabilidade).toBeCloseTo((252 * 1.7) / 100000);
  });

  it('não mexe na série quando o primeiro dia não teve resultado', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 11]] });
    const cotas = calcularCotas(serieVirtual([aporte('2026-01-05', 1000), compra('2026-01-05', 'X', 100, 10)], semCdi, p, '2026-01-06'));
    expect(comPontoDePartida(cotas)).toBe(cotas);
  });

  it('drawdown máximo e rebase', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 12], ['2026-01-07', 9], ['2026-01-08', 11]] });
    const cotas = calcularCotas(serieVirtual([aporte('2026-01-05', 100), compra('2026-01-05', 'X', 10, 10)], semCdi, p, '2026-01-08'));
    expect(calcularMetricas(cotas, semCdi)!.drawdownMaximo).toBeCloseTo(9 / 12 - 1);
    const r = rebasear(cotas, '2026-01-06');
    expect(r[0].cota).toBe(100);
    expect(r[1].cota).toBeCloseTo(75);
  });
});

describe('carteira real', () => {
  const ativos = new Map<string, Ativo>([['X', { ticker: 'X', nome: '', tipo: 'ETF' }]]);
  const mov = (data: string, categoria: Movimentacao['categoria'], q: number, preco: number): Movimentacao => ({
    data, categoria, ticker: 'X', quantidade: q, preco, valor: q * preco, taxas: 0, entradaSaida: categoria === 'VENDA' ? 'DEBITO' : 'CREDITO',
  });

  it('compras são entradas, vendas são saídas e proventos não contam: a cota mede só o preço', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 11], ['2026-01-08', 12.1]] });
    const movs = [mov('2026-01-05', 'COMPRA', 100, 10), mov('2026-01-07', 'VENDA', 50, 11), { ...mov('2026-01-07', 'DIVIDENDO', 0, 0), valor: 20 }];
    const cotas = calcularCotas(serieReal({ movimentacoes: movs, ativos, precos: p, cdi: [], rendaFixa: null, fim: '2026-01-08' }));
    // +10% no dia 6; no dia 7 vende metade a 11 (sem ganho) e recebe 20 de provento (ignorado); +10% no dia 8
    expect(cotas.map((c) => Math.round(c.valor))).toEqual([1000, 1100, 550, 605]);
    expect(cotas[2].cota).toBeCloseTo(110);
    expect(cotas[3].cota / cotas[2].cota).toBeCloseTo(1.1);
  });

  it('papel convertido em outro (incorporação) sai da série: só o novo continua contando', () => {
    const p = precos({ JBSS3: [['2026-01-05', 10], ['2026-01-06', 10], ['2026-01-07', 10], ['2026-01-08', 10]], JBSS32: [['2026-01-07', 20], ['2026-01-08', 20]] });
    const m = (data: string, categoria: Movimentacao['categoria'], ticker: string, quantidade: number, preco: number | null, descricaoOriginal = ''): Movimentacao =>
      ({ data, categoria, ticker, quantidade, preco, valor: preco && quantidade * preco, taxas: 0, descricaoOriginal, entradaSaida: categoria === 'VENDA' ? 'DEBITO' : 'CREDITO' });
    const movs = [
      m('2026-01-05', 'COMPRA', 'JBSS3', 24, 10),
      m('2026-01-07', 'OUTRO', 'J8BS11', 12, null, 'Incorporação'), m('2026-01-07', 'OUTRO', 'JBSS32', 12, null, 'Atualização'),
      m('2026-01-08', 'VENDA', 'JBSS32', 6, 20),
    ];
    const serie = serieReal({ movimentacoes: movs, ativos: new Map(), precos: p, cdi: [], rendaFixa: null, fim: '2026-01-08' });
    expect(serie.map((x) => x.valor)).toEqual([240, 240, 240, 120]);
    expect(calcularCotas(serie).at(-1)!.cota).toBeCloseTo(100);
  });

  it('resgate de título cuja aplicação não está nos extratos não gera rentabilidade falsa', () => {
    const p = precos({ X: [['2026-01-05', 10], ['2026-01-06', 10], ['2026-01-07', 10]] });
    const lci: Movimentacao = { data: '2026-01-06', categoria: 'RESGATE', ticker: 'LCI - Y', quantidade: 500, preco: 10, valor: 5000, taxas: 0, entradaSaida: 'DEBITO' };
    const cotas = calcularCotas(serieReal({ movimentacoes: [mov('2026-01-05', 'COMPRA', 100, 10), lci], ativos, precos: p, cdi: [], rendaFixa: null, fim: '2026-01-07' }));
    expect(cotas.map((c) => c.cota)).toEqual([100, 100, 100]);
  });

  it('clone compra as posições pelo preço de mercado da data e leva renda fixa para o caixa', () => {
    const p = precos({ X: [['2026-01-05', 12]] });
    const movs = [mov('2026-01-02', 'COMPRA', 100, 10)];
    const r = planoClone({
      movimentacoes: movs, ativos, precos: p, cotacoesAtuais: new Map(), cdi: [], data: '2026-01-06', hoje: '2026-01-10', caixaExtra: 500,
      rendaFixa: {
        titulos: [{ id: 1, nome: 'RDB', instituicao: null, tipo: 'RDB', indexador: 'CDI', percentualCdi: 100, isentoIr: false }],
        registros: [{ id: 1, tituloId: 1, data: '2026-01-02', saldo: 3000, rendimentoMensalPct: 0, irPct: 0, aporte: 0, observacao: null }],
      },
    });
    expect(r.operacoes[0]).toMatchObject({ tipo: 'APORTE', valor: 1200 + 3000 + 500 });
    expect(r.operacoes[1]).toMatchObject({ tipo: 'COMPRA', ticker: 'X', quantidade: 100, preco: 12, valor: 1200, custo: 1000 });
    expect(reproduzir(r.operacoes, semCdi).livro.precoMedio('X')).toBeCloseTo(10); // preço médio real, não o de mercado
    expect(r.rendaFixaComoCaixa).toBe(3000);
    expect(reproduzir(r.operacoes, semCdi).livro.caixa).toBeCloseTo(3500);
  });
});

describe('cenário que acompanha a carteira real', () => {
  const ativos = new Map<string, Ativo>([
    ['X', { ticker: 'X', nome: '', tipo: 'ETF' }],
    ['Y', { ticker: 'Y', nome: '', tipo: 'ACAO' }],
    ['CDB', { ticker: 'CDB', nome: '', tipo: 'RENDA_FIXA' }],
  ]);
  const m = (data: string, categoria: Movimentacao['categoria'], ticker: string, quantidade: number, preco: number, taxas = 0): Movimentacao => ({
    data, categoria, ticker, quantidade, preco, valor: quantidade * preco, taxas,
    entradaSaida: ['VENDA', 'RESGATE', 'GRUPAMENTO'].includes(categoria) ? 'DEBITO' : 'CREDITO',
  });
  const p = precos({
    X: [['2026-01-02', 10], ['2026-01-05', 11], ['2026-01-06', 12], ['2026-01-07', 12.5], ['2026-01-08', 6.4], ['2026-01-09', 6.6]],
    Y: [['2026-01-02', 20], ['2026-01-05', 21], ['2026-01-06', 22], ['2026-01-07', 20], ['2026-01-08', 19], ['2026-01-09', 23]],
  });
  const movs = [
    m('2026-01-02', 'COMPRA', 'X', 100, 10),
    m('2026-01-05', 'COMPRA', 'Y', 50, 21, 1.5), // depois da fotografia: dinheiro novo
    m('2026-01-06', 'VENDA', 'X', 40, 12, 0.5), // dinheiro saindo
    { ...m('2026-01-07', 'DIVIDENDO', 'Y', 0, 0), valor: 30 }, // provento fica de fora, como no valor real
    m('2026-01-07', 'COMPRA', 'CDB', 1, 1000), // renda fixa: entra no caixa
    { ...m('2026-01-08', 'DESDOBRO', 'X', 60, 0), valor: null, preco: null }, // 60 -> 120 sem dinheiro
    m('2026-01-09', 'COMPRA', 'X', 10, 6.6),
  ];

  it('começando antes, chega ao mesmo valor da carteira real todos os dias', () => {
    const clone = planoClone({ movimentacoes: movs, ativos, precos: p, cotacoesAtuais: new Map(), cdi: [], rendaFixa: null, data: '2026-01-02', hoje: '2026-01-09', caixaExtra: 0 });
    const depois = movimentosReaisDepois({ movimentacoes: movs, ativos, rendaFixa: null, de: '2026-01-02', ate: '2026-01-09', precos: p });
    const ops = [...clone.operacoes, ...depois];
    expect(reproduzir(ops, semCdi).erro).toBeNull();
    const virtual = serieVirtual(ops, semCdi, p, '2026-01-09');
    const real = serieReal({ movimentacoes: movs, ativos, precos: p, cdi: [], rendaFixa: null, fim: '2026-01-09' });
    expect(virtual.map((x) => x.data)).toEqual(real.map((x) => x.data));
    virtual.forEach((x, i) => expect(x.valor).toBeCloseTo(real[i].valor, 2));
    const { livro } = reproduzir(ops, semCdi);
    expect(livro.quantidade('X')).toBe(130);
    expect(livro.quantidade('Y')).toBe(50);
    expect(livro.precoMedio('Y')).toBeCloseTo((1050 + 1.5) / 50);
    expect(livro.caixa).toBeCloseTo(1000); // só a renda fixa, que no cenário é caixa
    expect(depois.filter((o) => o.tipo === 'PROVENTO')).toHaveLength(0);
  });

  it('backtest: só os ativos que estavam na foto; Y, comprado depois, fica de fora com o dinheiro dele', () => {
    const clone = planoClone({ movimentacoes: movs, ativos, precos: p, cotacoesAtuais: new Map(), cdi: [], rendaFixa: null, data: '2026-01-02', hoje: '2026-01-09', caixaExtra: 0 });
    const depois = movimentosReaisDepois({ movimentacoes: movs, ativos, rendaFixa: null, de: '2026-01-02', ate: '2026-01-09', precos: p, somenteAtivosDaFoto: true });
    expect(depois.some((o) => o.ticker === 'Y')).toBe(false);
    expect(depois.some((o) => o.data === '2026-01-05')).toBe(false); // nem a compra de Y nem o dinheiro dela
    const { livro, erro } = reproduzir([...clone.operacoes, ...depois], semCdi);
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(130); // venda, desdobramento e compra de X continuam
    expect(livro.quantidade('Y')).toBe(0);
    expect(livro.caixa).toBeCloseTo(1000);
  });

  it('o que já está na fotografia não entra de novo', () => {
    expect(movimentosReaisDepois({ movimentacoes: movs, ativos, rendaFixa: null, de: '2026-01-09', ate: '2026-01-09' })).toEqual([]);
  });
});

describe('estratégias', () => {
  const executar = (tipo: string, parametros: unknown, ops: OperacaoVirtual[], tab: TabelaPrecos, inicio: string, ate: string) =>
    executarEstrategia({
      definicao: definicao(tipo), parametros, memoria: null, operacoes: ops, cdi: semCdi, precos: tab,
      inicio, processadoAte: null, ate, custoOperacaoPct: 0,
    });

  it('decide no fechamento de D e executa no fechamento do pregão seguinte (sem olhar o futuro)', () => {
    const tab = precos({ X: [['2026-01-05', 10], ['2026-01-06', 20]] });
    const r = executar('BUY_AND_HOLD', { alocacao: [{ ticker: 'X', percentual: 100 }] }, [aporte('2026-01-05', 1000)], tab, '2026-01-05', '2026-01-06');
    // decide 100 cotas a 10 no dia 5; no dia 6 o preço é 20 e só cabem 50
    expect(r.novas).toHaveLength(1);
    expect(r.novas[0]).toMatchObject({ data: '2026-01-06', tipo: 'COMPRA', quantidade: 50, preco: 20 });
    expect(r.processadoAte).toBe('2026-01-06');
  });

  it('é incremental: rodar em duas etapas dá o mesmo resultado que rodar de uma vez', () => {
    const tab = precos({ X: [['2026-01-05', 10], ['2026-01-06', 10.5], ['2026-01-07', 10.7], ['2026-01-08', 11], ['2026-01-09', 10.2], ['2026-01-12', 10.3]] });
    const params = { ativos: ['X'], gatilhoInicial: 4, incremento: 2, percentualVenda: 25, reinicio: 0, recompraQueda: 5, montarPosicao: 0 };
    const base = [aporte('2026-01-02', 1000), compra('2026-01-02', 'X', 100, 10)];
    const deUmaVez = executar('VENDA_ESCALONADA', params, base, tab, '2026-01-02', '2026-01-12');

    const parte1 = executar('VENDA_ESCALONADA', params, base, tab, '2026-01-02', '2026-01-07');
    const parte2 = executarEstrategia({
      definicao: definicao('VENDA_ESCALONADA'), parametros: params, memoria: parte1.memoria, operacoes: [...base, ...parte1.novas],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: parte1.processadoAte, ate: '2026-01-12', custoOperacaoPct: 0,
    });
    expect([...parte1.novas, ...parte2.novas]).toEqual(deUmaVez.novas);
  });

  it('venda escalonada sobe um degrau por vez e recompra após a queda', () => {
    const tab = precos({ X: [['2026-01-05', 10.5], ['2026-01-06', 10.5], ['2026-01-07', 10.7], ['2026-01-08', 10.7], ['2026-01-09', 10.1], ['2026-01-12', 10.1]] });
    const params = { ativos: ['X'], gatilhoInicial: 4, incremento: 2, percentualVenda: 25, reinicio: 0, recompraQueda: 5, montarPosicao: 0 };
    const r = executar('VENDA_ESCALONADA', params, [aporte('2026-01-02', 1000), compra('2026-01-02', 'X', 100, 10)], tab, '2026-01-02', '2026-01-12');
    expect(r.novas.map((o) => [o.data, o.tipo, o.quantidade, o.preco])).toEqual([
      ['2026-01-06', 'VENDA', 25, 10.5], // +5% ≥ 4% (decidido dia 5)
      ['2026-01-08', 'VENDA', 18, 10.7], // +7% ≥ 6% (decidido dia 7; 25% de 75)
      ['2026-01-12', 'COMPRA', 45, 10.1], // 10.1 ≤ 10.7 × 0,95 → recompra com 25×10,5 + 18×10,7 = 455,1
    ]);
  });

  it('venda escalonada pode montar a posição inicial num cenário zerado', () => {
    const tab = precos({ X: [['2026-01-05', 10], ['2026-01-06', 10], ['2026-01-07', 10.5], ['2026-01-08', 10.5]] });
    const params = { ativos: ['X'], gatilhoInicial: 4, incremento: 2, percentualVenda: 25, reinicio: 0, recompraQueda: 0, montarPosicao: 80 };
    const r = executar('VENDA_ESCALONADA', params, [aporte('2026-01-02', 1000)], tab, '2026-01-02', '2026-01-08');
    expect(r.novas.map((o) => [o.data, o.tipo, o.quantidade])).toEqual([['2026-01-06', 'COMPRA', 80], ['2026-01-08', 'VENDA', 20]]);
  });

  it('compra em quedas mede a queda a partir do topo', () => {
    const tab = precos({ X: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 10.6], ['2026-01-08', 10.6], ['2026-01-09', 10.6]] });
    const r = executar('COMPRA_EM_QUEDAS', { ativos: ['X'], queda: 3, percentualDoCaixa: 10, caixaMinimo: 0 }, [aporte('2026-01-02', 1000)], tab, '2026-01-02', '2026-01-09');
    expect(r.novas.map((o) => [o.data, o.quantidade])).toEqual([['2026-01-08', 9]]); // 10,6 ≤ 11 × 0,97; 10% de 1000 / 10,6
  });

  it('lista de ativos vazia: compra em quedas e venda escalonada valem para todos os ativos da carteira', () => {
    const tab = precos({
      X: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 10.6], ['2026-01-08', 10.6], ['2026-01-09', 10.6]],
      Y: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 10.6], ['2026-01-08', 10.6], ['2026-01-09', 10.6]],
      Z: [['2026-01-05', 10], ['2026-01-06', 11], ['2026-01-07', 10.6], ['2026-01-08', 10.6], ['2026-01-09', 10.6]],
    });
    const base = [aporte('2026-01-02', 3000), compra('2026-01-02', 'X', 10, 10), compra('2026-01-02', 'Y', 10, 10)];
    const quedas = executar('COMPRA_EM_QUEDAS', { ativos: [], queda: 3, percentualDoCaixa: 10, caixaMinimo: 0 }, base, tab, '2026-01-02', '2026-01-09');
    expect([...new Set(quedas.novas.map((o) => o.ticker))].sort()).toEqual(['X', 'Y']); // Z não está na carteira
    const escalonada = executar('VENDA_ESCALONADA', { ativos: [], gatilhoInicial: 4, incremento: 2, percentualVenda: 50, reinicio: 0, recompraQueda: 0, montarPosicao: 0 }, base, tab, '2026-01-02', '2026-01-09');
    expect([...new Set(escalonada.novas.filter((o) => o.tipo === 'VENDA').map((o) => o.ticker))].sort()).toEqual(['X', 'Y']);
    expect(definicao('COMPRA_EM_QUEDAS').schema.safeParse({ ativos: [], queda: 3, percentualDoCaixa: 10, caixaMinimo: 0 }).success).toBe(true);
  });

  it('rebalanceamento por banda volta para o alvo', () => {
    const tab = precos({
      A: [['2026-01-05', 10], ['2026-01-06', 10], ['2026-01-07', 15], ['2026-01-08', 15]],
      B: [['2026-01-05', 10], ['2026-01-06', 10], ['2026-01-07', 10], ['2026-01-08', 10]],
    });
    const r = executar('REBALANCEAMENTO', { alocacao: [{ ticker: 'A', percentual: 50 }, { ticker: 'B', percentual: 50 }], periodicidade: 'BANDA', banda: 5 },
      [aporte('2026-01-02', 1000)], tab, '2026-01-02', '2026-01-08');
    const ultimas = r.novas.filter((o) => o.data === '2026-01-08');
    // dia 7: A = 750, B = 500 (A com 60%) → alvo 625 cada: vende 9 A e compra 12 B no dia 8
    expect(ultimas.map((o) => [o.tipo, o.ticker, o.quantidade])).toEqual([['VENDA', 'A', 9], ['COMPRA', 'B', 12]]);
  });

  it('várias estratégias no mesmo cenário: dividem o caixa e cada operação diz qual estratégia a fez', () => {
    const tab = precos({
      X: [['2026-01-05', 10], ['2026-01-06', 10.5], ['2026-01-07', 10.5], ['2026-01-08', 10.5]],
      Y: [['2026-01-05', 20], ['2026-01-06', 20], ['2026-01-07', 19], ['2026-01-08', 19]],
    });
    const rodar = (desdeQuedas: string) => executarEstrategias({
      estrategias: [
        { id: 11, definicao: definicao('VENDA_ESCALONADA'), parametros: { ativos: ['X'], gatilhoInicial: 4, incremento: 2, percentualVenda: 50, reinicio: 0, recompraQueda: 0, montarPosicao: 0 }, memoria: null, desde: '2026-01-02' },
        { id: 22, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: { ativos: ['Y'], queda: 3, percentualDoCaixa: 50, caixaMinimo: 0 }, memoria: null, desde: desdeQuedas },
      ],
      operacoes: [aporte('2026-01-02', 1000), compra('2026-01-02', 'X', 50, 10)],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-08', custoOperacaoPct: 0,
    });
    const r = rodar('2026-01-06');
    expect(r.novas.map((o) => [o.data, o.tipo, o.ticker, o.quantidade, o.estrategiaId])).toEqual([
      ['2026-01-07', 'VENDA', 'X', 25, 11], // escalonada: +5% no dia 6 → vende no dia 7
      ['2026-01-08', 'COMPRA', 'Y', 20, 22], // quedas: topo 20 (dia 6), 19 no dia 7 → compra no dia 8 com 50% do caixa (762,50)
    ]);
    expect([...r.memorias.keys()]).toEqual([11, 22]);
    // "desde" é respeitado: começando em 07/01 a estratégia ainda não viu o topo anterior, então não compra
    expect(rodar('2026-01-07').novas.map((o) => o.estrategiaId)).toEqual([11]);
  });

  it('carência das vendas: o dinheiro só volta a comprar depois de D+2 e dos dias no caixa', () => {
    expect(liberacaoDaVenda('2026-01-09', 30)).toBe('2026-02-12'); // sex → liquida ter 13/01 → +30 dias
    const tab = precos({ Y: [['2026-01-05', 20], ['2026-01-06', 20], ['2026-01-07', 19], ['2026-01-08', 19]] });
    const rodar = (carenciaVendaDias: number) => executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: { ativos: ['Y'], queda: 3, percentualDoCaixa: 100, caixaMinimo: 0 }, memoria: null, desde: '2026-01-02' }],
      // caixa de 1000: 600 vieram de uma venda em 05/01 (presos até 06/02 com 30 dias), 400 de aporte
      operacoes: [aporte('2026-01-02', 1000), compra('2026-01-02', 'W', 60, 10), venda_('2026-01-05', 'W', 60, 10)],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-08', custoOperacaoPct: 0, carenciaVendaDias,
    });
    expect(rodar(0).novas.map((o) => [o.tipo, o.quantidade])).toEqual([['COMPRA', 52]]); // 1000 / 19
    expect(rodar(30).novas.map((o) => [o.tipo, o.quantidade])).toEqual([['COMPRA', 21]]); // só os 400 livres / 19
  });

  it('valor mínimo por operação: compras menores que o mínimo não acontecem', () => {
    const tab = precos({ Y: [['2026-01-05', 20], ['2026-01-06', 20], ['2026-01-07', 19], ['2026-01-08', 19]] });
    const rodar = (percentualDoCaixa: number, valorMinimoOperacao: number) => executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: { ativos: ['Y'], queda: 3, percentualDoCaixa, caixaMinimo: 0 }, memoria: null, desde: '2026-01-02' }],
      operacoes: [aporte('2026-01-02', 1000)],
      cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-08', custoOperacaoPct: 0, valorMinimoOperacao,
    });
    expect(rodar(10, 0).novas.map((o) => [o.tipo, o.quantidade])).toEqual([['COMPRA', 5]]); // 100 / 19 = 5 (R$ 95)
    expect(rodar(10, 200).novas).toEqual([]); // R$ 95 < R$ 200: descartada
    expect(rodar(30, 200).novas.map((o) => [o.tipo, o.quantidade])).toEqual([['COMPRA', 15]]); // R$ 285 ≥ R$ 200
  });

  it('valida parâmetros', () => {
    expect(() => executar('REBALANCEAMENTO', { alocacao: [{ ticker: 'A', percentual: 80 }, { ticker: 'B', percentual: 30 }], periodicidade: 'BANDA', banda: 5 }, [], precos({}), '2026-01-02', '2026-01-03')).toThrow();
  });
});

describe('séries de referência do comparador', () => {
  it('ativo: a cota acompanha o preço (feriado repete o último fechamento)', () => {
    const tab = precos({ BOVA11: [['2026-01-05', 100], ['2026-01-06', 110], ['2026-01-08', 99]] });
    const cotas = calcularCotas(seriePreco(tab, 'BOVA11', '2026-01-08'));
    expect(cotas.map((c) => Math.round(c.cota * 100) / 100)).toEqual([100, 110, 110, 99]);
    expect(calcularMetricas(cotas, semCdi)!.drawdownMaximo).toBeCloseTo(-0.1);
  });

  it('CDI a um percentual rende exatamente aquele % do CDI', () => {
    const obs = [{ data: '2026-01-05', valor: 0.05 }, { data: '2026-01-06', valor: 0.05 }, { data: '2026-01-07', valor: 0.05 }];
    const cotas = rebasear(calcularCotas(serieIndiceCdi(obs, 110, '2026-01-07')), null);
    const m = calcularMetricas(cotas, criarIndiceCdi(obs, 100))!;
    expect(m.percentualCdi).toBeCloseTo(1.1, 3);
  });

  it('ativo sem histórico gera série vazia', () => {
    expect(seriePreco(precos({}), 'XPTO11', '2026-01-08')).toEqual([]);
  });
});

describe('conferência da simulação', () => {
  it('explica o maior dia pelo ativo, aponta salto e lacuna de cotações', () => {
    // AAA11 fica sem cotação de 06 a 08/01 (3 dias úteis) e volta 20% acima; BBB3 varia pouco.
    const tab = precos({
      AAA11: [['2026-01-02', 10], ['2026-01-05', 10], ['2026-01-09', 12], ['2026-01-12', 12]],
      BBB3: [['2026-01-02', 20], ['2026-01-05', 20.2], ['2026-01-06', 20.2], ['2026-01-07', 20], ['2026-01-08', 20], ['2026-01-09', 20], ['2026-01-12', 20.4]],
    });
    const ops = [aporte('2026-01-02', 2000), compra('2026-01-02', 'AAA11', 100, 10), compra('2026-01-02', 'BBB3', 50, 20)];
    const a = auditarSimulacao(ops, semCdi, tab, '2026-01-12');
    const top = a.maioresDias[0];
    expect(top.data).toBe('2026-01-09');
    expect(top.variacao).toBeCloseTo(200 / 2000, 6); // AAA11 +200 sobre 2.000 do dia anterior
    expect(top.contribuicoes[0]).toMatchObject({ ticker: 'AAA11', de: 10, para: 12 });
    expect(top.contribuicoes[0].contribuicao).toBeCloseTo(200 / 2000, 6);
    expect(a.saltos).toEqual([{ ticker: 'AAA11', data: '2026-01-09', anterior: '2026-01-05', de: 10, para: 12, variacao: expect.closeTo(0.2, 9) }]);
    expect(a.lacunas).toEqual([{ ticker: 'AAA11', de: '2026-01-06', ate: '2026-01-08', dias: 3 }]);
  });
  it('dois dias sem cotação (feriado emendado) não é lacuna', () => {
    const tab = precos({ AAA11: [['2026-01-02', 10], ['2026-01-05', 10], ['2026-01-08', 10.1], ['2026-01-09', 10.1]] });
    const a = auditarSimulacao([aporte('2026-01-02', 1000), compra('2026-01-02', 'AAA11', 100, 10)], semCdi, tab, '2026-01-12');
    expect(a.lacunas).toEqual([]);
    expect(a.saltos).toEqual([]);
  });
});

describe('realizar o que passar do CDI', () => {
  // X sobe 1% por pregão de 05/01 a 30/01; CDI de 0,05% ao dia
  const dias = diasUteis('2026-01-05', '2026-02-13');
  const precoX = (d: string) => (d <= '2026-01-30' ? 10 * Math.pow(1.01, dias.indexOf(d)) : 10 * Math.pow(1.01, dias.indexOf('2026-01-30')));
  const tab = precos({ X: dias.map((d) => [d, Math.round(precoX(d) * 100) / 100] as [string, number]), Y: dias.map((d) => [d, 50] as [string, number]) });
  const cdiObs = dias.map((d) => ({ data: d, valor: 0.05 }));
  const ops = [aporte('2026-01-05', 20000), compra('2026-01-05', 'X', 1000, 10), compra('2026-01-05', 'Y', 100, 50)];
  const rodar = (parametros: unknown) => executarEstrategias({
    estrategias: [{ id: 1, definicao: definicao('REALIZAR_ACIMA_CDI'), parametros, memoria: null, desde: '2026-01-05' }],
    operacoes: ops, cdi: criarIndiceCdi(cdiObs, 100), precos: tab, inicio: '2026-01-05', processadoAte: null, ate: '2026-02-13', custoOperacaoPct: 0,
  });

  it('vende só o excedente sobre o CDI, no pregão seguinte, e respeita a carência', () => {
    const r = rodar({ ativos: [], janela: 10, margem: 1, carencia: 5, valorMinimo: 0 });
    const vendas = r.novas.filter((o) => o.tipo === 'VENDA');
    expect(vendas.length).toBeGreaterThan(1);
    expect(vendas.every((o) => o.ticker === 'X')).toBe(true); // Y ficou parado (abaixo do CDI): nada
    // 1ª decisão: quando X passa do CDI + 1 p.p. desde a compra
    const v1 = vendas[0];
    const decisao = diasUteis('2026-01-05', v1.data).at(-2)!;
    const p0 = 10;
    const p1 = tab.em('X', decisao)!;
    const cdi = criarIndiceCdi(cdiObs, 100).fator('2026-01-05', decisao) - 1;
    expect(p1 / p0 - 1 - cdi).toBeGreaterThan(0.01);
    expect(v1.quantidade).toBe(Math.floor((1000 * p1 - 1000 * p0 * (1 + cdi)) / p1));
    expect(v1.motivo).toContain('realiza o excedente');
    // carência: vendas separadas por pelo menos 5 pregões entre as decisões
    for (let k = 1; k < vendas.length; k++) expect(diasUteis(vendas[k - 1].data, vendas[k].data).length - 1).toBeGreaterThanOrEqual(5);
    // depois que X para de subir (fev), o CDI alcança e não vende mais
    expect(vendas.every((o) => o.data <= '2026-02-06')).toBe(true);
  });

  it('venda mínima; a regra de venda vale também para o ativo da carteira fora da lista', () => {
    const fora = rodar({ ativos: ['Y'], janela: 10, margem: 1, carencia: 5, valorMinimo: 0 }).novas;
    expect(fora.length).toBeGreaterThan(0);
    expect(fora.every((o) => o.tipo === 'VENDA' && o.ticker === 'X')).toBe(true);
    expect(rodar({ ativos: ['X'], janela: 10, margem: 1, carencia: 5, valorMinimo: 1e9 }).novas).toEqual([]);
  });

  it('abaixo do preço médio não realiza (a não ser que peça)', () => {
    // compra cara: X nunca passa de 20 no período, mesmo subindo mais que o CDI
    const opsCaro = [aporte('2026-01-05', 30000), compra('2026-01-05', 'X', 1000, 25)];
    const r = (somenteComLucro: string) => executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('REALIZAR_ACIMA_CDI'), parametros: { ativos: [], janela: 10, margem: 1, carencia: 5, valorMinimo: 0, somenteComLucro }, memoria: null, desde: '2026-01-05' }],
      operacoes: opsCaro, cdi: criarIndiceCdi(cdiObs, 100), precos: tab, inicio: '2026-01-05', processadoAte: null, ate: '2026-02-13', custoOperacaoPct: 0,
    }).novas;
    expect(r('SIM')).toEqual([]);
    expect(r('NAO').length).toBeGreaterThan(0);
  });

  it('pregoesAntes pula fins de semana', () => {
    expect(pregoesAntes('2026-01-12', 1)).toBe('2026-01-09');
    expect(pregoesAntes('2026-01-12', 5)).toBe('2026-01-05');
  });
});

describe('sair na queda do pico, voltar na subida do fundo', () => {
  // sobe de 10 a 20, cai até 12, volta a 16
  const caminho = [10, 12, 14, 16, 18, 20, 19.5, 18.6, 18, 17, 15, 13, 12, 12.2, 12.5, 12.7, 13.5, 14.5, 16];
  const dias = diasUteis('2026-03-02', '2026-04-30').slice(0, caminho.length);
  const tab = precos({ X: dias.map((d, i) => [d, caminho[i]] as [string, number]) });
  const ops = [aporte(dias[0], 1000), compra(dias[0], 'X', 100, 10)];
  const rodar = (parametros: unknown) => executarEstrategias({
    estrategias: [{ id: 1, definicao: definicao('SEGUIR_TENDENCIA'), parametros, memoria: null, desde: dias[0] }],
    operacoes: ops, cdi: semCdi, precos: tab, inicio: dias[0], processadoAte: null, ate: dias[dias.length - 1], custoOperacaoPct: 0,
  }).novas;

  it('vende quando cai X% do pico e recompra quando sobe Y% do fundo, no pregão seguinte', () => {
    const r = rodar({ ativos: [], quedaDoPico: 8, subidaDoFundo: 5, confirmacao: 1, valorEntrada: 0 });
    expect(r.map((o) => o.tipo)).toEqual(['VENDA', 'COMPRA']);
    // pico 20; 18,6 é -7%; 18 é -10% → decide no 18, vende no fechamento seguinte (17)
    expect(r[0]).toMatchObject({ ticker: 'X', quantidade: 100, preco: 17 });
    // fundo 12; 12,7 é +5,8% → decide no 12,7, compra no seguinte (13,5) com o que a venda rendeu (1.700 em caixa)
    expect(r[1]).toMatchObject({ ticker: 'X', preco: 13.5, quantidade: Math.floor(1700 / 13.5) }); // limitado ao caixa na execução
    expect(r[0].motivo).toContain('do pico');
  });

  it('confirmação por 2 fechamentos atrasa o sinal em um pregão', () => {
    const r = rodar({ ativos: [], quedaDoPico: 8, subidaDoFundo: 5, confirmacao: 2, valorEntrada: 0 });
    expect(r[0]).toMatchObject({ tipo: 'VENDA', preco: 15 });
  });

  it('com ativos definidos, compra só neles; nos outros da carteira só vende', () => {
    const tabXY = precos({ X: dias.map((d, i) => [d, caminho[i]] as [string, number]), Y: dias.map((d, i) => [d, caminho[i]] as [string, number]) });
    const opsXY = [aporte(dias[0], 2000), compra(dias[0], 'X', 100, 10), compra(dias[0], 'Y', 100, 10)];
    // memória de quando a lista estava vazia (acompanhava X e Y)
    const memoria = { estado: { ativos: { X: { modo: 'COMPRADO', pico: 10 }, Y: { modo: 'COMPRADO', pico: 10 } } }, pendentes: [] };
    const r = executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('SEGUIR_TENDENCIA'), parametros: { ativos: ['X'], quedaDoPico: 8, subidaDoFundo: 5, confirmacao: 1, valorEntrada: 0 }, memoria: memoria as never, desde: dias[0] }],
      operacoes: opsXY, cdi: semCdi, precos: tabXY, inicio: dias[0], processadoAte: null, ate: dias[dias.length - 1], custoOperacaoPct: 0,
    }).novas;
    expect(r.some((o) => o.ticker === 'X')).toBe(true);
    expect(r.some((o) => o.ticker === 'Y' && o.tipo === 'VENDA')).toBe(true); // Y está na carteira: a regra de venda vale
    expect(r.some((o) => o.ticker === 'Y' && o.tipo === 'COMPRA')).toBe(false); // mas só compra o que foi escolhido
  });

  it('ativo fora da carteira só entra com valor de entrada, quando sobe do fundo', () => {
    const opsSo = [aporte(dias[0], 5000)];
    const rodarSo = (valorEntrada: number) => executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('SEGUIR_TENDENCIA'), parametros: { ativos: ['X'], quedaDoPico: 8, subidaDoFundo: 5, confirmacao: 1, valorEntrada }, memoria: null, desde: dias[0] }],
      operacoes: opsSo, cdi: semCdi, precos: tab, inicio: dias[0], processadoAte: null, ate: dias[dias.length - 1], custoOperacaoPct: 0,
    }).novas;
    expect(rodarSo(0)).toEqual([]);
    const r = rodarSo(1000);
    expect(r[0]).toMatchObject({ tipo: 'COMPRA', preco: 14, quantidade: Math.floor(1000 / 12) }); // 10 → 12 (+20%) decide; executa a 14
  });
});

describe('força da queda e da alta', () => {
  /** Preços que sobem e descem `osc` por dia (oscilação conhecida) e depois seguem os retornos de `fim`. */
  const serie = (osc: number, fim: number[], normais = 24) => {
    const l = [100];
    for (let i = 0; i < normais; i++) l.push(l[l.length - 1] * (1 + (i % 2 ? -osc : osc)));
    for (const r of fim) l.push(l[l.length - 1] * (1 + r));
    return l;
  };
  const params = { ativos: ['X'], janela: 5, variacao: 3, forca: 2, base: 20, percentualDoCaixa: 50, percentualVenda: 25, intervalo: 5 };
  const rodar = (precosX: number[], extra: object = {}, ops?: OperacaoVirtual[]) => {
    const dias = diasUteis('2026-03-02', '2026-12-31').slice(0, precosX.length);
    return executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('FORCA_MOVIMENTO'), parametros: { ...params, ...extra }, memoria: null, desde: dias[0] }],
      operacoes: ops ?? [aporte(dias[0], 20000), compra(dias[0], 'X', 100, 100)], cdi: semCdi, precos: precos({ X: dias.map((d, i) => [d, precosX[i]] as [string, number]) }),
      inicio: dias[0], processadoAte: null, ate: dias[dias.length - 1], custoOperacaoPct: 0,
    }).novas.map((o) => ({ ...o, pregao: dias.indexOf(o.data) }));
  };
  const queda = [-0.02, -0.02, -0.02, -0.02, -0.02];

  it('força = variação ÷ (desvio dos retornos diários × √pregões), com o desvio de ANTES do movimento', () => {
    const l = serie(0.01, queda);
    const m = medirForca(l, 5, 20)!;
    const desvio = 0.01 * Math.sqrt(20 / 19); // 20 retornos de ±1%, desvio amostral
    expect(m.variacao).toBeCloseTo(0.98 ** 5 - 1, 10);
    expect(m.velocidade).toBeCloseTo(m.variacao / 5, 12);
    expect(m.forca).toBeCloseTo(m.variacao / (desvio * Math.sqrt(5)), 8);
    expect(m.forca).toBeLessThan(-4);
    // A mesma queda num ativo 4x mais agitado é 4x mais fraca
    expect(medirForca(serie(0.04, queda), 5, 20)!.forca).toBeCloseTo(m.forca / 4, 6);
  });

  it('não mede sem histórico suficiente nem com preço parado', () => {
    expect(medirForca(serie(0.01, queda, 6), 5, 20)).toBeNull();
    expect(medirForca(serie(0, queda), 5, 20)).toBeNull();
  });

  it('queda grande e forte: compra no pregão seguinte e mostra a medida no motivo', () => {
    const r = rodar(serie(0.01, [...queda, 0, 0]));
    expect(r[0]).toMatchObject({ tipo: 'COMPRA', ticker: 'X' });
    expect(r[0].motivo).toMatch(/^X: queda de \d+(,\d)?% em 5 pregões \(\d+(,\d)?% por pregão\), força -\d(,\d)?$/);
    expect(r).toHaveLength(1); // o intervalo impede agir de novo no mesmo movimento
  });

  it('a mesma queda num ativo agitado não é forte: não faz nada', () => {
    expect(rodar(serie(0.04, [...queda, 0, 0]))).toEqual([]);
  });

  it('movimento forte mas pequeno fica abaixo da variação mínima: não faz nada', () => {
    const l = serie(0.001, [-0.004, -0.004, 0, 0, 0, 0]);
    expect(Math.abs(medirForca(l.slice(0, -1), 5, 20)!.forca)).toBeGreaterThan(2);
    expect(rodar(l)).toEqual([]);
  });

  it('alta grande e forte: vende a fração da posição; 0% desliga o lado', () => {
    const l = serie(0.01, [0.02, 0.02, 0.02, 0.02, 0.02, 0]);
    const r = rodar(l);
    expect(r[0]).toMatchObject({ tipo: 'VENDA', quantidade: 25 });
    expect(r[0].motivo).toContain('força +');
    expect(rodar(l, { percentualVenda: 0 })).toEqual([]);
    expect(definicao('FORCA_MOVIMENTO').schema.safeParse({ ...params, percentualVenda: 0, percentualDoCaixa: 0 }).success).toBe(false);
  });

  it('não olha o futuro: o que vem depois não muda o que já foi feito', () => {
    const a = serie(0.01, [...queda, 0]);
    expect(rodar([...a, 150, 160, 40]).filter((o) => o.pregao < a.length)).toEqual(rodar(a));
  });
});

describe('prova dos números', () => {
  it('capital + resultado de cada ativo + rendimento do caixa = patrimônio final da série diária', () => {
    const dias = diasUteis('2026-01-05', '2026-02-27');
    const tab = precos({
      A: dias.map((d, i) => [d, 10 + Math.sin(i / 3) * 2] as [string, number]),
      B: dias.map((d, i) => [d, 50 + i * 0.4] as [string, number]),
    });
    const cdi = criarIndiceCdi(dias.map((d) => ({ data: d, valor: 0.05 })), 100);
    const ops = [
      aporte('2026-01-05', 10000), compra('2026-01-05', 'A', 300, 10, 3), compra('2026-01-05', 'B', 80, 50, 4),
      venda_('2026-01-20', 'A', 100, tab.em('A', '2026-01-20')!), compra('2026-02-02', 'B', 10, tab.em('B', '2026-02-02')!, 1),
      venda_('2026-02-10', 'B', 30, tab.em('B', '2026-02-10')!),
    ];
    const serie = serieVirtual(ops, cdi, tab, '2026-02-27');
    const d = decomporResultado(ops, cdi, tab, '2026-02-27');
    expect(d.patrimonioRecalculado).toBeCloseTo(serie[serie.length - 1].valor, 6);
    expect(d.capital).toBe(10000);
    const a = d.porAtivo.find((x) => x.ticker === 'A')!;
    expect(a.quantidadeFinal).toBe(200);
    expect(a.resultado).toBeCloseTo(200 * tab.em('A', '2026-02-27')! + 100 * tab.em('A', '2026-01-20')! - 3000 - 3, 6);
    expect(d.rendimentoCaixa).toBeGreaterThan(0);
    // a evolução por ativo termina no mesmo resultado da decomposição
    const ev = evolucaoAtivos(ops, cdi, tab, '2026-02-27', 10);
    expect(ev.datas.at(-1)).toBe('2026-02-27');
    expect(ev.datas.length).toBeLessThanOrEqual(11 + 5); // amostra + dia-base de cada período
    expect(ev.datas).toContain('2026-01-30'); // "no mês" parte do último fechamento de janeiro, mesmo amostrando
    for (const x of d.porAtivo) expect(ev.ativos.find((a) => a.ticker === x.ticker)!.resultado.at(-1)).toBeCloseTo(x.resultado, 1);
    const soma = ev.ativos.reduce((s2, a) => s2 + a.valor.at(-1)!, 0) + ev.caixa.at(-1)!;
    expect(soma).toBeCloseTo(serie[serie.length - 1].valor, 1);
  });
});


describe('aportes (mensal e estratégico)', () => {
  const dias = diasUteis('2026-01-02', '2026-04-30');
  // A sobe devagar; B cai 20% em março e volta
  const precoB = (d: string) => (d >= '2026-03-02' && d <= '2026-03-20' ? 40 : 50);
  const tab = precos({ A: dias.map((d) => [d, 10] as [string, number]), B: dias.map((d) => [d, precoB(d)] as [string, number]) });
  const ops = [aporte('2026-01-02', 1000)];
  const rodar = (tipo: string, parametros: unknown, opsIniciais = ops) => executarEstrategias({
    estrategias: [{ id: 1, definicao: definicao(tipo), parametros, memoria: null, desde: '2026-01-02' }],
    operacoes: opsIniciais, cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-04-30', custoOperacaoPct: 0,
  }).novas;
  const base = { valorMensal: 1000, diaDoMes: 5, extraValor: 0, extraQuando: 'MES', extraMes: 12, extraData: '', extraQueda: 15, destino: 'CAIXA', alocacao: [] };

  it('aporte mensal no primeiro pregão a partir do dia, entrando no pregão seguinte à decisão', () => {
    const r = rodar('APORTES', base);
    const aps = r.filter((o) => o.tipo === 'APORTE');
    expect(aps.map((o) => o.data)).toEqual(['2026-01-06', '2026-02-06', '2026-03-06', '2026-04-07']); // decide 05/01, 05/02, 05/03, 06/04 (05/04 é domingo)
    expect(aps.every((o) => o.valor === 1000 && o.origem === 'ESTRATEGIA')).toBe(true);
    expect(r.some((o) => o.tipo === 'COMPRA')).toBe(false); // destino caixa
  });

  it('investe o aporte no ativo mais abaixo do alvo, no mesmo pregão em que o dinheiro entra', () => {
    const r = rodar('APORTES', { ...base, destino: 'MAIS_ABAIXO', alocacao: [{ ticker: 'A', percentual: 50 }, { ticker: 'B', percentual: 50 }] }, [aporte('2026-01-02', 1000), compra('2026-01-02', 'A', 100, 10)]);
    const jan = r.filter((o) => o.data === '2026-01-06');
    expect(jan.map((o) => o.tipo)).toEqual(['APORTE', 'COMPRA']);
    // carteira: A = 1.000, caixa 0; com +1.000 o alvo é 1.000 em cada → tudo vai para B
    expect(jan[1]).toMatchObject({ ticker: 'B', quantidade: 20 });
  });

  it('aporte estratégico: num mês do ano e na queda de um ativo (re-arma no topo novo)', () => {
    const noMes = rodar('APORTES', { ...base, valorMensal: 0, extraValor: 5000, extraQuando: 'MES', extraMes: 3 });
    expect(noMes.filter((o) => o.tipo === 'APORTE').map((o) => [o.data, o.valor])).toEqual([['2026-03-06', 5000]]);
    const naQueda = rodar('APORTES', { ...base, valorMensal: 0, extraValor: 5000, extraQuando: 'QUEDA', extraQueda: 15, destino: 'ALOCACAO', alocacao: [{ ticker: 'B', percentual: 100 }] });
    expect(naQueda.map((o) => [o.data, o.tipo, o.ticker])).toEqual([['2026-03-03', 'APORTE', null], ['2026-03-03', 'COMPRA', 'B']]);
    expect(naQueda[1].quantidade).toBe(125); // 5.000 / 40
  });

  it('compra em quedas com dinheiro novo a cada compra', () => {
    const r = rodar('COMPRA_EM_QUEDAS', { ativos: ['B'], queda: 10, percentualDoCaixa: 10, caixaMinimo: 0, aportePorCompra: 2000 }, []);
    expect(r.map((o) => o.tipo)).toEqual(['APORTE', 'COMPRA']);
    expect(r[0].valor).toBe(2000);
    expect(r[1]).toMatchObject({ ticker: 'B', quantidade: 50 });
  });
});

describe('otimizador: combinações', () => {
  it('cruza os valores sugeridos dos parâmetros numéricos e amostra quando passa do máximo', () => {
    const d = definicao('SEGUIR_TENDENCIA');
    const todas = gerarCombinacoes(d, { ...(d.padrao as object), ativos: ['X'] });
    expect(todas.length).toBe(7 * 6 * 4); // queda do pico × subida do fundo × confirmação (valor de entrada não entra)
    expect(new Set(todas.map((k) => JSON.stringify(k.parametros))).size).toBe(todas.length);
    const amostra = gerarCombinacoes(d, { ...(d.padrao as object), ativos: ['X'] }, 50);
    expect(amostra.length).toBe(50);
    expect(gerarCombinacoes(d, { ...(d.padrao as object), ativos: ['X'] }, 50)).toEqual(amostra); // determinística
  });
});

describe('proteção da venda escalonada', () => {
  for (const tipo of ['VENDA_ESCALONADA', 'VENDA_ESCALONADA_PURA']) {
    it(`${tipo}: não força uma cota nem consome o degrau bloqueado`, () => {
      const d = definicao(tipo);
      const parametros = { ...d.padrao as object, ativos: ['NASD11'], gatilhoInicial: 4, percentualVenda: 25 };
      const tab = precos({ NASD11: [['2026-01-02', 21.94], ['2026-01-05', 21.94]] });
      const rodar = (q: number, minimo: number) => executarEstrategias({
        estrategias: [{ id: 1, definicao: d, parametros, memoria: null, desde: '2026-01-02' }],
        operacoes: [aporte('2026-01-02', 10000), compra('2026-01-02', 'NASD11', q, 17.48)],
        cdi: semCdi, precos: tab, inicio: '2026-01-02', processadoAte: null, ate: '2026-01-02',
        custoOperacaoPct: 0, valorMinimoOperacao: minimo,
      });
      for (const [q, minimo] of [[3, 0], [7, 100]]) {
        const resultado = rodar(q, minimo).memorias.get(1)!;
        expect(resultado.pendentes).toEqual([]);
        expect((resultado.estado.NASD11 as { nivel?: number }).nivel ?? 0).toBe(0);
      }
      expect(rodar(337, 100).memorias.get(1)!.pendentes[0]).toMatchObject({ tipo: 'VENDA', quantidade: 84 });
    });
  }
});
