import mysql from 'mysql2/promise';
import { env } from '../config/env';

export const pool = mysql.createPool({
  ...env.db,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true, // DECIMAL vem como number (valores de carteira pessoal cabem em double)
  dateStrings: true, // DATE vem como 'YYYY-MM-DD', sem conversão de fuso
});

// Modo estrito: valores inválidos geram erro em vez de serem truncados/convertidos em silêncio
pool.pool.on('connection', (c) => {
  c.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO'");
});
