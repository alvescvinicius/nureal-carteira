import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { recarregarAposGravacao } from './core/atualizacao';
import { sessaoExpiradaInterceptor } from './core/auth';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch(), withInterceptors([sessaoExpiradaInterceptor, recarregarAposGravacao])),
    provideRouter(routes, withComponentInputBinding()),
  ],
};
