/** Propostas de cenário experimental. O agente prepara; só a pessoa aprova, e a aprovação cria um cenário não promovido. */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../db/pool';
import { Candidato, impressao, Partida, Politicas } from '../../domain/agente/contratos';
import { OPERACAO } from '../../domain/agente/politicas';
import { SimuladorPesquisa } from '../../domain/agente/simulacao';
import { pregoesAntes } from '../../domain/estrategias';
import { hojeISO } from '../../domain/util';
import { carregarBase, carregarPrecos, criarCenarioExperimental, detalheCarteira, ESPERA_ATIVO_NOVO_MS, executar, garantirDados, ultimoPregaoFechado } from '../laboratorio.service';
import { lerJson } from './config';
import { registrarEvento } from './consumo';
import { descreverRegras, Experimento, mapearExperimento, Pesquisa } from './pesquisas';
import { composicaoDe, rotuloPartida, tickersDaComposicao } from './snapshot';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export interface ConfiguracaoProposta {
  pesquisaId: number;
  experimento: number;
  assinatura: string;
  partida: Partida;
  politicas: Politicas;
  estrategias: Candidato['estrategias'];
}

/** Uma proposta por experimento: pedir de novo devolve a mesma. */
export async function proporCenario(p: Pesquisa, e: Experimento, justificativa: string): Promise<{ id: number }> {
  if (e.situacao !== 'VALIDADA_HISTORICAMENTE' && e.situacao !== 'EM_ACOMPANHAMENTO') throw erro(400, `O experimento ${e.numero} está ${e.situacao}: só os validados no teste final podem virar proposta.`);
  const configuracao: ConfiguracaoProposta = { pesquisaId: p.id, experimento: e.numero, assinatura: e.assinatura, partida: p.plano.partida, politicas: p.plano.politicas, estrategias: e.candidato.estrategias };
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO agente_propostas (pesquisa_id, experimento_id, nome, justificativa, configuracao, impressao, expira_em) VALUES (?,?,?,?,?,?, NOW() + INTERVAL ? DAY)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [p.id, e.id, `Pesquisa ${p.id} · ${e.candidato.nome}`.slice(0, 110), justificativa.slice(0, 2000), JSON.stringify(configuracao), impressao(configuracao), OPERACAO.diasProposta],
  );
  return { id: r.insertId };
}

const ABERTA = "a.estado = 'PENDENTE' AND a.expira_em <= NOW()";

