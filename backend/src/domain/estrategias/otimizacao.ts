/** Combinações de parâmetros para o otimizador e o combinador. */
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
  const x: Record<string, unknown> = { ...parametros, ativos };
  if (typeof x.quantos === 'number' && ativos.length && x.quantos > ativos.length) x.quantos = ativos.length;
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
  const validas = combos.filter((k) => d.schema.safeParse(k.parametros).success);
  if (validas.length <= maximo) return validas;
  // amostra espalhada: passo fixo com deslocamento (determinístico)
  const passo = validas.length / maximo;
  return Array.from({ length: maximo }, (_, i) => validas[Math.floor(i * passo + passo / 2)]);
}
