import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API } from '../../core/api.service';
import { recurso } from '../../core/atualizacao';
import { FORMATOS } from '../../core/formatos';
import { Opcao } from '../../core/periodo';
import { SinaisService } from '../../core/sinais';
import { SegmentosComponent } from '../../ui/segmentos.component';
import { IconeComponent } from '../../ui/icone.component';

/** Ordem já executada por uma estratégia num cenário (GET /laboratorio/ordens-executadas). */
export interface OrdemExecutada {
  id: number;
  cenarioId: number;
  cenario: string;
  estrategia: string;
  data: string;
  tipo: 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO';
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  valor: number;
  taxas: number;
  motivo: string | null;
}

type Aba = 'pendentes' | 'executadas';
type FiltroTipo = 'TODOS' | 'COMPRA' | 'VENDA' | 'APORTE';
type Janela = '7' | '30' | '90' | '365';

/** Linha comum às duas listas (pendentes e executadas), já pronta para filtrar e mostrar. */
interface Linha {
  chave: string;
  grupo: 'confirmada' | 'previa' | 'executada';
  cenarioId: number;
  cenario: string;
  estrategia: string;
  tipo: string;
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  valor: number | null;
  data: string | null;
  motivo: string | null;
}

const NOME_TIPO: Record<string, string> = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', RETIRADA: 'Retirada', PROVENTO: 'Provento' };
const ABAS: Opcao<Aba>[] = [{ id: 'pendentes', rotulo: 'Próximo pregão' }, { id: 'executadas', rotulo: 'Executadas' }];
const JANELAS: Opcao<Janela>[] = [{ id: '7', rotulo: '7 dias' }, { id: '30', rotulo: '30 dias' }, { id: '90', rotulo: '90 dias' }, { id: '365', rotulo: '1 ano' }];
const TIPOS: Opcao<FiltroTipo>[] = [{ id: 'TODOS', rotulo: 'Todas' }, { id: 'COMPRA', rotulo: 'Compras' }, { id: 'VENDA', rotulo: 'Vendas' }, { id: 'APORTE', rotulo: 'Aportes' }];

const diasAtras = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Ordens das estratégias na tela da Carteira, logo depois dos ativos: as que valem para o próximo pregão
 * (e a prévia de hoje) e o histórico das já executadas, com filtros por tipo, cenário, estratégia e ativo.
 */
