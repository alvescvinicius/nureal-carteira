/**
 * Resultado de `p` se vier em até `ms`; senão `null`, e `p` continua em segundo plano. `p` não deve rejeitar depois do
 * prazo sem tratamento próprio: o erro tardio é ignorado aqui.
 */
export async function esperarNoMaximo<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const prazo = new Promise<null>((ok) => {
    timer = setTimeout(() => ok(null), ms);
  });
  p.catch(() => undefined);
  try {
    return await Promise.race([p, prazo]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uma tarefa por vez, na ordem dos pedidos (a brapi só aceita uma requisição simultânea e ~20 por minuto). Quando uma
 * tarefa é recusada pelo limite, `pausar` faz as seguintes desistirem na hora (`null`) até a janela renovar.
 */
export class FilaUnica {
  private ultima: Promise<unknown> = Promise.resolve();
  private pausadaAte = 0;

  executar<T>(tarefa: () => Promise<T>): Promise<T | null> {
    const vez = this.ultima.then(() => (Date.now() < this.pausadaAte ? null : tarefa()));
    this.ultima = vez.catch(() => undefined);
    return vez;
  }

  pausar(ms: number) {
    this.pausadaAte = Date.now() + ms;
  }
}

/** Pedidos iguais feitos enquanto o primeiro não terminou recebem o mesmo resultado. */
export function umaPorVez<T>(fn: () => Promise<T>): () => Promise<T> {
  let emAndamento: Promise<T> | null = null;
  return () => (emAndamento ??= fn().finally(() => {
    emAndamento = null;
  }));
}
