/** Combinações de parâmetros para o otimizador e o combinador. */
import { valoresDoCampo } from './busca';
import { Campo, DefinicaoEstrategia } from './tipos';

export interface Combinacao {
  parametros: Record<string, unknown>;
  /** Posição de cada parâmetro variado na lista de valores (para achar vizinhos). */
  indices: Record<string, number>;
}

/**
 * Parâmetros com outra lista de ativos (a da simulação, a da carteira). "Ficar com os N melhores" não pode passar do
 * tamanho da lista: com menos ativos, fica com todos eles. Devolve null se ainda assim não fecharem.
 */
export function comAtivos(d: DefinicaoEstrategia<unknown>, parametros: Record<string, unknown>, ativos: string[]): Record<string, unknown> | null {
  const x: Record<string, unknown> = { ...parametros };
  if (Array.isArray(x.ativos)) x.ativos = ativos;
  if (typeof x.quantos === 'number' && ativos.length && x.quantos > ativos.length) x.quantos = ativos.length;
  // Alocação (ex.: 50% DIVO11 + 50% IVVB11): só os ativos da lista. O peso de quem sai vai para os que ficam, na mesma
  // proporção; se nenhum ficar, o total é dividido igualmente entre os ativos da lista.
  if (Array.isArray(x.alocacao) && ativos.length) {
    const aloc = x.alocacao as { ticker: string; percentual: number }[];
    const total = aloc.reduce((s, a) => s + a.percentual, 0);
    const ficam = aloc.filter((a) => ativos.includes(a.ticker));
    const somaFicam = ficam.reduce((s, a) => s + a.percentual, 0);
    const arred = (v: number) => Math.floor(v * 100) / 100;
    x.alocacao = ficam.length
      ? ficam.map((a) => ({ ticker: a.ticker, percentual: arred((a.percentual / somaFicam) * total) }))
      : ativos.map((t) => ({ ticker: t, percentual: arred(total / ativos.length) }));
  }
  const r = d.schema.safeParse(x);
  return r.success ? (r.data as Record<string, unknown>) : null;
}

/**
 * Parâmetros que a busca varia: os numéricos com mais de um valor sugerido, menos os marcados com `otimizar: false`
 * (os que trazem dinheiro novo, porque a busca compara estratégias com o mesmo capital, e os ajustes finos).
 */
export const camposOtimizaveis = (d: DefinicaoEstrategia<unknown>): Campo[] =>
  d.campos.filter((c) => c.tipo === 'numero' && (c.sugestoes?.length ?? 0) > 1 && c.otimizar !== false);

/**
 * Todas as combinações dos valores sugeridos dos parâmetros numéricos (os outros ficam como em `base`).
 * Acima de `maximo`, escolhe uma amostra espalhada e determinística (sempre a mesma).
 */
export function gerarCombinacoes(d: DefinicaoEstrategia<unknown>, base: Record<string, unknown>, maximo = 400): Combinacao[] {
  const variar = camposOtimizaveis(d);
  let combos: Combinacao[] = [{ parametros: { ...base }, indices: {} }];
  for (const c of variar) {
    const prox: Combinacao[] = [];
    for (const k of combos) c.sugestoes!.forEach((v, i) => prox.push({ parametros: { ...k.parametros, [c.chave]: v }, indices: { ...k.indices, [c.chave]: i } }));
    combos = prox;
  }
  // Sugestões repetidas (ou normalizadas para o mesmo valor pelo schema) não devem
  // consumir avaliações da busca nem aparecer como candidatos distintos.
  const unicas = new Map<string, Combinacao>();
  for (const k of combos) {
    const r = d.schema.safeParse(k.parametros);
    if (!r.success) continue;
    const parametros = r.data as Record<string, unknown>;
    const assinatura = JSON.stringify(parametros);
    if (!unicas.has(assinatura)) unicas.set(assinatura, { ...k, parametros });
  }
  const validas = [...unicas.values()];
  if (validas.length <= maximo) return validas;
  // amostra espalhada: passo fixo com deslocamento (determinístico)
  const passo = validas.length / maximo;
  return Array.from({ length: maximo }, (_, i) => validas[Math.floor(i * passo + passo / 2)]);
}

/** Os mesmos parâmetros com um deles um passo acima ou abaixo: mostram se o resultado depende de um ajuste exato. */
export function vizinhosDosParametros(d: DefinicaoEstrategia<unknown>, parametros: Record<string, unknown>): Record<string, unknown>[] {
  return camposOtimizaveis(d).flatMap((c) => {
    const atual = Number(parametros[c.chave]);
    const vals = valoresDoCampo(c, [atual]);
    const i = vals.indexOf(atual);
    if (i < 0) return [];
    return [vals[i - 1], vals[i + 1]].flatMap((v) => {
      const r = v === undefined ? null : d.schema.safeParse({ ...parametros, [c.chave]: v });
      return r?.success ? [r.data as Record<string, unknown>] : [];
    });
  });
}
