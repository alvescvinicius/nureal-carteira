import { recurso } from '../core/atualizacao';
import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { DetalheAtivo, NOME_TIPO, TipoAtivo, TIPOS_ATIVO } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { fmtBRL, FORMATOS, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

@Component({
  selector: 'app-ativo',
  imports: [RouterLink, GraficoComponent, EstadoComponent, ...FORMATOS],
  template: `
    <p class="pequeno so-desktop"><a routerLink="/carteira">← Carteira</a></p>
    <app-estado [carregando]="res.isLoading()" [erro]="res.error()" />
    @if (mensagem(); as m) { <div class="aviso aviso-erro">{{ m }}</div> }

    @if (res.value(); as d) {
      <header class="page-header mostrar-titulo">
        <div>
          <h1>{{ d.posicao.ticker }} <span class="badge t-{{ d.posicao.tipo }}">{{ nomeTipo[d.posicao.tipo] }}</span></h1>
          <p class="suave">{{ d.posicao.nome || 'Sem nome cadastrado' }}</p>
        </div>
      </header>
      <details class="card recolhivel ajustes-ativo">
        <summary><h2>Tipo, cotação e IR</h2></summary>
        <div class="form-linha">
          <div class="campo">
            <label for="tipo">Tipo do ativo</label>
            <select id="tipo" #sel (change)="mudarTipo(sel.value)">
              @for (t of tipos; track t) { <option [value]="t" [selected]="t === d.posicao.tipo">{{ nomeTipo[t] }}</option> }
            </select>
          </div>
          @if (d.posicao.quantidade > 0 && d.posicao.tipo !== 'RENDA_FIXA' && d.posicao.tipo !== 'TESOURO') {
            <div class="campo">
              <label for="cot">Cotação atual (R$)</label>
              <input id="cot" type="number" step="0.01" min="0" #c [value]="d.posicao.cotacao ?? ''" (change)="salvarCotacao(c.value)" />
              <button class="btn" type="button" style="margin-top: 6px" (click)="buscarCotacao()" [disabled]="buscando()">
                {{ buscando() ? 'Buscando…' : 'Buscar na brapi' }}
              </button>
            </div>
          }
        </div>
      <div class="form-linha" style="margin-top: 12px; margin-bottom: 12px">
        @if (aliquotaEditavel(d.posicao.tipo)) {
          <div class="campo">
            <label for="aliq">Alíquota de IR (%)</label>
            <input id="aliq" type="number" min="0" max="100" step="0.01" #al [value]="d.ativo?.aliquotaIr != null ? d.ativo!.aliquotaIr! * 100 : ''" placeholder="ex.: 17,5" (change)="salvarAliquota(al.value)" />
          </div>
          <p class="pequeno suave" style="max-width: 520px">Renda fixa: informe a alíquota que incide sobre o rendimento deste título (tabela regressiva, 0% para LCI/LCA isentas etc.). Ela é aplicada ao lucro dos resgates na simulação e no IR.</p>
        } @else {
          <p class="pequeno suave">Alíquota de IR sobre o lucro na venda: <strong>{{ d.posicao.aliquotaIr | pct }}</strong> (definida pelo tipo do ativo).</p>
        }
      </div>
      @if (d.posicao.quantidade > 0) {
        <p class="pequeno suave" style="margin-top: -6px">
          Se vendesse tudo na cotação atual: IR estimado de <strong>{{ d.posicao.irEstimadoNaoRealizado | brl }}</strong>
          e resultado líquido de <strong [class]="cls(d.posicao.lucroLiquidoNaoRealizado)">{{ d.posicao.lucroLiquidoNaoRealizado | brl: true }}</strong>
          (sem considerar isenção de R$ 20 mil nem prejuízos a compensar).
        </p>
      }
      <p class="pequeno suave" style="margin: 0">O tipo define a alíquota de IR (ação, ETF e BDR: 15%; FII: 20%). Corrija aqui se a classificação automática errou.</p>
      </details>

      @if (d.avisos.length) {
        <div class="aviso aviso-alerta">
          @for (a of d.avisos; track $index) { <div>{{ a }}</div> }
        </div>
      }

      <section class="grid kpis">
        <div class="card kpi"><div class="rotulo">Quantidade</div><div class="valor">{{ d.posicao.quantidade | qtd }}</div><div class="sub">Preço médio {{ d.posicao.precoMedio | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Valor de mercado</div><div class="valor">{{ d.posicao.valorMercado | brl }}</div><div class="sub">Custo {{ d.posicao.custo | brl }}</div></div>
        <div class="card kpi">
          <div class="rotulo">Resultado não realizado</div>
          <div class="valor" [class]="cls(d.posicao.lucroNaoRealizado)">{{ d.posicao.lucroNaoRealizado | brl: true }}</div>
          <div class="sub">{{ d.posicao.rentabilidadeNaoRealizada | pct: true }}</div>
        </div>
        <div class="card kpi"><div class="rotulo">Lucro realizado</div><div class="valor" [class]="cls(d.posicao.lucroRealizado)">{{ d.posicao.lucroRealizado | brl: true }}</div></div>
        <div class="card kpi"><div class="rotulo">Proventos</div><div class="valor">{{ d.posicao.proventos | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Resultado (preço)</div><div class="valor" [class]="cls(d.posicao.resultadoTotal)">{{ d.posicao.resultadoTotal | brl: true }}</div><div class="sub">Não realizado + realizado, sem proventos</div></div>
      </section>

      @if (grafico(); as cfg) {
        <section class="card">
          <h2>Preço médio e quantidade ao longo do tempo</h2>
          <app-grafico [config]="cfg" [altura]="260" />
        </section>
      }

      <section class="grid duas">
        <div class="card">
          <h2>Vendas realizadas ({{ d.vendas.length }})</h2>
          @if (d.vendas.length) {
            <div class="tabela-wrap rolagem">
              <table>
                <thead><tr><th>Data</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">PM</th><th class="num">Lucro</th></tr></thead>
                <tbody>
                  @for (v of d.vendas; track $index) {
                    <tr>
                      <td>{{ v.data | dataBr }}@if (v.dayTrade) { <span class="badge badge-aviso" style="margin-left: 4px">DT</span> }</td>
                      <td class="num">{{ v.quantidade | qtd }}</td>
                      <td class="num">{{ v.precoVenda | brl }}</td>
                      <td class="num">{{ v.precoMedio | brl }}</td>
                      <td class="num" [class]="cls(v.lucro)">{{ v.lucro | brl: true }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else { <p class="vazio">Nenhuma venda.</p> }
        </div>
        <div class="card">
          <h2>Proventos ({{ d.proventos.length }})</h2>
          @if (d.proventos.length) {
            <div class="tabela-wrap rolagem">
              <table>
                <thead><tr><th>Data</th><th>Tipo</th><th class="num">Valor</th></tr></thead>
                <tbody>
                  @for (p of d.proventos; track $index) {
                    <tr><td>{{ p.data | dataBr }}</td><td><span class="badge">{{ p.categoria }}</span></td><td class="num">{{ p.valor | brl }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else { <p class="vazio">Nenhum provento.</p> }
        </div>
      </section>

      <section class="card">
        <h2>Movimentações ({{ d.movimentacoes.length }})</h2>
        <div class="tabela-wrap rolagem">
          <table>
            <thead><tr><th>Data</th><th>Categoria</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Valor</th><th>Instituição</th></tr></thead>
            <tbody>
              @for (m of d.movimentacoes.slice(0, 200); track m.id) {
                <tr>
                  <td>{{ m.data | dataBr }}</td>
                  <td><span class="badge">{{ m.categoria }}</span></td>
                  <td class="num">{{ m.quantidade | qtd }}</td>
                  <td class="num">{{ m.preco | brl }}</td>
                  <td class="num">{{ m.valor | brl }}</td>
                  <td class="suave pequeno">{{ m.instituicao }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (d.movimentacoes.length > 200) { <p class="pequeno suave">Mostrando as 200 mais recentes. Veja todas em <a routerLink="/movimentacoes">Movimentações</a>.</p> }
      </section>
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
  protected readonly mensagem = signal<string | null>(null);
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
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string; yAxisID?: string }; parsed: { y: number } }) => c.dataset.yAxisID === 'y' ? ` Preço médio: ${fmtBRL(c.parsed.y)}` : ` Quantidade: ${c.parsed.y}` } } },
        scales: {
          y: { position: 'left' as const, ticks: { callback: (v: string | number) => fmtBRL(Number(v)) } },
          y1: { position: 'right' as const, grid: { drawOnChartArea: false } },
          x: { ticks: { maxTicksLimit: 8 } },
        },
      },
    };
  });

  protected async mudarTipo(tipo: string) {
    try {
      await this.api.salvarAtivo(this.ticker(), { tipo: tipo as TipoAtivo });
      this.res.reload();
    } catch (e) {
      this.mensagem.set(msgErro(e));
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
      this.res.reload();
    } catch (e) {
      this.mensagem.set(msgErro(e));
    }
  }

  protected async salvarCotacao(valor: string) {
    const preco = Number(valor.replace(',', '.'));
    if (!(preco > 0)) return;
    try {
      await this.api.salvarCotacao(this.ticker(), preco);
      this.res.reload();
    } catch (e) {
      this.mensagem.set(msgErro(e));
    }
  }

  protected async buscarCotacao() {
    this.buscando.set(true);
    this.mensagem.set(null);
    try {
      const r = await this.api.atualizarCotacoes([this.ticker()]);
      if (r.interrompidoPor || r.falhas.length) this.mensagem.set(r.interrompidoPor ?? `${r.falhas[0].ticker}: ${r.falhas[0].erro}. Informe o preço manualmente.`);
      this.res.reload();
    } catch (e) {
      this.mensagem.set(msgErro(e));
    } finally {
      this.buscando.set(false);
    }
  }
}
