import { describe, expect, it, vi, afterEach } from 'vitest';
import { assinaturaCandidato, canonico, CANDIDATO, impressao, Plano, PLANO_PEDIDO, validarCandidato } from '../src/domain/agente/contratos';
import { coberturaDe, correlacao, estatisticasDosAtivos, pregoesDaJanela } from '../src/domain/agente/estatistica';
import { custoUsd, LIMITES, LIMITES_PADRAO, OPERACAO, reservaUsd } from '../src/domain/agente/politicas';
import { DadosPesquisa, SimuladorPesquisa } from '../src/domain/agente/simulacao';
import { auditar, avaliarSelecao, avaliarTeste, descumpridos, dividirJanelas, resumir, ResumoJanela, sensibilidade, walkForward } from '../src/domain/agente/validacao';
import { definicao, executarEstrategias } from '../src/domain/estrategias';
import { criarIndiceCdi, TabelaPrecos } from '../src/domain/laboratorio';
import { quantidadeVendavel } from '../src/domain/ordens';
import { env } from '../src/config/env';
import { cifrar, decifrar } from '../src/services/agente/segredos';
import { ErroProvedor, Mensagem, sanear } from '../src/services/agente/provedores/contrato';
import { gemini } from '../src/services/agente/provedores/gemini';
import { openai } from '../src/services/agente/provedores/openai';
import { claude } from '../src/services/agente/provedores/claude';
import { formas } from './kit';

const PREGOES = pregoesDaJanela('2024-01-02', '2026-06-30');
const serie = (f: (i: number) => number, dias = PREGOES): [string, number][] => dias.map((d, i) => [d, Math.round(f(i) * 100) / 100]);
const dados = (extra: Partial<DadosPesquisa> = {}): DadosPesquisa => ({
  capturadoEm: '2026-07-01',
  precos: { AAAA11: serie((i) => 100 * (1 + 0.15 * Math.sin(i / 20)) + i * 0.05), BBBB11: serie(formas.alta(50, 0.02)) },
  cdi: PREGOES.map((d) => [d, 0.045]), eventos: {}, tipos: { AAAA11: 'ETF', BBBB11: 'ETF' }, composicao: { tipo: 'CAPITAL', capital: 100_000 }, ...extra,
});
const pedido = PLANO_PEDIDO.parse({ universo: ['aaaa11', 'BBBB11'], partida: { tipo: 'CAPITAL', capital: 100_000 }, inicio: '2025-01-02' });
const plano: Plano = { ...pedido, fim: '2026-06-30', janelas: dividirJanelas('2025-01-02', '2026-06-30'), limites: { custoUsd: 1, chamadas: 10, simulacoes: 500, experimentos: 10, minutos: 10 } };
const quedas = { tipo: 'COMPRA_EM_QUEDAS', parametros: { ...(definicao('COMPRA_EM_QUEDAS').padrao as object), ativos: ['AAAA11'] }, fatia: null };
const candidato = { nome: 'Compra nas quedas', hipotese: 'Quedas curtas do ativo se recuperam.', estrategias: [quedas] };