export async function listarPropostas(usuarioId: number, pesquisaId?: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.*, IF(${ABERTA}, 'EXPIRADA', a.estado) AS estado_atual, e.numero, e.situacao, e.resultados, c.nome AS cenario_nome, c.arquivada AS cenario_arquivado
     FROM agente_propostas a JOIN agente_pesquisas p ON p.id = a.pesquisa_id JOIN agente_experimentos e ON e.id = a.experimento_id LEFT JOIN carteiras_virtuais c ON c.id = a.carteira_id
     WHERE p.usuario_id = ? ${pesquisaId ? 'AND p.id = ?' : ''} ORDER BY a.id DESC LIMIT 100`, pesquisaId ? [usuarioId, pesquisaId] : [usuarioId],
  );
  return rows.map((r) => {
    const c = lerJson<ConfiguracaoProposta>(r.configuracao)!;
    return {
      id: r.id, pesquisaId: r.pesquisa_id, experimentoId: r.experimento_id, experimento: r.numero, nome: r.nome, justificativa: r.justificativa, impressao: r.impressao, estado: r.estado_atual,
      expiraEm: String(r.expira_em), criadoEm: String(r.criado_em), decididoEm: r.decidido_em ? String(r.decidido_em) : null,
      cenario: r.carteira_id ? { id: r.carteira_id, nome: r.cenario_nome, arquivado: !!r.cenario_arquivado } : null,
      partida: c.partida, descricaoPartida: c.partida.tipo === 'REAL' || c.partida.tipo === 'CENARIO' ? (c.partida.tipo === 'REAL' ? 'composição da carteira real no dia da aprovação' : 'composição do cenário de origem no dia da aprovação') : rotuloPartida(c.partida),
      politicas: c.politicas, regras: descreverRegras(c), teste: lerJson<{ janelas: { TESTE?: unknown } }>(r.resultados)?.janelas.TESTE ?? null,
    };
  });
}

/** A mesma montagem de partida das simulações, com o último fechamento conhecido. */
async function partidaDeHoje(c: ConfiguracaoProposta) {
  const hoje = hojeISO();
  const composicao = await composicaoDe(c.partida);
  const tickers = tickersDaComposicao(composicao);
  if (tickers.length) await garantirDados(tickers, hoje, await carregarBase(), hoje, ESPERA_ATIVO_NOVO_MS);
  const precos = await carregarPrecos(hoje, true);
  const sim = new SimuladorPesquisa({
    capturadoEm: hoje, composicao, cdi: [], eventos: {}, tipos: {},
    precos: Object.fromEntries(tickers.map((t): [string, [string, number][]] => [t, precos.pontos(t, pregoesAntes(hoje, 10), hoje).map((p) => [p.data, p.preco])])),
  }, c.politicas);
  const { ops, avisos } = sim.partida({ inicio: hoje, fim: hoje });
  if (avisos.length) throw erro(409, `Não deu para montar a partida: ${avisos.join(' ')}`);
  return ops;
}

/**
 * Cria o cenário na mesma transação que marca a proposta. Clicar duas vezes, ou aprovar em duas telas, devolve o mesmo
 * cenário. A impressão garante que a pessoa aprovou exatamente o que viu.
 */
export async function aprovarProposta(usuarioId: number, id: number, vista: string, nome?: string) {
  const r = await criarCenarioExperimental(async (c) => {
    const [[a]] = await c.query<RowDataPacket[]>(
      `SELECT a.*, (${ABERTA}) AS expirada, e.situacao FROM agente_propostas a JOIN agente_pesquisas p ON p.id = a.pesquisa_id JOIN agente_experimentos e ON e.id = a.experimento_id
       WHERE a.id = ? AND p.usuario_id = ? FOR UPDATE`, [id, usuarioId],
    );
    if (!a) throw erro(404, 'Proposta não encontrada.');
    if (a.estado === 'APROVADA') return { pronto: Number(a.carteira_id) || null };
    if (a.estado !== 'PENDENTE') throw erro(409, 'Esta proposta já foi rejeitada.');
    if (a.expirada) throw erro(409, 'A proposta expirou: o histórico que a sustenta está velho. Faça uma nova pesquisa.');
    const configuracao = lerJson<ConfiguracaoProposta>(a.configuracao)!;
    if (a.impressao !== vista || impressao(configuracao) !== vista) throw erro(409, 'A proposta não é mais a que você viu. Abra de novo e confira.');
    return {
      cenario: {
        nome: nome ?? String(a.nome), nomeFixo: !!nome, descricao: `Cenário experimental da pesquisa ${a.pesquisa_id}, experimento ${configuracao.experimento}.`, politicas: configuracao.politicas,
        operacoes: await partidaDeHoje(configuracao), estrategias: configuracao.estrategias, sufixo: `pesquisa ${a.pesquisa_id}`,
      },
      async aoCriar(cenarioId: number) {
        await c.query("UPDATE agente_propostas SET estado = 'APROVADA', decidido_por = ?, decidido_em = NOW(), carteira_id = ? WHERE id = ?", [usuarioId, cenarioId, id]);
        await c.query("UPDATE agente_experimentos SET situacao = 'EM_ACOMPANHAMENTO' WHERE id = ?", [a.experimento_id]);
      },
    };
  });
  if (r.id === null) throw erro(409, 'O cenário desta proposta foi excluído.');
  if (r.novo) {
    const [[p]] = await pool.query<RowDataPacket[]>('SELECT pesquisa_id FROM agente_propostas WHERE id = ?', [id]);
    await registrarEvento({ usuarioId, pesquisaId: p.pesquisa_id, tipo: 'DECISAO', nome: 'proposta aprovada', resumo: `Cenário ${r.id} criado` });
    // As regras decidem com o último fechamento; se falhar aqui, a execução automática tenta de novo
    await executar(r.id).catch((e) => console.error('Agente: primeira execução do cenário:', (e as Error).message));
  }
  return { cenarioId: r.id, novo: r.novo };
}

export async function rejeitarProposta(usuarioId: number, id: number) {
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE agente_propostas a JOIN agente_pesquisas p ON p.id = a.pesquisa_id SET a.estado = 'REJEITADA', a.decidido_por = ?, a.decidido_em = NOW()
     WHERE a.id = ? AND p.usuario_id = ? AND a.estado = 'PENDENTE'`, [usuarioId, id, usuarioId],
  );
  if (!r.affectedRows) throw erro(409, 'A proposta não está pendente.');
  await registrarEvento({ usuarioId, tipo: 'DECISAO', nome: 'proposta rejeitada', resumo: `Proposta ${id}` });
}

