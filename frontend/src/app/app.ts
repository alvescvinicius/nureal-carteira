import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AnoService } from './core/ano.service';
import { AuthService } from './core/auth';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
})
export class App {
  protected readonly anos = inject(AnoService);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly menu = [
    { rota: '/painel', rotulo: 'Painel' },
    { rota: '/carteira', rotulo: 'Carteira' },
    { rota: '/renda-fixa', rotulo: 'Renda fixa' },
    { rota: '/metas', rotulo: 'Metas' },
    { rota: '/laboratorio', rotulo: 'Laboratório' },
    { rota: '/backtest', rotulo: 'Backtest' },
    { rota: '/comparador', rotulo: 'Comparador' },
    { rota: '/simulador', rotulo: 'Simulador' },
    { rota: '/ir', rotulo: 'Imposto de renda' },
    { rota: '/movimentacoes', rotulo: 'Movimentações' },
    { rota: '/importar', rotulo: 'Importar B3' },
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
  /** Rotas que já têm atalho na barra inferior do celular. */
  private readonly atalhos = ['/painel', '/carteira', '/renda-fixa', '/laboratorio'];
  protected readonly foraDosAtalhos = computed(() => !this.atalhos.some((r) => this.url().startsWith(r)));

  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
}
