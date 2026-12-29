import { MARCA_RECARGA } from './app.config';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AtualizacaoService, recurso } from './core/atualizacao';
import { AuthService } from './core/auth';
import { AcaoTela, TelaService } from './core/tela.service';
import { FolhaComponent } from './ui/folha.component';
import { RecadoComponent } from './ui/recado.component';
import { IconeComponent } from './ui/icone.component';
import { API, StatusCotacoes } from './core/api.service';
import { atalhoDaRota, GRUPOS_MENU, ITENS_MENU, ondeEstou } from './shell/navegacao';
import { PaletaComponent } from './shell/paleta.component';
import { SinaisFaixaComponent } from './shared/sinais-faixa.component';
import { SinaisService } from './core/sinais';
import { escolherTema, tema, temaAtivo, TEMAS } from './core/aparencia';
import { SegmentosComponent } from './ui/segmentos.component';
import { alternarValoresOcultos, valoresOcultos } from './core/privacidade';
import { BuscasLaboratorioService } from './core/buscas-laboratorio';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FolhaComponent, RecadoComponent, IconeComponent, PaletaComponent, SegmentosComponent, SinaisFaixaComponent],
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
  protected readonly opcoes = computed(() => {
    const config = this.tela.config();
    const menu = config.menu?.() ?? [];
    if ([...menu, ...this.atalhos()].some((a) => /atualizar/i.test(a.rotulo))) return menu;
    return [{ rotulo: 'Atualizar dados', icone: 'atualizar' as const, fn: () => config.atualizar ? config.atualizar() : this.dados.recarregarTudo() }, ...menu];
  });
  protected readonly principal = computed(() => this.tela.config().principal?.() ?? null);
  protected readonly voltarDaTela = computed(() => this.tela.config().voltar?.() ?? null);
  /** Folha "⋯" do topo: só as ações da tela aberta. */
  protected readonly opcoesAbertas = signal(false);
  /** Folha "Mais" da barra inferior: telas fora da barra, tema e conta. */
  protected readonly maisAberto = signal(false);
  protected readonly tema = tema;
  protected readonly temas = TEMAS;
  protected readonly temaAtivo = temaAtivo;
  protected readonly escolherTema = escolherTema;
  protected alternarTema() { escolherTema(temaAtivo() === 'claro' ? 'escuro' : 'claro'); }
  /** Botão do olho: esconde os valores em R$ e deixa só os percentuais. */
  protected readonly ocultos = valoresOcultos;
  protected readonly alternarValores = alternarValoresOcultos;
  protected readonly grupos = GRUPOS_MENU;
  private readonly menu = ITENS_MENU;
  protected readonly atalhosBarra = ITENS_MENU.filter((i) => i.atalho);
  protected readonly gruposMais = GRUPOS_MENU.map((g) => ({ ...g, itens: g.itens.filter((i) => !i.atalho && !i.dentroDe) })).filter((g) => g.itens.length);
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
        this.maisAberto.set(false);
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
    if (u.startsWith('/conta')) return 'Ajustes';
    if (/^\/laboratorio\/\d+/.test(u)) return 'Cenário';
    if (/^\/carteira\/./.test(u)) return u.split('/')[2]?.toUpperCase() ?? 'Ativo';
    return this.menu.find((m) => u.startsWith(m.rota))?.rotulo ?? 'Nureal';
  });
  protected readonly itemAtual = computed(() => ondeEstou(this.url())?.item.rota ?? null);
  protected readonly atalhoAtual = computed(() => atalhoDaRota(this.url()));
  protected readonly foraDosAtalhos = computed(() => this.atalhoAtual() === null);
  /** Destino de retorno das telas de detalhe, disponível no menu. */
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

  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
}
