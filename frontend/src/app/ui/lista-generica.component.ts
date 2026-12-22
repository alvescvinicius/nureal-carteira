import { Component, computed, input, output, signal } from '@angular/core';

export interface ItemListaGenerica {
  id: string | number;
  titulo: string;
  resumo?: string;
  detalhe?: string;
  valor?: string;
  busca?: string;
}

@Component({
  selector: 'app-lista-generica',
  template: `
    <section class="lista-generica" role="dialog" aria-modal="true" [attr.aria-label]="titulo()">
      <header class="lg-topo">
        <button type="button" class="btn" (click)="fechar.emit()">‹ Voltar</button>
        <div><h1>{{ titulo() }}</h1><span class="suave pequeno">{{ filtrados().length }} itens</span></div>
        <button class="btn btn-primario" type="button" (click)="acao.emit({ tipo: 'primaria', ids: [] })">{{ primaria() }}</button>
      </header>
      <div class="lg-controles">
        <input type="search" aria-label="Buscar na lista" placeholder="Buscar…" [value]="busca()" (input)="busca.set($any($event.target).value); pagina.set(0)" />
        <div class="lg-chips" aria-label="Filtros">
          @for (f of filtros(); track f) { <button type="button" class="chip" [class.ativa]="filtro() === f" (click)="filtro.set(f); pagina.set(0)">{{ f }}</button> }
        </div>
      </div>
      @if (selecionados().size) {
        <div class="lg-lote"><span>{{ selecionados().size }} selecionados</span>
          @for (a of acoesLote(); track a) { <button type="button" class="btn btn-mini" (click)="acao.emit({ tipo: a, ids: [...selecionados()] })">{{ a }}</button> }
          <button type="button" class="btn btn-mini" (click)="limparSelecao()">Limpar</button>
        </div>
      }
      <ul class="lg-itens">
        @for (i of paginaItens(); track i.id) {
          <li><input type="checkbox" [checked]="selecionados().has(i.id)" [attr.aria-label]="'Selecionar ' + i.titulo" (change)="alternar(i.id)" />
            <button type="button" class="lg-item" (click)="acao.emit({ tipo: 'abrir', ids: [i.id] })"><strong>{{ i.titulo }}</strong><span>{{ i.valor }}</span><small>{{ i.resumo }}</small>@if(i.detalhe){<small>{{ i.detalhe }}</small>}</button>
          </li>
        } @empty { <li class="lg-vazio">Nenhum item encontrado.</li> }
      </ul>
      <footer class="lg-paginacao"><label>Por página <select [value]="tamanho()" (change)="tamanho.set(+$any($event.target).value); pagina.set(0)"><option>10</option><option>25</option><option>50</option></select></label>
        <span>{{ inicio() }}–{{ fim() }} de {{ filtrados().length }} · Página {{ pagina() + 1 }} de {{ paginas() }}</span><button class="btn" type="button" [disabled]="pagina() === 0" (click)="pagina.update(p => p - 1)">Anterior</button><button class="btn" type="button" [disabled]="pagina() + 1 >= paginas()" (click)="pagina.update(p => p + 1)">Próxima</button>
      </footer>
    </section>
  `,
  styles: [`
    :host{position:fixed;inset:0;z-index:80;display:block;color:var(--cor-texto);background:var(--cor-veu);backdrop-filter:blur(8px)}.lista-generica{height:100%;display:flex;flex-direction:column;width:min(100%,980px);margin:auto;padding:clamp(12px,2.4vw,26px);box-sizing:border-box;overflow:hidden;background:var(--cor-fundo);border-left:1px solid var(--cor-vidro-borda);border-right:1px solid var(--cor-vidro-borda);box-shadow:var(--sombra-alta)}.lg-topo{display:flex;align-items:center;gap:12px;padding-bottom:14px;border-bottom:1px solid var(--cor-borda)}.lg-topo>div{flex:1;min-width:0}.lg-topo h1{font-size:1.2rem;margin:0}.lg-controles{padding:12px 0 8px}.lg-controles input[type=search]{width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--cor-borda-forte);border-radius:12px;background:var(--cor-superficie);color:var(--cor-texto)}.lg-chips{display:flex;gap:8px;overflow:auto;scrollbar-width:none;padding:9px 0 2px}.chip{white-space:nowrap;border:1px solid var(--cor-borda);background:var(--cor-vidro);color:var(--cor-texto-medio);border-radius:20px;padding:7px 12px}.chip.ativa{background:var(--gradiente-escuro);border-color:transparent;color:var(--cor-sobre-escuro)}.lg-itens{list-style:none;padding:0;margin:0;overflow:auto;overscroll-behavior:contain;flex:1;min-height:0}.lg-itens li{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--cor-borda);padding:7px 2px}.lg-item{border:0;background:none;text-align:left;display:grid;grid-template-columns:1fr auto;gap:4px;flex:1;padding:9px;min-width:0;border-radius:10px;color:var(--cor-texto)}.lg-item:hover{background:var(--cor-hover)}.lg-item small{grid-column:1/-1;color:var(--cor-texto-suave)}.lg-vazio{text-align:center;padding:30px;color:var(--cor-texto-suave)}.lg-lote,.lg-paginacao{display:flex;align-items:center;gap:8px;padding:10px 0;flex-wrap:wrap;border-top:1px solid var(--cor-borda)}.lg-lote span,.lg-paginacao label{margin-right:auto}.lg-paginacao select{padding:6px}.lg-paginacao>span{font-size:11px;color:var(--cor-texto-suave)}@media(max-width:600px){.lista-generica{padding:12px 12px calc(12px + env(safe-area-inset-bottom));border:0}.lg-topo{gap:6px}.lg-topo>.btn{padding:8px}.lg-topo h1{font-size:1rem}.lg-paginacao{font-size:.85rem}.lg-paginacao>span{width:100%;order:3;text-align:center}.lg-item{padding:8px 4px}}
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
    return this.itens().filter((i) => (!termo || `${i.titulo} ${i.resumo ?? ''} ${i.detalhe ?? ''} ${i.busca ?? ''}`.toLocaleLowerCase('pt-BR').includes(termo)) && (this.filtro() === 'Todos' || `${i.resumo ?? ''} ${i.detalhe ?? ''} ${i.busca ?? ''}`.toLocaleLowerCase('pt-BR').includes(this.filtro().toLocaleLowerCase('pt-BR'))));
  });
  protected readonly paginas = computed(() => Math.max(1, Math.ceil(this.filtrados().length / this.tamanho())));
  protected readonly paginaItens = computed(() => this.filtrados().slice(this.pagina() * this.tamanho(), (this.pagina() + 1) * this.tamanho()));
  protected readonly inicio = computed(() => this.filtrados().length ? this.pagina() * this.tamanho() + 1 : 0);
  protected readonly fim = computed(() => Math.min((this.pagina() + 1) * this.tamanho(), this.filtrados().length));
  protected alternar(id: string | number) { this.selecionados.update((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  protected limparSelecao() { this.selecionados.set(new Set<string | number>()); }
}
