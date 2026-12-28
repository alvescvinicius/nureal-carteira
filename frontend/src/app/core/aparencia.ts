import { computed, signal } from '@angular/core';

export type Tema = 'sistema' | 'claro' | 'escuro';
export const TEMAS: { id: Tema; rotulo: string }[] = [
  { id: 'sistema', rotulo: 'Automático' }, { id: 'claro', rotulo: 'Claro' }, { id: 'escuro', rotulo: 'Escuro' },
];

/** A mesma chave e a mesma regra do script no index.html, que aplica o tema antes da primeira pintura. */
const CHAVE = 'nureal.tema';
const COR_BARRA = { claro: '#f4f6f3', escuro: '#090a0a' };

export function lerTema(valor: string | null): Tema {
  return valor === 'claro' || valor === 'escuro' ? valor : 'sistema';
}
export function resolverTema(tema: Tema, sistemaClaro: boolean): 'claro' | 'escuro' {
  return tema === 'sistema' ? (sistemaClaro ? 'claro' : 'escuro') : tema;
}

const midia = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const guardado = (() => {
  try { return lerTema(localStorage.getItem(CHAVE)); } catch { return 'sistema' as Tema; }
})();

const escolhido = signal<Tema>(guardado);
const sistemaClaro = signal(midia?.matches ?? false);

/** Escolha da pessoa: seguir o aparelho, sempre claro ou sempre escuro. */
export const tema = escolhido.asReadonly();
/** O tema que está na tela agora. Quem lê cores do CSS (gráficos) depende deste signal para redesenhar. */
export const temaAtivo = computed(() => resolverTema(escolhido(), sistemaClaro()));

/** O atributo muda antes do signal: quem reage ao signal já lê as cores novas. */
function aplicar(t: 'claro' | 'escuro') {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset['tema'] = t;
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')?.setAttribute('content', COR_BARRA[t]);
}

export function escolherTema(t: Tema) {
  aplicar(resolverTema(t, sistemaClaro()));
  escolhido.set(t);
  try { localStorage.setItem(CHAVE, t); } catch { /* modo privado do navegador: vale só nesta aba */ }
}

aplicar(resolverTema(guardado, sistemaClaro()));
midia?.addEventListener('change', (e) => {
  aplicar(resolverTema(escolhido(), e.matches));
  sistemaClaro.set(e.matches);
});
