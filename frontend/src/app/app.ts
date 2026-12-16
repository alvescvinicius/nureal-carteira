import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './core/auth';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** atalho: já está na barra inferior do celular (no menu "Mais" só aparece o resto). */
  protected readonly menu = [
    { rota: '/carteira', rotulo: 'Carteira', atalho: true },
    { rota: '/laboratorio', rotulo: 'Laboratório', atalho: true },
    { rota: '/comparador', rotulo: 'Comparador', atalho: true },
    { rota: '/ir', rotulo: 'Imposto de renda', atalho: true },
    { rota: '/movimentacoes', rotulo: 'Movimentações', atalho: false },
    { rota: '/importar', rotulo: 'Importar B3', atalho: false },
  ];

  /** Menu lateral aberto (celular). Fecha a cada navegação. */
  protected readonly menuAberto = signal(false);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => {
        this.menuAberto.set(false);
        return e.urlAfterRedirects;
      }),
    ),
    { initialValue: this.router.url },
  );
  /** Tela de login sem menu. */
  protected readonly semMoldura = computed(() => this.url().startsWith('/login'));
  protected readonly tituloAtual = computed(() => {
    const u = this.url().split('?')[0];
    if (u.startsWith('/conta')) return 'Minha conta';
    if (/^\/laboratorio\/\d+/.test(u)) return 'Cenário';
    if (/^\/carteira\/./.test(u)) return u.split('/')[2]?.toUpperCase() ?? 'Ativo';
    return this.menu.find((m) => u.startsWith(m.rota))?.rotulo ?? 'Nureal';
  });
  protected readonly foraDosAtalhos = computed(() => !this.menu.some((m) => m.atalho && this.url().startsWith(m.rota)));
  /** Telas de detalhe ganham um botão de voltar no topo (celular). */
  protected readonly voltarPara = computed(() => {
    const u = this.url().split('?')[0];
    if (/^\/laboratorio\/\d+/.test(u)) return { rota: '/laboratorio', rotulo: 'Laboratório' };
    if (/^\/carteira\/./.test(u)) return { rota: '/carteira', rotulo: 'Carteira' };
    return null;
  });

  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
}
