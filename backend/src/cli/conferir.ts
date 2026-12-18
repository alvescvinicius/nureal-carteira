/**
 * Confere os cenários com os dados do banco (só leitura): operações recusadas, execução em dia, cotações atrasadas,
 * história das estratégias × motor atual e cópias da carteira real × carteira real.
 *   no servidor:  docker compose -f docker-compose.prod.yml --env-file .env.producao exec backend node dist/cli/conferir.js
 */
import { pool } from '../db/pool';
import { conferirCenarios } from '../services/laboratorio.service';

async function main() {
  const r = await conferirCenarios();
  console.log(JSON.stringify(r, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
