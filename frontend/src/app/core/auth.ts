import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, firstValueFrom, throwError } from 'rxjs';
import { API } from './api.service';

export interface EstadoLogin {
  /** O servidor exige login (aplicação publicada). */
  exigido: boolean;
  usuario: string | null;
}

/** Sessão do usuário: o cookie é HttpOnly (o navegador guarda); aqui só sabemos quem está logado. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  readonly estado = signal<EstadoLogin | null>(null);

  private pedido: Promise<EstadoLogin> | null = null;

  /** Quem está logado. Chamadas ao mesmo tempo (guarda da rota e telas) compartilham um único pedido. */
  carregar(forcar = false): Promise<EstadoLogin> {
    const e = this.estado();
    if (e && !forcar) return Promise.resolve(e);
    if (this.pedido && !forcar) return this.pedido;
    const pedido = firstValueFrom(this.http.get<EstadoLogin>(`${API}/auth/eu`))
      .catch(() => ({ exigido: false, usuario: null }) as EstadoLogin) // backend fora do ar: deixa a tela mostrar o erro normal
      .then((novo) => {
        if (this.pedido === pedido) this.pedido = null;
        this.estado.set(novo);
        return novo;
      });
    this.pedido = pedido;
    return pedido;
  }

  async entrar(usuario: string, senha: string) {
    await firstValueFrom(this.http.post(`${API}/auth/login`, { usuario, senha }));
    await this.carregar(true);
  }

  async sair() {
    await firstValueFrom(this.http.post(`${API}/auth/logout`, {})).catch(() => null);
    this.estado.set({ exigido: true, usuario: null });
  }

  trocarSenha(atual: string, nova: string) {
    return firstValueFrom(this.http.post(`${API}/auth/senha`, { atual, nova }));
  }
}

/** Telas internas: com login exigido e sem sessão, vai para /login (e volta depois). */
export const logadoGuard: CanActivateFn = async (_r, state) => {
  // inject() só vale antes do primeiro await
  const auth = inject(AuthService);
  const router = inject(Router);
  const e = await auth.carregar();
  if (!e.exigido || e.usuario) return true;
  return router.createUrlTree(['/login'], { queryParams: { voltar: state.url } });
};

/** Sessão venceu no meio do uso (401 da API): volta para o login. */
export const sessaoExpiradaInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const auth = inject(AuthService);
  return next(req).pipe(
    catchError((e: unknown) => {
      if (e instanceof HttpErrorResponse && e.status === 401 && req.url.startsWith(API) && !req.url.startsWith(`${API}/auth/`)
        // o agente pede sessão mesmo com o login desligado: a tela explica, sem expulsar ninguém
        && !(req.url.startsWith(`${API}/agente`) && auth.estado()?.exigido === false)) {
        auth.estado.set({ exigido: true, usuario: null });
        if (!router.url.startsWith('/login')) void router.navigate(['/login'], { queryParams: { voltar: router.url } });
      }
      return throwError(() => e);
    }),
  );
};
