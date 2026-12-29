/** Conversa com o agente. A memória é da Nureal: trocar de provedor não perde nada. Só ferramentas de leitura. */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../db/pool';
import { LimiteAtingido, OPERACAO } from '../../domain/agente/politicas';
import { exigirAgente, lerJson } from './config';
import { chamarModelo } from './consumo';
import { ContextoFerramenta, executarFerramenta, ferramentasDe, paraModelo } from './ferramentas';
import { instrucaoChat } from './instrucao';
import { buscarPesquisa } from './pesquisas';
import { ErroProvedor, Mensagem } from './provedores/contrato';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const PARADA_MIN = 10;

export async function listarConversas(usuarioId: number) {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, titulo, pesquisa_id, atualizado_em FROM agente_conversas WHERE usuario_id = ? ORDER BY atualizado_em DESC, id DESC LIMIT 50', [usuarioId]);
  return rows.map((r) => ({ id: r.id, titulo: r.titulo, pesquisaId: r.pesquisa_id, atualizadoEm: String(r.atualizado_em) }));
}

async function exigirConversa(usuarioId: number, id: number) {
  const [[c]] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_conversas WHERE id = ? AND usuario_id = ?', [id, usuarioId]);
  if (!c) throw erro(404, 'Conversa não encontrada.');
  return c;
}

export async function lerConversa(usuarioId: number, id: number) {
  const c = await exigirConversa(usuarioId, id);
  // Resposta que ficou no caminho porque o servidor reiniciou
  await pool.query("UPDATE agente_mensagens SET situacao = 'FALHOU', texto = 'A resposta foi interrompida. Envie de novo.' WHERE conversa_id = ? AND situacao = 'RESPONDENDO' AND criado_em < NOW() - INTERVAL ? MINUTE", [id, PARADA_MIN]);
  const [ms] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_mensagens WHERE conversa_id = ? ORDER BY id DESC LIMIT 100', [id]);
  return {
    id: c.id, titulo: c.titulo, pesquisaId: c.pesquisa_id,
    mensagens: ms.reverse().map((m) => ({ id: m.id, autor: m.autor, situacao: m.situacao, texto: m.texto, consultas: lerJson<{ nome: string; erro: boolean }[]>(m.consultas) ?? [], modelo: m.modelo, criadoEm: String(m.criado_em) })),
  };
}

export async function excluirConversa(usuarioId: number, id: number) {
  await exigirConversa(usuarioId, id);
  await pool.query('DELETE FROM agente_conversas WHERE id = ?', [id]);
}

/** Grava a pergunta e responde em segundo plano; a tela acompanha pela conversa. */
export async function enviarMensagem(usuarioId: number, d: { conversaId?: number; pesquisaId?: number | null; texto: string }) {
  await exigirAgente(usuarioId);
  if (d.pesquisaId) await buscarPesquisa(d.pesquisaId, usuarioId);
  const [[aberta]] = await pool.query<RowDataPacket[]>(
    "SELECT m.id FROM agente_mensagens m JOIN agente_conversas c ON c.id = m.conversa_id WHERE c.usuario_id = ? AND m.situacao = 'RESPONDENDO' AND m.criado_em >= NOW() - INTERVAL ? MINUTE LIMIT 1", [usuarioId, PARADA_MIN],
  );
  if (aberta) throw erro(409, 'Espere a resposta anterior terminar.');
  let id = d.conversaId;
  if (id) await exigirConversa(usuarioId, id);
  else {
    const titulo = d.texto.replace(/\s+/g, ' ').slice(0, 80);
    id = (await pool.query<ResultSetHeader>('INSERT INTO agente_conversas (usuario_id, pesquisa_id, titulo) VALUES (?,?,?)', [usuarioId, d.pesquisaId ?? null, titulo]))[0].insertId;
  }
  await pool.query("INSERT INTO agente_mensagens (conversa_id, autor, texto) VALUES (?, 'PESSOA', ?)", [id, d.texto]);
  const [r] = await pool.query<ResultSetHeader>("INSERT INTO agente_mensagens (conversa_id, autor, situacao, texto) VALUES (?, 'AGENTE', 'RESPONDENDO', '')", [id]);
  await pool.query('UPDATE agente_conversas SET atualizado_em = NOW() WHERE id = ?', [id]);
  const resposta = responder(usuarioId, id, r.insertId).catch((e) => console.error('Agente: conversa:', (e as Error).message));
  return { conversaId: id, resposta };
}

