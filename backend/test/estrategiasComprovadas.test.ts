import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { criarIndiceCdi, detectarEventos, diasUteis, juntarCotacaoAtual, OperacaoVirtual, TabelaPrecos } from '../src/domain/laboratorio';
import { comEventosDaSerie, definicao, ESTRATEGIAS, EVIDENCIAS, executarEstrategia, finsDeMes, volatilidadeCarteira } from '../src/domain/estrategias';

const semCdi = criarIndiceCdi([], 100);
const dias = diasUteis('2024-01-01', '2026-12-31');
const tabela = (m: Record<string, (i: number) => number>) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, f]) => [t, dias.map((data, i) => ({ data, preco: f(i) }))])));
const aporte = (data: string, valor: number): OperacaoVirtual => ({ data, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor, taxas: 0, origem: 'MANUAL' });
const rodar = (tipo: string, parametros: unknown, precos: TabelaPrecos, ops: OperacaoVirtual[], inicio: string, ate: string) =>
  executarEstrategia({ definicao: definicao(tipo), parametros, memoria: null, operacoes: ops, cdi: semCdi, precos, inicio, processadoAte: null, ate, custoOperacaoPct: 0 }).novas;

const i0 = 400; // ~1,5 ano de histórico antes do início
const inicio = dias[i0];

describe('dados de cotação', () => {
  it('cotação antiga não vira o preço de hoje', () => {
    const hist = new Map([['JBSS3', [{ data: '2026-12-15', preco: 74 }]]]);
    const r = juntarCotacaoAtual(hist, new Map([['JBSS3', { preco: 39.1, data: '2026-11-16' }]]), '2026-12-19', false, true);
    expect(r.get('JBSS3')).toEqual([{ data: '2026-12-15', preco: 74 }]);
  });
  it('cotação de hoje entra como o ponto de hoje', () => {
    const hist = new Map([['BOVA11', [{ data: '2026-12-18', preco: 150 }]]]);
    const r = juntarCotacaoAtual(hist, new Map([['BOVA11', { preco: 151, data: '2026-12-19' }]]), '2026-12-19', false, true);
    expect(r.get('BOVA11')!.at(-1)).toEqual({ data: '2026-12-19', preco: 151 });
  });
  it('cotação manual mais nova que o histórico entra no dia em que foi gravada', () => {
    const hist = new Map([['XPTO3', [{ data: '2026-11-10', preco: 10 }]]]);
    const r = juntarCotacaoAtual(hist, new Map([['XPTO3', { preco: 11, data: '2026-11-16' }]]), '2026-12-19', false, false);
    expect(r.get('XPTO3')!.at(-1)).toEqual({ data: '2026-11-16', preco: 11 });
  });

  it('acha desdobramento e grupamento, mas não uma queda comum', () => {
    const d = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(detectarEventos(d, [100, 101, 50.4, 50, 500, 480])).toEqual([{ data: 'c', fator: 2 }, { data: 'e', fator: 0.1 }]);
    expect(detectarEventos(d, [100, 70, 50, 40, 30, 23])).toEqual([]);
  });

  it('desdobramento não vira venda nem derruba a carteira', () => {
    const iSplit = i0 + 100;
    const precos = tabela({ AAA: (i) => (100 + i * 0.1) / (i >= iSplit ? 2 : 1) });
    expect(precos.eventos('AAA')).toEqual([{ data: dias[iSplit], fator: 2 }]);
    // médias e momento olham a série na base de hoje
    const f = precos.ultimosAjustados('AAA', dias[iSplit + 1], 5);
    expect(Math.max(...f) / Math.min(...f)).toBeLessThan(1.01);
    const ops = [aporte(inicio, 100_000)];
    const novas = rodar('TENDENCIA_MESES', { alocacao: [{ ticker: 'AAA', percentual: 100 }], meses: 10, seguro: [], tolerancia: 2 }, precos, ops, inicio, dias[iSplit + 60]);
    const ajuste = novas.filter((o) => o.data === dias[iSplit]);
    expect(ajuste.map((o) => o.tipo)).toEqual(['VENDA', 'COMPRA']);
    expect(ajuste[1].quantidade).toBeCloseTo(ajuste[0].quantidade * 2, 6);
    expect(ajuste[1].valor).toBe(ajuste[0].valor);
    // nenhuma venda de estratégia por causa do "tombo"
    expect(novas.filter((o) => o.tipo === 'VENDA' && !o.motivo!.includes('desdobramento'))).toEqual([]);
  });

  it('a linha "sem estratégias" também recebe o desdobramento', () => {
    const iSplit = i0 + 20;
    const precos = tabela({ AAA: (i) => 100 / (i >= iSplit ? 2 : 1) });
    const ops: OperacaoVirtual[] = [aporte(inicio, 10_000), { data: inicio, tipo: 'COMPRA', ticker: 'AAA', quantidade: 100, preco: 100, valor: 10_000, taxas: 0, origem: 'MANUAL' }];
    const r = comEventosDaSerie({ operacoes: ops, cdi: semCdi, precos, inicio, ate: dias[iSplit + 5] });
    expect(r.filter((o) => o.tipo === 'COMPRA').at(-1)!.quantidade).toBe(200);
  });
});

