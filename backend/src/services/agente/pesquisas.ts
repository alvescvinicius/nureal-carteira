/** Pesquisas: rascunho, plano, estados e consulta. A execução fica em `execucao.ts` e `fila.ts`. */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../db/pool';
import { Candidato, impressao, NomeJanela, Plano, PlanoPedido } from '../../domain/agente/contratos';
import { Limites } from '../../domain/agente/politicas';
import { SimuladorPesquisa } from '../../domain/agente/simulacao';
import { Auditoria, DobraWalkForward, dividirJanelas, Janelas, Sensibilidade, Situacao } from '../../domain/agente/validacao';
import { validarFatias } from '../../domain/fatias';
import { definicao, ESTRATEGIAS, papelEstrategia } from '../../domain/estrategias';
import { amostrar } from '../../domain/laboratorio';
import { hojeISO, round2 } from '../../domain/util';
import { buscarCarteira, ultimoPregaoFechado } from '../laboratorio.service';
import { exigirAgente, lerJson, permissoes } from './config';
import { registrarEvento } from './consumo';
import { composicaoDe, lerSnapshot, rotuloPartida, tickersDaComposicao } from './snapshot';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export type Estado = 'RASCUNHO' | 'ENFILEIRADA' | 'EXECUTANDO' | 'CONCLUIDA' | 'FALHOU' | 'CANCELADA' | 'LIMITE_ATINGIDO' | 'AGUARDANDO_DADOS';
export type LimitesPesquisa = Plano['limites'];
export interface Referencias { manter: Janelas; vigente?: { nome: string; regras: Candidato['estrategias']; janelas: Janelas } }

export interface Pesquisa {
  id: number;
  usuarioId: number;
  origemId: number | null;
  nome: string;
  objetivo: string;
  plano: Plano;
  estado: Estado;
  fase: 'EXPLORACAO' | 'CONGELADA';
  etapa: string | null;
  provedor: string | null;
  modelo: string | null;
  versaoInstrucao: string | null;
  snapshotId: number | null;
  referencias: Referencias | null;
  chamadas: number;
  simulacoes: number;
  custoUsd: number;
  segundos: number;
  usosValidacao: number;
  selecao: { experimentos: number[]; justificativa: string } | null;
  testeAbertoEm: string | null;
  relatorio: string | null;
  avisos: string[];
  erro: string | null;
  cancelando: boolean;
  proximaTentativaEm: string | null;
  criadoEm: string;
  iniciadoEm: string | null;
  concluidoEm: string | null;
}

const texto = (v: unknown) => (v === null || v === undefined ? null : String(v));
const mapear = (r: RowDataPacket): Pesquisa => ({
  id: r.id, usuarioId: r.usuario_id, origemId: r.origem_id, nome: r.nome, objetivo: r.objetivo, plano: lerJson<Plano>(r.plano)!, estado: r.estado, fase: r.fase, etapa: r.etapa,
  provedor: r.provedor, modelo: r.modelo, versaoInstrucao: r.versao_instrucao, snapshotId: r.snapshot_id, referencias: lerJson(r.referencias),
  chamadas: r.chamadas, simulacoes: r.simulacoes, custoUsd: Number(r.custo_usd), segundos: r.segundos, usosValidacao: r.usos_validacao,
  selecao: lerJson(r.selecao), testeAbertoEm: texto(r.teste_aberto_em), relatorio: r.relatorio, avisos: lerJson<string[]>(r.avisos) ?? [], erro: r.erro,
  cancelando: !!r.cancelar, proximaTentativaEm: texto(r.proxima_tentativa_em), criadoEm: String(r.criado_em), iniciadoEm: texto(r.iniciado_em), concluidoEm: texto(r.concluido_em),
});

export async function buscarPesquisa(id: number, usuarioId?: number): Promise<Pesquisa> {
  const [[r]] = await pool.query<RowDataPacket[]>(`SELECT * FROM agente_pesquisas WHERE id = ?${usuarioId === undefined ? '' : ' AND usuario_id = ?'}`, usuarioId === undefined ? [id] : [id, usuarioId]);
  if (!r) throw erro(404, 'Pesquisa não encontrada.');
  return mapear(r);
}

/* ---------- Experimentos ---------- */