describe('plano e candidato', () => {
  it('normaliza o universo e recusa campos desconhecidos, período curto e datas inválidas', () => {
    expect(pedido.universo).toEqual(['AAAA11', 'BBBB11']);
    expect(PLANO_PEDIDO.safeParse({ ...pedido, promovido: true }).success).toBe(false);
    expect(PLANO_PEDIDO.safeParse({ ...pedido, inicio: '2025-02-30' }).success).toBe(false);
    expect(() => dividirJanelas('2026-01-02', '2026-03-01')).toThrow(/ao menos 150/);
  });

  it('divide em janelas seguidas, sem sobreposição', () => {
    const { TREINO, VALIDACAO, TESTE } = plano.janelas;
    expect(TREINO.fim < VALIDACAO.inicio && VALIDACAO.fim < TESTE.inicio).toBe(true);
    expect(TREINO.pregoes + VALIDACAO.pregoes + TESTE.pregoes).toBe(pregoesDaJanela(plano.inicio, plano.fim).length);
  });

  it('recusa ativo fora do universo, tipo fora do plano, aportes e parâmetro inventado', () => {
    const com = (e: object) => () => validarCandidato({ ...candidato, estrategias: [{ ...quedas, ...e }] }, plano);
    expect(validarCandidato(candidato, plano).estrategias).toHaveLength(1);
    expect(com({ parametros: { ...quedas.parametros, ativos: ['PETR4'] } })).toThrow(/fora do universo/);
    expect(com({ tipo: 'APORTES', parametros: {} })).toThrow(/fora do plano/);
    expect(com({ tipo: 'COMPRAR_TUDO' })).toThrow(/fora do plano/);
    expect(com({ parametros: { ...quedas.parametros, alavancagem: 3 } })).toThrow(/desconhecidos/);
    expect(CANDIDATO.safeParse({ ...candidato, estrategias: [] }).success).toBe(false);
  });

  it('a assinatura ignora nome, hipótese e ordem das chaves, e muda com regras, custos e dados', () => {
    const a = assinaturaCandidato(candidato as never, plano, 'x');
    expect(assinaturaCandidato({ ...candidato, nome: 'Outro', hipotese: 'Outra hipótese aqui' } as never, plano, 'x')).toBe(a);
    expect(assinaturaCandidato(candidato as never, plano, 'y')).not.toBe(a);
    expect(assinaturaCandidato(candidato as never, { ...plano, politicas: { ...plano.politicas, cotaResidual: 1 } }, 'x')).not.toBe(a);
    expect(canonico({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
    expect(impressao({ a: 1, b: 2 })).toBe(impressao({ b: 2, a: 1 }));
  });
});

describe('estatística', () => {
  it('correlação de retornos alinhados: igual a 1 com a própria série, −1 com o espelho e null com amostra pequena', () => {
    const a = Array.from({ length: 50 }, (_, i) => Math.sin(i));
    expect(correlacao(a, a)).toBeCloseTo(1);
    expect(correlacao(a, a.map((x) => -x))).toBeCloseTo(-1);
    expect(correlacao(a.slice(0, 5), a.slice(0, 5))).toBeNull();
    expect(correlacao(a, a.map(() => 1))).toBeNull();
  });

  it('desdobramento não vira queda, lacuna aparece na cobertura e ativo sem cotação fica null', () => {
    const dias = PREGOES.slice(0, 100);
    const t = new TabelaPrecos(new Map([
      ['SPLT11', dias.map((data, i) => ({ data, preco: i < 50 ? 100 : 10 }))],
      ['FALT11', dias.filter((_, i) => i < 40 || i >= 60).map((data) => ({ data, preco: 10 }))],
    ]));
    const e = estatisticasDosAtivos(t, ['SPLT11', 'FALT11', 'NADA11'], dias[0], dias.at(-1)!);
    expect(e.ativos[0].retorno).toBeCloseTo(0);
    expect(e.ativos[2]).toMatchObject({ retorno: null, volatilidadeAnual: null, drawdownMaximo: null });
    expect(coberturaDe(t, 'FALT11', dias[0], dias.at(-1)!)).toMatchObject({ comCotacao: 80, maiorLacuna: 20 });
  });
});

describe('simulação da pesquisa', () => {
  const sim = new SimuladorPesquisa(dados(), plano.politicas);

  it('é o mesmo motor dos cenários: operações idênticas às de executarEstrategias', () => {
    const j = plano.janelas.TREINO;
    const r = sim.simular(candidato as never, j);
    const cdi = criarIndiceCdi(PREGOES.map((data) => ({ data, valor: 0.045 })), 100);
    const direto = executarEstrategias({
      estrategias: [{ id: 1, definicao: definicao('COMPRA_EM_QUEDAS'), parametros: quedas.parametros, ativosCompra: ['AAAA11'], memoria: null, desde: j.inicio }],
      operacoes: sim.partida(j).ops, cdi, cdiReferencia: cdi, precos: new TabelaPrecos(new Map(Object.entries(dados().precos).map(([t, l]) => [t, l.map(([data, preco]) => ({ data, preco }))]))),
      inicio: j.inicio, processadoAte: null, ate: j.fim, custoOperacaoPct: 0.1, carenciaVendaDias: 0, valorMinimoOperacao: 100,
    });
    const chave = (o: { data: string; tipo: string; ticker: string | null; quantidade: number; valor: number }) => [o.data, o.tipo, o.ticker, o.quantidade, o.valor];
    expect(r.compras).toBeGreaterThan(0);
    expect(r.operacoes.filter((o) => o.origem === 'ESTRATEGIA').map(chave)).toEqual(direto.novas.map(chave));
  });

  it('duas execuções iguais e o futuro não muda nada: preços trocados depois do fim da janela dão o mesmo resultado', () => {
    const j = plano.janelas.TREINO;
    const outro = dados();
    outro.precos.AAAA11 = outro.precos.AAAA11.map(([d, p]) => [d, d > j.fim ? p * 5 : p]);
    outro.cdi = outro.cdi.map(([d, v]) => [d, d > j.fim ? 9 : v]);
    const a = resumir(sim.simular(candidato as never, j), j);
    expect(resumir(sim.simular(candidato as never, j), j)).toEqual(a);
    expect(resumir(new SimuladorPesquisa(outro, plano.politicas).simular(candidato as never, j), j)).toEqual(a);
    expect(sim.precosAte(j.fim).pontos('AAAA11', '1000-01-01', '9999-12-31').at(-1)!.data <= j.fim).toBe(true);
  });

  it('composição de hoje volta ao início dividida pelos desdobramentos posteriores', () => {
    const s = new SimuladorPesquisa(dados({ composicao: { tipo: 'POSICOES', origem: 'REAL', caixa: 1000, posicoes: [{ ticker: 'BBBB11', quantidade: 100 }] }, eventos: { BBBB11: [{ data: '2026-06-01', fator: 10 }] } }), plano.politicas);
    const compra = s.partida(plano.janelas.TREINO).ops.find((o) => o.ticker === 'BBBB11')!;
    expect(compra.quantidade).toBe(10);
  });

  it('cota residual nunca é vendida; sem ela, a saída continua total', () => {
    const vender = { nome: 'Saída', hipotese: 'Vende tudo quando cai da média.', estrategias: [{ tipo: 'MEDIA_MOVEL', parametros: { ...(definicao('MEDIA_MOVEL').padrao as object), ativos: ['AAAA11'] }, fatia: null }] };
    const comp = { composicao: { tipo: 'ALOCACAO' as const, capital: 100_000, alocacao: [{ ticker: 'AAAA11', percentual: 90 }] } };
    const minimo = (residual: number) => {
      const r = new SimuladorPesquisa(dados(comp), { ...plano.politicas, cotaResidual: residual }).simular(vender as never, { inicio: plano.inicio, fim: plano.fim });
      let q = 0, menor = Infinity;
      for (const o of r.operacoes) if (o.ticker === 'AAAA11') menor = Math.min(menor, (q += o.tipo === 'COMPRA' ? o.quantidade : -o.quantidade));
      expect(r.vendas).toBeGreaterThan(0);
      return menor;
    };
    expect(minimo(0)).toBe(0);
    expect(minimo(3)).toBe(3);
    expect(quantidadeVendavel(10, 10)).toBe(10);
    expect(quantidadeVendavel(10, 10, 1)).toBe(9);
  });

  it('a conta independente confere e aponta quando algo é adulterado', () => {
    const j = plano.janelas.VALIDACAO;
    const r = sim.simular(candidato as never, j);
    expect(auditar(sim, r, j, plano.politicas)).toMatchObject({ problemas: [], diferencaFinal: 0 });
    const falso = { ...r, operacoes: r.operacoes.map((o) => (o.origem === 'ESTRATEGIA' ? { ...o, preco: o.preco! * 1.1 } : o)) };
    if (r.compras) expect(auditar(sim, falso, j, plano.politicas).problemas.length).toBeGreaterThan(0);
  });

  it('cobertura baixa ou aquecimento sem histórico viram problema de dados', () => {
    const d = dados();
    d.precos.AAAA11 = d.precos.AAAA11.filter((_, i) => i % 3);
    const s = new SimuladorPesquisa(d, plano.politicas);
    expect(s.qualidade(['AAAA11'], plano.janelas.TREINO).problemas[0]).toMatch(/66%/);
    expect(s.qualidade(['BBBB11'], plano.janelas.TREINO, 5000).problemas[0]).toMatch(/5000 pregões/);
  });

  it('walk-forward treina sempre antes do trecho medido e não toca no teste final', async () => {
    const vistos: { inicio: string; fim: string }[] = [];
    const rodar = async (c: never, p: { inicio: string; fim: string }) => (vistos.push(p), sim.simular(c, p));
    const w = await walkForward(candidato as never, plano.janelas, rodar as never, 3);
    expect(w).toHaveLength(3);
    for (const d of w) expect(d.treino.fim < d.teste.inicio).toBe(true);
    expect(vistos.every((p) => p.fim <= plano.janelas.VALIDACAO.fim)).toBe(true);
    const s = await sensibilidade(candidato as never, plano.janelas.TREINO, plano.politicas, (async (c: never, p: never, o: never) => sim.simular(c, p, o)) as never, 4);
    expect(s.vizinhos.length).toBeLessThanOrEqual(4);
    expect(s.custoMaior.custoOperacaoPct).toBe(0.4);
  });
});

describe('avaliação', () => {
  const j = (x: Partial<ResumoJanela>): ResumoJanela => ({ rentabilidade: 0.1, cdi: 0.05, drawdownMaximo: -0.05, giroAnual: 1, pesoMaximo: null, compras: 5, vendas: 5, patrimonioFinal: 1000, ...x }) as ResumoJanela;
  const manter = { TREINO: j({ rentabilidade: 0.06 }), VALIDACAO: j({ rentabilidade: 0.06 }) };
  const c = plano.criterios;

  it('dá a situação certa em cada etapa', () => {
    const s = (jan: object, problemas: string[] = [], dinheiro = false) => avaliarSelecao(jan, manter, c, problemas, dinheiro).situacao;
    expect(s({ TREINO: j({}) })).toBe('TESTADA');
    expect(s({ TREINO: j({}), VALIDACAO: j({}) })).toBe('CANDIDATA');
    expect(s({ TREINO: j({}), VALIDACAO: j({ rentabilidade: 0.02 }) })).toBe('DESCARTADA');
    expect(s({ TREINO: j({ compras: 1, vendas: 0 }), VALIDACAO: j({ compras: 1, vendas: 0 }) })).toBe('INCONCLUSIVA');
    expect(s({ TREINO: j({}), VALIDACAO: j({}) }, ['falta cotação'])).toBe('INCONCLUSIVA');
    expect(s({ TREINO: j({}), VALIDACAO: j({}) }, [], true)).toBe('DESCARTADA');
  });

  it('risco, giro e concentração são filtros', () => {
    const f = descumpridos(j({ drawdownMaximo: -0.3, giroAnual: 9, pesoMaximo: { ticker: 'AAAA11', peso: 0.9 } }), manter.TREINO, { ...c, giroMaximoAnual: 5, pesoMaximoAtivoPct: 50 }, 'Treino');
    expect(f).toHaveLength(3);
  });

  it('dado ruim ou conta que não fecha nunca é validado', () => {
    const ok = { problemas: [], diferencaFinal: 0, saltos: [], lacunas: [] };
    const s = { vizinhos: [], base: 0.1, acimaDeManter: 1, custoMaior: { custoOperacaoPct: 0.4, rentabilidade: 0.09 } };
    expect(avaliarTeste(j({}), manter.TREINO, c, [], ok, s).situacao).toBe('VALIDADA_HISTORICAMENTE');
    expect(avaliarTeste(j({}), manter.TREINO, c, ['lacuna'], ok, s).situacao).toBe('INCONCLUSIVA');
    expect(avaliarTeste(j({}), manter.TREINO, c, [], { ...ok, problemas: ['x'] }, s).situacao).toBe('INCONCLUSIVA');
    expect(avaliarTeste(j({ rentabilidade: 0.01 }), manter.TREINO, c, [], ok, s).situacao).toBe('DESCARTADA');
  });
});

describe('orçamento e segredos', () => {
  it('modelo desconhecido usa o preço mais alto do provedor; cache e prompt longo têm preço próprio', () => {
    const uso = { entrada: 1_000_000, cache: 0, gravadosCache: 0, saida: 0 };
    expect(custoUsd('claude', 'modelo-novo', uso)).toBe(8);
    expect(custoUsd('openai', 'gpt-6.2-sol', uso)).toBe(4);
    expect(custoUsd('gemini', 'gemini-helium', { entrada: 0, cache: 1_000_000, gravadosCache: 0, saida: 0 })).toBe(0.075);
    expect(reservaUsd('claude', 'claude-opus-5-5', 30_000)).toBeCloseTo((10_000 * 4 + OPERACAO.tokensResposta * 20) / 1e6);
    expect(LIMITES.safeParse({ ...LIMITES_PADRAO, custoMensalUsd: 100_000 }).success).toBe(false);
  });

  it('a chave cifrada só abre para o mesmo dono e com o mesmo segredo', () => {
    const antes = env.auth.segredo;
    env.auth.segredo = 'a'.repeat(40);
    try {
      const c = cifrar('chave-de-exemplo-123', '1:gemini');
      expect(c.toString('latin1')).not.toContain('chave-de-exemplo');
      expect(decifrar(c, '1:gemini')).toBe('chave-de-exemplo-123');
      expect(() => decifrar(c, '2:gemini')).toThrow(/Informe a chave de novo/);
      env.auth.segredo = 'b'.repeat(40);
      expect(() => decifrar(c, '1:gemini')).toThrow(/Informe a chave de novo/);
      env.auth.segredo = '';
      expect(() => cifrar('x', 'y')).toThrow(/SESSAO_SEGREDO/);
    } finally {
      env.auth.segredo = antes;
    }
  });

  it('erros do provedor não carregam chaves', () => {
    expect(sanear('Incorrect API key provided: sk-proj-abcdefghijk1234567890')).not.toMatch(/abcdefghijk/);
    expect(sanear('key AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567')).not.toMatch(/ABCDEFGH/);
  });
});

describe('adaptadores (rede simulada)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const esquema = { type: 'object', properties: {}, additionalProperties: false };
  const pedidoModelo = (modelo: string, mensagens: Mensagem[]) => ({ modelo, sistema: 'instrução', mensagens, ferramentas: [{ nome: 'consultar', descricao: 'd', esquema }], maximoTokens: 100 });
  const responderCom = (status: number, corpo: unknown, cab: Record<string, string> = {}) => {
    const f = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...cab } }));
    vi.stubGlobal('fetch', f);
    return f;
  };
  const enviado = (f: ReturnType<typeof responderCom>) => JSON.parse(String((f.mock.calls[0][1] as RequestInit).body));
  const sinal = () => AbortSignal.timeout(5000);
  const casos = [
    {
      p: gemini, modelo: 'gemini-helium',
      resposta: { candidates: [{ content: { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'consultar', args: { a: 1 } }, thoughtSignature: 'assinatura' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, cachedContentTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 7 } },
      uso: { entrada: 40, cache: 10, gravadosCache: 0, saida: 12 }, marca: 'assinatura',
    },
    {
      p: openai, modelo: 'gpt-6.2-sol',
      resposta: { status: 'completed', output: [{ type: 'reasoning', id: 'r1', encrypted_content: 'cifrado', summary: [] }, { type: 'function_call', id: 'f1', call_id: 'c1', name: 'consultar', arguments: '{"a":1}' }], usage: { input_tokens: 50, input_tokens_details: { cached_tokens: 10 }, output_tokens: 12 } },
      uso: { entrada: 40, cache: 10, gravadosCache: 0, saida: 12 }, marca: 'cifrado',
    },
    {
      p: claude, modelo: 'claude-opus-5-5',
      resposta: { id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 'assinado' }, { type: 'tool_use', id: 'c1', name: 'consultar', input: { a: 1 } }], usage: { input_tokens: 40, cache_read_input_tokens: 10, cache_creation_input_tokens: 0, output_tokens: 12 } },
      uso: { entrada: 40, cache: 10, gravadosCache: 0, saida: 12 }, marca: 'assinado',
    },
  ];
  it.each(casos.map((c) => [c.p.id, c] as const))('%s: traduz chamadas e uso, devolve o conteúdo original no próximo pedido', async (_n, c) => {
    const f = responderCom(200, c.resposta);
    const r = await c.p.responder('chave-secreta-de-teste', pedidoModelo(c.modelo, [{ papel: 'pessoa', texto: 'oi' }]), sinal());
    expect(r).toMatchObject({ fim: 'FERRAMENTAS', chamadas: [{ id: 'c1', nome: 'consultar', argumentos: { a: 1 } }], uso: c.uso });
    expect(JSON.stringify(enviado(f))).not.toContain('chave-secreta');
    expect(String(f.mock.calls[0][0])).not.toContain('chave-secreta');
    const historico: Mensagem[] = [
      { papel: 'pessoa', texto: 'oi' }, { papel: 'modelo', texto: '', chamadas: r.chamadas, original: { provedor: c.p.id, modelo: c.modelo, conteudo: r.original } },
      { papel: 'ferramentas', resultados: [{ id: 'c1', nome: 'consultar', conteudo: '{"x":1}', erro: false }] },
    ];
    const g = responderCom(200, c.resposta);
    await c.p.responder('k', pedidoModelo(c.modelo, historico), sinal());
    expect(JSON.stringify(enviado(g))).toContain(c.marca);
  });

  it.each(casos.map((c) => [c.p.id, c] as const))('%s: conversa vinda de outro provedor segue sem o conteúdo original dele', async (_n, c) => {
    const f = responderCom(200, c.resposta);
    await c.p.responder('k', pedidoModelo(c.modelo, [
      { papel: 'pessoa', texto: 'oi' }, { papel: 'modelo', texto: 'vou ver', chamadas: [{ id: 'z9', nome: 'consultar', argumentos: {} }], original: { provedor: 'simulado', modelo: 'm', conteudo: { segredo: 'alheio' } } },
      { papel: 'ferramentas', resultados: [{ id: 'z9', nome: 'consultar', conteudo: '{"valor":42}', erro: false }] },
    ]), sinal());
    const corpo = JSON.stringify(enviado(f));
    expect(corpo).not.toContain('alheio');
    expect(corpo).toContain('42');
  });

  it.each(casos.map((c) => [c.p.id, c] as const))('%s: erros viram mensagens claras', async (_n, c) => {
    const pedir = () => c.p.responder('k', pedidoModelo(c.modelo, [{ papel: 'pessoa', texto: 'oi' }]), sinal()).then(() => null, (e: ErroProvedor) => e);
    const erro = { error: { message: 'bad key sk-abcdefghijklmnop', type: 'x' } };
    responderCom(401, erro);
    const e = await pedir();
    expect(e).toMatchObject({ tipo: 'credencial', temporario: false });
    expect(e!.message).not.toContain('abcdefgh');
    responderCom(429, erro, { 'retry-after': '7' });
    expect(await pedir()).toMatchObject({ tipo: 'limite', temporario: true, esperarMs: 7000 });
    responderCom(503, erro);
    expect(await pedir()).toMatchObject({ tipo: 'indisponivel', temporario: true });
    responderCom(404, erro);
    expect(await pedir()).toMatchObject({ tipo: 'modelo' });
    vi.stubGlobal('fetch', (_u: string, i: RequestInit) => new Promise((_ok, falha) => i.signal!.addEventListener('abort', () => falha(i.signal!.reason))));
    const lento = await c.p.responder('k', pedidoModelo(c.modelo, [{ papel: 'pessoa', texto: 'oi' }]), AbortSignal.timeout(20)).then(() => null, (x: ErroProvedor) => x);
    expect(lento).toMatchObject({ tipo: 'tempo' });
  });
});
