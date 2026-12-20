import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool';
import { ObsCdi } from '../domain/cdi';

export async function listarCdi(): Promise<ObsCdi[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT data, valor FROM cdi_diario ORDER BY data');
  return rows.map((r) => ({ data: String(r.data).slice(0, 10), valor: Number(r.valor) }));
}

export async function salvarCdi(obs: ObsCdi[]) {
  const LOTE = 1000;
  for (let i = 0; i < obs.length; i += LOTE) {
    const parte = obs.slice(i, i + LOTE);
    await pool.query(
      `INSERT INTO cdi_diario (data, valor) VALUES ${parte.map(() => '(?,?)').join(',')} ON DUPLICATE KEY UPDATE valor = VALUES(valor)`,
      parte.flatMap((o) => [o.data, o.valor]),
    );
  }
}

