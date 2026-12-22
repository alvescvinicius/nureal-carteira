import { MARCA_RECARGA } from './app.config';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AtualizacaoService } from './core/atualizacao';
import { AuthService } from './core/auth';
import { AcaoTela, TelaService } from './core/tela.service';
import { FolhaComponent } from './ui/folha.component';
import { RecadoComponent } from './ui/recado.component';
import { IconeComponent } from './ui/icone.component';
import { API, StatusCotacoes } from './core/api.service';
import { recurso } from './core/atualizacao';
import { GRUPOS_MENU, ITENS_MENU, ondeEstou } from './shell/navegacao';
import { PaletaComponent } from './shell/paleta.component';
import { SinaisFaixaComponent } from './shared/sinais-faixa.component';
import { SinaisService } from './core/sinais';
import { alternarValoresOcultos, valoresOcultos } from './core/privacidade';
import { BuscasLaboratorioService } from './core/buscas-laboratorio';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FolhaComponent, RecadoComponent, IconeComponent, PaletaComponent, SinaisFaixaComponent],
  host: { '(document:keydown)': 'atalhoTeclado($event)' },
  templateUrl: './app.html',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dados = inject(AtualizacaoService);
  protected readonly tela = inject(TelaService);
  protected readonly sinais = inject(SinaisService);
  protected readonly buscas = inject(BuscasLaboratorioService);
  protected readonly atalhos = computed(() => this.tela.config().atalhos?.() ?? []);
  protected readonly opcoes = computed(() => this.tela.config().menu?.() ?? []);
  protected readonly principal = computed(() => this.tela.config().principal?.() ?? null);
  protected readonly voltarDaTela = computed(() => this.tela.config().voltar?.() ?? null);
  protected readonly estadoDaTela = computed(() => this.tela.config().estado?.() ?? null);
  protected readonly opcoesAbertas = signal(false);
  /** Botão do olho: esconde os valores em R$ e deixa só os percentuais. */
  protected readonly ocultos = valoresOcultos;
  protected readonly alternarValores = alternarValoresOcultos;
  protected readonly grupos = GRUPOS_MENU;
  private readonly menu = ITENS_MENU;
  /** Busca rápida (Ctrl+K). */
  protected readonly buscando = signal(false);
  protected readonly ehMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  /** Menu lateral aberto (celular). Fecha a cada navegação. */
  protected readonly menuAberto = signal(false);
  private caminho = '';
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => {
        sessionStorage.removeItem(MARCA_RECARGA); // a tela abriu: a próxima versão nova pode recarregar de novo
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
  /** Rodapé do menu: quando as cotações foram atualizadas pela última vez. */
  private readonly statusCot = recurso<StatusCotacoes>(() => (this.semMoldura() ? undefined : `${API}/cotacoes/status`));
  protected readonly cotacoesEm = computed(() => {
    const s = this.statusCot.value();
    if (!s) return null;
    if (!s.tokenConfigurado) return { texto: 'Cotações manuais', ok: false };
    if (s.ultimoErro) return { texto: `Cotações paradas: ${s.ultimoErro.mensagem}`, ok: false };
    if (!s.ultimaAtualizacaoBrapi) return { texto: 'Cotações ainda não buscadas', ok: false };
    const d = new Date(s.ultimaAtualizacaoBrapi);
    const hoje = new Date().toDateString() === d.toDateString();
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    // Com outra fonte configurada, o histórico segue por ela: a pausa da brapi não precisa aparecer
    const pausa = s.ritmo?.historicoPausadoAte && (s.fontes?.length ?? 1) <= 1
      ? ` · Histórico em pausa até ${new Date(s.ritmo.historicoPausadoAte).toLocaleDateString('pt-BR')} (cota da brapi)`
      : '';
    return { texto: (hoje ? `Atualizadas hoje às ${hora}` : `Atualizadas em ${d.toLocaleDateString('pt-BR')} ${hora}`) + pausa, ok: hoje };
  });
  /** Rodapé do menu: aviso quando o download automático do histórico da B3 parou (endereço mudou, site fora). */
  private readonly statusB3 = recurso<{ ativo: boolean; erro: { mensagem: string } | null }>(() => (this.semMoldura() ? undefined : `${API}/importacoes/b3-automatico`));
  protected readonly avisoB3 = computed(() => {
    const s = this.statusB3.value();
    return s?.ativo && s.erro ? s.erro.mensagem : null;
  });
  /** Trilha do topo (computador): grupo › tela › detalhe. */
  protected readonly trilha = computed(() => {
    const u = this.url().split('?')[0];
    const onde = ondeEstou(u);
    if (!onde) return [{ rotulo: this.tituloAtual(), rota: null as string | null }];
    const partes: { rotulo: string; rota: string | null }[] = [{ rotulo: onde.grupo.rotulo, rota: null }, { rotulo: onde.item.rotulo, rota: onde.item.rota }];
    if (u !== onde.item.rota) partes.push({ rotulo: this.tituloAtual(), rota: null });
    return partes;
  });
  protected readonly inicial = computed(() => (this.auth.estado()?.usuario ?? 'N').trim().charAt(0).toUpperCase());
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
    if (this.tela.config().voltar) return null;
    const u = this.url().split('?')[0];
    if (/^\/laboratorio\/\d+/.test(u)) return { rota: '/laboratorio', rotulo: 'Laboratório' };
    if (/^\/carteira\/./.test(u)) return { rota: '/carteira', rotulo: 'Carteira' };
    return null;
  });

  protected atalhoTeclado(e: KeyboardEvent) {
    if (this.semMoldura()) return;
    const k = e.key.toLowerCase();
    const digitando = e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable);
    if ((k === 'k' && (e.ctrlKey || e.metaKey)) || (k === '/' && !digitando && !document.querySelector('dialog[open]'))) {
      e.preventDefault();
      this.buscando.set(true);
    }
  }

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
    const dentroDeListaRolavel = (alvo: EventTarget | null) => {
      let no = alvo instanceof Element ? alvo : null;
      while (no && no !== document.body) {
        const estilo = getComputedStyle(no);
        const rolaVerticalmente = /(auto|scroll|overlay)/.test(estilo.overflowY) && no.scrollHeight > no.clientHeight + 1;
        if (rolaVerticalmente) return true;
        no = no.parentElement;
      }
      return false;
    };
    const inicio = (e: TouchEvent) => {
      // O gesto de atualizar pertence ao fundo da tela. Dentro de uma lista, o movimento
      // deve continuar sendo rolagem, inclusive quando a lista está no início.
      const livre = window.scrollY <= 0 && !dentroDeListaRolavel(e.target) && !document.querySelector('dialog[open]') && !this.menuAberto() && !this.atualizando() && !this.semMoldura();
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
    const cancelar = () => {
      y0 = null;
      this.puxada.set(0);
    };
    const op = { passive: true };
    document.addEventListener('touchstart', inicio, op);
    document.addEventListener('touchmove', mover, op);
    document.addEventListener('touchend', fim, op);
    document.addEventListener('touchcancel', cancelar, op);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('touchstart', inicio);
      document.removeEventListener('touchmove', mover);
      document.removeEventListener('touchend', fim);
      document.removeEventListener('touchcancel', cancelar);
    });
  }

  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
}