export interface ResultadosExperimento {
  janelas: Janelas;
  problemas: string[];
  trouxeDinheiro: boolean;
  avisos: string[];
  walkForward?: DobraWalkForward[];
  sensibilidade?: Sensibilidade;
  auditoria?: Partial<Record<NomeJanela, Auditoria>>;
}
export interface Experimento {
  id: number;
  pesquisaId: number;
  numero: number;
  assinatura: string;
  candidato: Candidato;
  situacao: Situacao;
  resultados: ResultadosExperimento;
  motivos: string[];
  criadoEm: string;
}
export const mapearExperimento = (r: RowDataPacket): Experimento => ({
  id: r.id, pesquisaId: r.pesquisa_id, numero: r.numero, assinatura: r.assinatura, candidato: lerJson<Candidato>(r.candidato)!, situacao: r.situacao,
  resultados: lerJson<ResultadosExperimento>(r.resultados)!, motivos: lerJson<string[]>(r.motivos) ?? [], criadoEm: String(r.criado_em),
});

export async function listarExperimentos(pesquisaId: number): Promise<Experimento[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_experimentos WHERE pesquisa_id = ? ORDER BY numero', [pesquisaId]);
  return rows.map(mapearExperimento);
}

export const descreverRegras = (c: Pick<Candidato, 'estrategias'>) => c.estrategias.map((e) => {
  const d = definicao(e.tipo);
  return {
    tipo: e.tipo, nome: d.nome, papel: papelEstrategia(e.tipo), fatia: e.fatia, parametros: e.parametros,
    campos: d.campos.map((k) => ({ chave: k.chave, rotulo: k.rotulo, sufixo: k.sufixo ?? null, valor: k.tipo === 'opcao' ? k.opcoes?.find((o) => o.valor === e.parametros[k.chave])?.rotulo ?? e.parametros[k.chave] : e.parametros[k.chave] })),
    regras: d.explicar(e.parametros).regras,
  };
});

/* ---------- Criar e controlar ---------- */

const limitesDoPedido = (l: Limites, pedido: Partial<LimitesPesquisa> = {}): LimitesPesquisa => ({
  custoUsd: Math.min(pedido.custoUsd ?? l.custoPesquisaUsd, l.custoPesquisaUsd), chamadas: Math.min(pedido.chamadas ?? l.chamadasPesquisa, l.chamadasPesquisa),
  simulacoes: Math.min(pedido.simulacoes ?? l.simulacoesPesquisa, l.simulacoesPesquisa), experimentos: Math.min(pedido.experimentos ?? l.experimentosPesquisa, l.experimentosPesquisa),
  minutos: Math.min(pedido.minutos ?? l.minutosPesquisa, l.minutosPesquisa),
});

/** Pesquisas anteriores da pessoa que já abriram um teste final com os mesmos ativos e datas em comum. */
async function testesConhecidos(usuarioId: number, plano: Plano): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, nome, plano FROM agente_pesquisas WHERE usuario_id = ? AND teste_aberto_em IS NOT NULL', [usuarioId]);
  return rows.flatMap((r) => {
    const p = lerJson<Plano>(r.plano)!;
    const t = p.janelas.TESTE;
    return t.fim >= plano.janelas.TESTE.inicio && t.inicio <= plano.janelas.TESTE.fim && p.universo.some((x) => plano.universo.includes(x)) ? [`#${r.id} ${r.nome}`] : [];
  });
}

export interface PedidoPesquisa { nome: string; objetivo: string; plano: PlanoPedido; limites?: Partial<LimitesPesquisa>; origemId?: number | null }

