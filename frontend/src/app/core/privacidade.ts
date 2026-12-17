import { signal } from '@angular/core';

const CHAVE = 'nureal.valoresOcultos';
const lido = (() => {
  try {
    return localStorage.getItem(CHAVE) === '1';
  } catch {
    return false;
  }
})();

/**
 * Modo discreto (botão do olho): esconde valores em R$ e quantidades, mantendo os percentuais.
 * Fica guardado no aparelho, então continua ligado ao reabrir o app.
 */
export const valoresOcultos = signal(lido);

export function alternarValoresOcultos() {
  const v = !valoresOcultos();
  valoresOcultos.set(v);
  try {
    localStorage.setItem(CHAVE, v ? '1' : '0');
  } catch {
    /* modo privado do navegador: vale só nesta aba */
  }
}

/** O que aparece no lugar de um valor escondido. */
export const OCULTO = 'R$ ••••';
export const OCULTO_QTD = '•••';
