import { describe, expect, it } from 'vitest';
import { esperarNoMaximo, FilaUnica, umaPorVez } from '../src/services/fila';

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('fila de buscas e espera limitada', () => {
  it('a tela não espera além do prazo, e o trabalho continua', async () => {
    let terminou = false;
    const t0 = Date.now();
    const lento = dormir(200).then(() => { terminou = true; return 1; });
    expect(await esperarNoMaximo(lento, 20)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(150);
    await lento;
    expect(terminou).toBe(true);
    expect(await esperarNoMaximo(Promise.resolve(7), 20)).toBe(7);
  });

  it('roda uma tarefa por vez, e um erro não trava as próximas', async () => {
    const f = new FilaUnica();
    let ativas = 0;
    let maximo = 0;
    const tarefa = async () => { maximo = Math.max(maximo, ++ativas); await dormir(5); ativas--; return 'ok'; };
    const falha = f.executar(async () => { throw new Error('x'); });
    const r = Promise.all([f.executar(tarefa), f.executar(tarefa), f.executar(tarefa)]);
    await expect(falha).rejects.toThrow('x');
    expect(await r).toEqual(['ok', 'ok', 'ok']);
    expect(maximo).toBe(1);
  });

  it('em pausa, desiste sem chamar a tarefa', async () => {
    const f = new FilaUnica();
    let chamadas = 0;
    await f.executar(async () => { chamadas++; f.pausar(40); });
    expect(await f.executar(async () => ++chamadas)).toBeNull();
    expect(chamadas).toBe(1);
    await dormir(60);
    expect(await f.executar(async () => ++chamadas)).toBe(2);
  });

  it('cliques repetidos compartilham a mesma execução', async () => {
    let n = 0;
    const g = umaPorVez(async () => { await dormir(5); return ++n; });
    expect(await Promise.all([g(), g(), g()])).toEqual([1, 1, 1]);
    expect(await g()).toBe(2);
  });
});
