/**
 * Fila das pesquisas, guardada no MySQL. Uma pesquisa por vez; quem trabalha renova um prazo e, se o servidor cair, o
 * prazo vence e a pesquisa volta do último ponto salvo.
 */
import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { env } from '../../config/env';
import { pool } from '../../db/pool';
import { LimiteAtingido, OPERACAO } from '../../domain/agente/politicas';
import { emTransacao } from '../laboratorio.service';
import { registrarEvento } from './consumo';
import { Cancelada } from './ferramentas';
import { conduzirPesquisa, proporValidados } from './orquestrador';
import { ErroProvedor } from './provedores/contrato';
import { FaltamDados } from './snapshot';

const PRAZO_S = 120;
const RENOVAR_MS = 30_000;
const OLHAR_CANCELAMENTO_MS = 2_000;
const INTERVALO_MS = 5_000;
/** Minutos até a próxima tentativa, conforme as falhas seguidas. */
const ESPERA_MIN = [1, 5, 15, 30, 60];

const trabalhador = randomUUID();
let ocupado = false;

/** Pega a próxima pesquisa, se nenhuma outra estiver em andamento em qualquer servidor. */
async function reivindicar(): Promise<number | null> {
  return emTransacao(async (c) => {
    const [abertas] = await c.query<RowDataPacket[]>(
      `SELECT id, estado, tentativas, (prazo_ate > NOW()) AS viva, (proxima_tentativa_em IS NULL OR proxima_tentativa_em <= NOW()) AS pronta, cancelar
       FROM agente_pesquisas WHERE estado IN ('ENFILEIRADA','EXECUTANDO') OR (estado = 'AGUARDANDO_DADOS' AND proxima_tentativa_em IS NOT NULL) ORDER BY id FOR UPDATE`,
    );
    if (abertas.some((p) => p.estado === 'EXECUTANDO' && p.viva)) return null;
    for (const p of abertas) {
      if (p.estado === 'EXECUTANDO') {
        // O servidor caiu no meio: conta como tentativa, para uma pesquisa que derruba o servidor não repetir sem fim
        if (p.cancelar) {
          await c.query("UPDATE agente_pesquisas SET estado = 'CANCELADA', cancelar = 0, etapa = NULL, concluido_em = NOW() WHERE id = ?", [p.id]);
          continue;
        }
        if (p.tentativas >= OPERACAO.tentativas) {
          await c.query("UPDATE agente_pesquisas SET estado = 'FALHOU', etapa = NULL, erro = 'A pesquisa foi interrompida várias vezes sem avançar.', concluido_em = NOW() WHERE id = ?", [p.id]);
          continue;
        }
      } else if (!p.pronta) continue;
      await c.query(
        "UPDATE agente_pesquisas SET tentativas = tentativas + 1, estado = 'EXECUTANDO', trabalhador = ?, prazo_ate = NOW() + INTERVAL ? SECOND, proxima_tentativa_em = NULL, erro = NULL WHERE id = ?",
        [trabalhador, PRAZO_S, p.id],
      );
      return p.id as number;
    }
    return null;
  });
}

/** Trabalha na próxima pesquisa até ela parar. Devolve o id, ou null se não havia o que fazer. */
export async function trabalhar(): Promise<number | null> {
  if (ocupado) return null;
  ocupado = true;
  try {
    const id = await reivindicar();
    if (id !== null) await executar(id);
    return id;
  } finally {
    ocupado = false;
  }
}

async function executar(id: number) {
  const controle = new AbortController();
  const renovar = async () => {
    const [r] = await pool.query<import('mysql2').ResultSetHeader>(
      "UPDATE agente_pesquisas SET prazo_ate = NOW() + INTERVAL ? SECOND WHERE id = ? AND trabalhador = ? AND estado = 'EXECUTANDO'", [PRAZO_S, id, trabalhador],
    );
    if (!r.affectedRows) controle.abort(new Cancelada());
  };
  const olhar = async () => {
    const [[r]] = await pool.query<RowDataPacket[]>('SELECT cancelar FROM agente_pesquisas WHERE id = ?', [id]);
    if (!r || r.cancelar) controle.abort(new Cancelada());
  };
  const calado = (f: () => Promise<void>) => () => void f().catch((e) => console.error('Agente: fila:', (e as Error).message));
  const timers = [setInterval(calado(renovar), RENOVAR_MS), setInterval(calado(olhar), OLHAR_CANCELAMENTO_MS)];
  try {
    await conduzirPesquisa(id, controle.signal, async () => {
      await pool.query('UPDATE agente_pesquisas SET tentativas = 1, prazo_ate = NOW() + INTERVAL ? SECOND WHERE id = ? AND trabalhador = ?', [PRAZO_S, id, trabalhador]);
      await olhar();
    });
  } catch (e) {
    await parar(id, controle.signal.aborted ? new Cancelada() : e);
  } finally {
    timers.forEach(clearInterval);
  }
}

async function parar(id: number, e: unknown) {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT usuario_id, tentativas FROM agente_pesquisas WHERE id = ? AND trabalhador = ?', [id, trabalhador]);
  if (!p) return;
  const fim = (estado: string, erro: string | null, esperaMin: number | null = null) => pool.query(
    `UPDATE agente_pesquisas SET estado = ?, erro = ?, etapa = NULL, cancelar = 0, prazo_ate = NULL,
       proxima_tentativa_em = IF(? IS NULL, NULL, NOW() + INTERVAL ? MINUTE), concluido_em = IF(? IS NULL, NOW(), NULL) WHERE id = ? AND trabalhador = ?`,
    [estado, erro?.slice(0, 500) ?? null, esperaMin, esperaMin, esperaMin, id, trabalhador],
  );
  const espera = p.tentativas < OPERACAO.tentativas ? ESPERA_MIN[Math.min(p.tentativas, ESPERA_MIN.length) - 1] : null;
  const mensagem = (e as Error).message;
  const status = (e as { status?: number }).status;
  let estado: string;
  if (e instanceof Cancelada) await fim((estado = 'CANCELADA'), null);
  else if (e instanceof LimiteAtingido) {
    await proporValidados(id); // o que já passou no teste final não se perde
    await fim((estado = 'LIMITE_ATINGIDO'), mensagem);
  }
  else if (e instanceof FaltamDados) await fim((estado = 'AGUARDANDO_DADOS'), mensagem, espera && espera * 10);
  else if (e instanceof ErroProvedor && e.temporario && espera) await fim((estado = 'ENFILEIRADA'), mensagem, espera);
  else if (e instanceof ErroProvedor || (status && status < 500)) await fim((estado = 'FALHOU'), mensagem);
  else {
    console.error(`Agente: a pesquisa ${id} parou por erro interno:`, e);
    await fim((estado = espera ? 'ENFILEIRADA' : 'FALHOU'), 'Erro interno do servidor.', espera);
  }
  await registrarEvento({ usuarioId: p.usuario_id, pesquisaId: id, tipo: 'ESTADO', nome: estado, situacao: estado === 'FALHOU' ? 'ERRO' : 'OK', resumo: e instanceof Cancelada ? null : mensagem });
}

export function agendarPesquisas() {
  if (!env.agente.habilitado) return;
  const vez = () => void trabalhar().catch((e) => console.error('Agente: fila:', (e as Error).message));
  setInterval(vez, INTERVALO_MS).unref();
}
