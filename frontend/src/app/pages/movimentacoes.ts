import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { Categoria, CATEGORIAS, PaginaMovimentacoes } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { FORMATOS, hojeISO, NOME_FORMATO } from '../shared/formatos';

const LANCAMENTO: Categoria[] = ['COMPRA', 'VENDA', 'DIVIDENDO', 'JCP', 'RENDIMENTO', 'DESDOBRO', 'GRUPAMENTO', 'BONIFICACAO', 'AMORTIZACAO'];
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
  imports: [RouterLink, EstadoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Movimentações</h1>
        <p class="suave">Tudo que foi importado ou lançado manualmente.</p>
      </div>
      <button class="btn btn-primario" (click)="formAberto.set(!formAberto())">{{ formAberto() ? 'Fechar' : 'Novo lançamento' }}</button>
    </header>

    @if (formAberto()) {
      <section class="card">
        <h2>Lançamento manual</h2>
        <div class="form-linha">
          <div class="campo"><label for="m-data">Data</label><input id="m-data" type="date" [value]="f().data" #a (input)="set('data', a.value)" /></div>
          <div class="campo">
            <label for="m-cat">Categoria</label>
            <select id="m-cat" #b (change)="set('categoria', b.value)">
              @for (c of lancamento; track c) { <option [value]="c" [selected]="c === f().categoria">{{ c }}</option> }
            </select>
          </div>
          <div class="campo"><label for="m-tk">Ativo (ticker)</label><input id="m-tk" type="text" style="text-transform: uppercase; width: 130px" [value]="f().ticker" #c (input)="set('ticker', c.value)" /></div>
          <div class="campo"><label for="m-q">Quantidade</label><input id="m-q" type="number" min="0" step="any" [value]="f().quantidade" #d (input)="set('quantidade', d.value)" /></div>
          <div class="campo"><label for="m-p">Preço unitário</label><input id="m-p" type="number" min="0" step="any" [value]="f().preco" #e (input)="set('preco', e.value)" /></div>
          <div class="campo"><label for="m-v">Valor total</label><input id="m-v" type="number" min="0" step="any" [value]="f().valor" #g (input)="set('valor', g.value)" /></div>
          <div class="campo"><label for="m-t">Taxas</label><input id="m-t" type="number" min="0" step="any" [value]="f().taxas" #h (input)="set('taxas', h.value)" /></div>
          <div class="campo"><label for="m-a">Alíquota IR % <span class="suave">(renda fixa)</span></label><input id="m-a" type="number" min="0" max="100" step="0.01" placeholder="ex.: 15" [value]="f().aliquota" #i (input)="set('aliquota', i.value)" /></div>
        </div>
        <p class="pequeno suave" style="margin-top: 8px">{{ dica() }}</p>
        @if (erro(); as e) { <div class="aviso aviso-erro">{{ e }}</div> }
        <button class="btn btn-primario" (click)="salvar()">Salvar lançamento</button>
      </section>
    }

    <section class="card">
      <div class="form-linha filtros" style="margin-bottom: 12px">
        <div class="campo"><label for="f-tk">Ativo</label><input id="f-tk" type="search" placeholder="Ticker" style="width: 130px; text-transform: uppercase" #t [value]="ticker()" (change)="ticker.set(t.value); pagina.set(1)" /></div>
        <div class="campo">
          <label for="f-cat">Categoria</label>
          <select id="f-cat" #s (change)="categoria.set(s.value); pagina.set(1)">
            <option value="">Todas</option>
            @for (c of categorias; track c) { <option [value]="c" [selected]="c === categoria()">{{ c }}</option> }
          </select>
        </div>
        <div class="campo"><label for="f-ano">Ano</label><input id="f-ano" type="number" placeholder="Todos" style="width: 90px" #y [value]="ano()" (change)="ano.set(y.value); pagina.set(1)" /></div>
      </div>

      <app-estado [carregando]="res.isLoading()" [erro]="res.error()" />
      @if (res.value(); as r) {
        @if (r.itens.length) {
          <ul class="lista-movs so-movel">
            @for (m of r.itens; track m.id) {
              <li [class.inativa]="!m.ativa">
                <div class="linha-dupla">
                  <span><span class="badge">{{ m.categoria }}</span> <a [routerLink]="['/carteira', m.ticker]"><strong>{{ m.ticker }}</strong></a></span>
                  <strong class="num">{{ m.valor | brl }}</strong>
                </div>
                <div class="linha-dupla pequeno suave">
                  <span>{{ m.data | dataBr }} · {{ m.origem === 'manual' ? 'Manual' : nomeFormato[m.origem] }}@if (!m.ativa) { · coberta }</span>
                  <span class="num">@if (m.quantidade) { {{ m.quantidade | qtd }} × {{ m.preco | brl }} }</span>
                </div>
                @if (((m.categoria === 'COMPRA' || m.categoria === 'VENDA') && m.ativa) || m.manual) {
                  <div class="linha-dupla pequeno" style="margin-top: 6px">
                    @if ((m.categoria === 'COMPRA' || m.categoria === 'VENDA') && m.ativa) {
                      <label class="suave">Taxas <input class="cot" type="number" inputmode="decimal" min="0" step="0.01" #txm [value]="m.taxas" (change)="salvarTaxas(m.id, txm.value)" /></label>
                    } @else { <span></span> }
                    @if (m.manual) { <button class="btn btn-mini btn-perigo" (click)="excluir(m.id)">Excluir</button> }
                  </div>
                }
              </li>
            }
          </ul>
          <div class="tabela-wrap so-desktop">
            <table>
              <thead><tr><th>Data</th><th>Categoria</th><th>Ativo</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Valor</th><th class="num">Taxas</th><th>Origem</th><th></th></tr></thead>
              <tbody>
                @for (m of r.itens; track m.id) {
                  <tr [class.inativa]="!m.ativa">
                    <td>{{ m.data | dataBr }}</td>
                    <td><span class="badge">{{ m.categoria }}</span></td>
                    <td><a [routerLink]="['/carteira', m.ticker]">{{ m.ticker }}</a></td>
                    <td class="num">{{ m.quantidade | qtd }}</td>
                    <td class="num">{{ m.preco | brl }}</td>
                    <td class="num">{{ m.valor | brl }}</td>
                    <td class="num">
                      @if ((m.categoria === 'COMPRA' || m.categoria === 'VENDA') && m.ativa) {
                        <input class="cot" type="number" min="0" step="0.01" #tx [value]="m.taxas" (change)="salvarTaxas(m.id, tx.value)" title="Corretagem/emolumentos desta operação" />
                      } @else { {{ m.taxas | brl }} }
                    </td>
                    <td>
                      <span class="badge">{{ m.origem === 'manual' ? 'Manual' : nomeFormato[m.origem] }}</span>
                      @if (!m.ativa) { <span class="badge badge-aviso" title="Esta liquidação já está coberta pelas operações da Negociação e não entra nos cálculos">coberta</span> }
                    </td>
                    <td class="num">@if (m.manual) { <button class="btn btn-mini btn-perigo" (click)="excluir(m.id)">Excluir</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="acoes" style="justify-content: space-between; margin-top: 12px">
            <span class="suave pequeno">{{ r.total }} movimentação(ões) · página {{ pagina() }} de {{ paginas() }}</span>
            <span class="acoes">
              <button class="btn btn-mini" [disabled]="pagina() <= 1" (click)="pagina.set(pagina() - 1)">← Anterior</button>
              <button class="btn btn-mini" [disabled]="pagina() >= paginas()" (click)="pagina.set(pagina() + 1)">Próxima →</button>
            </span>
          </div>
          <p class="pequeno suave" style="margin-top: 8px">
            Linhas riscadas ("coberta") são liquidações da Movimentação já representadas pelas operações detalhadas da Negociação.
            As taxas de corretagem não vêm nos extratos da B3: informe-as aqui para o preço médio ficar exato.
            Linhas importadas só saem excluindo a importação.
          </p>
        } @else {
          <p class="vazio">Nenhuma movimentação encontrada.</p>
        }
      }
    </section>
  `,
})
export class MovimentacoesPage {
  private readonly api = inject(ApiService);
  protected readonly categorias = CATEGORIAS;
  protected readonly lancamento = LANCAMENTO;
  protected readonly nomeFormato = NOME_FORMATO;

  protected readonly ticker = signal('');
  protected readonly categoria = signal('');
  protected readonly ano = signal('');
  protected readonly pagina = signal(1);
  private readonly limite = 50;

  protected readonly res = recurso<PaginaMovimentacoes>(() => {
    const params: Record<string, string | number> = { limite: this.limite, pagina: this.pagina() };
    if (this.ticker().trim()) params['ticker'] = this.ticker().trim();
    if (this.categoria()) params['categoria'] = this.categoria();
    if (this.ano()) params['ano'] = this.ano();
    return { url: `${API}/movimentacoes`, params };
  });
  protected readonly paginas = computed(() => Math.max(1, Math.ceil((this.res.value()?.total ?? 0) / this.limite)));

  protected readonly formAberto = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly f = signal({ data: hojeISO(), categoria: 'COMPRA' as Categoria, ticker: '', quantidade: '', preco: '', valor: '', taxas: '', aliquota: '' });
  protected readonly dica = computed(() => DICAS[this.f().categoria] ?? '');

  protected set(k: string, v: string) {
    this.f.update((x) => ({ ...x, [k]: v }));
  }

  protected async salvar() {
    const f = this.f();
    const n = (s: string) => (s === '' ? null : Number(s.replace(',', '.')));
    const ticker = f.ticker.trim().toUpperCase();
    if (!ticker || !f.data) return this.erro.set('Informe a data e o ativo.');
    if (n(f.quantidade) === null && n(f.valor) === null) return this.erro.set('Informe a quantidade ou o valor.');
    this.erro.set(null);
    try {
      await this.api.criarMovimentacao({
        data: f.data, categoria: f.categoria, ticker, quantidade: n(f.quantidade) ?? 0,
        preco: n(f.preco), valor: n(f.valor), taxas: n(f.taxas) ?? 0,
        ...(n(f.aliquota) !== null ? { aliquotaIr: n(f.aliquota)! / 100 } : {}),
      });
      this.f.set({ ...f, ticker: '', quantidade: '', preco: '', valor: '', taxas: '', aliquota: '' });
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  protected async salvarTaxas(id: number, v: string) {
    try {
      await this.api.atualizarTaxas(id, Math.max(0, Number(v.replace(',', '.')) || 0));
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  protected async excluir(id: number) {
    if (!confirm('Excluir este lançamento manual?')) return;
    try {
      await this.api.excluirMovimentacao(id);
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }
}
