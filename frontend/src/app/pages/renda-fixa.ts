import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { API, ApiService, msgErro } from '../core/api.service';
import { TituloRF, VisaoRF } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { fmtBRL, fmtCompacto, FORMATOS, hojeISO, mesCurto, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

const pct2 = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;

@Component({
  selector: 'app-renda-fixa',
  imports: [GraficoComponent, EstadoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Renda fixa</h1>
        <p class="suave">CDB, RDB, LCI, LCA, Tesouro… lançados por você. Títulos a % do CDI (ex.: 100%, 120%) têm a evolução calculada com o CDI da brapi; os demais usam a taxa mensal que você informar.</p>
      </div>
      <div class="acoes">
        <button class="btn" type="button" (click)="atualizarCdi()" [disabled]="atualizandoCdi()">{{ atualizandoCdi() ? 'Buscando CDI…' : 'Atualizar CDI (brapi)' }}</button>
        @if (res.value()?.cdi?.ate; as ate) { <span class="pequeno suave">CDI até {{ ate | dataBr }}</span> }
      </div>
    </header>
    <app-estado [carregando]="res.isLoading()" [erro]="res.error()" />

    @if (res.value(); as v) {
      <section class="grid kpis">
        <div class="card kpi"><div class="rotulo">Saldo estimado hoje</div><div class="valor">{{ v.totais.saldoHoje | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Rende por mês (bruto)</div><div class="valor">{{ v.totais.rendimentoBrutoMes | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">IR descontado por mês</div><div class="valor neg">{{ v.totais.irMes | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Rende por mês (líquido)</div><div class="valor pos">{{ v.totais.rendimentoLiquidoMes | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Rendimento líquido acumulado</div><div class="valor" [class]="cls(v.totais.rendimentoLiquidoAcumulado)">{{ v.totais.rendimentoLiquidoAcumulado | brl: true }}</div><div class="sub">Saldo − primeiro saldo − aportes</div></div>
      </section>
    }

    <section class="card">
      <h2>Registrar saldo</h2>
      <div class="form-linha">
        <div class="campo">
          <label for="rf-nome">Título</label>
          <input id="rf-nome" type="text" list="rf-titulos" style="width: 230px" placeholder="ex.: CDB Banco X 110% CDI" [value]="f().nome" #n (input)="escolherTitulo(n.value)" />
          <datalist id="rf-titulos">
            @for (t of res.value()?.titulos ?? []; track t.id) { <option [value]="t.nome"></option> }
          </datalist>
        </div>
        <div class="campo"><label for="rf-data">Data do saldo</label><input id="rf-data" type="date" [value]="f().data" #d (input)="set('data', d.value)" /></div>
        @if (!existente()) {
          <div class="campo"><label for="rf-idx">Rendimento</label>
            <select id="rf-idx" [value]="f().idx" #x (change)="set('idx', x.value)">
              <option value="MANUAL">Taxa mensal manual</option>
              <option value="CDI">% do CDI (busca na brapi)</option>
            </select>
          </div>
        }
        @if (ehCdi()) {
          @if (!existente()) {
            <div class="campo"><label for="rf-pcdi">% do CDI</label><input id="rf-pcdi" type="number" min="1" step="0.1" placeholder="100 ou 120" [value]="f().pcdi" #pc (input)="set('pcdi', pc.value)" /></div>
            <div class="campo"><label for="rf-iso">&nbsp;</label><label class="check"><input id="rf-iso" type="checkbox" [checked]="f().isento" (change)="setIsento($any($event.target).checked)" /> Isento de IR (LCI/LCA)</label></div>
          }
        }
        <div class="campo"><label for="rf-saldo">{{ ehCdi() ? 'Valor aplicado (R$)' : 'Valor / saldo (R$)' }}</label><input id="rf-saldo" type="number" min="0" step="0.01" [value]="f().saldo" #s (input)="set('saldo', s.value)" /></div>
        @if (!ehCdi()) {
          <div class="campo"><label for="rf-rend">Rende por mês (%)</label><input id="rf-rend" type="number" min="0" step="0.0001" placeholder="ex.: 0,95" [value]="f().rend" #r (input)="set('rend', r.value)" /></div>
          <div class="campo"><label for="rf-ir">IR sobre o rendimento (%)</label><input id="rf-ir" type="number" min="0" max="100" step="0.01" placeholder="ex.: 17,5" [value]="f().ir" #i (input)="set('ir', i.value)" /></div>
          <div class="campo"><label for="rf-ap">Aporte/resgate (R$)</label><input id="rf-ap" type="number" step="0.01" placeholder="opcional" [value]="f().aporte" #a (input)="set('aporte', a.value)" /></div>
        }
      </div>
      <div class="form-linha" style="margin-top: 8px">
        <div class="campo"><label for="rf-inst">Instituição (opcional)</label><input id="rf-inst" type="text" style="width: 230px" [value]="f().instituicao" #ins (input)="set('instituicao', ins.value)" /></div>
        <div class="campo" style="flex: 1; min-width: 220px"><label for="rf-obs">Observação (opcional)</label><input id="rf-obs" type="text" maxlength="255" style="width: 100%" [value]="f().obs" #o (input)="set('obs', o.value)" /></div>
      </div>
      @if (ehCdi()) {
        <p class="pequeno suave" style="margin-top: 8px">
          Cada lançamento é uma <strong>aplicação</strong> (data e valor). O app busca o CDI diário na brapi, aplica o percentual do título
          e desconta o IR regressivo (22,5% até 180 dias, 20% até 360, 17,5% até 720, 15% depois) para calcular o saldo líquido. Aplicações novas no mesmo título somam; para registrar um resgate, use um valor negativo.
        </p>
      }
      @if (previa(); as p) {
        <p class="pequeno suave" style="margin-top: 8px">
          Rende {{ p.bruto | brl }} por mês, desconta {{ p.ir | brl }} de IR e sobra <strong>{{ p.liquido | brl }}</strong> líquidos
          ({{ p.taxaLiquida }} ao mês).
        </p>
      }
      <p class="pequeno suave">Registrar de novo o mesmo título na mesma data atualiza o registro. Um registro novo corrige a projeção do anterior; informe o aporte/resgate para ele não contar como rendimento.</p>
      @if (erro(); as e) { <div class="aviso aviso-erro">{{ e }}</div> }
      @if (aviso(); as a) { <div class="aviso">{{ a }}</div> }
      <button class="btn btn-primario" (click)="salvar()" [disabled]="salvando()">Salvar registro</button>
    </section>

    @if (grafico(); as cfg) {
      <section class="card">
        <h2>Evolução do saldo</h2>
        <app-grafico [config]="cfg" [altura]="280" />
        <p class="pequeno suave" style="margin-top: 8px">Saldo ao fim de cada mês (o mês atual até hoje): registros reais corrigem a projeção feita com a taxa líquida de IR.</p>
      </section>
    }

    @if (res.value(); as v) {
      <section class="card">
        <h2>Títulos ({{ v.titulos.length }})</h2>
        @if (v.titulos.length) {
          <div class="tabela-wrap">
            <table>
              <thead>
                <tr>
                  <th>Título</th><th class="num">Último saldo / aplicado</th><th class="num">Saldo estimado hoje</th>
                  <th class="num">Rende/mês</th><th class="num">IR/mês</th><th class="num">Líquido/mês</th><th class="num">Líquido acumulado</th><th></th>
                </tr>
              </thead>
              <tbody>
                @for (t of v.titulos; track t.id) {
                  <tr>
                    <td><strong>{{ t.nome }}</strong>@if (t.indexador === 'CDI') { <div class="pequeno suave">{{ t.percentualCdi }}% do CDI · {{ t.isentoIr ? 'isento de IR' : 'IR regressivo' }}</div> }@if (t.instituicao) { <div class="pequeno suave">{{ t.instituicao }}</div> }</td>
                    @if (t.resumo; as r) {
                      @if (r.cdi; as c) {
                        <td class="num">{{ c.aplicado | brl }}<div class="pequeno suave">aplicado</div></td>
                        <td class="num"><strong>{{ r.saldoHoje | brl }}</strong><div class="pequeno suave">bruto {{ c.saldoBruto | brl }}</div>@if (c.semCdi) { <div class="pequeno suave">sem CDI — clique em "Atualizar CDI"</div> } @else { <div class="pequeno suave">CDI até {{ c.cdiAte | dataBr }}</div> }</td>
                      } @else {
                        <td class="num">{{ r.saldoRegistrado | brl }}<div class="pequeno suave">{{ r.dataSaldo | dataBr }}</div></td>
                        <td class="num"><strong>{{ r.saldoHoje | brl }}</strong></td>
                      }
                      <td class="num">{{ r.rendimentoBrutoMes | brl }}<div class="pequeno suave">{{ pct2(r.rendimentoMensalPct) }}</div></td>
                      <td class="num">{{ r.irMes | brl }}<div class="pequeno suave">@if (r.cdi; as c) { acum. {{ c.irAcumulado | brl }} } @else { {{ pct2(r.irPct) }} do rendimento }</div></td>
                      <td class="num pos">{{ r.rendimentoLiquidoMes | brl }}<div class="pequeno suave">{{ pct2(r.rendimentoLiquidoMensalPct) }}</div></td>
                      <td class="num" [class]="cls(r.rendimentoLiquidoAcumulado)">{{ r.rendimentoLiquidoAcumulado | brl: true }}</td>
                    } @else { <td colspan="6" class="suave">Sem registros</td> }
                    <td class="num" style="white-space: nowrap">
                      <button class="btn pequeno" type="button" (click)="alternar(t.id)">{{ aberto() === t.id ? 'Ocultar' : 'Histórico' }} ({{ t.registros.length }})</button>
                      <button class="btn btn-perigo pequeno" type="button" (click)="excluirTitulo(t)">Excluir</button>
                    </td>
                  </tr>
                  @if (aberto() === t.id) {
                    <tr>
                      <td colspan="8">
                        <table>
                          <thead><tr><th>Data</th><th class="num">{{ t.indexador === 'CDI' ? 'Aplicado' : 'Saldo' }}</th><th class="num">Rende/mês</th><th class="num">IR</th><th class="num">Aporte/resgate</th><th>Observação</th><th></th></tr></thead>
                          <tbody>
                            @for (g of t.registros; track g.id) {
                              <tr>
                                <td>{{ g.data | dataBr }}</td>
                                <td class="num">{{ g.saldo | brl }}</td>
                                <td class="num">{{ pct2(g.rendimentoMensalPct) }}</td>
                                <td class="num">{{ pct2(g.irPct) }}</td>
                                <td class="num">{{ g.aporte ? (g.aporte | brl: true) : '—' }}</td>
                                <td class="suave pequeno">{{ g.observacao }}</td>
                                <td class="num"><button class="btn btn-perigo pequeno" type="button" (click)="excluirRegistro(g.id)">Excluir</button></td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="vazio">Nenhum título ainda. Preencha o formulário acima para começar.</p>
        }
      </section>
    }
  `,
})
export class RendaFixaPage {
  private readonly api = inject(ApiService);
  protected readonly res = recurso<VisaoRF>(() => `${API}/renda-fixa`);
  protected readonly cls = sinalClasse;
  protected readonly pct2 = pct2;
  protected readonly aberto = signal<number | null>(null);
  protected readonly erro = signal<string | null>(null);
  protected readonly salvando = signal(false);
  protected readonly f = signal({ nome: '', instituicao: '', data: hojeISO(), saldo: '', rend: '', ir: '', aporte: '', obs: '', idx: 'MANUAL', pcdi: '100', isento: false });
  protected readonly aviso = signal<string | null>(null);
  protected readonly atualizandoCdi = signal(false);
  protected readonly existente = computed(() => this.res.value()?.titulos.find((t) => t.nome === this.f().nome.trim()) ?? null);
  protected readonly ehCdi = computed(() => {
    const e = this.existente();
    return e ? e.indexador === 'CDI' : this.f().idx === 'CDI';
  });

  protected setIsento(v: boolean) {
    this.f.update((x) => ({ ...x, isento: v }));
  }

  protected async atualizarCdi() {
    this.erro.set(null);
    this.aviso.set(null);
    this.atualizandoCdi.set(true);
    try {
      const r = await this.api.atualizarCdi();
      this.aviso.set(`CDI atualizado: ${r.pontos} dias úteis${r.ate ? ', até ' + r.ate.split('-').reverse().join('/') : ''}.`);
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.atualizandoCdi.set(false);
    }
  }

  private num(s: string): number | null {
    return s.trim() === '' ? null : Number(s.replace(',', '.'));
  }

  protected set(k: string, v: string) {
    this.f.update((x) => ({ ...x, [k]: v }));
  }

  /** Ao escolher um título existente, repete a última taxa e o último IR para agilizar o lançamento. */
  protected escolherTitulo(nome: string) {
    this.set('nome', nome);
    const t = this.res.value()?.titulos.find((x) => x.nome === nome);
    const ult = t?.registros[0];
    if (t && ult && t.indexador !== 'CDI') this.f.update((x) => ({ ...x, instituicao: t.instituicao ?? x.instituicao, rend: String(ult.rendimentoMensalPct), ir: String(ult.irPct) }));
  }

  protected readonly previa = computed(() => {
    const f = this.f();
    if (this.ehCdi()) return null;
    const saldo = this.num(f.saldo);
    const rend = this.num(f.rend) ?? 0;
    const ir = this.num(f.ir) ?? 0;
    if (saldo === null || saldo <= 0 || rend <= 0) return null;
    const bruto = saldo * (rend / 100);
    const irv = bruto * (ir / 100);
    return { bruto, ir: irv, liquido: bruto - irv, taxaLiquida: pct2(rend * (1 - ir / 100)) };
  });

  protected readonly grafico = computed(() => {
    const v = this.res.value();
    if (!v || !v.evolucao.length) return null;
    const meses = v.evolucao.map((p) => p.mes);
    const porMes = (serie: { mes: string; saldo: number }[]) => meses.map((m) => serie.find((p) => p.mes === m)?.saldo ?? null);
    const titulos = v.titulos.filter((t) => t.evolucao.length).slice(0, 5);
    return {
      type: 'line' as const,
      data: {
        labels: meses.map(mesCurto),
        datasets: [
          { label: 'Total', data: porMes(v.evolucao), borderColor: CORES[0], backgroundColor: CORES[0], tension: 0.2, borderWidth: 3, pointRadius: 3 },
          ...(titulos.length > 1
            ? titulos.map((t, i) => ({ label: t.nome, data: porMes(t.evolucao), borderColor: CORES[i + 1], backgroundColor: CORES[i + 1], tension: 0.2, borderWidth: 1.5, pointRadius: 2, borderDash: [5, 3] }))
            : []),
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmtBRL(c.parsed.y)}` } } },
        scales: { y: { ticks: { callback: (x: string | number) => fmtCompacto(Number(x)) } } },
      },
    };
  });

  protected alternar(id: number) {
    this.aberto.update((a) => (a === id ? null : id));
  }

  protected async salvar() {
    const f = this.f();
    const saldo = this.num(f.saldo);
    if (!f.nome.trim()) return this.erro.set('Informe o título.');
    if (!f.data) return this.erro.set('Informe a data do saldo.');
    if (saldo === null || (saldo < 0 && !this.ehCdi())) return this.erro.set('Informe o valor do saldo.');
    const cdi = this.ehCdi();
    const pcdi = this.num(f.pcdi);
    if (cdi && !this.existente() && (!pcdi || pcdi <= 0)) return this.erro.set('Informe o % do CDI (ex.: 100 ou 120).');
    this.erro.set(null);
    this.aviso.set(null);
    this.salvando.set(true);
    try {
      const existente = this.res.value()?.titulos.find((t) => t.nome === f.nome.trim());
      const r = await this.api.salvarRegistroRF({
        ...(existente
          ? { tituloId: existente.id }
          : { nome: f.nome.trim(), instituicao: f.instituicao.trim() || null, indexador: cdi ? ('CDI' as const) : ('MANUAL' as const), percentualCdi: cdi ? pcdi : null, isentoIr: cdi && f.isento }),
        data: f.data, saldo,
        rendimentoMensalPct: this.num(f.rend) ?? 0, irPct: this.num(f.ir) ?? 0, aporte: this.num(f.aporte) ?? 0,
        observacao: f.obs.trim() || null,
      });
      if (r.avisoCdi) this.aviso.set(r.avisoCdi);
      this.f.update((x) => ({ ...x, saldo: '', aporte: '', obs: '' })); // mantém título, taxa e IR para o próximo registro
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.salvando.set(false);
    }
  }

  protected async excluirRegistro(id: number) {
    if (!confirm('Excluir este registro de saldo?')) return;
    try {
      await this.api.excluirRegistroRF(id);
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  protected async excluirTitulo(t: TituloRF) {
    if (!confirm(`Excluir "${t.nome}" e todos os ${t.registros.length} registro(s) dele?`)) return;
    try {
      await this.api.excluirTituloRF(t.id);
      this.res.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }
}
