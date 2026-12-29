/** Orçamento, consumo e trilha de auditoria. Toda chamada a um provedor passa por `chamarModelo`. */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../db/pool';
import { custoUsd, IdProvedor, LimiteAtingido, OPERACAO, reservaUsd, Uso } from '../../domain/agente/politicas';
import { ErroProvedor, PedidoModelo, RespostaModelo } from './provedores/contrato';
import { provedor } from './provedores/registro';

export interface Evento {
  usuarioId: number;
  pesquisaId?: number | null;
  conversaId?: number | null;
  tipo: 'MODELO' | 'FERRAMENTA' | 'ESTADO' | 'DECISAO';
  nome: string;
  situacao?: 'OK' | 'ERRO' | 'NEGADA';
  resumo?: string | null;
  provedor?: string;
  modelo?: string;
  uso?: Uso;
  custo?: number;
  duracaoMs?: number;
}

export async function registrarEvento(e: Evento): Promise<void> {
  const u = e.uso ?? { entrada: 0, cache: 0, gravadosCache: 0, saida: 0 };
  await pool.query<ResultSetHeader>(
    `INSERT INTO agente_eventos (usuario_id, pesquisa_id, conversa_id, tipo, nome, situacao, resumo, provedor, modelo, tokens_entrada, tokens_cache, tokens_saida, custo_usd, duracao_ms)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [e.usuarioId, e.pesquisaId ?? null, e.conversaId ?? null, e.tipo, e.nome.slice(0, 100), e.situacao ?? 'OK', e.resumo?.slice(0, 500) ?? null, e.provedor ?? null, e.modelo ?? null,
      u.entrada + u.gravadosCache, u.cache, u.saida, e.custo ?? 0, Math.round(e.duracaoMs ?? 0)],
  );
}

export interface ConsumoMes { custoUsd: number; chamadas: number; tokensEntrada: number; tokensSaida: number }
export async function consumoDoMes(usuarioId: number): Promise<ConsumoMes> {
  const [[r]] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(custo_usd), 0) AS custo, COUNT(*) AS n, COALESCE(SUM(tokens_entrada + tokens_cache), 0) AS entrada, COALESCE(SUM(tokens_saida), 0) AS saida
     FROM agente_eventos WHERE usuario_id = ? AND tipo = 'MODELO' AND criado_em >= DATE_FORMAT(NOW(), '%Y-%m-01')`,
    [usuarioId],
  );
  return { custoUsd: Number(r.custo), chamadas: Number(r.n), tokensEntrada: Number(r.entrada), tokensSaida: Number(r.saida) };
}

export interface Conexao { usuarioId: number; provedor: IdProvedor; modelo: string; chave: string; limiteMensalUsd: number }

/** Quanto as chamadas em andamento de cada pessoa ainda podem custar: duas ao mesmo tempo não furam o limite do mês. */
const reservado = new Map<number, number>();
const dolar = (v: number) => `US$ ${v.toFixed(2).replace('.', ',')}`;
const esperar = (ms: number, sinal: AbortSignal) => new Promise<void>((ok, falha) => {
  const t = setTimeout(ok, ms);
  sinal.addEventListener('abort', () => (clearTimeout(t), falha(new ErroProvedor('cancelada'))), { once: true });
});

/**
 * Chama o modelo dentro do orçamento e registra o consumo. Repete sozinha só em falha passageira, até 2 vezes.
 * `restanteUsd`: quanto a pesquisa ainda pode gastar.
 */
export async function chamarModelo(
  c: Conexao, pedido: Omit<PedidoModelo, 'modelo' | 'maximoTokens'>,
  o: { sinal: AbortSignal; pesquisaId?: number; conversaId?: number; restanteUsd?: number; maximoTokens?: number },
): Promise<{ resposta: RespostaModelo; custo: number }> {
  const p = provedor(c.provedor);
  const corpo: PedidoModelo = { ...pedido, modelo: c.modelo, maximoTokens: o.maximoTokens ?? OPERACAO.tokensResposta };
  const reserva = reservaUsd(c.provedor, c.modelo, JSON.stringify([pedido.sistema, pedido.mensagens, pedido.ferramentas]).length);
  if (o.restanteUsd !== undefined && reserva > o.restanteUsd) {
    throw new LimiteAtingido(`A próxima chamada pode custar até ${dolar(reserva)} e restam ${dolar(Math.max(0, o.restanteUsd))} no limite da pesquisa.`);
  }
  for (let tentativa = 0; ; tentativa++) {
    const gasto = (await consumoDoMes(c.usuarioId)).custoUsd + (reservado.get(c.usuarioId) ?? 0);
    if (gasto + reserva > c.limiteMensalUsd) throw new LimiteAtingido(`O limite do mês é ${dolar(c.limiteMensalUsd)} e já foram usados ${dolar(gasto)}. Ajuste em Ajustes ou espere o próximo mês.`);
    reservado.set(c.usuarioId, (reservado.get(c.usuarioId) ?? 0) + reserva);
    const t0 = performance.now();
    const evento = { usuarioId: c.usuarioId, pesquisaId: o.pesquisaId, conversaId: o.conversaId, tipo: 'MODELO' as const, nome: 'resposta', provedor: c.provedor, modelo: c.modelo };
    try {
      const resposta = await p.responder(c.chave, corpo, AbortSignal.any([o.sinal, AbortSignal.timeout(OPERACAO.tempoChamadaMs)]));
      const custo = custoUsd(c.provedor, c.modelo, resposta.uso);
      await registrarEvento({ ...evento, uso: resposta.uso, custo, duracaoMs: performance.now() - t0, resumo: resposta.fim });
      return { resposta, custo };
    } catch (e) {
      const erro = e instanceof ErroProvedor ? e : new ErroProvedor('indisponivel');
      if (!(e instanceof ErroProvedor)) console.error('Agente: falha na chamada ao provedor:', (e as Error).name);
      // Interrompida no meio, a chamada pode ter sido cobrada: conta o pior caso no orçamento
      const custo = erro.tipo === 'tempo' || erro.tipo === 'cancelada' ? reserva : 0;
      await registrarEvento({ ...evento, situacao: 'ERRO', resumo: erro.message, custo, duracaoMs: performance.now() - t0 });
      if (!erro.temporario || erro.tipo === 'tempo' || tentativa >= 2 || (erro.esperarMs ?? 0) > 60_000) throw erro;
      await esperar(erro.esperarMs ?? 2_000 * 4 ** tentativa, o.sinal);
    } finally {
      reservado.set(c.usuarioId, Math.max(0, (reservado.get(c.usuarioId) ?? 0) - reserva));
    }
  }
}