/** Normaliza o plano (datas de verdade, limites) e grava o rascunho para a pessoa conferir. Não gasta nada. */
export async function criarPesquisa(usuarioId: number, d: PedidoPesquisa) {
  const { limites, lerCarteira } = await permissoes(usuarioId);
  const p = d.plano;
  if (p.partida.tipo === 'REAL' && !lerCarteira) throw erro(403, 'O agente não tem permissão para ler a carteira real. Libere em Ajustes ou escolha outra partida.');
  if (p.partida.tipo === 'ALOCACAO') {
    const e = validarFatias(p.partida.alocacao.map((a) => ({ tipo: 'PCT', valor: a.percentual })));
    if (e) throw erro(400, 'Os percentuais da partida passam de 100%.');
    if (new Set(p.partida.alocacao.map((a) => a.ticker)).size !== p.partida.alocacao.length) throw erro(400, 'Há ativo repetido na partida.');
  }
  const ultimo = ultimoPregaoFechado();
  const fim = p.fim && p.fim < ultimo ? p.fim : ultimo;
  if (p.inicio >= fim) throw erro(400, 'O início precisa ser anterior ao fim do período.');
  if (p.inicio < '2000-01-01') throw erro(400, 'O início não pode ser antes de 2000.');
  const plano: Plano = { ...p, fim, janelas: dividirJanelas(p.inicio, fim), limites: limitesDoPedido(limites, d.limites) };
  const composicao = await composicaoDe(p.partida);
  const extras = tickersDaComposicao(composicao).filter((t) => !plano.universo.includes(t));
  const avisos: string[] = [];
  if (p.partida.tipo === 'REAL' || p.partida.tipo === 'CENARIO') avisos.push(`Partida: ${rotuloPartida(p.partida, composicao)}.`);
  if (extras.length) avisos.push(`Ativos da partida fora do universo: ${extras.join(', ')}. As regras não compram esses ativos, mas algumas podem vendê-los.`);
  const conhecidos = await testesConhecidos(usuarioId, plano);
  if (conhecidos.length) avisos.push(`O teste final deste período já foi visto na pesquisa ${conhecidos.join(', ')}. Ele vale menos como prova independente; o acompanhamento de um cenário daqui para frente vale mais.`);
  if (p.criterios.minimoOperacoes === 0) avisos.push('Sem mínimo de operações: um resultado pode vir de um único acerto.');
  if (d.origemId) await buscarPesquisa(d.origemId, usuarioId);
  const [r] = await pool.query<ResultSetHeader>(
    'INSERT INTO agente_pesquisas (usuario_id, origem_id, nome, objetivo, plano, avisos) VALUES (?,?,?,?,?,?)', [usuarioId, d.origemId ?? null, d.nome, d.objetivo, JSON.stringify(plano), JSON.stringify(avisos)],
  );
  return detalhePesquisa(usuarioId, r.insertId);
}

export async function excluirRascunho(usuarioId: number, id: number) {
  const [r] = await pool.query<ResultSetHeader>("DELETE FROM agente_pesquisas WHERE id = ? AND usuario_id = ? AND estado = 'RASCUNHO'", [id, usuarioId]);
  if (!r.affectedRows) throw erro(409, 'Só dá para excluir pesquisas que ainda não começaram.');
}

/** Impressão do plano que a pessoa viu: se mudou, a confirmação não vale. */
export const impressaoDoPlano = (p: Pesquisa) => impressao({ objetivo: p.objetivo, plano: p.plano });

/** A pessoa confirma o plano e os limites; daí em diante o servidor trabalha sozinho. */
export async function iniciarPesquisa(usuarioId: number, id: number, vista: string) {
  const p = await buscarPesquisa(id, usuarioId);
  if (p.estado === 'ENFILEIRADA' || p.estado === 'EXECUTANDO') return detalhePesquisa(usuarioId, id);
  if (p.estado !== 'RASCUNHO') throw erro(409, 'Esta pesquisa já foi iniciada.');
  if (vista !== impressaoDoPlano(p)) throw erro(409, 'O plano mudou desde que você abriu a tela. Confira de novo.');
  await exigirAgente(usuarioId);
  await pool.query("UPDATE agente_pesquisas SET estado = 'ENFILEIRADA', etapa = 'Na fila', iniciado_em = NOW() WHERE id = ? AND estado = 'RASCUNHO'", [id]);
  await registrarEvento({ usuarioId, pesquisaId: id, tipo: 'DECISAO', nome: 'plano confirmado' });
  return detalhePesquisa(usuarioId, id);
}

/** Para no próximo ponto seguro. Na fila ou esperando dados, para na hora. */
export async function cancelarPesquisa(usuarioId: number, id: number) {
  const p = await buscarPesquisa(id, usuarioId);
  if (!['ENFILEIRADA', 'EXECUTANDO', 'AGUARDANDO_DADOS'].includes(p.estado)) throw erro(409, 'A pesquisa não está em andamento.');
  await pool.query(
    `UPDATE agente_pesquisas SET cancelar = IF(estado = 'EXECUTANDO', 1, 0), etapa = IF(estado = 'EXECUTANDO', 'Cancelando', NULL),
       concluido_em = IF(estado = 'EXECUTANDO', NULL, NOW()), estado = IF(estado = 'EXECUTANDO', 'EXECUTANDO', 'CANCELADA')
     WHERE id = ? AND estado IN ('ENFILEIRADA','EXECUTANDO','AGUARDANDO_DADOS')`, [id],
  );
  await registrarEvento({ usuarioId, pesquisaId: id, tipo: 'DECISAO', nome: 'cancelamento pedido' });
  return detalhePesquisa(usuarioId, id);
}

