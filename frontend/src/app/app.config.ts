import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { LocationStrategy } from '@angular/common';
import { ApplicationConfig, inject, provideBrowserGlobalErrorListeners } from '@angular/core';
import { NavigationError, provideRouter, withComponentInputBinding, withNavigationErrorHandler, withViewTransitions } from '@angular/router';
import { routes } from './app.routes';
import { recarregarAposGravacao } from './core/atualizacao';
import { sessaoExpiradaInterceptor } from './core/auth';

/**
 * Aba aberta numa versão antiga: depois de uma publicação, os arquivos das telas mudam de nome e o pedido do antigo dá 404.
 * Recarrega a página uma vez, já no endereço pedido (a marca na sessionStorage evita recarregar em laço).
 */
/** Limpa quando uma tela abre bem (app.ts), para a próxima publicação também recarregar sozinha. */
export const MARCA_RECARGA = 'recarregou-versao-nova';

function recarregarSeVersaoAntiga(e: NavigationError) {
  const msg = String((e.error as Error)?.message ?? e.error ?? '');
  if (!/dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(msg)) return;
  if (sessionStorage.getItem(MARCA_RECARGA) === e.url) return;
  sessionStorage.setItem(MARCA_RECARGA, e.url);
  // Publicado num subcaminho (/carteira/): o endereço completo vem da estratégia de rotas
  location.assign(inject(LocationStrategy).prepareExternalUrl(e.url));
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch(), withInterceptors([sessaoExpiradaInterceptor, recarregarAposGravacao])),
    // Troca de tela animada (View Transitions API); o estilo fica em styles/_movimento.scss
    provideRouter(routes, withComponentInputBinding(), withViewTransitions({ skipInitialTransition: true }), withNavigationErrorHandler(recarregarSeVersaoAntiga)),
  ],
};
