/** Simulações salvas: guardam o grupo de estratégias testado e o resultado, para rever e para criar cenários. */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import type { ConfigBacktest } from '../domain/backtest';
import { congelarConfig, resumirSimulacao } from '../domain/simulacao';
import { backtest, resolverInicio } from './backtest.service';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

type Resultado = Awaited<ReturnType<typeof backtest>>;
type Resumo = ReturnType<typeof resumirSimulacao<Resultado['comEstrategias']['metricas']>>;

async function calcular(config: ConfigBacktest) {
  if (!config.versaoIds.length) throw erro(400, 'Escolha ao menos uma estratégia antes de salvar.');
  const r = await backtest({ ...config, inicio: resolverInicio(config) });
  return { config: congelarConfig(config, r.estrategias), resumo: resumirSimulacao(r), resultado: r };
}

async function exigirNomeLivre(nome: string, id = 0) {
  const [dup] = await pool.query<RowDataPacket[]>('SELECT id FROM simulacoes WHERE nome = ? AND id <> ?', [nome, id]);
  if (dup.length) throw erro(409, `Já existe uma simulação chamada "${nome}".`);
}

/** Lista com o resumo de cada uma. `desativadas`: estratégias do grupo que hoje não podem entrar em cenários. */
export async function listarSimulacoes() {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, nome, config, resumo, criado_em, calculado_em FROM simulacoes ORDER BY criado_em DESC, id DESC');
  const [inativas] = await pool.query<RowDataPacket[]>('SELECT v.id FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE e.ativa = 0');
  const fora = new Set(inativas.map((x) => Number(x.id)));
  return rows.map((r) => {
    const resumo = json<Resumo>(r.resumo);
    return {
      id: Number(r.id), nome: String(r.nome), config: json<ConfigBacktest>(r.config), ...resumo, criadoEm: String(r.criado_em), calculadoEm: String(r.calculado_em),
      desativadas: resumo.estrategias.filter((e) => fora.has(e.versaoId)).map((e) => `${e.codigo ?? ''} ${e.nome}`.trim()),
    };
  });
}

export async function detalheSimulacao(id: number) {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT id, nome, config, resultado, calculado_em FROM simulacoes WHERE id = ?', [id]);
  if (!r) throw erro(404, 'Simulação não encontrada.');
  return { id: Number(r.id), nome: String(r.nome), config: json<ConfigBacktest>(r.config), calculadoEm: String(r.calculado_em), resultado: json<Resultado>(r.resultado) };
}

export async function salvarSimulacao(nome: string, config: ConfigBacktest) {
  await exigirNomeLivre(nome);
  const c = await calcular(config);
  const [r] = await pool.query<ResultSetHeader>('INSERT INTO simulacoes (nome, config, resumo, resultado) VALUES (?,?,?,?)', [
    nome, JSON.stringify(c.config), JSON.stringify(c.resumo), JSON.stringify(c.resultado),
  ]);
  return { id: r.insertId };
}

/** Renomeia, troca a configuração ou, com `recalcular`, refaz o teste com as cotações de hoje. */
export async function atualizarSimulacao(id: number, d: { nome?: string; config?: ConfigBacktest; recalcular?: boolean }) {
  const [[atual]] = await pool.query<RowDataPacket[]>('SELECT config FROM simulacoes WHERE id = ?', [id]);
  if (!atual) throw erro(404, 'Simulação não encontrada.');
  if (d.nome) await exigirNomeLivre(d.nome, id);
  const c = d.config || d.recalcular ? await calcular(d.config ?? json<ConfigBacktest>(atual.config)) : null;
  if (d.nome) await pool.query('UPDATE simulacoes SET nome = ? WHERE id = ?', [d.nome, id]);
  if (c) await pool.query('UPDATE simulacoes SET config = ?, resumo = ?, resultado = ?, calculado_em = NOW() WHERE id = ?', [JSON.stringify(c.config), JSON.stringify(c.resumo), JSON.stringify(c.resultado), id]);
  return { id };
}

export async function excluirSimulacao(id: number) {
  await pool.query('DELETE FROM simulacoes WHERE id = ?', [id]);
}
