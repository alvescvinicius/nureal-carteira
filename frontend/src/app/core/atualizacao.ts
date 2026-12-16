import { API } from './api.service';
import { HttpClient, HttpInterceptorFn, HttpResourceRef, HttpResourceRequest, httpResource, HttpResponse } from '@angular/common/http';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { tap } from 'rxjs';

/**
 * Mantém todas as telas abertas em dia com o banco.
 *
 *  - Toda leitura da API é criada com `recurso()` (em vez de `httpResource()`), que a registra aqui.
 *  - Qualquer gravação bem-sucedida na API (POST/PUT/PATCH/DELETE) recarrega todas as leituras registradas:
 *    importar, excluir importação, mudar cotação, operar num cenário… tudo o que está na tela se atualiza.
 *  - Voltar para a aba do navegador também recarrega (dados podem ter mudado em outra aba).
 *
 *  - Cotações: ao abrir o app, a cada 15 min e ao voltar à aba, pede ao servidor para atualizar as cotações velhas
 *    (o servidor decide o que está velho e não repete chamadas à brapi). Se algo mudou, recarrega as telas.
 *
 * `reload()` mantém o valor atual na tela enquanto busca o novo, então não há "piscar" nem perda de rolagem.
 */
@Injectable({ providedIn: 'root' })
export class AtualizacaoService {
  private readonly recursos = new Set<{ reload(): boolean }>();
  /** Conta as recargas globais (útil para telas que queiram reagir a elas). */
  readonly versao = signal(0);
  private agendado = false;
  private readonly http = inject(HttpClient);

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.recarregarTudo();
          this.atualizarCotacoes();
        }
      });
      this.atualizarCotacoes();
      setInterval(() => document.visibilityState === 'visible' && this.atualizarCotacoes(), 15 * 60_000);
    }
  }

  /** Pede ao servidor para atualizar só as cotações velhas; recarrega as telas se alguma mudou. */
  atualizarCotacoes() {
    this.http.post<{ atualizadas: number }>(`${API}/cotacoes/atualizar-automatico`, {}).subscribe({
      next: (r) => r.atualizadas > 0 && this.recarregarTudo(),
      error: () => undefined, // sem token/sem rede: segue com as cotações que já existem
    });
  }

  registrar(r: { reload(): boolean }) {
    this.recursos.add(r);
  }

  remover(r: { reload(): boolean }) {
    this.recursos.delete(r);
  }

  /** Agrupa várias gravações seguidas numa única recarga. */
  recarregarTudo() {
    if (this.agendado) return;
    this.agendado = true;
    setTimeout(() => {
      this.agendado = false;
      this.versao.update((v) => v + 1);
      for (const r of this.recursos) r.reload();
    }, 0);
  }
}

/** Igual a `httpResource`, mas recarrega sozinho quando os dados mudam. */
export function recurso<T>(req: () => string | HttpResourceRequest | undefined): HttpResourceRef<T | undefined> {
  const r = httpResource<T>(() => {
    const x = req();
    return typeof x === 'string' ? { url: x } : x;
  });
  const svc = inject(AtualizacaoService);
  svc.registrar(r);
  inject(DestroyRef).onDestroy(() => svc.remover(r));
  return r;
}

/** Depois de qualquer gravação na API (exceto prévias), recarrega todas as telas abertas. */
export const recarregarAposGravacao: HttpInterceptorFn = (req, next) => {
  const grava =
    req.method !== 'GET' && req.method !== 'HEAD' && req.url.includes('/api/') && req.params.get('previa') !== 'true' &&
    !req.url.includes('/cotacoes/atualizar-automatico') && // esse recarrega sozinho só quando algo mudou
    !req.url.endsWith('/laboratorio/backtest') && // simulação: não grava nada
    !req.url.endsWith('/estrategias/explicar') && // só texto
    !req.url.endsWith('/laboratorio/otimizar'); // simulações em memória
  if (!grava) return next(req);
  const svc = inject(AtualizacaoService);
  return next(req).pipe(tap((ev) => ev instanceof HttpResponse && svc.recarregarTudo()));
};
