/**
 * Confere os cenários com os dados do banco (só leitura): operações recusadas, execução em dia, cotações atrasadas,
 * história das estratégias × motor atual, cópias da carteira real × carteira real e, com "backtests", o backtest do
 * cartão de cada cenário refeito por uma conta independente.
 *   no servidor:  docker compose ... exec backend node dist/cli/conferir.js [backtests]
 */
import { pool } from '../db/pool';
import { conferirCenarios } from '../services/laboratorio.service';
import { conferirBacktests } from '../services/backtest.service';

async function main() {
  const r = process.argv[2] === 'backtests' ? await conferirBacktests() : await conferirCenarios();
  console.log(JSON.stringify(r, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
