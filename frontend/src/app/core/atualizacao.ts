import { API } from './api.service';
import { HttpClient, HttpErrorResponse, HttpInterceptorFn, HttpParams, HttpResourceRequest, httpResource, HttpResponse } from '@angular/common/http';
import { computed, DestroyRef, effect, inject, Injectable, linkedSignal, Signal, signal, untracked } from '@angular/core';
import { tap } from 'rxjs';
import { hojeISO } from './formatos';

/**
 * Mantém todas as telas abertas em dia com o banco.
 *
 *  - Toda leitura da API é criada com `recurso()` (em vez de `httpResource()`), que a registra aqui.
 *  - Qualquer gravação bem-sucedida na API (POST/PUT/PATCH/DELETE) recarrega todas as leituras registradas:
 *    importar, excluir importação, mudar cotação, operar num cenário… tudo o que está na tela se atualiza.
 *  - Voltar para a aba do navegador também recarrega (dados podem ter mudado em outra aba). Se o dia virou com o app
 *    aberto, a página é recarregada inteira: "hoje" e "mês atual" mudam em todas as telas.
 *
 *  - Cotações: o servidor as mantém em dia sozinho (a cada 30 min no pregão). Abrir ou recarregar a página não busca nada;
 *    a cada 30 min com o app aberto, pede ao servidor o que estiver velho e recarrega as telas se algo mudou; e a cada
 *    2 min confere no banco se chegou cotação nova (da busca automática do servidor) para mostrar sem demora.
 *    Fora isso, só quando a pessoa pede ("Atualizar cotações").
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
  private readonly dia = hojeISO();

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (hojeISO() !== this.dia && !document.querySelector('dialog[open]')) return location.reload();
          this.recarregarTudo();
        }
      });
      // A cada 30 min: o servidor pode já ter atualizado sozinho, então recarrega as telas mesmo se este pedido não mudou nada
      setInterval(() => document.visibilityState === 'visible' && this.atualizarCotacoes(0, true), 30 * 60_000);
      // A cada 2 min: se o servidor gravou cotação nova (a busca automática dele), recarrega as telas na hora,
      // sem esperar o ciclo de 30 min. Só lê o banco local: não gasta cota de nenhuma fonte.
      setInterval(() => document.visibilityState === 'visible' && this.conferirCotacoesNovas(), 2 * 60_000);
    }
  }

  private ultimaCotacaoVista: string | null = null;
  private conferirCotacoesNovas() {
    this.http.get<{ atualizado_em: string }[]>(`${API}/cotacoes`).subscribe({
      next: (l) => {
        const maisNova = l.reduce((m, c) => (String(c.atualizado_em) > m ? String(c.atualizado_em) : m), '');
        if (this.ultimaCotacaoVista !== null && maisNova !== this.ultimaCotacaoVista) this.recarregarTudo();
        this.ultimaCotacaoVista = maisNova;
      },
      error: () => undefined,
    });
  }

  private ultimoPedidoCotacoes = 0;
  /**
   * Pede ao servidor para atualizar só as cotações velhas (da carteira e dos cenários), rodar as estratégias pendentes e
   * pôr o CDI em dia; recarrega as telas se algo mudou. `intervaloMinimoMs`: não repete se pediu há menos tempo que isso.
   */
  atualizarCotacoes(intervaloMinimoMs = 0, recarregarSempre = false) {
    if (Date.now() - this.ultimoPedidoCotacoes < intervaloMinimoMs) return;
    this.ultimoPedidoCotacoes = Date.now();
    this.http.post<{ atualizadas: number }>(`${API}/cotacoes/atualizar-automatico`, {}).subscribe({
      next: (r) => (recarregarSempre || r.atualizadas > 0) && this.recarregarTudo(),
      error: () => recarregarSempre && this.recarregarTudo(), // sem token/sem rede: segue com as cotações que já existem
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

/** Leitura da API. `value()` nunca lança erro: enquanto não há resposta para o pedido atual, é `undefined`. */
export interface Recurso<T> {
  readonly value: Signal<T | undefined>;
  readonly error: Signal<Error | undefined>;
  readonly isLoading: Signal<boolean>;
  hasValue(): boolean;
  reload(): boolean;
}

/**
 * Leitura da API que se recarrega sozinha quando os dados mudam. Em relação a `httpResource`:
 *  - com erro, `value()` não lança exceção (uma exceção no template congela a tela inteira com os números antigos);
 *  - a resposta anterior só continua na tela enquanto a `chave` for a mesma. Sem `chave`, ela é o próprio pedido:
 *    trocar o período nunca deixa números do período antigo sob o título do novo;
 *  - uma recarga pedida no meio do primeiro carregamento não se perde: é feita logo depois dele.
 */
export function recurso<T>(req: () => string | HttpResourceRequest | undefined, chave?: () => unknown): Recurso<T> {
  const r = httpResource<T>(() => {
    const x = req();
    return typeof x === 'string' ? { url: x } : x;
  });
  const atual = computed(() => JSON.stringify((chave ?? req)() ?? null, (_k, v) => (v instanceof HttpParams ? v.toString() : v)));
  const valor = linkedSignal<{ chave: string; v: T | undefined }, { chave: string; v: T | undefined }>({
    source: () => ({ chave: atual(), v: r.hasValue() ? (r.value() as T) : undefined }),
    computation: (novo, antes) => (novo.v === undefined && antes?.value.chave === novo.chave ? antes.value : novo),
  });
  let pendente = false;
  effect(() => {
    if (r.status() === 'loading' || !pendente) return;
    pendente = false;
    untracked(() => r.reload());
  });
  const ref: Recurso<T> = {
    value: computed(() => valor().v),
    error: r.error,
    isLoading: r.isLoading,
    hasValue: () => valor().v !== undefined,
    reload: () => {
      const ok = r.reload();
      if (!ok && untracked(r.status) === 'loading') pendente = true; // o pedido em andamento pode ter saído antes da gravação
      return ok;
    },
  };
  const svc = inject(AtualizacaoService);
  svc.registrar(ref);
  inject(DestroyRef).onDestroy(() => svc.remover(ref));
  return ref;
}

/** Depois de qualquer gravação na API (exceto prévias), recarrega todas as telas abertas. */
export const recarregarAposGravacao: HttpInterceptorFn = (req, next) => {
  const grava =
    req.method !== 'GET' && req.method !== 'HEAD' && req.url.includes('/api/') && req.params.get('previa') !== 'true' &&
    !req.url.includes('/cotacoes/atualizar-automatico') && // esse recarrega sozinho só quando algo mudou
    !req.url.endsWith('/laboratorio/backtest') && // simulação: não grava nada
    !req.url.endsWith('/estrategias/explicar') && // só texto
    !req.url.endsWith('/laboratorio/otimizar') && // simulações em memória
    !req.url.endsWith('/laboratorio/combinar') && // idem: recarregar aqui cancelava a busca que acabou de começar
    !/\/agente\/(conversas|config)/.test(req.url) && // conversa e ajustes do agente não mudam a carteira
    !req.url.endsWith('/config-backtest'); // só lembra a última simulação do cenário: recarregar tudo a cada simulação refazia a tela inteira
  if (!grava) return next(req);
  const svc = inject(AtualizacaoService);
  return next(req).pipe(
    tap({
      next: (ev) => ev instanceof HttpResponse && svc.recarregarTudo(),
      // Falha no servidor ou na rede: parte pode ter sido gravada. Recusas (4xx) não gravam nada.
      error: (e) => !(e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) && svc.recarregarTudo(),
    }),
  );
};
