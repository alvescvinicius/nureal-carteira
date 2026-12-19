/**
 * Login: senha com hash, sessão assinada, bloqueio por tentativas e proteção da API.
 * A parte com MySQL roda com RUN_DB_TESTS=1.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.LOGIN_OBRIGATORIO = 'true';
process.env.SESSAO_SEGREDO = 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres';
process.env.COOKIE_SEGURO = 'false';

const ATIVO = process.env.RUN_DB_TESTS === '1';

describe('senha e sessão', () => {
  it('hash scrypt confere só com a senha certa e muda a cada vez (sal)', async () => {
    const { hashSenha, conferirSenha } = await import('../src/services/auth.service');
    const h1 = await hashSenha('senha-boa-123');
    const h2 = await hashSenha('senha-boa-123');
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('scrypt$')).toBe(true);
    expect(await conferirSenha('senha-boa-123', h1)).toBe(true);
    expect(await conferirSenha('senha-errada', h1)).toBe(false);
  });

  it('token assinado: adulterar ou vencer invalida', async () => {
    const { criarToken, lerToken } = await import('../src/services/auth.service');
    const { token } = criarToken({ id: 7, usuario: 'ana', v: 1 });
    expect(lerToken(token)).toMatchObject({ id: 7, usuario: 'ana', v: 1 });
    const [corpo, ass] = token.split('.');
    const falso = Buffer.from(JSON.stringify({ id: 1, usuario: 'admin', v: 1, exp: 9e9 })).toString('base64url');
    expect(lerToken(`${falso}.${ass}`)).toBeNull();
    const trocada = ass[0] === 'x' ? 'y' : 'x'; // trocar por ela mesma não adulteraria nada (falhava 1 vez em 64)
    expect(lerToken(`${corpo}.${trocada}${ass.slice(1)}`)).toBeNull();
    const vencido = Buffer.from(JSON.stringify({ id: 7, usuario: 'ana', v: 1, exp: 1 })).toString('base64url');
    expect(lerToken(vencido + '.' + ass)).toBeNull();
  });
});

describe.skipIf(!ATIVO)('API protegida por login (MySQL)', () => {
  let base = '';
  let fechar: () => void = () => {};
  beforeAll(async () => {
    const { migrate } = await import('../src/db/migrate');
    await migrate();
    const { pool } = await import('../src/db/pool');
    await pool.query("DELETE FROM usuarios WHERE usuario LIKE 'teste-%'");
    const { criarOuTrocarSenha } = await import('../src/services/auth.service');
    await criarOuTrocarSenha('teste-ana', 'senha-muito-boa-1');
    const { criarApp } = await import('../src/app');
    const srv = criarApp().listen(0);
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api`;
    fechar = () => srv.close();
  });
  afterAll(() => fechar());

  const entrar = (usuario: string, senha: string) =>
    fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario, senha }) });

  it('sem sessão: 401 na API, mas health e /auth/eu respondem', async () => {
    expect((await fetch(`${base}/laboratorio/carteiras`)).status).toBe(401);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect(await (await fetch(`${base}/auth/eu`)).json()).toEqual({ exigido: true, usuario: null });
  });

  it('login certo dá cookie HttpOnly que libera a API; senha errada não', async () => {
    expect((await entrar('teste-ana', 'errada-errada')).status).toBe(401);
    const r = await entrar('teste-ana', 'senha-muito-boa-1');
    expect(r.status).toBe(200);
    const cookie = r.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    const c = cookie.split(';')[0];
    expect((await fetch(`${base}/laboratorio/carteiras`, { headers: { cookie: c } })).status).toBe(200);
    expect(await (await fetch(`${base}/auth/eu`, { headers: { cookie: c } })).json()).toEqual({ exigido: true, usuario: 'teste-ana' });
  });

  it('trocar a senha derruba as sessões antigas', async () => {
    const c = (await entrar('teste-ana', 'senha-muito-boa-1')).headers.get('set-cookie')!.split(';')[0];
    const { criarOuTrocarSenha } = await import('../src/services/auth.service');
    await criarOuTrocarSenha('teste-ana', 'outra-senha-boa-2');
    expect((await fetch(`${base}/laboratorio/carteiras`, { headers: { cookie: c } })).status).toBe(401);
  });

  it('bloqueia depois de muitas tentativas erradas', async () => {
    let ultimo = 0;
    for (let i = 0; i < 9; i++) ultimo = (await entrar('teste-bia', 'nada-nada-nada')).status;
    expect(ultimo).toBe(429);
  });
});