describe('estratégias com evidência publicada', () => {
  it('todo tipo tem a evidência descrita (menos os de dinheiro: aportes e caixa)', () => {
    for (const e of ESTRATEGIAS) if (!['APORTES', 'ESTACIONAR_CAIXA'].includes(e.tipo)) expect(EVIDENCIAS[e.tipo], e.tipo).toBeTruthy();
  });

  it('fins de mês', () => {
    expect(finsDeMes('2026-03-02', 3)).toEqual(['2025-12-31', '2026-01-31', '2026-02-28']);
  });

  it('tendência de 10 meses investe o caixa no que está acima da média e tira o que está abaixo', () => {
    const precos = tabela({ SOBE: (i) => 50 + i * 0.1, CAI: (i) => 200 - i * 0.1 });
    const novas = rodar('TENDENCIA_MESES', { alocacao: [{ ticker: 'SOBE', percentual: 50 }, { ticker: 'CAI', percentual: 50 }], meses: 10, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 60]);
    expect(novas.filter((o) => o.tipo === 'COMPRA').map((o) => o.ticker)).toEqual(['SOBE']);
    const compra = novas.find((o) => o.tipo === 'COMPRA')!;
    expect(compra.valor).toBeGreaterThan(48_000);
    expect(compra.valor).toBeLessThanOrEqual(50_100);
  });

  it('tendência vende quando o ativo fecha o mês abaixo da média e põe no ativo seguro', () => {
    // sobe até o pregão 450, depois cai forte
    const precos = tabela({ AAA: (i) => (i <= 450 ? 100 + i * 0.2 : 190 - (i - 450) * 0.8), LFTS11: (i) => 100 + i * 0.04 });
    const novas = rodar('TENDENCIA_MESES', { alocacao: [{ ticker: 'AAA', percentual: 100 }], meses: 10, seguro: ['LFTS11'], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 200]);
    expect(novas[0]).toMatchObject({ tipo: 'COMPRA', ticker: 'AAA' });
    const venda = novas.find((o) => o.tipo === 'VENDA' && o.ticker === 'AAA')!;
    expect(venda.data > dias[450]).toBe(true);
    expect(novas.some((o) => o.tipo === 'COMPRA' && o.ticker === 'LFTS11' && o.data >= venda.data)).toBe(true);
  });

  it('momento duplo fica no melhor só se ele bater o CDI', () => {
    const precos = tabela({ BR: (i) => 100 + i * 0.05, EUA: (i) => 100 + i * 0.15 });
    const novas = rodar('MOMENTO_DUPLO', { ativos: ['BR', 'EUA'], meses: 12, quantos: 1, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 30]);
    expect(novas.map((o) => `${o.tipo} ${o.ticker}`)).toEqual(['COMPRA EUA']);
    // CDI de 30% ao ano: nada rende mais, fica no caixa
    const cdiAlto = criarIndiceCdi(dias.map((data) => ({ data, valor: 0.13 })), 100);
    const r = executarEstrategia({
      definicao: definicao('MOMENTO_DUPLO'), parametros: { ativos: ['BR', 'EUA'], meses: 12, quantos: 1, seguro: [], tolerancia: 2 }, memoria: null,
      operacoes: [aporte(inicio, 100_000)], cdi: cdiAlto, precos, inicio, processadoAte: null, ate: dias[i0 + 30], custoOperacaoPct: 0,
    });
    expect(r.novas).toEqual([]);
    expect(cdiAlto.fator(dias[0], dias[252]) - 1).toBeGreaterThan(0.25);
  });

  it('volatilidade-alvo da carteira reduz a exposição quando a oscilação passa do alvo', () => {
    expect(volatilidadeCarteira([[100, 101, 100, 101]], [1], 63)).toBeNull();
    const precos = tabela({ AGITADO: (i) => 100 * (i % 2 ? 1.03 : 0.98) });
    const novas = rodar('VOL_ALVO_CARTEIRA', { alocacao: [{ ticker: 'AGITADO', percentual: 100 }], alvo: 12, janela: 63, maximo: 100, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 25]);
    expect(novas[0].tipo).toBe('COMPRA');
    expect(novas[0].valor).toBeLessThan(30_000); // oscilação ~ 70% ao ano → ~17% de exposição
    expect(novas[0].valor).toBeGreaterThan(10_000);
  });

  it('rotação investe o caixa de partida', () => {
    const precos = tabela({ SOBE: (i) => 50 + i * 0.3, CAI: (i) => 200 - i * 0.2 });
    const novas = rodar('ROTACAO_MOMENTO', { ativos: ['SOBE', 'CAI'], janela: 63, pular: 0, quantos: 1, filtroCdi: 'SIM', tolerancia: 5 }, precos, [aporte(inicio, 10_000)], inicio, dias[i0 + 30]);
    expect(novas.map((o) => `${o.tipo} ${o.ticker}`)).toEqual(['COMPRA SOBE']);
  });

  it('paridade de risco dá mais peso a quem oscila menos', () => {
    const precos = tabela({ CALMO: (i) => 100 * (1 + 0.004 * Math.sin(i)) + i * 0.02, AGITADO: (i) => 100 * (1 + 0.04 * Math.sin(i)) + i * 0.02 });
    const novas = rodar('PARIDADE_RISCO', { ativos: ['CALMO', 'AGITADO'], janela: 63, filtroMeses: 0, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 25]);
    const valor = (t: string) => novas.filter((o) => o.tipo === 'COMPRA' && o.ticker === t).reduce((s, o) => s + o.valor, 0);
    expect(valor('CALMO')).toBeGreaterThan(valor('AGITADO') * 5);
    expect(valor('CALMO') + valor('AGITADO')).toBeGreaterThan(95_000);
  });

  it('paridade de risco com filtro deixa de fora quem está abaixo da média', () => {
    const precos = tabela({ SOBE: (i) => 50 + i * 0.1, CAI: (i) => 200 - i * 0.2 });
    const novas = rodar('PARIDADE_RISCO', { ativos: ['SOBE', 'CAI'], janela: 63, filtroMeses: 10, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 25]);
    expect(novas.map((o) => `${o.tipo} ${o.ticker}`)).toEqual(['COMPRA SOBE']);
  });

  it('momento acelerado só compra o que bate o momento do CDI', () => {
    const precos = tabela({ SOBE: (i) => 50 + i * 0.1, CAI: (i) => 200 - i * 0.2 });
    const novas = rodar('MOMENTO_ACELERADO', { ativos: ['SOBE', 'CAI'], quantos: 2, seguro: [], tolerancia: 2 }, precos, [aporte(inicio, 100_000)], inicio, dias[i0 + 25]);
    expect(novas.map((o) => `${o.tipo} ${o.ticker}`)).toEqual(['COMPRA SOBE']);
    expect(novas[0].valor).toBeLessThan(55_000); // metade: a outra vaga fica no caixa
  });

  it('as estratégias cadastradas pelas migrações têm parâmetros válidos', () => {
    const dir = join(__dirname, '../src/db/migrations');
    for (const arq of readdirSync(dir).filter((a) => /estrategias_(comprovadas|backtest)/.test(a))) {
      const sql = readFileSync(join(dir, arq), 'utf8');
      const tipos = [...sql.matchAll(/SELECT '([^']+)', '([A-Z_]+)'/g)].map((m) => m[2]);
      const params = [...sql.matchAll(/SELECT e\.id, 1, '(\{.*\})'/g)].map((m) => JSON.parse(m[1]));
      expect(tipos.length).toBeGreaterThan(3);
      expect(tipos.length).toBe(params.length);
      tipos.forEach((t, i) => expect(definicao(t).schema.safeParse(params[i]).success, `${arq} ${t}`).toBe(true));
    }
  });
});