async function responder(usuarioId: number, conversaId: number, mensagemId: number) {
  const consultas: { nome: string; erro: boolean }[] = [];
  let modelo: { provedor: string; modelo: string } | null = null;
  const gravar = (situacao: 'PRONTA' | 'FALHOU', texto: string) => pool.query(
    'UPDATE agente_mensagens SET situacao = ?, texto = ?, consultas = ?, provedor = ?, modelo = ? WHERE id = ?', [situacao, texto, JSON.stringify(consultas), modelo?.provedor ?? null, modelo?.modelo ?? null, mensagemId],
  );
  try {
    const { conexao, lerCarteira } = await exigirAgente(usuarioId);
    modelo = conexao;
    const [[c]] = await pool.query<RowDataPacket[]>('SELECT pesquisa_id FROM agente_conversas WHERE id = ?', [conversaId]);
    const [ms] = await pool.query<RowDataPacket[]>("SELECT autor, texto FROM agente_mensagens WHERE conversa_id = ? AND situacao = 'PRONTA' AND id < ? ORDER BY id DESC LIMIT ?", [conversaId, mensagemId, OPERACAO.historicoChat]);
    const mensagens: Mensagem[] = [];
    for (const m of ms.reverse()) {
      const anterior = mensagens.at(-1);
      if (m.autor === 'AGENTE') {
        if (anterior?.papel === 'pessoa') mensagens.push({ papel: 'modelo', texto: m.texto, chamadas: [] });
      } else if (anterior?.papel === 'pessoa') anterior.texto += `\n\n${m.texto}`; // a resposta anterior falhou
      else mensagens.push({ papel: 'pessoa', texto: m.texto });
    }
    if (c.pesquisa_id) {
      const primeira = mensagens[0] as Extract<Mensagem, { papel: 'pessoa' }>;
      primeira.texto = `[Conversa aberta na pesquisa ${c.pesquisa_id}. Consulte-a com consultar_pesquisa.]\n\n${primeira.texto}`;
    }
    const ctx: ContextoFerramenta = { usuarioId, lerCarteira, conversaId };
    const ferramentas = paraModelo(ferramentasDe(ctx));
    const sinal = AbortSignal.timeout((PARADA_MIN - 1) * 60_000);
    for (let rodada = 0; ; rodada++) {
      const ultima = rodada >= OPERACAO.rodadasChat;
      const { resposta } = await chamarModelo(conexao, { sistema: instrucaoChat, mensagens, ferramentas }, { sinal, conversaId });
      if (resposta.fim === 'RECUSADA') return void (await gravar('FALHOU', 'O modelo não quis responder a esta mensagem.'));
      if (!resposta.chamadas.length) return void (await gravar('PRONTA', (resposta.texto || 'O modelo não escreveu uma resposta.') + (resposta.fim === 'CORTADA' ? '\n\n(Resposta cortada por tamanho.)' : '')));
      if (ultima) return void (await gravar('FALHOU', 'A resposta precisou de consultas demais. Divida a pergunta.'));
      mensagens.push({ papel: 'modelo', texto: resposta.texto, chamadas: resposta.chamadas, original: { provedor: conexao.provedor, modelo: conexao.modelo, conteudo: resposta.original } });
      const resultados = [];
      for (const [i, ch] of resposta.chamadas.entries()) {
        const r = i < OPERACAO.chamadasPorResposta ? await executarFerramenta(ch, ctx) : { id: ch.id, nome: ch.nome, erro: true, conteudo: 'Ferramentas demais numa resposta.' };
        consultas.push({ nome: r.nome, erro: r.erro });
        resultados.push(r);
      }
      mensagens.push({ papel: 'ferramentas', resultados });
    }
  } catch (e) {
    const claro = e instanceof LimiteAtingido || e instanceof ErroProvedor || ((e as { status?: number }).status ?? 500) < 500;
    if (!claro) console.error('Agente: conversa:', e);
    await gravar('FALHOU', claro ? (e as Error).message : 'Erro interno do servidor. Tente de novo.');
  }
}
