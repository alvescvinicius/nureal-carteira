import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { recurso } from '../core/atualizacao';
import { OCULTO_QTD, valoresOcultos } from '../core/privacidade';
import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { DetalheAtivo, NOME_TIPO, TipoAtivo, TIPOS_ATIVO } from '../core/models';
import { Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { PaginacaoComponent } from '../ui/paginacao.component';
import { fmtBRL, FORMATOS, sinalClasse } from '../core/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

@Component({
  selector: 'app-ativo',
  imports: [PainelRecolhivelComponent, RouterLink, GraficoComponent, EstadoComponent, FolhaComponent, SegmentosComponent, PaginacaoComponent, ...FORMATOS],
  template: `
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
    @if (res.value(); as d) {
      <header class="page-header so-desktop">
        <div><p class="pequeno"><a routerLink="/carteira">← Carteira</a></p><h1>{{ d.posicao.ticker }}</h1></div>
        <div class="acoes"><button class="btn" type="button" (click)="folha.set('ajustes')">Cotação e tipo</button><button class="btn btn-perigo" type="button" (click)="remover()">Remover</button></div>
      </header>
      <p class="pequeno suave">{{ nomeTipo[d.posicao.tipo] }}@if (d.posicao.nome) { · {{ d.posicao.nome }} }</p>
      <section class="destaque">
        <div class="rotulo">{{ d.posicao.quantidade > 0 ? 'Valor hoje' : 'Posição encerrada' }}</div>
        <div class="valor">{{ d.posicao.valorMercado | brl }}</div>
        <div class="variacao"><span [class]="cls(d.posicao.lucroNaoRealizado)">{{ d.posicao.lucroNaoRealizado | brl: true }} · {{ d.posicao.rentabilidadeNaoRealizada | pct: true }}</span> <span class="suave">sobre o custo</span></div>
        <div class="faixa">
          @if (d.posicao.tipo === 'RENDA_FIXA' || d.posicao.tipo === 'TESOURO') {
            <div><span>Custo</span><b>{{ d.posicao.custo | brl }}</b></div>
          } @else {
            <div><span>Quantidade</span><b>{{ d.posicao.quantidade | qtd }}</b></div>
            <div><span>Preço médio</span><b>{{ d.posicao.precoMedio | brl }}</b></div>
            <div><span>Cotação</span><b>{{ d.posicao.cotacao | brl }}</b></div>
          }
        </div>
      </section>
      @if (d.avisos.length) { <button class="sinal" type="button" (click)="folha.set('avisos')">{{ d.avisos.length | plural: 'aviso' : 'avisos' }} sobre o histórico</button> }

      <app-painel-recolhivel chave="ativo-resultados" titulo="Resultados e proventos" padrao="recolhido"><ng-template>
        <dl class="pares">
          <div><dt>Lucro já realizado</dt><dd [class]="cls(d.posicao.lucroRealizado)">{{ d.posicao.lucroRealizado | brl: true }}</dd></div>
          <div><dt>Proventos recebidos</dt><dd>{{ d.posicao.proventos | brl }}</dd></div>
          @if (d.posicao.quantidade > 0) { <div><dt>Se vender tudo, após o IR</dt><dd [class]="cls(d.posicao.lucroLiquidoNaoRealizado)">{{ d.posicao.lucroLiquidoNaoRealizado | brl: true }}</dd></div> }
        </dl>
      </ng-template></app-painel-recolhivel>

      @if (grafico(); as cfg) {
        <app-painel-recolhivel chave="ativo-grafico" titulo="Preço médio e quantidade" padrao="recolhido"><ng-template><app-grafico [config]="cfg" [altura]="220" /></ng-template></app-painel-recolhivel>
      }

      <section class="card">
        <app-segmentos rotulo="Mostrar" [opcoes]="visoes" [valor]="visao()" (valorChange)="mudarVisao($event)" />
        <app-paginacao [total]="totalLista()" [pagina]="paginaLista()" [tamanho]="tamanhoLista" rotulo="registros" (paginaChange)="paginaLista.set($event)" />
        <ul class="lista">
          @switch (visao()) {
            @case ('movs') {
              @for (m of d.movimentacoes.slice(paginaLista() * tamanhoLista, (paginaLista() + 1) * tamanhoLista); track m.id) {
                <li [class.inativa]="!m.ativa"><div class="item"><span class="t">{{ m.categoria.charAt(0) + m.categoria.slice(1).toLowerCase() }}</span><span class="v">{{ m.valor | brl }}</span>
                  <span class="s">{{ m.data | dataBr }}</span><span class="x">@if (m.quantidade && m.preco) { {{ m.quantidade | qtd }} × {{ m.preco | brl }} }</span></div></li>
              } @empty { <li class="sem-nada">Nenhuma movimentação.</li> }
            }
            @case ('vendas') {
              @for (x of d.vendas.slice(paginaLista() * tamanhoLista, (paginaLista() + 1) * tamanhoLista); track $index) {
                <li><div class="item"><span class="t">{{ x.data | dataBr }}@if (x.dayTrade) { <span class="badge badge-aviso">day trade</span> }</span><span class="v" [class]="cls(x.lucro)">{{ x.lucro | brl: true }}</span>
                  <span class="s">{{ x.quantidade | qtd }} × {{ x.precoVenda | brl }}</span><span class="x">preço médio {{ x.precoMedio | brl }}</span></div></li>
              } @empty { <li class="sem-nada">Nenhuma venda.</li> }
            }
            @case ('proventos') {
              @for (p of d.proventos.slice(paginaLista() * tamanhoLista, (paginaLista() + 1) * tamanhoLista); track $index) {
                <li><div class="item"><span class="t">{{ p.categoria === 'JCP' ? 'JCP' : p.categoria.charAt(0) + p.categoria.slice(1).toLowerCase() }}</span><span class="v">{{ p.valor | brl }}</span><span class="s">{{ p.data | dataBr }}</span></div></li>
              } @empty { <li class="sem-nada">Nenhum provento.</li> }
            }
          }
        </ul>
      </section>

      @if (folha() === 'avisos') {
        <app-folha titulo="Avisos" (fechar)="folha.set(null)"><ul class="lista">@for (a of d.avisos; track $index) { <li style="padding: 12px 0">{{ a }}</li> }</ul></app-folha>
      }
      @if (folha() === 'ajustes') {
        <app-folha titulo="Cotação e tipo" (fechar)="folha.set(null)">
          @if (d.posicao.quantidade > 0 && d.posicao.tipo !== 'RENDA_FIXA' && d.posicao.tipo !== 'TESOURO') {
            <div class="campo"><label for="cot">Cotação atual (R$)</label>
              <div style="display: flex; gap: 8px"><input id="cot" style="flex: 1" type="number" inputmode="decimal" step="0.01" min="0" #c [value]="d.posicao.cotacao ?? ''" (change)="salvarCotacao(c.value)" />
                <button class="btn" type="button" (click)="buscarCotacao()" [disabled]="buscando()">{{ buscando() ? 'Buscando…' : 'Buscar' }}</button></div></div>
          }
          <div class="campo"><label for="tipo">Tipo do ativo</label>
            <select id="tipo" #sel (change)="mudarTipo(sel.value)">@for (t of tipos; track t) { <option [value]="t" [selected]="t === d.posicao.tipo">{{ nomeTipo[t] }}</option> }</select></div>
          @if (aliquotaEditavel(d.posicao.tipo)) {
            <div class="campo"><label for="aliq">Alíquota de IR (%)</label>
              <input id="aliq" type="number" inputmode="decimal" min="0" max="100" step="0.01" #al [value]="d.ativo?.aliquotaIr != null ? d.ativo!.aliquotaIr! * 100 : ''" placeholder="ex.: 17,5" (change)="salvarAliquota(al.value)" /></div>
            <p class="pequeno suave" style="margin-top: 8px">A que incide sobre o rendimento deste título; 0 para os isentos, como LCI e LCA.</p>
          } @else { <p class="pequeno suave" style="margin-top: 8px">O tipo define a alíquota na venda: {{ d.posicao.aliquotaIr | pct }}.</p> }
          <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="folha.set(null)">Pronto</button></div>
        </app-folha>
      }
    }
  `,
})
export class AtivoPage {
  /** Parâmetro de rota :ticker (via withComponentInputBinding). */
  readonly ticker = input.required<string>();
  private readonly api = inject(ApiService);
  protected readonly res = recurso<DetalheAtivo>(() => `${API}/carteira/${encodeURIComponent(this.ticker())}`);
  protected readonly nomeTipo = NOME_TIPO;
  protected readonly tipos = TIPOS_ATIVO;
  protected readonly cls = sinalClasse;
  private readonly tela = inject(TelaService);
  private readonly router = inject(Router);
  protected readonly folha = signal<'avisos' | 'ajustes' | null>(null);
  protected readonly visoes: Opcao<'movs' | 'vendas' | 'proventos'>[] = [{ id: 'movs', rotulo: 'Movimentações' }, { id: 'vendas', rotulo: 'Vendas' }, { id: 'proventos', rotulo: 'Proventos' }];
  protected readonly visao = signal<'movs' | 'vendas' | 'proventos'>('movs');
  protected readonly paginaLista = signal(0);
  protected readonly tamanhoLista = 4;
  protected readonly totalLista = computed(() => {
    const d = this.res.value();
    if (!d) return 0;
    return this.visao() === 'movs' ? d.movimentacoes.length : this.visao() === 'vendas' ? d.vendas.length : d.proventos.length;
  });
  protected readonly paginasLista = computed(() => Math.max(1, Math.ceil(this.totalLista() / this.tamanhoLista)));
  protected readonly inicioLista = computed(() => this.totalLista() ? this.paginaLista() * this.tamanhoLista + 1 : 0);
  protected readonly fimLista = computed(() => Math.min((this.paginaLista() + 1) * this.tamanhoLista, this.totalLista()));

  protected mudarVisao(visao: 'movs' | 'vendas' | 'proventos') { this.visao.set(visao); this.paginaLista.set(0); }

  constructor() {
    this.tela.usar({
      menu: () => [
        { rotulo: 'Cotação e tipo do ativo', fn: () => this.folha.set('ajustes') },
        { rotulo: 'Remover da carteira', detalhe: 'Dá para restaurar depois', perigo: true, fn: () => this.remover() },
      ],
    });
  }

  protected async remover() {
    const t = this.ticker();
    if (!(await this.tela.confirmar(`Remover ${t}?`, 'Posição, vendas e proventos dele deixam de entrar nos totais e no IR. As movimentações não são apagadas e você pode restaurar depois.', 'Remover'))) return;
    try {
      await this.api.salvarAtivo(t, { ignorado: true });
      this.tela.avisar(`${t} removido da carteira.`);
      await this.router.navigate(['/carteira']);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
  protected readonly buscando = signal(false);

  protected readonly grafico = computed(() => {
    const h = this.res.value()?.historico;
    if (!h || h.length < 2) return null;
    return {
      type: 'line' as const,
      data: {
        labels: h.map((p) => p.data.split('-').reverse().join('/')),
        datasets: [
          { label: 'Preço médio (R$)', data: h.map((p) => (p.quantidade > 0 ? p.precoMedio : null)), spanGaps: false, borderColor: CORES[0], backgroundColor: CORES[0], stepped: true, pointRadius: 2, borderWidth: 2, yAxisID: 'y' },
          { label: 'Quantidade', data: h.map((p) => p.quantidade), borderColor: CORES[2], backgroundColor: CORES[2], stepped: true, pointRadius: 0, borderWidth: 2, borderDash: [5, 4], yAxisID: 'y1' },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string; yAxisID?: string }; parsed: { y: number } }) => c.dataset.yAxisID === 'y' ? ` Preço médio: ${fmtBRL(c.parsed.y)}` : ` Quantidade: ${valoresOcultos() ? OCULTO_QTD : c.parsed.y}` } } },
        scales: {
          y: { position: 'left' as const, ticks: { callback: (v: string | number) => (valoresOcultos() ? '' : fmtBRL(Number(v))) } },
          y1: { position: 'right' as const, grid: { drawOnChartArea: false }, ticks: { callback: (v: string | number) => (valoresOcultos() ? '' : v) } },
          x: { ticks: { maxTicksLimit: 8 } },
        },
      },
    };
  });

  protected async mudarTipo(tipo: string) {
    try {
      await this.api.salvarAtivo(this.ticker(), { tipo: tipo as TipoAtivo });
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }

  protected aliquotaEditavel(tipo: TipoAtivo) {
    return tipo === 'RENDA_FIXA' || tipo === 'TESOURO' || tipo === 'OUTRO';
  }

  protected async salvarAliquota(valor: string) {
    const n = valor.trim() === '' ? null : Number(valor.replace(',', '.'));
    if (n !== null && !(n >= 0 && n <= 100)) return;
    try {
      await this.api.salvarAtivo(this.ticker(), { aliquotaIr: n === null ? null : n / 100 });
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }

  protected async salvarCotacao(valor: string) {
    const preco = Number(valor.replace(',', '.'));
    if (!(preco > 0)) return;
    try {
      await this.api.salvarCotacao(this.ticker(), preco);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }

  protected async buscarCotacao() {
    this.buscando.set(true);
    try {
      const r = await this.api.atualizarCotacoes([this.ticker()]);
      if (r.interrompidoPor || r.falhas.length) this.tela.avisar(r.interrompidoPor ?? `${r.falhas[0].ticker}: ${r.falhas[0].erro}. Informe o preço manualmente.`, 'aviso-erro');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    } finally {
      this.buscando.set(false);
    }
  }
}
