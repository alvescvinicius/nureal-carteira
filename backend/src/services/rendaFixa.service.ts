import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { pool } from '../db/pool';
import { ObsCdi } from '../domain/cdi';
import { evolucaoMensal, evolucaoMensalCdi, evolucaoTotal, RegistroRF, resumirTitulo, resumirTituloCdi, TituloRF } from '../domain/rendaFixa';
import { round2 } from '../domain/util';

const mapRegistro = (r: RowDataPacket): RegistroRF => ({
  id: r.id,
  tituloId: r.titulo_id,
  data: String(r.data).slice(0, 10),
  saldo: Number(r.saldo),
  rendimentoMensalPct: Number(r.rendimento_mensal_pct),
  irPct: Number(r.ir_pct),
  aporte: Number(r.aporte),
  observacao: r.observacao,
});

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

/** Primeira data de aplicação em títulos indexados ao CDI (para saber desde quando buscar o CDI). */
export async function primeiraAplicacaoCdi(): Promise<string | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT MIN(r.data) AS d FROM renda_fixa_registros r JOIN renda_fixa_titulos t ON t.id = r.titulo_id WHERE t.indexador = 'CDI'`,
  );
  return rows[0]?.d ? String(rows[0].d).slice(0, 10) : null;
}

export async function visaoRendaFixa(hoje: string) {
  const [ts] = await pool.query<RowDataPacket[]>('SELECT * FROM renda_fixa_titulos ORDER BY nome');
  const [rs] = await pool.query<RowDataPacket[]>('SELECT * FROM renda_fixa_registros ORDER BY data, id');
  const registros = rs.map(mapRegistro);
  const cdi = await listarCdi();

  const titulos = ts.map((t) => {
    const titulo: TituloRF = {
      id: t.id, nome: t.nome, instituicao: t.instituicao, tipo: t.tipo,
      indexador: t.indexador === 'CDI' ? 'CDI' : 'MANUAL',
      percentualCdi: t.percentual_cdi === null ? null : Number(t.percentual_cdi),
      isentoIr: !!t.isento_ir,
    };
    const regs = registros.filter((r) => r.tituloId === t.id);
    const ehCdi = titulo.indexador === 'CDI';
    return {
      ...titulo,
      registros: [...regs].reverse(),
      resumo: ehCdi ? resumirTituloCdi(titulo, regs, cdi, hoje) : resumirTitulo(regs, hoje),
      evolucao: ehCdi ? evolucaoMensalCdi(titulo, regs, cdi, hoje) : evolucaoMensal(regs, hoje),
    };
  });

  const comResumo = titulos.filter((t) => t.resumo);
  const soma = (f: (r: NonNullable<(typeof titulos)[number]['resumo']>) => number) =>
    round2(comResumo.reduce((s, t) => s + f(t.resumo!), 0));
  return {
    titulos,
    totais: {
      saldoHoje: soma((r) => r.saldoHoje),
      rendimentoBrutoMes: soma((r) => r.rendimentoBrutoMes),
      irMes: soma((r) => r.irMes),
      rendimentoLiquidoMes: soma((r) => r.rendimentoLiquidoMes),
      rendimentoLiquidoAcumulado: soma((r) => r.rendimentoLiquidoAcumulado),
    },
    evolucao: evolucaoTotal(titulos.map((t) => t.evolucao)),
    cdi: { ate: cdi.length ? cdi[cdi.length - 1].data : null, observacoes: cdi.length },
  };
}

export async function salvarRegistro(d: {
  tituloId?: number;
  nome?: string;
  instituicao?: string | null;
  tipo?: string;
  indexador?: 'MANUAL' | 'CDI';
  percentualCdi?: number | null;
  isentoIr?: boolean;
  data: string;
  saldo: number;
  rendimentoMensalPct: number;
  irPct: number;
  aporte: number;
  observacao?: string | null;
}): Promise<{ tituloId: number; registroId: number }> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let tituloId = d.tituloId;
    if (!tituloId) {
      const nome = (d.nome ?? '').trim();
      if (!nome) throw Object.assign(new Error('Informe o título (nome) ou escolha um existente.'), { status: 400 });
      const [ex] = await conn.query<RowDataPacket[]>('SELECT id FROM renda_fixa_titulos WHERE nome = ?', [nome]);
      if (ex.length) tituloId = ex[0].id;
      else {
        const [ins] = await conn.query<ResultSetHeader>(
          'INSERT INTO renda_fixa_titulos (nome, instituicao, tipo, indexador, percentual_cdi, isento_ir) VALUES (?,?,?,?,?,?)',
          [nome, d.instituicao ?? null, d.tipo ?? 'CDB', d.indexador ?? 'MANUAL', d.indexador === 'CDI' ? d.percentualCdi ?? 100 : null, d.isentoIr ? 1 : 0],
        );
        tituloId = ins.insertId;
      }
    } else {
      const [ex] = await conn.query<RowDataPacket[]>('SELECT id FROM renda_fixa_titulos WHERE id = ?', [tituloId]);
      if (!ex.length) throw Object.assign(new Error('Título não encontrado.'), { status: 404 });
    }
    // Mesmo título e data: atualiza o registro em vez de duplicar
    await conn.query(
      `INSERT INTO renda_fixa_registros (titulo_id, data, saldo, rendimento_mensal_pct, ir_pct, aporte, observacao)
       VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE saldo = VALUES(saldo), rendimento_mensal_pct = VALUES(rendimento_mensal_pct),
         ir_pct = VALUES(ir_pct), aporte = VALUES(aporte), observacao = VALUES(observacao)`,
      [tituloId, d.data, d.saldo, d.rendimentoMensalPct, d.irPct, d.aporte, d.observacao ?? null],
    );
    const [r] = await conn.query<RowDataPacket[]>('SELECT id FROM renda_fixa_registros WHERE titulo_id = ? AND data = ?', [tituloId, d.data]);
    await conn.commit();
    return { tituloId: tituloId!, registroId: r[0].id };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function excluirRegistro(id: number) {
  await pool.query('DELETE FROM renda_fixa_registros WHERE id = ?', [id]);
}

export async function excluirTitulo(id: number) {
  await pool.query('DELETE FROM renda_fixa_titulos WHERE id = ?', [id]); // registros saem em cascata
}

export async function atualizarTitulo(id: number, d: { nome?: string; instituicao?: string | null; tipo?: string }) {
  await pool.query(
    'UPDATE renda_fixa_titulos SET nome = COALESCE(?, nome), instituicao = COALESCE(?, instituicao), tipo = COALESCE(?, tipo) WHERE id = ?',
    [d.nome ?? null, d.instituicao ?? null, d.tipo ?? null, id],
  );
}

export async function titulo(id: number): Promise<{ indexador: string } | null> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT indexador FROM renda_fixa_titulos WHERE id = ?', [id]);
  return rows[0] ? { indexador: rows[0].indexador } : null;
}