/** Continua de onde parou. Os limites podem aumentar, até o teto de Ajustes; o resto do plano não muda. */
export async function retomarPesquisa(usuarioId: number, id: number, limites?: Partial<LimitesPesquisa>) {
  const p = await buscarPesquisa(id, usuarioId);
  if (!['FALHOU', 'CANCELADA', 'LIMITE_ATINGIDO', 'AGUARDANDO_DADOS'].includes(p.estado)) throw erro(409, 'Só dá para retomar uma pesquisa parada.');
  const { limites: tetos } = await exigirAgente(usuarioId);
  const pedido = limitesDoPedido(tetos, limites ?? {});
  const novos = Object.fromEntries(Object.entries(p.plano.limites).map(([k, v]) => [k, Math.max(v, limites?.[k as keyof LimitesPesquisa] !== undefined ? pedido[k as keyof LimitesPesquisa] : v)]));
  await pool.query(
    `UPDATE agente_pesquisas SET estado = 'ENFILEIRADA', etapa = 'Na fila', cancelar = 0, tentativas = 0, proxima_tentativa_em = NULL, erro = NULL, concluido_em = NULL, plano = ?
     WHERE id = ? AND estado IN ('FALHOU','CANCELADA','LIMITE_ATINGIDO','AGUARDANDO_DADOS')`, [JSON.stringify({ ...p.plano, limites: novos }), id],
  );
  await registrarEvento({ usuarioId, pesquisaId: id, tipo: 'DECISAO', nome: 'retomada pedida' });
  return detalhePesquisa(usuarioId, id);
}

/* ---------- Consulta ---------- */

