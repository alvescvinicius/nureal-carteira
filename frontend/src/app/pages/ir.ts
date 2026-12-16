import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { AnoService } from '../core/ano.service';
import { API, ApiService, msgErro } from '../core/api.service';
import { ConfigIR, RelatorioIR } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { FORMATOS, sinalClasse } from '../shared/formatos';

@Component({
  selector: 'app-ir',
  imports: [EstadoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Imposto de renda</h1>
        <p class="suave">Apuração mensal estimada de renda variável (swing e day trade).</p>
      </div>
      <div class="chips" role="group" aria-label="Ano">
        @for (a of anos.opcoes; track a) {
          <button class="chip" type="button" [class.ativo]="a === ano()" (click)="ano.set(a)">{{ a }}</button>
        }
      </div>
    </header>
    <app-estado [carregando]="res.isLoading()" [erro]="res.error()" />

    @if (res.value(); as r) {
      <section class="grid kpis">
        <div class="card kpi"><div class="rotulo">Vendas de ações no ano</div><div class="valor">{{ r.resumo.vendasAcoes | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Lucro isento (até R$ 20 mil/mês)</div><div class="valor pos">{{ r.resumo.lucroIsento | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Imposto devido</div><div class="valor">{{ r.resumo.impostoDevido | brl }}</div><div class="sub">Já descontado o IRRF de {{ r.resumo.irrf | brl }}</div>@if (r.resumo.irRendaFixa > 0) { <div class="sub">+ {{ r.resumo.irRendaFixa | brl }} retido na renda fixa</div> }</div>
        <div class="card kpi"><div class="rotulo">DARFs a pagar</div><div class="valor">{{ r.resumo.darfs | brl }}</div><div class="sub">Código 6015</div></div>
      </section>

      @if (r.alertasDividendos.length) {
        <div class="aviso aviso-alerta">
          <strong>Dividendos acima de R$ 50 mil/mês por empresa (Lei 15.270/2025):</strong> retenção de 10% na fonte.
          @for (a of r.alertasDividendos; track $index) {
            <div>{{ a.mes | dataBr }} — {{ a.ticker }}: {{ a.valor | brl }} → retenção estimada {{ a.retencaoEstimada | brl }}</div>
          }
        </div>
      }

      <section class="card">
        <div class="acoes" style="justify-content: space-between; margin-bottom: 8px">
          <h2 style="margin: 0">Apuração mês a mês</h2>
          <label class="check" style="margin: 0">
            <input type="checkbox" [checked]="soMovimento()" #sm (change)="soMovimento.set(sm.checked)" />
            Só meses com operações
          </label>
        </div>
        @if (meses().length) {
          <div class="tabela-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mês</th><th class="num">Vendas ações</th><th class="num">Lucro ações</th><th class="num">ETF/BDR</th><th class="num">FII</th>
                  <th class="num">Day trade</th><th class="num">Prejuízo a compensar</th><th class="num">IRRF</th><th class="num">Imposto</th><th class="num">IR renda fixa</th><th class="num">DARF</th><th>Vencimento</th>
                </tr>
              </thead>
              <tbody>
                @for (m of meses(); track m.mes) {
                  <tr>
                    <td><strong>{{ m.mes | dataBr }}</strong></td>
                    <td class="num">{{ m.vendasAcoes | brl }}</td>
                    <td class="num">
                      <span [class]="cls(m.lucroAcoes)">{{ m.lucroAcoes | brl: true }}</span>
                      @if (m.vendasAcoes > 0 && m.isentoAcoes && m.lucroAcoes > 0) { <span class="badge badge-ok">isento</span> }
                    </td>
                    <td class="num" [class]="cls(m.lucroEtfBdr)">{{ m.lucroEtfBdr | brl: true }}</td>
                    <td class="num" [class]="cls(m.lucroFII)">{{ m.lucroFII | brl: true }}</td>
                    <td class="num" [class]="cls(m.lucroDayTrade)">{{ m.lucroDayTrade | brl: true }}</td>
                    <td class="num">{{ m.prejuizoAcumuladoComum + m.prejuizoAcumuladoFII + m.prejuizoAcumuladoDT | brl }}</td>
                    <td class="num">{{ m.irrf | brl }}</td>
                    <td class="num">{{ m.impostoDevido | brl }}</td>
                    <td class="num">{{ m.irRendaFixa | brl }}</td>
                    <td class="num">
                      @if (m.darf > 0) { <strong>{{ m.darf | brl }}</strong> }
                      @else if (m.saldoAcumuladoAbaixoMinimo > 0) { <span class="badge badge-aviso" title="DARF abaixo de R$ 10 acumula para o mês seguinte">acumula {{ m.saldoAcumuladoAbaixoMinimo | brl }}</span> }
                      @else { — }
                    </td>
                    <td>{{ m.vencimentoDarf | dataBr }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="vazio">Sem vendas de renda variável em {{ r.ano }}.</p>
        }
      </section>

      <section class="grid duas">
        <details class="card recolhivel">
          <summary><h2>Parâmetros da apuração</h2></summary>
          <p class="pequeno suave">Informe prejuízos de anos anteriores ainda não compensados (valor positivo) para a compensação ser correta. O limite de isenção é o vigente em 2026.</p>
          <div class="form-linha">
            <div class="campo"><label for="lim">Limite de isenção em ações (R$/mês)</label><input id="lim" type="number" [value]="cfg().limiteIsencaoAcoes" #a (input)="campo('limiteIsencaoAcoes', a.value)" /></div>
            <div class="campo"><label for="pc">Prejuízo anterior — operações comuns</label><input id="pc" type="number" [value]="cfg().prejuizoInicialComum" #b (input)="campo('prejuizoInicialComum', b.value)" /></div>
            <div class="campo"><label for="pf">Prejuízo anterior — FII</label><input id="pf" type="number" [value]="cfg().prejuizoInicialFII" #c (input)="campo('prejuizoInicialFII', c.value)" /></div>
            <div class="campo"><label for="pd">Prejuízo anterior — day trade</label><input id="pd" type="number" [value]="cfg().prejuizoInicialDT" #d (input)="campo('prejuizoInicialDT', d.value)" /></div>
          </div>
          <div class="acoes" style="margin-top: 12px">
            <button class="btn btn-primario" (click)="salvar()">Salvar e recalcular</button>
            @if (msg(); as m) { <span [class]="m.ok ? 'pos' : 'neg'">{{ m.texto }}</span> }
          </div>
        </details>
        <details class="card recolhivel">
          <summary><h2>Regras consideradas</h2></summary>
          <ul class="lista-simples pequeno">
            <li><strong>Ações:</strong> 15%; isentas quando o total vendido no mês é até R$ 20.000 (o limite considera o valor vendido, não o lucro). Acima disso, todo o lucro do mês é tributado.</li>
            <li><strong>ETF e BDR:</strong> 15%, sem isenção.</li>
            <li><strong>FII:</strong> 20%, sem isenção, prejuízo só compensa com FII.</li>
            <li><strong>Day trade:</strong> 20%, sem isenção, prejuízo só compensa com day trade.</li>
            <li><strong>IRRF</strong> (0,005% das vendas; 1% do lucro diário de day trade) abate o imposto do ano.</li>
            <li><strong>DARF</strong> abaixo de R$ 10 é acumulado para o mês seguinte.</li>
            <li>Renda fixa (CDB, LCI…) é tributada na fonte e não entra aqui.</li>
          </ul>
          <div class="aviso aviso-info" style="margin: 10px 0 0">Estimativa para planejamento. Confira com seu informe de rendimentos ou contador antes de pagar o DARF.</div>
        </details>
      </section>
    }
  `,
})
export class IrPage {
  private readonly api = inject(ApiService);
  protected readonly anos = inject(AnoService);
  protected readonly ano = this.anos.ano;
  protected readonly res = recurso<RelatorioIR>(() => `${API}/ir?ano=${this.ano()}`);
  protected readonly cls = sinalClasse;
  protected readonly cfg = signal<ConfigIR>({ prejuizoInicialComum: 0, prejuizoInicialFII: 0, prejuizoInicialDT: 0, limiteIsencaoAcoes: 20000 });
  protected readonly msg = signal<{ ok: boolean; texto: string } | null>(null);
  private readonly cfgServidor = computed(() => this.res.value()?.config);
  protected readonly soMovimento = signal(true);
  protected readonly meses = computed(() => {
    const todos = this.res.value()?.meses ?? [];
    return this.soMovimento()
      ? todos.filter((m) => m.vendasAcoes || m.lucroAcoes || m.lucroEtfBdr || m.lucroFII || m.lucroDayTrade || m.darf || m.impostoDevido || m.lucroRendaFixa)
      : todos;
  });

  constructor() {
    effect(() => {
      const c = this.cfgServidor();
      if (c) this.cfg.set({ ...c });
    });
  }

  protected campo(k: keyof ConfigIR, v: string) {
    this.cfg.update((c) => ({ ...c, [k]: Math.max(0, Number(v) || 0) }));
  }

  protected async salvar() {
    try {
      await this.api.salvarConfigIR(this.cfg());
      this.msg.set({ ok: true, texto: 'Salvo.' });
      this.res.reload();
    } catch (e) {
      this.msg.set({ ok: false, texto: msgErro(e) });
    }
  }
}
