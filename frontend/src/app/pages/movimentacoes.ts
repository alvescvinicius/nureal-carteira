import { recurso } from '../core/atualizacao';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { Categoria, CATEGORIAS, Movimentacao, PaginaMovimentacoes } from '../core/models';
import { comprarPorValor, ModoCompra, MODOS_COMPRA, numero } from '../core/compra';
import { mesAtual, Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { MesComponent } from '../ui/mes.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { FORMATOS, hojeISO, NOME_FORMATO } from '../core/formatos';

const PROVENTOS = ['DIVIDENDO', 'JCP', 'RENDIMENTO'];
const LANCAMENTO: Categoria[] = ['COMPRA', 'VENDA', 'DIVIDENDO', 'JCP', 'RENDIMENTO', 'DESDOBRO', 'GRUPAMENTO', 'BONIFICACAO', 'AMORTIZACAO'];
const NOME_CATEGORIA: Record<string, string> = {
  JCP: 'JCP', BONIFICACAO: 'Bonificação', AMORTIZACAO: 'Amortização', FRACAO: 'Fração', LEILAO_FRACAO: 'Leilão de fração',
};
const DICAS: Partial<Record<Categoria, string>> = {
  COMPRA: 'Quantidade e preço unitário. Use para completar histórico (ex.: uma compra anterior ao extrato, com o preço médio).',
  VENDA: 'Quantidade e preço unitário da venda.',
  DIVIDENDO: 'Quantidade de cotas/ações e o valor total recebido.',
  JCP: 'Quantidade de ações e o valor líquido recebido.',
  RENDIMENTO: 'Quantidade de cotas e o valor total recebido.',
  DESDOBRO: 'Quantidade de ações ADICIONAIS recebidas (o custo total não muda).',
  GRUPAMENTO: 'Quantidade de ações a REMOVER (o custo total não muda).',
  BONIFICACAO: 'Quantidade recebida e, se houver, o valor atribuído (entra no custo).',
  AMORTIZACAO: 'Valor total devolvido (reduz o custo da posição).',
};

@Component({
  selector: 'app-movimentacoes',
  imports: [EstadoComponent, FolhaComponent, MesComponent, SegmentosComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Extrato</h1><p class="suave">Tudo que foi importado ou lançado à mão.</p></div>
      <div class="acoes"><button class="btn" type="button" (click)="folha.set('filtro')">Filtrar</button><button class="btn btn-primario" type="button" (click)="lancar()">Novo lançamento</button></div>
    </header>

    @if (modo() === 'mes') { <app-mes [mes]="mes()" (mesChange)="mes.set($event)" /> }
    @if (filtros(); as f) {
      <div class="titulo-lista"><span class="pequeno suave">{{ f }}</span><button class="btn-link pequeno" type="button" (click)="limpar()">Limpar</button></div>
    }
    <section class="card">
      <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
      @if (res.value(); as r) {
        @if (totais(); as t) {
          <div class="totais"><div><span>Compras</span><b>{{ t.compras | brl }}</b></div><div><span>Vendas</span><b>{{ t.vendas | brl }}</b></div><div><span>Proventos</span><b [class.pos]="t.proventos > 0">{{ t.proventos | brl }}</b></div></div>
        }
        @if (r.itens.length) {
          <ul class="lista">
            @for (g of dias(); track g.data) {
              <li class="grupo">{{ g.data | dataBr }}</li>
              @for (m of g.itens; track m.id) {
                <li [class.inativa]="!m.ativa"><button class="item" type="button" (click)="idAberta.set(m.id)">
                  <span class="t">{{ m.ticker }}</span><span class="v" [class.pos]="ehProvento(m.categoria)">{{ valorDe(m) | brl }}</span>
                  <span class="s">{{ nomeCategoria(m.categoria) }}@if (!m.ativa) { · não conta em dobro }</span><span class="x">@if (m.quantidade && m.preco && !ehUnidade(m.preco)) { {{ m.quantidade | qtd }} × {{ m.preco | brl }} }</span>
                </button></li>
              }
            }
          </ul>
          @if (r.itens.length < r.total && limite() >= 500) { <p class="pequeno suave" style="margin-top: 8px">Ajuste período, ativo ou tipo para consultar registros mais antigos.</p> }
          @else if (r.itens.length < r.total) { <button class="btn btn-mini" style="width:100%;margin-top:8px" type="button" [disabled]="res.isLoading()" (click)="limite.set(limite() + 50)">{{ res.isLoading() ? 'Carregando…' : 'Carregar mais' }}</button> }
        } @else {
          <div class="sem-nada">Nenhuma movimentação{{ filtros() ? ' com esse filtro' : ' neste mês' }}.<br /><button class="btn" type="button" (click)="limpar(); modo.set('tudo')">Ver todas</button></div>
        }
      }
    </section>

    @if (folha() === 'filtro') {
      <app-folha titulo="Filtrar movimentações" (fechar)="folha.set(null)">
        <div class="campo"><label>Período</label><app-segmentos style="margin: 0" [opcoes]="modos" [(valor)]="modo" /></div>
        @if (modo() === 'ano') {
          <div class="campo"><label for="f-ano">Ano</label><select id="f-ano" #y (change)="ano.set(+y.value)">@for (a of anos; track a) { <option [value]="a" [selected]="a === ano()">{{ a }}</option> }</select></div>
        }
        <div class="campo"><label for="f-tk">Ativo</label><input id="f-tk" type="search" placeholder="Código exato, ex.: WRLD11" autocapitalize="characters" autocomplete="off" style="text-transform: uppercase" #t [value]="ticker()" (change)="ticker.set(t.value)" /></div>
        <div class="campo"><label for="f-cat">Tipo</label>
          <select id="f-cat" #s (change)="categoria.set(s.value)"><option value="">Todos</option>
            @for (c of categorias; track c) { <option [value]="c" [selected]="c === categoria()">{{ nomeCategoria(c) }}</option> }
          </select></div>
        <div rodape class="acoes"><button class="btn" type="button" (click)="limpar()">Limpar</button><button class="btn btn-primario" type="button" (click)="folha.set(null)">Ver {{ res.value()?.total ?? '' }}</button></div>
      </app-folha>
    }
    @if (aberta(); as m) {
      <app-folha [titulo]="nomeCategoria(m.categoria) + ' de ' + m.ticker" (fechar)="idAberta.set(null)">
        <dl class="pares">
          <div><dt>Data</dt><dd>{{ m.data | dataBr }}</dd></div>
          <div><dt>Valor</dt><dd>{{ m.valor | brl }}</dd></div>
          @if (m.quantidade) { <div><dt>Quantidade</dt><dd>{{ m.quantidade | qtd }}</dd></div> }
          @if (m.preco) { <div><dt>Preço unitário</dt><dd>{{ m.preco | brl }}</dd></div> }
          @if ((m.categoria === 'COMPRA' || m.categoria === 'VENDA') && m.ativa) {
            <div><dt><label for="mv-tx">Taxas (R$)</label></dt><dd><input id="mv-tx" class="cot" type="number" inputmode="decimal" min="0" step="0.01" #txm [value]="m.taxas" (change)="salvarTaxas(m.id, txm.value)" /></dd></div>
          }
          <div><dt>Origem</dt><dd>{{ m.origem === 'manual' ? 'Lançada à mão' : 'Extrato de ' + nomeFormato[m.origem] }}</dd></div>
          @if (m.instituicao) { <div><dt>Instituição</dt><dd>{{ m.instituicao }}</dd></div> }
        </dl>
        @if (!m.ativa) { <p class="pequeno suave" style="margin-top: 10px">Esta liquidação já aparece detalhada no extrato de Negociação, por isso não entra nos cálculos.</p> }
        <ul class="menu-acoes" style="margin-top: 8px">
          <li><button type="button" (click)="verAtivo(m.ticker)">Ver {{ m.ticker }}</button></li>
          @if (m.manual) { <li><button type="button" class="perigo" (click)="excluir(m.id)">Excluir lançamento</button></li> }
        </ul>
      </app-folha>
    }
    @if (folha() === 'lancar') {
      <app-folha titulo="Novo lançamento" (fechar)="folha.set(null)">
        <div class="form-linha">
          <div class="campo"><label for="m-cat">Tipo</label>
            <select id="m-cat" #b (change)="set('categoria', b.value)">@for (c of lancamento; track c) { <option [value]="c" [selected]="c === f().categoria">{{ nomeCategoria(c) }}</option> }</select></div>
          <div class="campo"><label for="m-tk">Ativo</label><input id="m-tk" type="text" autocapitalize="characters" autocomplete="off" style="text-transform: uppercase" [value]="f().ticker" #c (input)="set('ticker', c.value)" /></div>
          <div class="campo"><label for="m-inst">Instituição financeira</label><input id="m-inst" type="text" maxlength="160" placeholder="Ex.: Nubank" [value]="f().instituicao" #inst (input)="set('instituicao', inst.value)" /></div>
          <div class="campo"><label for="m-data">Data</label><input id="m-data" type="date" [value]="f().data" #a (input)="set('data', a.value)" /></div>
          @if (f().categoria === 'COMPRA') { <app-segmentos class="inteiro" rotulo="Como comprar" [opcoes]="modosCompra" [valor]="modoCompra()" (valorChange)="mudarModoCompra($event)" /> }
          @if (porValor()) {
            <div class="campo"><label for="m-r">Quanto usar (R$)</label><input id="m-r" type="number" inputmode="decimal" min="0" step="0.01" [value]="orcamento()" #r (input)="orcamento.set(r.value)" /></div>
          } @else {
          <div class="campo"><label for="m-q">Quantidade</label><input id="m-q" type="number" inputmode="decimal" min="0" step="any" [value]="f().quantidade" #d (input)="set('quantidade', d.value)" /></div>
          }
          @if (f().categoria === 'COMPRA' || f().categoria === 'VENDA') {
            <div class="campo"><label for="m-p">Preço unitário</label><input id="m-p" type="number" inputmode="decimal" min="0" step="any" [placeholder]="porValor() && cotacaoHoje() ? (cotacaoHoje() | brl) : ''" [value]="f().preco" #e (input)="set('preco', e.value)" /></div>
            <div class="campo"><label for="m-t">Taxas</label><input id="m-t" type="number" inputmode="decimal" min="0" step="any" [value]="f().taxas" #h (input)="set('taxas', h.value)" /></div>
          }
          @if (!porValor()) { <div class="campo"><label for="m-v">Valor total</label><input id="m-v" type="number" inputmode="decimal" min="0" step="any" [value]="f().valor" #g (input)="set('valor', g.value)" /></div> }
          <div class="campo"><label for="m-a">Alíquota de IR (%), só renda fixa</label><input id="m-a" type="number" inputmode="decimal" min="0" max="100" step="0.01" [value]="f().aliquota" #i (input)="set('aliquota', i.value)" /></div>
        </div>
        @if (porValor()) {
          <div class="conta-compra" aria-live="polite">
            @if (!precoCompra()) { Informe o preço unitário para eu calcular quantas cotas cabem. }
            @else if (compra(); as c) {
              @if (c.quantidade) { <b>{{ c.quantidade | plural: 'cota' : 'cotas' }}</b> · {{ c.total | brl }} · sobra {{ c.sobra | brl }} <small>{{ precoCompra() | brl }} cada@if (c.custo) {, já com {{ c.custo | brl }} de taxas }</small> }
              @else { Não dá para uma cota: precisa de {{ c.minimo | brl }}. }
            } @else { Informe quanto quer usar. }
          </div>
        } @else { <p class="pequeno suave" style="margin-top: 10px">{{ dica() }}</p> }
        @if (erro(); as e) { <div class="aviso aviso-erro" style="margin: 0">{{ e }}</div> }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="salvar()">Salvar</button></div>
      </app-folha>
    }
  `,
  styles: `
    .totais { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--cor-borda); font-variant-numeric: tabular-nums; }
    .totais span { display: block; color: var(--cor-texto-suave); font-size: 12px; } .totais b { font-size: 14px; white-space: nowrap; }
  `,
})
export class MovimentacoesPage {
  private readonly api = inject(ApiService);
  protected readonly categorias = CATEGORIAS;
  protected readonly lancamento = LANCAMENTO;
  protected readonly nomeFormato = NOME_FORMATO;

  protected readonly ticker = signal('');
  protected readonly categoria = signal('');
  private readonly tela = inject(TelaService);
  private readonly router = inject(Router);
  protected readonly folha = signal<'filtro' | 'lancar' | null>(null);
  protected readonly idAberta = signal<number | null>(null);
  protected readonly aberta = computed(() => this.res.value()?.itens.find((m) => m.id === this.idAberta()) ?? null);

  /* ---- período (padrão: mês atual) ---- */
  protected readonly modos: Opcao<'mes' | 'ano' | 'tudo'>[] = [{ id: 'mes', rotulo: 'Mês' }, { id: 'ano', rotulo: 'Ano' }, { id: 'tudo', rotulo: 'Tudo' }];
  protected readonly modo = signal<'mes' | 'ano' | 'tudo'>('mes');
  protected readonly mes = signal(mesAtual());
  protected readonly anos = Array.from({ length: 8 }, (_, i) => Number(mesAtual().slice(0, 4)) - i);
  protected readonly ano = signal(this.anos[0]);

  /** O que está sendo listado; ao mudar, volta para a primeira página. */
  private readonly consulta = computed(() =>
    JSON.stringify([this.modo(), this.modo() === 'mes' && this.mes(), this.modo() === 'ano' && this.ano(), this.ticker().trim().toUpperCase(), this.categoria()]),
  );
  protected readonly limite = linkedSignal({ source: this.consulta, computation: () => 50 });
  /** Somas do que está na tela; só quando tudo do filtro foi carregado, para não mostrar um total pela metade. */
  protected readonly totais = computed(() => {
    const r = this.res.value();
    if (!r?.itens.length || r.itens.length < r.total) return null;
    const soma = (cs: string[]) => r.itens.filter((m) => m.ativa && cs.includes(m.categoria)).reduce((s, m) => s + (this.valorDe(m) ?? 0), 0);
    return { compras: soma(['COMPRA']), vendas: soma(['VENDA']), proventos: soma(PROVENTOS) };
  });
  /** Alguns extratos trazem só quantidade e preço. */
  protected valorDe(m: Movimentacao) { return m.valor ?? (m.quantidade && m.preco ? m.quantidade * m.preco : null); }
  protected ehProvento(c: string) { return PROVENTOS.includes(c); }

  protected readonly filtros = computed(() =>
    [this.modo() === 'ano' && `Ano de ${this.ano()}`, this.modo() === 'tudo' && 'Todo o histórico', this.ticker().trim().toUpperCase(), this.categoria() && this.nomeCategoria(this.categoria())].filter(Boolean).join(' · '),
  );
  protected limpar() {
    this.modo.set('mes');
    this.mes.set(mesAtual());
    this.ticker.set('');
    this.categoria.set('');
  }
  protected nomeCategoria(c: string) {
    return NOME_CATEGORIA[c] ?? c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, ' ');
  }
  /** Renda fixa vem em unidades de centavos: mostrar "57.892 × R$ 0,01" não ajuda ninguém. */
  protected ehUnidade(preco: number) {
    return preco < 0.05;
  }
  protected readonly dias = computed(() => {
    const g: { data: string; itens: Movimentacao[] }[] = [];
    for (const m of this.res.value()?.itens ?? []) {
      if (g.at(-1)?.data !== m.data) g.push({ data: m.data, itens: [] });
      g.at(-1)!.itens.push(m);
    }
    return g;
  });

  constructor() {
    this.tela.usar({
      atalhos: () => [{ rotulo: 'Filtrar', icone: 'filtro', fn: () => this.folha.set('filtro') }],
      principal: () => ({ rotulo: 'Lançar', fn: () => this.lancar() }),
    });
  }
  protected lancar() {
    this.erro.set(null);
    this.folha.set('lancar');
  }
  protected verAtivo(ticker: string) {
    return this.router.navigate(['/carteira', ticker]);
  }

  protected readonly res = recurso<PaginaMovimentacoes>(() => {
    const params: Record<string, string | number> = { limite: Math.min(500, this.limite()) };
    if (this.ticker().trim()) params['ticker'] = this.ticker().trim();
    if (this.categoria()) params['categoria'] = this.categoria();
    if (this.modo() === 'mes') params['mes'] = this.mes();
    if (this.modo() === 'ano') params['ano'] = this.ano();
    return { url: `${API}/movimentacoes`, params };
  }, () => this.consulta()); // "Mostrar mais" mantém a lista na tela enquanto busca o resto

  protected readonly erro = signal<string | null>(null);
  protected readonly f = signal({ data: hojeISO(), instituicao: '', categoria: 'COMPRA' as Categoria, ticker: '', quantidade: '', preco: '', valor: '', taxas: '', aliquota: '' });
  protected readonly dica = computed(() => DICAS[this.f().categoria] ?? '');

  /* ---- compra por valor: o app calcula as cotas ---- */
  protected readonly modosCompra = MODOS_COMPRA;
  protected readonly modoCompra = signal<ModoCompra>('quantidade');
  protected readonly orcamento = signal('');
  protected readonly porValor = computed(() => this.f().categoria === 'COMPRA' && this.modoCompra() === 'valor');
  private readonly cotacoes = recurso<{ ticker: string; preco: number | string }[]>(() => (this.folha() === 'lancar' ? `${API}/cotacoes` : undefined));
  /** Cotação do dia, se o app tiver e a compra for de hoje. */
  protected readonly cotacaoHoje = computed(() => {
    const { ticker, data } = this.f();
    const t = ticker.trim().toUpperCase();
    return data === hojeISO() ? Number(this.cotacoes.value()?.find((c) => c.ticker === t)?.preco) || null : null;
  });
  protected readonly precoCompra = computed(() => numero(this.f().preco) ?? this.cotacaoHoje());
  protected readonly compra = computed(() => comprarPorValor(numero(this.orcamento()) ?? 0, this.precoCompra() ?? 0, 0, Math.max(0, numero(this.f().taxas) ?? 0)));
  protected mudarModoCompra(m: ModoCompra) {
    const q = this.compra()?.quantidade;
    if (m === 'quantidade' && q) this.f.update((x) => ({ ...x, quantidade: String(q), valor: '' }));
    this.modoCompra.set(m);
  }

  protected set(k: string, v: string) {
    this.erro.set(null);
    this.f.update((x) => ({ ...x, [k]: v }));
  }

  protected async salvar() {
    const f = this.f();
    const n = (s: string) => (s === '' ? null : Number(s.replace(',', '.')));
    const ticker = f.ticker.trim().toUpperCase();
    if (!ticker || !f.data) return this.erro.set('Informe a data e o ativo.');
    const c = this.porValor() ? this.compra() : null;
    if (this.porValor()) {
      if (!this.precoCompra()) return this.erro.set('Informe o preço unitário.');
      if (!c) return this.erro.set('Informe quanto quer usar.');
      if (!c.quantidade) return this.erro.set('O valor informado não chega a uma cota.');
    } else if (n(f.quantidade) === null && n(f.valor) === null) return this.erro.set('Informe a quantidade ou o valor.');
    this.erro.set(null);
    try {
      await this.api.criarMovimentacao({
        data: f.data, categoria: f.categoria, ticker, instituicao: f.instituicao.trim(), quantidade: c ? c.quantidade : (n(f.quantidade) ?? 0),
        preco: c ? this.precoCompra() : n(f.preco), valor: c ? Math.round(c.quantidade * this.precoCompra()! * 100) / 100 : n(f.valor), taxas: n(f.taxas) ?? 0,
        ...(n(f.aliquota) !== null ? { aliquotaIr: n(f.aliquota)! / 100 } : {}),
      });
      this.f.set({ ...f, ticker: '', quantidade: '', preco: '', valor: '', taxas: '', aliquota: '' });
      this.orcamento.set('');
      this.folha.set(null);
      this.tela.avisar('Lançamento salvo.');
      this.mostrar(ticker, f.categoria, f.data);
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  /** Ajusta período e filtros para o lançamento recém-salvo aparecer na lista. */
  private mostrar(ticker: string, categoria: Categoria, data: string) {
    if (this.ticker().trim() && this.ticker().trim().toUpperCase() !== ticker) this.ticker.set('');
    if (this.categoria() && this.categoria() !== categoria) this.categoria.set('');
    const fora = this.modo() === 'mes' ? !data.startsWith(this.mes()) : this.modo() === 'ano' && !data.startsWith(String(this.ano()));
    if (!fora) return;
    this.modo.set('mes');
    this.mes.set(data.slice(0, 7));
  }

  protected async salvarTaxas(id: number, v: string) {
    try {
      await this.api.atualizarTaxas(id, Math.max(0, Number(v.replace(',', '.')) || 0));
      this.tela.avisar('Taxas salvas.');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }

  protected async excluir(id: number) {
    if (!(await this.tela.confirmar('Excluir lançamento?', 'A carteira e o IR são recalculados sem ele.', 'Excluir'))) return;
    this.idAberta.set(null);
    try {
      await this.api.excluirMovimentacao(id);
      this.tela.avisar('Lançamento excluído.');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
}
