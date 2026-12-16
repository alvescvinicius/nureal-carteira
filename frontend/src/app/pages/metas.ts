import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { AnoService } from '../core/ano.service';
import { API, ApiService, msgErro } from '../core/api.service';
import { Meta, ProgressoMeta } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { fmtBRL, fmtCompacto, FORMATOS, hojeISO, mesCurto, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

@Component({
  selector: 'app-metas',
  imports: [GraficoComponent, EstadoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Meta de rendimentos — {{ ano() }}</h1>
        <p class="suave">Defina quanto quer ganhar no ano e acompanhe o que falta.</p>
      </div>
    </header>
    <app-estado [carregando]="prog.isLoading()" [erro]="prog.error()" />

    <section class="grid duas">
      <div class="card">
        <h2>Definir meta</h2>
        <div class="campo" style="max-width: 260px">
          <label for="valor">Valor da meta (R$)</label>
          <input id="valor" type="number" min="0" step="100" #v [value]="valor() ?? ''" (input)="valor.set(+v.value || null)" />
        </div>
        <h3 style="margin-top: 14px">O que conta para a meta</h3>
        <label class="check"><input type="checkbox" [checked]="proventos()" #p (change)="proventos.set(p.checked)" /> Proventos (dividendos, JCP, rendimentos de FII)</label>
        <label class="check"><input type="checkbox" [checked]="lucro()" #l (change)="lucro.set(l.checked)" /> Lucro realizado nas vendas</label>
        <label class="check"><input type="checkbox" [checked]="desconta()" #d (change)="desconta.set(d.checked)" /> Descontar o IR estimado sobre as vendas</label>
        <div class="campo" style="margin-top: 8px">
          <label for="desc">Anotação (opcional)</label>
          <input id="desc" type="text" maxlength="255" #n [value]="descricao()" (input)="descricao.set(n.value)" />
        </div>
        @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
        <div class="acoes" style="margin-top: 14px">
          <button class="btn btn-primario" [disabled]="!valor()" (click)="salvar()">Salvar meta</button>
          @if (prog.value()?.meta) { <button class="btn btn-perigo" (click)="excluir()">Remover meta</button> }
        </div>
      </div>

      @if (prog.value(); as p) {
        <div class="card">
          <h2>Progresso</h2>
          @if (p.meta; as m) {
            <div style="font-size: 26px; font-weight: 650">{{ p.realizado | brl }}</div>
            <div class="suave">de {{ m.valor | brl }} — {{ p.percentual | pct }}</div>
            <div class="barra" [class.verde]="p.atingida"><span [style.width.%]="limitar(p.percentual * 100)"></span></div>
            <div class="grid kpis" style="margin: 12px 0 0">
              <div class="kpi"><div class="rotulo">Falta</div><div class="valor" style="font-size: 18px">{{ p.faltante | brl }}</div></div>
              <div class="kpi"><div class="rotulo">Necessário por mês</div><div class="valor" style="font-size: 18px">{{ p.necessarioPorMes | brl }}</div><div class="sub">{{ p.mesesRestantes }} mês(es) restantes</div></div>
              <div class="kpi"><div class="rotulo">Projeção até dezembro</div><div class="valor" style="font-size: 18px">{{ p.projecaoAno | brl }}</div><div class="sub">Ritmo atual</div></div>
            </div>
            <p class="pequeno" style="margin-top: 10px">
              Proventos {{ p.proventos | brl }} · Lucro realizado <span [class]="cls(p.lucroRealizado)">{{ p.lucroRealizado | brl: true }}</span> · IR estimado {{ p.irEstimado | brl }}
            </p>
          } @else {
            <p class="vazio">Defina uma meta ao lado para acompanhar o progresso.</p>
          }
        </div>
      }
    </section>

    @if (prog.value(); as p) {
      @if (grafico(); as cfg) {
        <section class="card">
          <h2>Acumulado no ano × caminho da meta</h2>
          <app-grafico [config]="cfg" [altura]="260" />
        </section>
      }
      <section class="card">
        <h2>Mês a mês</h2>
        <div class="tabela-wrap">
          <table>
            <thead><tr><th>Mês</th><th class="num">Proventos</th><th class="num">Lucro realizado</th><th class="num">IR</th><th class="num">Acumulado</th></tr></thead>
            <tbody>
              @for (m of p.porMes; track m.mes) {
                <tr>
                  <td>{{ m.mes | dataBr }}</td>
                  <td class="num">{{ m.proventos | brl }}</td>
                  <td class="num" [class]="cls(m.lucroRealizado)">{{ m.lucroRealizado | brl: true }}</td>
                  <td class="num">{{ m.ir | brl }}</td>
                  <td class="num"><strong>{{ m.acumulado | brl }}</strong></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }

    @if (metas.value(); as lista) {
      @if (lista.length) {
        <section class="card">
          <h2>Metas cadastradas</h2>
          <div class="tabela-wrap">
            <table>
              <thead><tr><th>Ano</th><th class="num">Meta</th><th>Anotação</th></tr></thead>
              <tbody>@for (m of lista; track m.ano) { <tr><td>{{ m.ano }}</td><td class="num">{{ m.valor | brl }}</td><td class="suave">{{ m.descricao }}</td></tr> }</tbody>
            </table>
          </div>
        </section>
      }
    }
  `,
})
export class MetasPage {
  private readonly api = inject(ApiService);
  protected readonly ano = inject(AnoService).ano;
  protected readonly prog = recurso<ProgressoMeta>(() => `${API}/metas/${this.ano()}/progresso`);
  protected readonly metas = recurso<Meta[]>(() => `${API}/metas`);
  protected readonly cls = sinalClasse;

  protected readonly valor = signal<number | null>(null);
  protected readonly proventos = signal(true);
  protected readonly lucro = signal(true);
  protected readonly desconta = signal(true);
  protected readonly descricao = signal('');
  protected readonly erro = signal<string | null>(null);

  constructor() {
    // preenche o formulário com a meta do ano selecionado
    effect(() => {
      const m = this.prog.value()?.meta;
      this.valor.set(m?.valor ?? null);
      this.proventos.set(m?.incluiProventos ?? true);
      this.lucro.set(m?.incluiLucroRealizado ?? true);
      this.desconta.set(m?.descontaIR ?? true);
      this.descricao.set(m?.descricao ?? '');
    });
  }

  protected limitar(v: number) {
    return Math.max(0, Math.min(100, v));
  }

  protected readonly grafico = computed(() => {
    const p = this.prog.value();
    if (!p?.meta) return null;
    const alvo = p.meta.valor;
    const mesAtual = hojeISO().slice(0, 7);
    return {
      type: 'line' as const,
      data: {
        labels: p.porMes.map((m) => mesCurto(m.mes)),
        datasets: [
          { label: 'Acumulado', data: p.porMes.map((m) => (m.mes > mesAtual ? null : m.acumulado)), borderColor: CORES[0], backgroundColor: CORES[0], tension: 0.2, borderWidth: 2.5, pointRadius: 3 },
          { label: 'Caminho da meta', data: p.porMes.map((_, i) => (alvo * (i + 1)) / 12), borderColor: CORES[5], borderDash: [6, 4], pointRadius: 0, borderWidth: 2 },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmtBRL(c.parsed.y)}` } } },
        scales: { y: { ticks: { callback: (v: string | number) => fmtCompacto(Number(v)) } } },
      },
    };
  });

  protected async salvar() {
    this.erro.set(null);
    try {
      await this.api.salvarMeta(this.ano(), {
        valor: this.valor() ?? 0,
        incluiProventos: this.proventos(),
        incluiLucroRealizado: this.lucro(),
        descontaIR: this.desconta(),
        descricao: this.descricao() || null,
      });
      this.prog.reload();
      this.metas.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  protected async excluir() {
    if (!confirm(`Remover a meta de ${this.ano()}?`)) return;
    try {
      await this.api.excluirMeta(this.ano());
      this.prog.reload();
      this.metas.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }
}
