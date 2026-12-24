/** Completa a seleção sem remover escolhas anteriores ou ultrapassar o limite. */
export function completarSelecao(selecionadas: number[], disponiveis: number[], limite: number): number[] {
  const resultado = [...new Set(selecionadas)].slice(0, limite);
  for (const id of disponiveis) {
    if (resultado.length >= limite) break;
    if (!resultado.includes(id)) resultado.push(id);
  }
  return resultado;
}