@Component({
  selector: 'app-ordens-pregao',
  imports: [RouterLink, SegmentosComponent, IconeComponent, ...FORMATOS],
  template: `
    <header class="painel-topo">
      <div>
        <h2>Ordens das estratégias <span class="contagem">{{ contagem() }}</span></h2>
        <p class="pequeno suave">
          @if (aba() === 'pendentes') {
            Decididas no último fechamento, valem para o próximo pregão@if (previaHora(); as h) { · prévia com cotações das {{ h }} }
          } @else {
            Executadas nos cenários do Laboratório, da mais recente para a mais antiga
          }
        </p>
      </div>
      <app-segmentos class="segmentos-compactos" rotulo="Ordens" [opcoes]="abas" [valor]="aba()" (valorChange)="trocarAba($event)" />
    </header>

    <div class="filtros-ordens">
      <div class="chips chips-compactos">
        @for (t of tipos; track t.id) { <button class="chip" type="button" [class.ativo]="tipo() === t.id" (click)="tipo.set(t.id)">{{ t.rotulo }}</button> }
      </div>
      @if (aba() === 'executadas') {
        <div class="chips chips-compactos">
          @for (j of janelas; track j.id) { <button class="chip" type="button" [class.ativo]="janela() === j.id" (click)="janela.set(j.id)">{{ j.rotulo }}</button> }
        </div>
      }
      <div class="ferramentas">
        <label class="busca-tabela"><svg appIcone="buscar"></svg><input type="search" placeholder="Buscar ativo…" #b [value]="busca()" (input)="busca.set(b.value)" /></label>
        @if (cenarios().length > 1) {
          <select aria-label="Cenário" #sc (change)="cenario.set(+sc.value || null)">
            <option value="" [selected]="!cenario()">Todos os cenários</option>
            @for (c of cenarios(); track c.id) { <option [value]="c.id" [selected]="cenario() === c.id">{{ c.nome }}</option> }
          </select>
        }
        @if (estrategias().length > 1) {
          <select aria-label="Estratégia" #se (change)="estrategia.set(se.value || null)">
            <option value="" [selected]="!estrategia()">Todas as estratégias</option>
            @for (e of estrategias(); track e) { <option [value]="e" [selected]="estrategia() === e">{{ e }}</option> }
          </select>
        }
        @if (filtrando()) { <button class="btn-link pequeno" type="button" (click)="limpar()">Limpar filtros</button> }
      </div>
    </div>

    @if (aba() === 'executadas' && executadas.isLoading() && !executadas.value()) {
      <p class="pequeno suave">Carregando o histórico…</p>
    } @else if (aba() === 'executadas' && executadas.error()) {
      <p class="pequeno suave">Não deu para carregar o histórico agora.</p>
    } @else if (linhas().length) {
      <ul class="lista ordens">
        @for (l of linhas(); track l.chave; let i = $index) {
          @if (aba() === 'pendentes' && (i === 0 || linhas()[i - 1].grupo !== l.grupo)) {
            <li class="grupo">{{ l.grupo === 'confirmada' ? 'Para o próximo pregão' : 'Prévia de hoje · só vira ordem no fechamento' }}</li>
          }
          @if (aba() === 'executadas' && (i === 0 || linhas()[i - 1].data !== l.data)) {
            <li class="grupo">{{ l.data | dataBr }}</li>
          }
          <li>
            <a class="item" [routerLink]="['/laboratorio', l.cenarioId]">
              <span class="t"><span class="badge" [class]="classeTipo(l.tipo)">{{ nomeTipo[l.tipo] ?? l.tipo }}</span> {{ l.ticker ?? '' }}</span>
              <span class="v">
                @if (l.tipo === 'APORTE' || l.tipo === 'RETIRADA' || l.tipo === 'PROVENTO') { {{ l.valor | brl }} }
                @else { {{ l.quantidade | qtd }}@if (l.preco !== null) { <small class="suave"> × {{ l.preco | brl }}</small> } }
              </span>
              <span class="s">{{ l.cenario }} · {{ l.estrategia }}</span>
              <span class="x">@if (l.grupo === 'executada' && l.tipo !== 'APORTE' && l.tipo !== 'RETIRADA' && l.tipo !== 'PROVENTO') { {{ l.valor | brl }} }</span>
              @if (l.motivo) { <span class="linha-toda" [title]="l.motivo">{{ l.motivo }}</span> }
            </a>
          </li>
        }
      </ul>
      @if (aba() === 'executadas' && limiteAtingido()) {
        <p class="pequeno suave">Mostrando as {{ limite }} mais recentes. Diminua o período para ver todas.</p>
      }
    } @else {
      <div class="sem-nada pequeno">
        @if (filtrando()) { Nenhuma ordem com esses filtros. <button class="btn-link" type="button" (click)="limpar()">Limpar filtros</button> }
        @else if (aba() === 'pendentes') { Nenhuma ordem para o próximo pregão. }
        @else { Nenhuma ordem executada nesse período. }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .filtros-ordens { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
    .filtros-ordens select { width: auto; max-width: 240px; }
    @media (max-width: 760px) { .filtros-ordens .ferramentas { display: grid; grid-template-columns: 1fr 1fr; } .filtros-ordens .busca-tabela { grid-column: 1 / -1; } .filtros-ordens select { max-width: none; width: 100%; } }
    .ordens .item .t .badge { margin-right: 6px; vertical-align: 2px; }
    .ordens .linha-toda { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .t-compra { background: var(--cor-positivo-suave); color: var(--cor-positivo-texto); }
    .t-venda { background: var(--cor-negativo-suave); color: var(--cor-negativo-texto); }
  `,
})
export class OrdensPregaoComponent {
  private readonly sinais = inject(SinaisService);
  protected readonly abas = ABAS;
  protected readonly janelas = JANELAS;
  protected readonly tipos = TIPOS;
  protected readonly nomeTipo = NOME_TIPO;
  protected readonly limite = 500;

