/**
 * Agente de pesquisa contra um MySQL real, com o provedor simulado (sem rede e sem custo).
 * Rode com:  RUN_DB_TESTS=1 npm test
 * Usa o banco "<DB_NAME>_agente_teste" (apagado e recriado a cada execução).
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { RowDataPacket } from 'mysql2';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PedidoModelo, RespostaModelo } from '../src/services/agente/provedores/contrato';

const ATIVO = process.env.RUN_DB_TESTS === '1';
if (ATIVO) {
  process.env.DB_NAME = `${process.env.DB_NAME ?? 'carteira'}_agente_teste`;
  process.env.AGENTE_SIMULADO = 'true';
  process.env.SESSAO_SEGREDO = 'segredo-somente-para-os-testes-automaticos-0123456789';
  process.env.LOGIN_OBRIGATORIO = 'false';
}
const CHAVE = 'chave-ficticia-de-teste-WXYZ';

let pool: typeof import('../src/db/pool').pool;
let fila: typeof import('../src/services/agente/fila');
let sim: typeof import('../src/services/agente/provedores/simulado');
let pregoes: string[];
let servidor: Server;
let base: string;
const cookies: Record<string, string> = {};

const sql = async (q: string, a: unknown[] = []) => (await pool.query<RowDataPacket[]>(q, a))[0];
const api = async (quem: string | null, metodo: string, rota: string, corpo?: unknown) => {
  const r = await fetch(`${base}/api/agente${rota}`, { method: metodo, headers: { 'content-type': 'application/json', ...(quem ? { cookie: cookies[quem] } : {}) }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const texto = await r.text();
  return { status: r.status, corpo: texto ? JSON.parse(texto) : null, texto };
};
/** Falha de `expect` dentro do roteiro: o agente trataria como erro do provedor, então guarda e confere no fim. */
const falhas: unknown[] = [];
const roteiro = (passos: Parameters<typeof sim.roteirizar>[0]) => sim.roteirizar(passos.map((x) => (typeof x !== 'function' ? x : async (q: PedidoModelo) => {
  try {
    return await x(q);
  } catch (e) {
    falhas.push(e);
    return { texto: 'roteiro interrompido' };
  }
})));
let n = 0;
const chamar = (nome: string, argumentos: unknown): Partial<RespostaModelo> => ({ chamadas: [{ id: `c${++n}`, nome, argumentos }] });
/** O resultado das ferramentas que o modelo acabou de receber. */
const recebido = (p: PedidoModelo) => {
  const m = p.mensagens.at(-1)!;
  if (m.papel !== 'ferramentas') throw new Error('esperava resultado de ferramenta');
  return m.resultados.map((r) => ({ ...r, dados: r.erro ? null : JSON.parse(r.conteudo) }));
};

const regra = (queda = 3) => ({ tipo: 'COMPRA_EM_QUEDAS', parametros: { ativos: ['AAAA11'] }, queda });
let parametros: Record<string, unknown>;
const candidato = (nome = 'Compra nas quedas', extra: Record<string, unknown> = {}) => ({ nome, hipotese: 'Quedas curtas se recuperam nesta série.', estrategias: [{ tipo: regra().tipo, parametros: { ...parametros, ...extra } }] });
const plano = (extra: object = {}) => ({
  universo: ['AAAA11', 'BBBB11'], partida: { tipo: 'CAPITAL', capital: 100_000 }, inicio: pregoes[300], fim: pregoes.at(-1),
  criterios: { drawdownMaximoPct: 60, minimoOperacoes: 1 }, ...extra,
});
const criar = async (extra: object = {}, limites?: object) => {
  const r = await api('ana', 'POST', '/pesquisas', { nome: 'Pesquisa de teste', objetivo: 'Superar o CDI com quedas de AAAA11.', plano: plano(extra), limites });
  expect(r.status, r.texto).toBe(201);
  return r.corpo;
};
const iniciar = async (p: { id: number; impressao: string }) => expect((await api('ana', 'POST', `/pesquisas/${p.id}/iniciar`, { impressao: p.impressao })).status).toBe(202);
const ver = async (id: number) => (await api('ana', 'GET', `/pesquisas/${id}`)).corpo;

const ATE_CONGELAR = [
  chamar('executar_backtest', {}), // argumentos inválidos: o modelo recebe o erro e segue
];

