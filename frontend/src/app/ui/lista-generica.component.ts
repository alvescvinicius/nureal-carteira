import { Component, computed, input, output, signal } from '@angular/core';

export interface ItemListaGenerica {
  id: string | number;
  titulo: string;
  resumo?: string;
  detalhe?: string;
  valor?: string;
  busca?: string;
  /** Categorias exatas, independentes do texto apresentado. */
  filtros?: string[];
}

@Component({
  selector: 'app-lista-generica',
  template: `
      <section class="lista-generica" role="region" [attr.aria-label]="titulo()">
      <header class="lg-topo">
        <button type="button" class="btn" (click)="fechar.emit()">‹ Voltar</button>
        <div><h1>{{ titulo() }}</h1><span class="suave pequeno">{{ filtrados().length }} itens</span></div>
          @if (primaria()) { <button class="btn btn-primario" type="button" (click)="acao.emit({ tipo: 'primaria', ids: [] })">{{ primaria() }}</button> }
      </header>
      <div class="lg-controles">
        <input type="search" aria-label="Buscar na lista" placeholder="Buscar…" [value]="busca()" (input)="busca.set($any($event.target).value); pagina.set(0)" />
        <div class="lg-chips" aria-label="Filtros">
          @for (f of filtros(); track f) { <button type="button" class="chip" [class.ativa]="filtro() === f" [attr.aria-pressed]="filtro() === f" (click)="filtro.set(f); pagina.set(0)">{{ f }}</button> }
        </div>
      </div>
      @if (selecionados().size) {
        <div class="lg-lote"><span>{{ selecionados().size }} selecionados</span>
          @for (a of acoesLote(); track a) { <button type="button" class="btn btn-mini" (click)="acao.emit({ tipo: a, ids: [...selecionados()] })">{{ a }}</button> }
          <button type="button" class="btn btn-mini" (click)="limparSelecao()">Limpar</button>
        </div>
      }
      <ul class="lg-itens" aria-live="polite" aria-label="Itens da lista">
        @for (i of paginaItens(); track i.id) {
          <li>@if (acoesLote().length) { <label class="lg-seletor"><input type="checkbox" [checked]="selecionados().has(i.id)" [attr.aria-label]="'Selecionar ' + i.titulo" (change)="alternar(i.id)" /></label> }
            <button type="button" class="lg-item" (click)="acao.emit({ tipo: 'abrir', ids: [i.id] })"><strong>{{ i.titulo }}</strong><span>{{ i.valor }}</span>@if (i.resumo) { <small>{{ i.resumo }}</small> }@if(i.detalhe){<small>{{ i.detalhe }}</small>}</button>
          </li>
        } @empty { <li class="lg-vazio">Nenhum item encontrado.</li> }
      </ul>
      <footer class="lg-paginacao"><label class="lg-tamanho">Por página <select [value]="tamanho()" (change)="tamanho.set(+$any($event.target).value); pagina.set(0)"><option>4</option><option>6</option><option>10</option><option>20</option></select></label>
        <span>{{ inicio() }}–{{ fim() }} de {{ filtrados().length }} · {{ paginaValida() + 1 }} / {{ paginas() }}</span><button class="btn" type="button" [disabled]="paginaValida() === 0" (click)="pagina.set(paginaValida() - 1)">‹ Anterior</button><button class="btn" type="button" [disabled]="paginaValida() + 1 >= paginas()" (click)="pagina.set(paginaValida() + 1)">Próxima ›</button>
      </footer>
    </section>
  `,
  styles: [`
    :host{position:fixed;inset:0;z-index:80;display:block;color:var(--cor-texto);background:var(--cor-veu);backdrop-filter:blur(8px)}
    .lista-generica{height:100dvh;display:flex;flex-direction:column;width:min(100%,980px);margin:auto;padding:clamp(12px,2.4vw,26px);box-sizing:border-box;overflow:hidden;background:var(--cor-fundo);border-left:1px solid var(--cor-vidro-borda);border-right:1px solid var(--cor-vidro-borda);box-shadow:var(--sombra-alta)}
    .lg-topo{display:flex;align-items:center;gap:12px;flex:none;padding-bottom:10px;border-bottom:1px solid var(--cor-borda)}.lg-topo>div{flex:1;min-width:0}.lg-topo h1{font-size:1.2rem;margin:0}
    .lg-controles{flex:none;padding:10px 0 6px}.lg-controles input[type=search]{width:100%;min-height:44px;box-sizing:border-box;padding:10px 12px;border:1px solid var(--cor-borda-forte);border-radius:12px;background:var(--cor-superficie);color:var(--cor-texto)}
    .lg-chips{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:8px 0 2px}.chip{min-height:40px;white-space:nowrap;border:1px solid var(--cor-borda);background:var(--cor-vidro);color:var(--cor-texto-medio);border-radius:20px;padding:7px 12px}.chip.ativa{background:var(--gradiente-escuro);border-color:transparent;color:var(--cor-sobre-escuro)}
    .lg-itens{list-style:none;padding:0 2px 6px;margin:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;flex:1 1 auto;min-height:0}
    .lg-itens li{display:flex;align-items:center;gap:5px;border-bottom:1px solid var(--cor-borda);padding:3px 0}.lg-seletor{display:grid;place-items:center;width:42px;min-height:48px;flex:none}
    .lg-item{border:0;background:none;text-align:left;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;flex:1;padding:7px 8px;min-width:0;min-height:48px;border-radius:10px;color:var(--cor-texto)}.lg-item:hover{background:var(--cor-hover)}.lg-item:focus-visible,.lg-seletor input:focus-visible{outline:2px solid var(--cor-acao-forte);outline-offset:2px}.lg-item>strong,.lg-item>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lg-item small{grid-column:1/-1;color:var(--cor-texto-suave);font-size:11px}.lg-item details{grid-column:1/-1}.lg-item details summary{font-size:11px;color:var(--cor-texto-apagado)}.lg-vazio{text-align:center;padding:24px;color:var(--cor-texto-suave)}
    .lg-lote,.lg-paginacao{display:flex;align-items:center;gap:8px;padding:8px 0;flex:none;flex-wrap:wrap;border-top:1px solid var(--cor-borda);background:var(--cor-fundo)}.lg-lote{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.lg-lote span,.lg-paginacao label{margin-right:auto;white-space:nowrap}.lg-paginacao select{padding:5px}.lg-paginacao>span{font-size:11px;color:var(--cor-texto-suave)}
    @media(max-width:860px){:host{inset:calc(56px + env(safe-area-inset-top)) 0 calc(var(--barra-inferior) + env(safe-area-inset-bottom));z-index:29;backdrop-filter:none}.lista-generica{height:100%;padding:10px 12px calc(10px + env(safe-area-inset-bottom));border:0}.lg-topo{gap:6px}.lg-topo>.btn{padding:7px 9px;min-height:44px}.lg-topo h1{font-size:1rem}.lg-controles{padding:8px 0 4px}.lg-paginacao{font-size:.8rem}.lg-paginacao>span{order:0;text-align:center}.lg-tamanho{display:none}.lg-paginacao{flex-wrap:nowrap}.lg-paginacao>span{flex:1;order:0}.lg-paginacao>.btn{flex:none;justify-content:center;min-height:44px}.lg-item{padding:5px 6px}}
  `],
})
export class ListaGenericaComponent {
  readonly titulo = input.required<string>();
  readonly itens = input<ItemListaGenerica[]>([]);
  readonly filtros = input<string[]>(['Todos']);
  readonly primaria = input('+ Adicionar');
  readonly acoesLote = input<string[]>(['Remover']);
  readonly fechar = output<void>();
  readonly acao = output<{ tipo: string; ids: (string | number)[] }>();
  protected readonly busca = signal('');
  protected readonly filtro = signal('Todos');
  protected readonly pagina = signal(0);
  protected readonly tamanho = signal(10);
  protected readonly selecionados = signal(new Set<string | number>());
  protected readonly filtrados = computed(() => {
    const termo = this.busca().trim().toLocaleLowerCase('pt-BR');
    return this.itens().filter((i) => (!termo || `${i.titulo} ${i.resumo ?? ''} ${i.detalhe ?? ''} ${i.busca ?? ''}`.toLocaleLowerCase('pt-BR').includes(termo)) && (this.filtro() === 'Todos' || (i.filtros ?? []).includes(this.filtro())));
  });
  protected readonly paginas = computed(() => Math.max(1, Math.ceil(this.filtrados().length / this.tamanho())));
  protected readonly paginaValida = computed(() => Math.min(this.pagina(), this.paginas() - 1));
  protected readonly paginaItens = computed(() => this.filtrados().slice(this.paginaValida() * this.tamanho(), (this.paginaValida() + 1) * this.tamanho()));
  protected readonly inicio = computed(() => this.filtrados().length ? this.paginaValida() * this.tamanho() + 1 : 0);
  protected readonly fim = computed(() => Math.min((this.paginaValida() + 1) * this.tamanho(), this.filtrados().length));
  protected alternar(id: string | number) { this.selecionados.update((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  protected limparSelecao() { this.selecionados.set(new Set<string | number>()); }
}
