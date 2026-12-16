import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { env } from '../config/env';

/**
 * Migrações versionadas: aplica, em ordem, os arquivos de src/db/migrations ainda não registrados
 * em schema_migrations. Cada arquivo roda uma única vez (idempotente entre execuções).
 */
export async function migrate(): Promise<string[]> {
  const { database, ...conn } = env.db;
  const db = await mysql.createConnection({ ...conn, multipleStatements: true });
  try {
    try {
      await db.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    } catch {
      // usuário sem permissão para criar banco: assume que já existe
    }
    await db.changeUser({ database });
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      versao VARCHAR(120) PRIMARY KEY,
      aplicado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    const [rows] = await db.query<mysql.RowDataPacket[]>('SELECT versao FROM schema_migrations');
    const aplicadas = new Set(rows.map((r) => r.versao as string));
    const dir = path.join(__dirname, 'migrations');
    const arquivos = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const novas: string[] = [];

    // Trava global para duas instâncias da API não migrarem ao mesmo tempo
    await db.query("SELECT GET_LOCK('carteira_migrations', 30)");
    try {
      for (const arq of arquivos) {
        if (aplicadas.has(arq)) continue;
        const sql = fs.readFileSync(path.join(dir, arq), 'utf8');
        await db.query(sql);
        await db.query('INSERT INTO schema_migrations (versao) VALUES (?)', [arq]);
        novas.push(arq);
        console.log(`Migração aplicada: ${arq}`);
      }
    } finally {
      await db.query("SELECT RELEASE_LOCK('carteira_migrations')");
    }
    return novas;
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  migrate()
    .then((n) => {
      console.log(n.length ? 'Migrações concluídas.' : 'Banco já está atualizado.');
      process.exit(0);
    })
    .catch((e) => {
      console.error('Falha na migração:', e);
      process.exit(1);
    });
}
