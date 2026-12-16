import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AtualizacaoService } from './core/atualizacao';
import { AuthService } from './core/auth';
import { AcaoTela, TelaService } from './core/tela.service';
import { FolhaComponent } from './shared/folha.component';
import { RecadoComponent } from './shared/recado.component';
import { IconeComponent } from './ui/icone.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FolhaComponent, RecadoComponent, IconeComponent],
  templateUrl: './app.html',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dados = inject(AtualizacaoService);
  protected readonly tela = inject(TelaService);
  protected readonly atalhos = computed(() => this.tela.config().atalhos?.() ?? []);
  protected readonly opcoes = computed(() => this.tela.config().menu?.() ?? []);
  protected readonly principal = computed(() => this.tela.config().principal?.() ?? null);
  protected readonly opcoesAbertas = signal(false);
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
  private caminho = '';
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => {
        this.menuAberto.set(false);
        this.opcoesAbertas.set(false);
        if (e.url.split('?')[0] !== this.caminho) window.scrollTo(0, 0);
        this.caminho = e.url.split('?')[0];
        return e.urlAfterRedirects;
      }),
    ),
    { initialValue: this.router.url },
  );
  /** Tela de login sem menu. */
  protected readonly semMoldura = computed(() => this.url().startsWith('/login'));
  protected readonly tituloAtual = computed(() => {
    const daTela = this.tela.config().titulo?.();
    if (daTela) return daTela;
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

  protected executar(a: AcaoTela) {
    this.opcoesAbertas.set(false);
    void a.fn();
  }
  /** Tocar na aba em que já se está volta ao topo da lista. */
  protected aoTopo(rota: string) {
    if (this.url().split('?')[0] === rota) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---- puxar para atualizar (celular) ---- */
  protected readonly puxada = signal(0);
  protected readonly atualizando = signal(false);
  constructor() {
    const LIMITE = 64;
    let y0: number | null = null;
    let x0 = 0;
    const inicio = (e: TouchEvent) => {
      const livre = window.scrollY <= 0 && !document.querySelector('dialog[open]') && !this.menuAberto() && !this.atualizando() && !this.semMoldura();
      y0 = livre && e.touches.length === 1 ? e.touches[0].clientY : null;
      x0 = e.touches[0].clientX;
    };
    const mover = (e: TouchEvent) => {
      if (y0 === null) return;
      const dy = e.touches[0].clientY - y0;
      if (dy < 0 || window.scrollY > 0 || Math.abs(e.touches[0].clientX - x0) > Math.max(12, dy)) {
        y0 = null;
        this.puxada.set(0);
        return;
      }
      this.puxada.set(dy < 10 ? 0 : Math.min(84, (dy - 10) * 0.45));
    };
    const fim = async () => {
      const passou = y0 !== null && this.puxada() >= LIMITE * 0.8;
      y0 = null;
      this.puxada.set(0);
      if (!passou) return;
      this.atualizando.set(true);
      try {
        const f = this.tela.config().atualizar;
        if (f) await f();
        else this.dados.recarregarTudo();
      } finally {
        setTimeout(() => this.atualizando.set(false), 400);
      }
    };
    const op = { passive: true };
    document.addEventListener('touchstart', inicio, op);
    document.addEventListener('touchmove', mover, op);
    document.addEventListener('touchend', fim, op);
    document.addEventListener('touchcancel', fim, op);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('touchstart', inicio);
      document.removeEventListener('touchmove', mover);
      document.removeEventListener('touchend', fim);
      document.removeEventListener('touchcancel', fim);
    });
  }

  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
}
