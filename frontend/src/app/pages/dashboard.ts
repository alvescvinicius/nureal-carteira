import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AnoService } from '../core/ano.service';
import { API, ApiService } from '../core/api.service';
import { Dashboard, Evolucao, NOME_TIPO, TipoAtivo } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { fmtBRL, fmtCompacto, FORMATOS, mesCurto, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, GraficoComponent, EstadoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Painel</h1>
        <p class="suave">Visão geral da carteira e da meta de {{ ano() }}</p>
      </div>
      <button class="btn" (click)="dash.reload(); evo.reload()">Atualizar</button>
    </header>

    <app-estado [carregando]="dash.isLoading()" [erro]="dash.error()" />

    @if (dash.value(); as d) {
      @if (d.totais.custo === 0 && d.totais.proventos === 0 && d.totais.lucroRealizado === 0) {
        <div class="card vazio">
          <p><strong>Nenhuma movimentação importada ainda.</strong></p>
          <p>Importe os extratos de Negociação e Movimentação da B3 para começar.</p>
          <a class="btn btn-primario" routerLink="/importar">Importar planilhas</a>
        </div>
      } @else {
        @if (d.ignorados; as ig) {
          <div class="aviso aviso-alerta">
            <strong>Ativos removidos da carteira:</strong> {{ ig.tickers.join(', ') }}.
            Eles (e conversões ligadas a eles) estão fora dos totais, do IR e das metas. Impacto:
            @if (ig.impacto.valorMercado) { patrimônio {{ ig.impacto.valorMercado | brl: true }} · }
            lucro realizado <span [class]="cls(ig.impacto.lucroRealizado)">{{ ig.impacto.lucroRealizado | brl: true }}</span> ·
            proventos {{ ig.impacto.proventos | brl: true }}.
            <div class="acoes" style="margin-top: 8px">
              @for (t of ig.tickers; track t) { <button class="btn btn-mini" type="button" (click)="restaurar(t)">Restaurar {{ t }}</button> }
            </div>
            <div class="pequeno" style="margin-top: 6px">Se o ativo foi vendido ou convertido, restaure: o resultado dele é real e conta no IR.</div>
          </div>
        }
        <section class="grid kpis">
          <div class="card kpi">
            <div class="rotulo">Patrimônio (mercado)</div>
            <div class="valor">{{ d.totais.valorMercado | brl }}</div>
            <div class="sub">Custo investido {{ d.totais.custo | brl }}</div>
            @if (rendaFixa(d) > 0) {
              <div class="sub">Renda variável {{ d.totais.valorMercado - rendaFixa(d) | brl }} · Renda fixa {{ rendaFixa(d) | brl }}</div>
            }
            @if (d.cotacoes; as c) {
              <div class="sub" [class.neg]="c.desatualizadas.length || c.semCotacao.length">
                @if (c.maisAntigaEm) { Cotações de {{ dataHora(c.maisAntigaEm) }} }
                @if (c.desatualizadas.length) { · desatualizadas: {{ c.desatualizadas.join(', ') }} }
                @if (c.semCotacao.length) { · sem cotação: {{ c.semCotacao.join(', ') }} }
                @if (c.desatualizadas.length || c.semCotacao.length) {
                  <button class="btn-link" type="button" (click)="atualizarCotacoes()" [disabled]="atualizando()">{{ atualizando() ? 'atualizando…' : 'atualizar agora' }}</button>
                }
              </div>
            }
          </div>
          <div class="card kpi">
            <div class="rotulo">Resultado não realizado</div>
            <div class="valor" [class]="cls(d.totais.lucroNaoRealizado)">{{ d.totais.lucroNaoRealizado | brl: true }}</div>
            <div class="sub" [class]="cls(d.rentabilidadeNaoRealizada)">{{ d.rentabilidadeNaoRealizada | pct: true }} sobre o custo</div>
          </div>
          <div class="card kpi">
            <div class="rotulo">Lucro realizado (total)</div>
            <div class="valor" [class]="cls(d.totais.lucroRealizado)">{{ d.totais.lucroRealizado | brl: true }}</div>
            <div class="sub">Vendas já efetuadas, antes do IR</div>
          </div>
          <div class="card kpi">
            <div class="rotulo">Proventos (total)</div>
            <div class="valor">{{ d.totais.proventos | brl }}</div>
            <div class="sub">Dividendos, JCP e rendimentos</div>
          </div>
        </section>

        @if (d.semCotacao.length) {
          <div class="aviso aviso-alerta">
            Sem cotação: <strong>{{ d.semCotacao.join(', ') }}</strong>. Esses ativos aparecem pelo custo.
            <a routerLink="/carteira">Informe as cotações na Carteira</a> para o patrimônio refletir o mercado.
          </div>
        }

        <section class="card">
          <h2>Meta de {{ d.ano }}</h2>
          @if (d.meta.meta; as m) {
            <div class="acoes" style="justify-content: space-between">
              <div>
                <span style="font-size: 22px; font-weight: 650">{{ d.meta.realizado | brl }}</span>
                <span class="suave"> de {{ m.valor | brl }} ({{ d.meta.percentual | pct }})</span>
              </div>
              @if (d.meta.atingida) {
                <span class="badge badge-ok">Meta atingida</span>
              } @else {
                <span class="suave">Faltam <strong>{{ d.meta.faltante | brl }}</strong></span>
              }
            </div>
            <div class="barra" [class.verde]="d.meta.atingida">
              <span [style.width.%]="limitar(d.meta.percentual * 100)"></span>
            </div>
            <div class="grid kpis" style="margin: 10px 0 0">
              <div class="kpi"><div class="rotulo">Proventos no ano</div><div class="valor" style="font-size: 16px">{{ d.meta.proventos | brl }}</div></div>
              <div class="kpi"><div class="rotulo">Lucro realizado no ano</div><div class="valor" style="font-size: 16px" [class]="cls(d.meta.lucroRealizado)">{{ d.meta.lucroRealizado | brl: true }}</div></div>
              <div class="kpi"><div class="rotulo">IR estimado no ano</div><div class="valor" style="font-size: 16px">{{ d.meta.irEstimado | brl }}</div></div>
              <div class="kpi"><div class="rotulo">Necessário por mês restante</div><div class="valor" style="font-size: 16px">{{ d.meta.necessarioPorMes | brl }}</div><div class="sub">{{ d.meta.mesesRestantes }} mês(es)</div></div>
            </div>
            <p style="margin-top: 12px">
              <a routerLink="/simulador">Simular vendas para bater a meta →</a>
            </p>
          } @else {
            <p class="suave">Você ainda não definiu uma meta de rendimentos para {{ d.ano }}.</p>
            <a class="btn btn-primario" routerLink="/metas">Definir meta</a>
          }
        </section>

        <section class="grid duas">
          <div class="card">
            <h2>Alocação por tipo de ativo</h2>
            @if (alocacao(); as cfg) {
              <app-grafico [config]="cfg" [altura]="260" />
            } @else {
              <p class="vazio">Sem posições abertas.</p>
            }
          </div>
          <div class="card">
            <h2>Evolução mensal</h2>
            @if (evolucao(); as cfg) {
              <app-grafico [config]="cfg" [altura]="260" />
            } @else {
              <app-estado [carregando]="evo.isLoading()" [erro]="evo.error()" />
            }
          </div>
        </section>

        <section class="grid duas">
          <div class="card">
            <h2>Isenção de R$ 20 mil — mês atual</h2>
            <div class="acoes" style="justify-content: space-between">
              <span>Vendas de ações no mês: <strong>{{ d.ir.vendasAcoesMesAtual | brl }}</strong></span>
              <span class="suave">Margem: {{ d.ir.margemIsencaoMesAtual | brl }}</span>
            </div>
            <div class="barra" [class.ambar]="limiteAtingido(d)">
              <span [style.width.%]="usoIsencao(d)"></span>
            </div>
            @if (limiteAtingido(d)) {
              <p class="pequeno" style="color: var(--ambar)">
                O limite do mês foi atingido: novas vendas com lucro em ações são tributadas em 15% sobre o lucro de <em>todas</em> as vendas do mês.
              </p>
            } @else {
              <p class="pequeno suave">Enquanto o total vendido em ações no mês ficar até R$ 20.000, o lucro é isento.</p>
            }
            <h3 style="margin-top: 14px">IR devido em {{ d.ano }}: {{ d.ir.devidoAno | brl }}</h3>
            @for (x of d.ir.darfsAno; track x.mes) {
              <div class="pequeno">DARF {{ x.mes | dataBr }}: <strong>{{ x.valor | brl }}</strong> · vence {{ x.vencimento | dataBr }}</div>
            } @empty {
              <div class="pequeno suave">Nenhum DARF a pagar no ano.</div>
            }
            @if (d.ir.prejuizoAcumulado; as p) {
              @if (p.comum || p.fii || p.dayTrade) {
                <p class="pequeno" style="margin-top: 8px">
                  Prejuízo a compensar — comum: {{ p.comum | brl }} · FII: {{ p.fii | brl }} · day trade: {{ p.dayTrade | brl }}
                </p>
              }
            }
            <p style="margin-top: 8px"><a routerLink="/ir">Ver apuração mensal →</a></p>
          </div>

          <div class="card">
            <h2>Maiores posições</h2>
            <div class="tabela-wrap">
              <table>
                <thead><tr><th>Ativo</th><th class="num">Valor</th><th class="num">Resultado</th><th class="num">%</th></tr></thead>
                <tbody>
                  @for (p of d.topPosicoes; track p.ticker) {
                    <tr>
                      <td><a [routerLink]="['/carteira', p.ticker]">{{ p.ticker }}</a></td>
                      <td class="num">{{ p.valorMercado | brl }}</td>
                      <td class="num" [class]="cls(p.lucroNaoRealizado)">{{ p.rentabilidadeNaoRealizada | pct: true }}</td>
                      <td class="num">{{ p.participacao | pct }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p style="margin-top: 8px"><a routerLink="/carteira">Ver carteira completa →</a></p>
          </div>
        </section>

        @if (d.totalAvisos) {
          <section class="card">
            <h2>Avisos de histórico incompleto ({{ d.totalAvisos }})</h2>
            <p class="pequeno suave">
              Vendas maiores que a posição conhecida (compras anteriores ao período importado, conversões de ticker, etc.).
              A parte sem custo conhecido foi tratada como lucro zero. Importe extratos mais antigos ou faça um lançamento manual.
            </p>
            <details>
              <summary>Ver avisos</summary>
              <ul class="lista-simples pequeno">
                @for (a of d.avisos; track $index) { <li>{{ a }}</li> }
              </ul>
            </details>
          </section>
        }
      }
    }
  `,
})
export class DashboardPage {
  protected readonly ano = inject(AnoService).ano;
  private readonly api = inject(ApiService);
  protected readonly atualizando = signal(false);
  protected rendaFixa(d: Dashboard) {
    return (d.alocacao.RENDA_FIXA ?? 0) + (d.alocacao.TESOURO ?? 0);
  }
  protected dataHora(s: string) {
    const [data, hora] = s.replace('T', ' ').split(' ');
    const [y, m, dd] = data.split('-');
    return `${dd}/${m}/${y}${hora ? ' ' + hora.slice(0, 5) : ''}`;
  }
  protected async atualizarCotacoes() {
    this.atualizando.set(true);
    try {
      await this.api.atualizarCotacoes();
    } finally {
      this.atualizando.set(false);
    }
  }
  protected async restaurar(ticker: string) {
    await this.api.salvarAtivo(ticker, { ignorado: false });
  }
  protected readonly dash = recurso<Dashboard>(() => `${API}/dashboard?ano=${this.ano()}`);
  protected readonly evo = recurso<Evolucao>(() => `${API}/evolucao`);
  protected readonly cls = sinalClasse;

  protected limitar(v: number) {
    return Math.max(0, Math.min(100, v));
  }
  protected limiteAtingido(d: Dashboard) {
    return d.ir.margemIsencaoMesAtual === 0 && d.ir.vendasAcoesMesAtual > 0;
  }
  protected usoIsencao(d: Dashboard) {
    const limite = d.ir.vendasAcoesMesAtual + d.ir.margemIsencaoMesAtual;
    return limite > 0 ? this.limitar((d.ir.vendasAcoesMesAtual / limite) * 100) : 0;
  }

  protected readonly alocacao = computed(() => {
    const aloc = this.dash.value()?.alocacao;
    const itens = Object.entries(aloc ?? {}).filter(([, v]) => (v ?? 0) > 0);
    if (!itens.length) return null;
    return {
      type: 'doughnut' as const,
      data: {
        labels: itens.map(([k]) => NOME_TIPO[k as TipoAtivo]),
        datasets: [{ data: itens.map(([, v]) => v), backgroundColor: CORES, borderWidth: 2, borderColor: '#fff' }],
      },
      options: {
        cutout: '62%',
        plugins: {
          legend: { position: 'right' as const },
          tooltip: { callbacks: { label: (c: { label: string; parsed: number }) => ` ${c.label}: ${fmtBRL(c.parsed)}` } },
        },
      },
    };
  });

  protected readonly evolucao = computed(() => {
    const m = this.evo.value()?.mensal;
    if (!m?.length) return null;
    const linha = (rotulo: string, dados: number[], cor: string) => ({
      label: rotulo, data: dados, borderColor: cor, backgroundColor: cor, tension: 0.25, pointRadius: 0, borderWidth: 2,
    });
    return {
      type: 'line' as const,
      data: {
        labels: m.map((x) => mesCurto(x.mes)),
        datasets: [
          linha('Custo da carteira', m.map((x) => x.custoFimMes), CORES[0]),
          linha('Proventos acumulados', m.map((x) => x.proventosAcumulados), CORES[1]),
          linha('Lucro realizado acumulado', m.map((x) => x.lucroRealizadoAcumulado), CORES[2]),
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmtBRL(c.parsed.y)}` } } },
        scales: { y: { ticks: { callback: (v: string | number) => fmtCompacto(Number(v)) } }, x: { ticks: { maxTicksLimit: 10 } } },
      },
    };
  });
}