export async function listarPesquisas(usuarioId: number, f: { estado?: Estado; texto?: string; pagina: number; porPagina: number }) {
  const cond = ['p.usuario_id = ?'];
  const args: unknown[] = [usuarioId];
  if (f.estado) (cond.push('p.estado = ?'), args.push(f.estado));
  if (f.texto) (cond.push('(p.nome LIKE ? OR p.objetivo LIKE ?)'), args.push(`%${f.texto.replace(/[%_\\]/g, '\\$&')}%`, `%${f.texto.replace(/[%_\\]/g, '\\$&')}%`));
  const onde = cond.join(' AND ');
  const [[{ total }]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM agente_pesquisas p WHERE ${onde}`, args);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT p.id, p.nome, p.objetivo, p.estado, p.fase, p.etapa, p.cancelar, p.custo_usd, p.simulacoes, p.criado_em, p.concluido_em, p.plano,
       (SELECT COUNT(*) FROM agente_experimentos e WHERE e.pesquisa_id = p.id) AS experimentos,
       (SELECT COUNT(*) FROM agente_experimentos e WHERE e.pesquisa_id = p.id AND e.situacao IN ('VALIDADA_HISTORICAMENTE','EM_ACOMPANHAMENTO')) AS validadas,
       (SELECT COUNT(*) FROM agente_propostas a WHERE a.pesquisa_id = p.id AND a.estado = 'PENDENTE' AND a.expira_em > NOW()) AS propostas
     FROM agente_pesquisas p WHERE ${onde} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...args, f.porPagina, (f.pagina - 1) * f.porPagina],
  );
  return {
    total: Number(total), pagina: f.pagina, porPagina: f.porPagina,
    pesquisas: rows.map((r) => ({
      id: r.id, nome: r.nome, objetivo: r.objetivo, estado: r.estado as Estado, fase: r.fase, etapa: r.etapa, cancelando: !!r.cancelar, custoUsd: Number(r.custo_usd), simulacoes: r.simulacoes,
      universo: lerJson<Plano>(r.plano)!.universo, criadoEm: String(r.criado_em), concluidoEm: texto(r.concluido_em), experimentos: Number(r.experimentos), validadas: Number(r.validadas), propostasPendentes: Number(r.propostas),
    })),
  };
}

export async function detalhePesquisa(usuarioId: number, id: number) {
  const p = await buscarPesquisa(id, usuarioId);
  const [exps, [buscas], [eventos], [[snap]], [[fila]]] = await Promise.all([
    listarExperimentos(id),
    pool.query<RowDataPacket[]>('SELECT id, tipo, simulacoes, pedido, resultados, criado_em FROM agente_buscas WHERE pesquisa_id = ? ORDER BY id', [id]),
    pool.query<RowDataPacket[]>('SELECT id, tipo, nome, situacao, resumo, modelo, tokens_entrada, tokens_cache, tokens_saida, custo_usd, duracao_ms, criado_em FROM agente_eventos WHERE pesquisa_id = ? ORDER BY id DESC LIMIT 100', [id]),
    pool.query<RowDataPacket[]>('SELECT hash, manifesto FROM agente_snapshots WHERE id = ?', [p.snapshotId ?? 0]),
    pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM agente_pesquisas WHERE id < ? AND estado IN ('ENFILEIRADA','EXECUTANDO')", [id]),
  ]);
  const { usuarioId: _u, ...pesquisa } = p;
  const cenario = p.plano.partida.tipo === 'CENARIO' ? await buscarCarteira(p.plano.partida.cenarioId).then((c) => c.nome).catch(() => 'cenário excluído') : null;
  return {
    ...pesquisa, impressao: impressaoDoPlano(p), cenarioPartida: cenario, naFrente: p.estado === 'ENFILEIRADA' ? Number(fila.n) : 0,
    nomesTipos: Object.fromEntries(ESTRATEGIAS.map((e) => [e.tipo, e.nome])),
    dados: snap ? { assinatura: String(snap.hash).slice(0, 12), ...(lerJson<Record<string, unknown>>(snap.manifesto) ?? {}) } : null,
    experimentos: exps.map((e) => ({ id: e.id, numero: e.numero, nome: e.candidato.nome, hipotese: e.candidato.hipotese, situacao: e.situacao, motivos: e.motivos, tipos: e.candidato.estrategias.map((x) => x.tipo), janelas: e.resultados.janelas })),
    buscas: buscas.map((b) => {
      const pontos = lerJson<unknown[]>(b.resultados) ?? [];
      return { id: b.id, tipo: b.tipo, simulacoes: b.simulacoes, pontos: pontos.length, melhores: pontos.slice(0, 10), criadoEm: String(b.criado_em) };
    }),
    eventos: eventos.map((e) => ({
      id: e.id, tipo: e.tipo, nome: e.nome, situacao: e.situacao, resumo: e.resumo, modelo: e.modelo, tokensEntrada: e.tokens_entrada + e.tokens_cache, tokensSaida: e.tokens_saida,
      custoUsd: Number(e.custo_usd), duracaoMs: e.duracao_ms, criadoEm: String(e.criado_em),
    })),
    hoje: hojeISO(),
  };
}

/** Simulações refeitas a partir dos dados congelados: operações e curvas do experimento nas janelas já abertas. */
export async function detalheExperimento(usuarioId: number, pesquisaId: number, id: number) {
  const p = await buscarPesquisa(pesquisaId, usuarioId);
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_experimentos WHERE id = ? AND pesquisa_id = ?', [id, pesquisaId]);
  if (!r || !p.snapshotId) throw erro(404, 'Experimento não encontrado.');
  const e = mapearExperimento(r);
  const sim = new SimuladorPesquisa((await lerSnapshot(p.snapshotId)).dados, p.plano.politicas);
  const janelas = (Object.keys(e.resultados.janelas) as NomeJanela[]).map((nome) => {
    const j = p.plano.janelas[nome];
    const x = sim.simular(e.candidato, j);
    const manter = sim.simular(null, j);
    const cotas = new Map(manter.pontos.map((q) => [q.data, q.cota]));
    const base = x.pontos[0]?.cota ?? 1, baseManter = manter.pontos[0]?.cota ?? 1;
    return {
      nome, inicio: j.inicio, fim: j.fim,
      serie: amostrar(x.pontos, 200).map((q) => ({ data: q.data, candidato: q.cota / base - 1, manter: (cotas.get(q.data) ?? baseManter) / baseManter - 1 })),
      operacoes: x.operacoes.filter((o) => o.origem === 'ESTRATEGIA').map((o) => ({
        data: o.data, tipo: o.tipo, ticker: o.ticker, quantidade: o.quantidade, preco: o.preco, valor: round2(o.valor), motivo: o.motivo ?? null,
        regra: o.estrategiaId ? definicao(e.candidato.estrategias[o.estrategiaId - 1].tipo).nome : null,
      })),
      avisos: x.avisos,
    };
  });
  return {
    id: e.id, numero: e.numero, nome: e.candidato.nome, hipotese: e.candidato.hipotese, situacao: e.situacao, motivos: e.motivos, assinatura: e.assinatura.slice(0, 12), criadoEm: e.criadoEm,
    regras: descreverRegras(e.candidato), resultados: e.resultados, referencias: p.referencias, janelas,
  };
}