describe.skipIf(!ATIVO)('agente de pesquisa (MySQL)', () => {
  beforeAll(async () => {
    const mysql = await import('mysql2/promise');
    const { env } = await import('../src/config/env');
    const { database, ...c } = env.db;
    const admin = await mysql.createConnection(c);
    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
    await admin.end();
    await (await import('../src/db/migrate')).migrate();
    pool = (await import('../src/db/pool')).pool;
    fila = await import('../src/services/agente/fila');
    sim = await import('../src/services/agente/provedores/simulado');
    const auth = await import('../src/services/auth.service');
    const { pregoesDaJanela } = await import('../src/domain/agente/estatistica');
    const { ultimoPregaoFechado } = await import('../src/services/laboratorio.service');
    const { definicao } = await import('../src/domain/estrategias');
    parametros = { ...(definicao('COMPRA_EM_QUEDAS').padrao as object), ativos: ['AAAA11'] };

    for (const u of ['ana', 'bia']) {
      await auth.criarOuTrocarSenha(u, 'senha-de-teste-123');
      const [r] = await sql('SELECT id, versao_sessao FROM usuarios WHERE usuario = ?', [u]);
      cookies[u] = auth.cookieSessao(auth.criarToken({ id: r.id, usuario: u, v: r.versao_sessao }).token, 3600).split(';')[0];
    }
    const fim = ultimoPregaoFechado();
    pregoes = pregoesDaJanela(new Date(Date.parse(fim) - 1100 * 86_400_000).toISOString().slice(0, 10), fim);
    const preco = (t: string, i: number) => (t === 'AAAA11' ? 100 + i * 0.15 + 9 * Math.sin(i / 6) : 50 + i * 0.01);
    const linhas = ['AAAA11', 'BBBB11'].flatMap((t) => pregoes.map((d, i) => [t, d, Math.round(preco(t, i) * 100) / 100, 'B3']));
    await pool.query('INSERT INTO cotacoes_historico (ticker, data, preco, fonte) VALUES ?', [linhas]);
    await pool.query('INSERT INTO cotacoes (ticker, preco, fonte) VALUES ?', [[['AAAA11', preco('AAAA11', pregoes.length - 1), 'B3'], ['BBBB11', 50, 'B3']]]);
    await pool.query('INSERT INTO cdi_diario (data, valor) VALUES ?', [pregoes.map((d) => [d, 0.03])]);

    const { criarApp } = await import('../src/app');
    servidor = await new Promise((ok) => {
      const s = criarApp().listen(0, '127.0.0.1', () => ok(s));
    });
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    if (falhas.length) throw falhas.splice(0)[0];
  });
  afterAll(async () => {
    servidor?.close();
    await pool?.end();
  });

  it('exige sessão mesmo com o login geral desligado, e vem desligado', async () => {
    for (const r of ['/config', '/pesquisas', '/conversas', '/propostas']) expect((await api(null, 'GET', r)).status).toBe(401);
    const c = await api('ana', 'GET', '/config');
    expect(c.corpo).toMatchObject({ ativo: false, provedor: 'gemini', limites: { custoMensalUsd: 10 } });
    expect((await api('ana', 'PUT', '/config', { ativo: true })).status).toBe(409);
    expect((await api('ana', 'POST', '/conversas', { texto: 'oi' })).status).toBe(409);
  });

  it('a chave entra cifrada, nunca volta e o teste detecta as ferramentas', async () => {
    const r = await api('ana', 'PUT', '/config/chaves/simulado', { chave: CHAVE });
    expect(r.texto).not.toContain(CHAVE);
    expect(r.corpo.provedores.find((p: { id: string }) => p.id === 'simulado').chaveFinal).toBe('WXYZ');
    const [k] = await sql('SELECT segredo_cifrado FROM agente_credenciais');
    expect((k.segredo_cifrado as Buffer).toString('latin1')).not.toContain('ficticia');
    expect((await api('ana', 'PUT', '/config', { provedor: 'simulado', ativo: true })).corpo.ativo).toBe(true);
    roteiro([chamar('confirmar_conexao', { ok: true })]);
    const t = await api('ana', 'POST', '/config/testar');
    expect(t.corpo.provedores.find((p: { id: string }) => p.id === 'simulado')).toMatchObject({ conectado: true, ferramentas: true });
    expect((await api('ana', 'PUT', '/config', { limites: { custoMensalUsd: 1e9 } })).status).toBe(400);
  });

  it('pesquisa completa: treino, validação, teste reservado, relatório e proposta', async () => {
    const p = await criar();
    expect(p.estado).toBe('RASCUNHO');
    expect(p.plano.janelas.TESTE.inicio > p.plano.janelas.VALIDACAO.fim).toBe(true);
    expect((await api('ana', 'POST', `/pesquisas/${p.id}/iniciar`, { impressao: '0'.repeat(64) })).status).toBe(409);
    expect((await api('bia', 'GET', `/pesquisas/${p.id}`)).status).toBe(404);
    expect((await api('bia', 'POST', `/pesquisas/${p.id}/iniciar`, { impressao: p.impressao })).status).toBe(404);
    await iniciar(p);
    await iniciar(p); // clique repetido não duplica
    const antes = (await sql('SELECT COUNT(*) AS q FROM estrategias'))[0].q + (await sql('SELECT COUNT(*) AS q FROM carteiras_virtuais'))[0].q;

    roteiro([
      ...ATE_CONGELAR,
      (q) => (expect(recebido(q)[0]).toMatchObject({ erro: true }), chamar('promover_cenario', { cenarioId: 1 })),
      (q) => (expect(recebido(q)[0].conteudo).toMatch(/não existe ou não é permitida/), chamar('executar_backtest', { candidato: candidato(), janela: 'TESTE' })),
      (q) => (expect(recebido(q)[0].conteudo).toMatch(/Argumentos inválidos/), chamar('analisar_estatisticas', { ativos: ['AAAA11'], inicio: p.plano.janelas.TREINO.inicio, fim: p.plano.janelas.TESTE.fim })),
      (q) => {
        expect(recebido(q)[0].dados).toMatchObject({ fim: p.plano.janelas.VALIDACAO.fim });
        return chamar('executar_backtest', { candidato: candidato(), janela: 'VALIDACAO' });
      },
      (q) => (expect(recebido(q)[0].conteudo).toMatch(/primeiro no TREINO/), chamar('iniciar_otimizacao', { regras: [{ tipo: 'COMPRA_EM_QUEDAS' }], ativos: ['AAAA11'], pontosPorRegra: 6 })),
      (q) => {
        const r = recebido(q)[0].dados;
        expect(r.pontosTestados).toBeGreaterThan(2);
        return chamar('executar_backtest', { candidato: { ...candidato(), estrategias: r.melhores[0].estrategias }, janela: 'TREINO' });
      },
      (q) => chamar('executar_backtest', { candidato: { ...candidato('Mesmo de novo'), estrategias: JSON.parse(JSON.stringify((q.mensagens.at(-2) as { chamadas: { argumentos: { candidato: { estrategias: unknown } } }[] }).chamadas[0].argumentos.candidato.estrategias)) }, janela: 'VALIDACAO' }),
      (q) => {
        const r = recebido(q)[0].dados;
        expect(r).toMatchObject({ experimento: 1, situacao: 'CANDIDATA' }); // mesma assinatura = mesmo experimento
        expect(r.metricas.TESTE).toBeUndefined();
        expect(JSON.stringify(q.mensagens)).not.toContain('"TESTE":{"rentabilidade"');
        return chamar('validar_walk_forward', { experimento: 1 });
      },
      (q) => (expect(recebido(q)[0].dados.walkForward).toHaveLength(3), chamar('congelar_selecao', { experimentos: [1], justificativa: 'Cumpriu os critérios nas duas janelas.' })),
      (q) => {
        const r = recebido(q)[0].dados.resultados[0];
        expect(r.metricas.TESTE.rentabilidade).toEqual(expect.any(Number));
        return chamar('iniciar_otimizacao', { regras: [{ tipo: 'COMPRA_EM_QUEDAS' }] });
      },
      (q) => (expect(recebido(q)[0].conteudo).toMatch(/já foi congelada/), { texto: 'Relatório: o experimento 1 superou o CDI.' }),
    ]);
    expect(await fila.trabalhar()).toBe(p.id);

    const d = await ver(p.id);
    expect(d, d.erro).toMatchObject({ estado: 'CONCLUIDA', fase: 'CONGELADA', usosValidacao: 1, relatorio: 'Relatório: o experimento 1 superou o CDI.' });
    expect(d.experimentos).toHaveLength(1);
    expect(d.experimentos[0]).toMatchObject({ situacao: 'VALIDADA_HISTORICAMENTE' });
    expect(d.referencias.manter.TESTE.rentabilidade).toEqual(expect.any(Number));
    expect(d.propostas).toHaveLength(1);
    expect(d.eventos.filter((e: { situacao: string }) => e.situacao === 'NEGADA').length).toBe(2);
    expect(d.simulacoes).toBeGreaterThan(10);
    expect(JSON.stringify(await sql('SELECT * FROM agente_eventos'))).not.toContain(CHAVE);
    // Nada foi criado no cadastro durante a pesquisa
    expect((await sql('SELECT COUNT(*) AS q FROM estrategias'))[0].q + (await sql('SELECT COUNT(*) AS q FROM carteiras_virtuais'))[0].q).toBe(antes);

    // Refeito a partir dos dados congelados: as mesmas operações, mesmo depois de as cotações mudarem no banco
    await pool.query("UPDATE cotacoes_historico SET preco = preco * 3 WHERE ticker = 'AAAA11' AND data = ?", [pregoes[400]]);
    const e = (await api('ana', 'GET', `/pesquisas/${p.id}/experimentos/${d.experimentos[0].id}`)).corpo;
    await pool.query("UPDATE cotacoes_historico SET preco = preco / 3 WHERE ticker = 'AAAA11' AND data = ?", [pregoes[400]]);
    for (const j of e.janelas) {
      expect(j.serie.at(-1).candidato).toBeCloseTo(d.experimentos[0].janelas[j.nome].rentabilidade, 6);
      expect(j.operacoes).toHaveLength(d.experimentos[0].janelas[j.nome].compras + d.experimentos[0].janelas[j.nome].vendas);
    }
    expect((await api('bia', 'GET', `/pesquisas/${p.id}/experimentos/${d.experimentos[0].id}`)).status).toBe(404);
  });

  it('aprovar cria um único cenário, não promovido, mesmo com cliques simultâneos', async () => {
    const [a] = (await api('ana', 'GET', '/propostas')).corpo;
    expect((await api('bia', 'POST', `/propostas/${a.id}/aprovar`, { impressao: a.impressao })).status).toBe(404);
    expect((await api('ana', 'POST', `/propostas/${a.id}/aprovar`, { impressao: 'f'.repeat(64) })).status).toBe(409);
    expect((await api('ana', 'POST', `/propostas/${a.id}/aprovar`, { impressao: a.impressao, promovido: true })).status).toBe(400);
    expect((await sql('SELECT COUNT(*) AS q FROM carteiras_virtuais'))[0].q).toBe(0);
    const rs = await Promise.all([1, 2, 3].map(() => api('ana', 'POST', `/propostas/${a.id}/aprovar`, { impressao: a.impressao })));
    expect(new Set(rs.map((r) => r.corpo.cenarioId)).size, rs.map((r) => r.texto).join()).toBe(1);
    const cs = await sql('SELECT * FROM carteiras_virtuais');
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ promovido: 0, cota_residual: 0 });
    const [ce] = await sql('SELECT parametros FROM cenario_estrategias');
    expect(ce.parametros).toBeTruthy();
    const d = await ver(a.pesquisaId);
    expect(d.experimentos[0].situacao).toBe('EM_ACOMPANHAMENTO');
    expect(d.acompanhamento[0]).toMatchObject({ cenarioId: cs[0].id, amostraPequena: true });
    const { previaSinais } = await import('../src/services/laboratorio.service');
    const fila = await previaSinais();
    expect(fila).toMatchObject({ confirmados: [], previa: [], temCenarioPromovido: false, cenarios: [{ enviaOrdens: false }] }); // fora das ordens reais
    expect((await api('ana', 'POST', `/propostas/${a.id}/rejeitar`)).status).toBe(409);
  });

  it('servidor cai no meio: a pesquisa volta do ponto salvo sem repetir experimentos', async () => {
    const p = await criar();
    expect(p.avisos.join(' ')).toMatch(/teste final deste período já foi visto/);
    await iniciar(p);
    const { ErroProvedor } = await import('../src/services/agente/provedores/contrato');
    const fora = () => {
      throw new ErroProvedor('indisponivel', undefined, 5);
    };
    sim.roteirizar([chamar('executar_backtest', { candidato: candidato(), janela: 'TREINO' }), fora, fora, fora]);
    await fila.trabalhar(); // repete duas vezes e volta para a fila com espera
    let d = await ver(p.id);
    expect(d).toMatchObject({ estado: 'ENFILEIRADA' });
    expect(d.proximaTentativaEm).toBeTruthy();
    expect(await fila.trabalhar()).toBeNull(); // ainda na espera
    // Agora uma queda de verdade: ficou EXECUTANDO com o prazo vencido
    await pool.query("UPDATE agente_pesquisas SET estado = 'EXECUTANDO', prazo_ate = NOW() - INTERVAL 1 MINUTE WHERE id = ?", [p.id]);
    roteiro([
      (q) => (expect(q.mensagens).toHaveLength(3), chamar('executar_backtest', { candidato: candidato(), janela: 'TREINO' })),
      (q) => (expect(recebido(q)[0].dados.aviso).toMatch(/Já testado/), { texto: 'Sem candidatos.' }),
    ]);
    expect(await fila.trabalhar()).toBe(p.id);
    d = await ver(p.id);
    expect(d).toMatchObject({ estado: 'CONCLUIDA' });
    expect(d.experimentos).toHaveLength(1);
  });

  it('queda durante o teste final: termina o teste sem reabrir a escolha', async () => {
    const p = await criar();
    await iniciar(p);
    roteiro([
      chamar('executar_backtest', { candidato: candidato(), janela: 'TREINO' }), chamar('executar_backtest', { candidato: candidato(), janela: 'VALIDACAO' }), { texto: 'Parei aqui.' }, { texto: 'Sem congelar.' },
    ]);
    await fila.trabalhar();
    expect(sim.pedidosSimulados.at(-1)!.mensagens.at(-1)).toMatchObject({ papel: 'pessoa', texto: expect.stringMatching(/CANDIDATA/) });
    await pool.query("UPDATE agente_pesquisas SET estado = 'EXECUTANDO', prazo_ate = NOW() - INTERVAL 1 MINUTE, fase = 'CONGELADA', selecao = ?, teste_aberto_em = NOW() WHERE id = ?", [JSON.stringify({ experimentos: [1], justificativa: 'x' }), p.id]);
    roteiro([{ texto: 'Fim.' }]);
    await fila.trabalhar();
    const d = await ver(p.id);
    expect(d.estado).toBe('CONCLUIDA');
    expect(d.experimentos[0].janelas.TESTE).toBeTruthy();
    expect(d.propostas).toHaveLength(1);
  });

  it('cancela no próximo ponto seguro e retoma', async () => {
    const p = await criar();
    await iniciar(p);
    roteiro([
      async () => {
        await api('ana', 'POST', `/pesquisas/${p.id}/cancelar`);
        return chamar('executar_backtest', { candidato: candidato(), janela: 'TREINO' });
      },
    ]);
    await fila.trabalhar();
    expect(await ver(p.id)).toMatchObject({ estado: 'CANCELADA', experimentos: [] });
    expect((await api('bia', 'POST', `/pesquisas/${p.id}/retomar`, {})).status).toBe(404);
    expect((await api('ana', 'POST', `/pesquisas/${p.id}/retomar`, {})).status).toBe(202);
    roteiro([{ texto: 'Fim sem candidatos.' }]);
    await fila.trabalhar();
    const d = await ver(p.id);
    expect(d).toMatchObject({ estado: 'CONCLUIDA', cancelando: false });
    expect(d.experimentos).toHaveLength(1); // a chamada pendente foi executada na volta
  });

  it('para nos limites da pesquisa e do mês, sem novas chamadas', async () => {
    const p = await criar({}, { chamadas: 3 });
    expect(p.plano.limites.chamadas).toBe(3);
    await iniciar(p);
    sim.roteirizar(Array.from({ length: 10 }, () => chamar('consultar_catalogo', {})));
    await fila.trabalhar();
    expect(await ver(p.id)).toMatchObject({ estado: 'LIMITE_ATINGIDO', chamadas: 3 });
    expect(sim.pedidosSimulados).toHaveLength(3);
    const r = await api('ana', 'POST', `/pesquisas/${p.id}/retomar`, { limites: { chamadas: 999 } });
    expect(r.corpo.plano.limites.chamadas).toBe(40); // nunca acima do teto de Ajustes
    await api('ana', 'POST', `/pesquisas/${p.id}/cancelar`);

    const [u] = await sql("SELECT id FROM usuarios WHERE usuario = 'ana'");
    await pool.query("INSERT INTO agente_eventos (usuario_id, tipo, nome, custo_usd) VALUES (?, 'MODELO', 'gasto', 11)", [u.id]);
    roteiro([{ texto: 'não deveria responder' }]);
    const { enviarMensagem, lerConversa } = await import('../src/services/agente/conversas');
    const c = await enviarMensagem(u.id, { texto: 'oi' });
    await c.resposta;
    expect((await lerConversa(u.id, c.conversaId)).mensagens.at(-1)).toMatchObject({ situacao: 'FALHOU', texto: expect.stringMatching(/limite do mês/) });
    expect(sim.pedidosSimulados).toHaveLength(0);
    await pool.query("DELETE FROM agente_eventos WHERE nome = 'gasto'");
  });

  it('sem cotação, espera os dados em vez de testar', async () => {
    const p = await criar({ universo: ['ZZZZ11'] });
    await iniciar(p);
    roteiro([]);
    await fila.trabalhar();
    const d = await ver(p.id);
    expect(d).toMatchObject({ estado: 'AGUARDANDO_DADOS', chamadas: 0 });
    expect(d.erro).toMatch(/ZZZZ11/);
    await api('ana', 'POST', `/pesquisas/${p.id}/cancelar`);
    expect((await ver(p.id)).estado).toBe('CANCELADA');
  });

  it('partida pela carteira real respeita a permissão de leitura', async () => {
    await api('ana', 'PUT', '/config', { lerCarteira: false });
    expect((await api('ana', 'POST', '/pesquisas', { nome: 'Real', objetivo: 'Melhorar a carteira atual.', plano: plano({ partida: { tipo: 'REAL' } }) })).status).toBe(403);
    await api('ana', 'PUT', '/config', { lerCarteira: true });
  });

  it('partida por cenário mede também as estratégias atuais dele', async () => {
    const [c] = await sql('SELECT id FROM carteiras_virtuais');
    const p = await criar({ partida: { tipo: 'CENARIO', cenarioId: c.id } });
    expect(p.avisos.join(' ')).toMatch(/não é a composição que existia na época/);
    await iniciar(p);
    roteiro([{ texto: 'Fim.' }]);
    await fila.trabalhar();
    expect((await ver(p.id)).referencias.vigente.janelas.TREINO.rentabilidade).toEqual(expect.any(Number));
  });

  it('conversa usa só leitura, guarda o que consultou e é de quem abriu', async () => {
    const [u] = await sql("SELECT id FROM usuarios WHERE usuario = 'ana'");
    const { enviarMensagem } = await import('../src/services/agente/conversas');
    roteiro([
      (q) => {
        expect(q.ferramentas.map((f) => f.nome)).not.toContain('propor_cenario');
        expect(q.ferramentas.map((f) => f.nome)).not.toContain('executar_backtest');
        return { chamadas: [{ id: 'a', nome: 'listar_cenarios', argumentos: {} }, { id: 'b', nome: 'congelar_selecao', argumentos: {} }, { id: 'd', nome: 'consultar_pesquisa', argumentos: { pesquisaId: 1 } }] };
      },
      (q) => {
        expect(recebido(q).map((r) => r.erro)).toEqual([false, true, false]);
        return { texto: 'Há 1 cenário.' };
      },
    ]);
    const c = await enviarMensagem(u.id, { texto: 'Quantos cenários tenho?' });
    await c.resposta;
    const r = await api('ana', 'GET', `/conversas/${c.conversaId}`);
    expect(r.corpo.mensagens.at(-1)).toMatchObject({ autor: 'AGENTE', situacao: 'PRONTA', texto: 'Há 1 cenário.', consultas: [{ nome: 'listar_cenarios', erro: false }, { nome: 'congelar_selecao', erro: true }, { nome: 'consultar_pesquisa', erro: false }] });
    expect((await api('bia', 'GET', `/conversas/${c.conversaId}`)).status).toBe(404);
    expect((await api('bia', 'DELETE', `/conversas/${c.conversaId}`)).status).toBe(404);
    // a memória é da Nureal: a próxima pergunta leva o histórico
    roteiro([(q) => (expect(q.mensagens).toHaveLength(3), { texto: 'Certo.' })]);
    await (await enviarMensagem(u.id, { conversaId: c.conversaId, texto: 'E antes?' })).resposta;
    expect((await api('ana', 'DELETE', `/conversas/${c.conversaId}`)).status).toBe(204);
  });

  it('remover a chave desliga o agente', async () => {
    const r = await api('ana', 'DELETE', '/config/chaves/simulado');
    expect(r.corpo).toMatchObject({ ativo: false });
    expect(await sql('SELECT * FROM agente_credenciais')).toHaveLength(0);
  });
});