/** O cenário aprovado contra o que a pesquisa esperava: só o que aconteceu depois da criação, separado do backtest. */
export async function acompanhamentoDa(usuarioId: number, pesquisaId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.id, a.carteira_id, a.decidido_em, e.* FROM agente_propostas a JOIN agente_pesquisas p ON p.id = a.pesquisa_id JOIN agente_experimentos e ON e.id = a.experimento_id
     WHERE p.usuario_id = ? AND p.id = ? AND a.carteira_id IS NOT NULL`, [usuarioId, pesquisaId],
  );
  const [[pl]] = await pool.query<RowDataPacket[]>('SELECT plano FROM agente_pesquisas WHERE id = ?', [pesquisaId]);
  const limite = lerJson<Pesquisa['plano']>(pl?.plano)?.criterios.drawdownMaximoPct ?? null;
  return Promise.all(rows.map(async (r) => {
    const d = await detalheCarteira(r.carteira_id);
    const e = mapearExperimento(r);
    const m = d.metricas;
    const esperado = e.resultados.janelas.TESTE ?? null;
    const alertas: string[] = [];
    const dias = m?.diasUteis ?? 0;
    if (m && limite !== null && -m.drawdownMaximo * 100 > limite) alertas.push(`A queda máxima passou do limite de ${limite}% do plano.`);
    if (m && esperado && m.drawdownMaximo < esperado.drawdownMaximo * 1.5 && -m.drawdownMaximo > 0.05) alertas.push('A queda já é 50% maior que a do teste final.');
    if (m && dias >= 60 && m.rentabilidade < m.cdiPeriodo) alertas.push(`Rende menos que o CDI em ${dias} pregões de acompanhamento.`);
    const processado = d.carteira.processadoAte;
    if (processado && processado < ultimoPregaoFechado()) alertas.push('O cenário ainda não processou o último pregão.');
    return {
      cenarioId: r.carteira_id as number, nome: d.carteira.nome, desde: d.carteira.dataInicio, hoje: hojeISO(), pregoes: dias, processadoAte: processado,
      realizado: m ? { rentabilidade: m.rentabilidade, cdi: m.cdiPeriodo, drawdownMaximo: m.drawdownMaximo } : null,
      esperado: esperado ? { rentabilidadeAnualizada: esperado.rentabilidadeAnualizada, drawdownMaximo: esperado.drawdownMaximo } : null,
      operacoes: d.operacoes.filter((o) => o.origem === 'ESTRATEGIA').length, amostraPequena: dias < 60, alertas,
    };
  }));
}
