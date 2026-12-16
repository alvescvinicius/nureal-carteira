/**
 * Cria um usuário ou troca a senha dele.
 *   no servidor:  docker compose -f docker-compose.prod.yml --env-file .env.producao exec backend node dist/cli/usuario.js <usuario>
 *   no seu PC:    npx tsx src/cli/usuario.ts <usuario>
 * A senha é pedida no terminal (não fica no histórico).
 */
import { createInterface } from 'node:readline';
import { migrate } from '../db/migrate';
import { pool } from '../db/pool';
import { criarOuTrocarSenha } from '../services/auth.service';

function perguntar(texto: string): Promise<string> {
  return new Promise((ok) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // esconde o que é digitado
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(texto)) process.stdout.write(s);
    };
    rl.question(texto, (r) => {
      rl.close();
      process.stdout.write('\n');
      ok(r);
    });
  });
}

async function main() {
  const usuario = process.argv[2];
  if (!usuario) throw new Error('Uso: usuario.js <nome-do-usuario>');
  await migrate();
  const senha = process.env.NOVA_SENHA || (await perguntar(`Senha para "${usuario}" (mín. 10 caracteres): `));
  const conf = process.env.NOVA_SENHA || (await perguntar('Repita a senha: '));
  if (senha !== conf) throw new Error('As senhas não conferem.');
  console.log(`Usuário "${usuario}" ${(await criarOuTrocarSenha(usuario, senha)) === 'criado' ? 'criado' : 'com senha nova (sessões antigas encerradas)'}.`);
}

main()
  .catch((e) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