  protected readonly aba = signal<Aba>('pendentes');
  protected readonly tipo = signal<FiltroTipo>('TODOS');
  protected readonly janela = signal<Janela>('30');
  protected readonly busca = signal('');
  protected readonly cenario = signal<number | null>(null);
  protected readonly estrategia = signal<string | null>(null);

  /** Só busca o histórico quando a aba é aberta. */
  protected readonly executadas = recurso<OrdemExecutada[]>(() =>
    this.aba() === 'executadas' ? `${API}/laboratorio/ordens-executadas?desde=${diasAtras(+this.janela())}&limite=${this.limite}` : undefined,
  );

  protected readonly previaHora = computed(() => (this.sinais.dados()?.previa.length ? this.sinais.dados()?.cotacoesDe?.slice(11, 16) ?? null : null));
  protected readonly limiteAtingido = computed(() => (this.executadas.value()?.length ?? 0) >= this.limite);

  private readonly pendentes = computed<Linha[]>(() => {
    const d = this.sinais.dados();
    if (!d) return [];
    const map = (grupo: 'confirmada' | 'previa') => (s: (typeof d.confirmados)[number], i: number): Linha => ({
      chave: `${grupo}-${i}`, grupo, cenarioId: s.cenarioId, cenario: s.cenario, estrategia: s.estrategia, tipo: s.tipo,
      ticker: s.ticker, quantidade: s.quantidade, preco: null, valor: s.valor, data: null, motivo: s.motivo,
    });
    return [...d.confirmados.map(map('confirmada')), ...d.previa.map(map('previa'))];
  });

  private readonly historico = computed<Linha[]>(() =>
    (this.executadas.value() ?? []).map((o) => ({
      chave: `e-${o.id}`, grupo: 'executada', cenarioId: o.cenarioId, cenario: o.cenario, estrategia: o.estrategia, tipo: o.tipo,
      ticker: o.ticker, quantidade: o.quantidade, preco: o.preco, valor: o.valor, data: o.data, motivo: o.motivo,
    })),
  );

  private readonly base = computed(() => (this.aba() === 'pendentes' ? this.pendentes() : this.historico()));

  protected readonly cenarios = computed(() => {
    const m = new Map<number, string>();
    for (const l of this.base()) m.set(l.cenarioId, l.cenario);
    return [...m].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  });
  protected readonly estrategias = computed(() => [...new Set(this.base().map((l) => l.estrategia))].sort());

  protected readonly filtrando = computed(() => this.tipo() !== 'TODOS' || !!this.busca().trim() || this.cenario() !== null || this.estrategia() !== null);

  protected readonly linhas = computed(() => {
    const t = this.tipo();
    const q = this.busca().trim().toUpperCase();
    const c = this.cenario();
    const e = this.estrategia();
    return this.base().filter(
      (l) => (t === 'TODOS' || l.tipo === t) && (!q || (l.ticker ?? '').toUpperCase().includes(q)) && (c === null || l.cenarioId === c) && (e === null || l.estrategia === e),
    );
  });

  protected readonly contagem = computed(() => {
    const n = this.linhas().length;
    return n === 1 ? '1 ordem' : `${n} ordens`;
  });

  protected classeTipo(tipo: string) {
    return tipo === 'COMPRA' ? 't-compra' : tipo === 'VENDA' ? 't-venda' : '';
  }

  protected trocarAba(a: Aba) {
    this.aba.set(a);
    this.cenario.set(null);
    this.estrategia.set(null);
  }

  protected limpar() {
    this.tipo.set('TODOS');
    this.busca.set('');
    this.cenario.set(null);
    this.estrategia.set(null);
  }
}
