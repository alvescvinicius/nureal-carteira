import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { API, ApiService, msgErro } from '../core/api.service';
import { ApuracaoMensal, ConfigIR, DarfIR, RelatorioIR, VendaIR } from '../core/models';
import { mesAtual, Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { MesComponent, nomeDoMes } from '../ui/mes.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { ItemListaGenerica, ListaGenericaComponent } from '../ui/lista-generica.component';
import { baixarArquivo, Coluna, copiarTexto, dataBr, numBr, tabelaCSV } from '../shared/exportar';
import { composicaoDarf, gerarRelatorioDarf, SICALC, SITUACAO_DARF } from '../shared/relatorio-darf';
import { FORMATOS, fmtBRL, sinalClasse } from '../core/formatos';

@Component({
  selector: 'app-ir',
  imports: [EstadoComponent, FolhaComponent, MesComponent, SegmentosComponent, ListaGenericaComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Imposto de renda</h1><p class="suave">Apuração mensal estimada de renda variável.</p></div>
      <div class="acoes"><button class="btn" type="button" (click)="folha.set('ajustes')">Prejuízos anteriores</button><button class="btn" type="button" (click)="folha.set('regras')">Regras</button></div>
    </header>
    <app-mes [(mes)]="mes" />
    <app-segmentos class="secao-rapida" rotulo="Imposto" [opcoes]="visoes" [(valor)]="visao" />
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />

    @if (res.value(); as r) {
      @if (visao() === 'resumo') {
      <section class="destaque">
        <div class="rotulo">{{ (m()?.darf ?? 0) <= 0 ? 'Imposto do mês' : mesAberto() ? 'DARF estimado até agora' : 'DARF do mês' }}</div>
        <div class="valor">{{ (m()?.darf || m()?.impostoDevido || 0) | brl }}</div>
        <div class="variacao"><span class="suave">
          @if (m()?.darf) { Vence em {{ m()!.vencimentoDarf | dataBr }} · código 6015 }
          @else if (m()?.saldoAcumuladoAbaixoMinimo) { Abaixo de R$ 10: acumula {{ m()!.saldoAcumuladoAbaixoMinimo | brl }} para o próximo mês }
          @else { Nada a pagar }</span></div>
        <div class="faixa">
          <div><span>Lucro nas vendas</span><b [class]="cls(lucroMes())">{{ lucroMes() | brl: true }}</b></div>
          <div><span>Prejuízo a compensar</span><b>{{ prejuizo(m()) | brl }}</b></div>
        </div>
      </section>

      <section class="card">
        <div class="linha-dupla"><strong>Ainda pode vender sem imposto</strong><strong class="num">{{ margem() | brl }}</strong></div>
        <div class="barra" [class.ambar]="usado() >= 0.8" role="progressbar" [attr.aria-valuenow]="Math.round(usado() * 100)" aria-valuemin="0" aria-valuemax="100"><span [style.width.%]="usado() * 100"></span></div>
        <div class="linha-dupla pequeno suave"><span>Vendas de ações no mês</span><b>{{ (m()?.vendasAcoes ?? 0) | brl }} / {{ r.config.limiteIsencaoAcoes | brl }}</b></div>
        <details class="nota pequeno"><summary>Como funciona o limite</summary><p>A isenção considera o total vendido em ações. ETF, BDR e FII não têm essa isenção.</p></details>
      </section>

      @if (m()?.darf) { <button class="btn btn-primario ir-ver-darf" type="button" (click)="visao.set('darfs')">Ver dados do DARF</button> }
      @for (a of avisosMes(); track $index) {
        <div class="aviso aviso-alerta"><strong>{{ a.ticker }}</strong> · {{ a.texto }}</div>
      }

      @for (a of alertasMes(); track $index) {
        <div class="aviso aviso-alerta"><strong>{{ a.ticker }}</strong> pagou {{ a.valor | brl }} no mês. Acima de R$ 50 mil por empresa há retenção de 10%, salvo lucros até 2025 com distribuição aprovada até 31/12/2025: cerca de {{ a.retencaoEstimada | brl }}.</div>
      }

      <section class="card ir-ano">
        <h2>{{ r.ano === anoAtual ? r.ano + ' até agora' : 'Ano de ' + r.ano }}</h2>
        <div class="ir-metricas-ano"><div><span>Imposto devido</span><b>{{ r.resumo.impostoDevido | brl }}</b></div><div><span>DARFs</span><b>{{ r.resumo.darfs | brl }}</b></div><div><span>Lucro isento</span><b class="pos">{{ r.resumo.lucroIsento | brl }}</b></div></div>
        <details class="nota pequeno"><summary>Ver totais e retenções</summary><dl class="pares"><div><dt>Vendas de ações</dt><dd>{{ r.resumo.vendasAcoes | brl }}</dd></div>@if (r.resumo.irrf) { <div><dt>IRRF já descontado</dt><dd>{{ r.resumo.irrf | brl }}</dd></div> }@if (r.resumo.irRendaFixa) { <div><dt>Retido na renda fixa</dt><dd>{{ r.resumo.irRendaFixa | brl }}</dd></div> }</dl></details>
      </section>
      <button class="btn-link pequeno ir-nota" type="button" (click)="folha.set('regras')">Estimativa · ver regras de cálculo</button>
      } @else if (visao() === 'darfs') {
      <section class="card">
        <h2>DARFs de {{ r.ano }}</h2>
        <p class="pequeno suave">Copie os dados no Sicalc, da Receita Federal, para emitir a guia. O app não sabe quais você já pagou.</p>
        <div class="acoes ir-acoes">
          <button class="btn btn-primario" type="button" (click)="abrirRelatorio(r)">Gerar relatório</button>
          <button class="btn" type="button" (click)="baixarCsv(r)">Vendas em CSV</button>
          <a class="btn" [href]="sicalc" target="_blank" rel="noopener">Abrir Sicalc</a>
        </div>
      </section>
      @if (r.avisos.length) {
        <details class="aviso aviso-alerta" open><summary><strong>Confira antes de pagar ({{ r.avisos.length }})</strong></summary>
          <ul class="lista-simples pequeno">@for (a of r.avisos; track $index) { <li><strong>{{ a.ticker }}</strong> · {{ nomeDoMes(a.mes) }}: {{ a.texto }}</li> }</ul></details>
      }
      @for (d of darfsRecentes(); track d.mes) {
        <section class="card">
          <div class="linha-dupla"><strong>{{ nomeDoMes(d.mes) }}</strong><strong class="num">{{ d.valor | brl }}</strong></div>
          <p class="pequeno suave">{{ situacao[d.situacao] }}</p>
          <dl class="pares">
            <div><dt>Código da receita</dt><dd>{{ d.codigo }}</dd></div>
            <div><dt>Período de apuração</dt><dd>{{ d.periodoApuracao | dataBr }}</dd></div>
            <div><dt>Vencimento</dt><dd>{{ d.vencimento | dataBr }}</dd></div>
          </dl>
          <details class="nota pequeno"><summary>Como chegou ao valor</summary><dl class="pares">@for (c of composicao(d); track c.rotulo) { <div><dt>{{ c.rotulo }}</dt><dd>{{ c.valor | brl }}</dd></div> }</dl></details>
          <button class="btn-link pequeno" type="button" (click)="copiarDarf(d)">Copiar dados</button>
        </section>
      } @empty { <section class="card"><p class="suave">Nenhum DARF em {{ r.ano }}.</p></section> }
      } @else {
      <app-lista-generica [titulo]="'Apuração ' + r.ano" [itens]="itensMeses()" [filtros]="filtrosMeses" primaria="" [acoesLote]="semAcoesLista" (fechar)="visao.set('resumo')" (acao)="acaoListaMes($event)" />
      }

      @if (detalhe(); as x) {
        <app-folha [titulo]="nomeDoMes(x.mes)" (fechar)="mesDetalhe.set(null)">
          <dl class="pares">
            <div><dt>Vendas de ações</dt><dd>{{ x.vendasAcoes | brl }}</dd></div>
            <div><dt>Lucro em ações @if (x.isentoAcoes && x.lucroAcoes > 0) { <span class="badge badge-ok">isento</span> }</dt><dd [class]="cls(x.lucroAcoes)">{{ x.lucroAcoes | brl: true }}</dd></div>
            @if (x.vendasEtfBdr || x.lucroEtfBdr) { <div><dt>Lucro em ETF e BDR</dt><dd [class]="cls(x.lucroEtfBdr)">{{ x.lucroEtfBdr | brl: true }}</dd></div> }
            @if (x.vendasFII || x.lucroFII) { <div><dt>Lucro em FII</dt><dd [class]="cls(x.lucroFII)">{{ x.lucroFII | brl: true }}</dd></div> }
            @if (x.vendasDayTrade || x.lucroDayTrade) { <div><dt>Lucro em day trade</dt><dd [class]="cls(x.lucroDayTrade)">{{ x.lucroDayTrade | brl: true }}</dd></div> }
            <div><dt>Prejuízo a compensar</dt><dd>{{ prejuizo(x) | brl }}</dd></div>
            @if (x.irrf) { <div><dt>IRRF</dt><dd>{{ x.irrf | brl }}</dd></div> }
            @if (x.irRendaFixa) { <div><dt>Retido na renda fixa</dt><dd>{{ x.irRendaFixa | brl }}</dd></div> }
            <div><dt>Imposto</dt><dd>{{ x.impostoDevido | brl }}</dd></div>
            <div><dt>DARF</dt><dd>@if (x.darf > 0) { {{ x.darf | brl }}, vence {{ x.vencimentoDarf | dataBr }} } @else if (x.saldoAcumuladoAbaixoMinimo > 0) { acumula {{ x.saldoAcumuladoAbaixoMinimo | brl }} } @else { Nenhuma }</dd></div>
          </dl>
        </app-folha>
      }
    }
    @if (folha() === 'ajustes') {
      <app-folha titulo="Prejuízos e limite" (fechar)="folha.set(null)">
        <p class="pequeno suave">Informe os prejuízos de anos anteriores que ainda não foram compensados, em valor positivo.</p>
        <div class="campo"><label for="pc">Operações comuns (R$)</label><input id="pc" type="number" inputmode="decimal" [value]="cfg().prejuizoInicialComum" #b (input)="campo('prejuizoInicialComum', b.value)" /></div>
        <div class="campo"><label for="pf">FII (R$)</label><input id="pf" type="number" inputmode="decimal" [value]="cfg().prejuizoInicialFII" #c (input)="campo('prejuizoInicialFII', c.value)" /></div>
        <div class="campo"><label for="pd">Day trade (R$)</label><input id="pd" type="number" inputmode="decimal" [value]="cfg().prejuizoInicialDT" #d (input)="campo('prejuizoInicialDT', d.value)" /></div>
        <div class="campo"><label for="lim">Limite de isenção em ações (R$ por mês)</label><input id="lim" type="number" inputmode="decimal" [value]="cfg().limiteIsencaoAcoes" #a (input)="campo('limiteIsencaoAcoes', a.value)" /></div>
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="salvar()">Salvar e recalcular</button></div>
      </app-folha>
    }
    @if (folha() === 'regras') {
      <app-folha titulo="Regras consideradas" (fechar)="folha.set(null)">
          <ul class="lista-simples">
            <li><strong>Ações:</strong> 15%; isentas quando o total vendido no mês é até R$ 20.000 (o limite considera o valor vendido, sem descontar taxas, não o lucro). Acima disso, todo o lucro do mês é tributado.</li>
            <li><strong>ETF e BDR:</strong> 15%, sem isenção.</li>
            <li><strong>FII:</strong> 20%, sem isenção, prejuízo só compensa com FII.</li>
            <li><strong>Day trade:</strong> compra e venda do mesmo ativo no mesmo dia e na mesma corretora. 20%, sem isenção, prejuízo só compensa com day trade.</li>
            <li><strong>IRRF:</strong> 0,005% das vendas, dispensado quando a soma do mês é de até R$ 1, e 1% do lucro diário de day trade. Abate o imposto do ano. É estimado: confira nas notas de corretagem.</li>
            <li><strong>DARF</strong> abaixo de R$ 10 é acumulado para o mês seguinte.</li>
            <li>Renda fixa (CDB, LCI…) é tributada na fonte e não entra aqui.</li>
            <li>Opções, contratos futuros e aluguel de ações não são calculados.</li>
            <li><strong>Base:</strong> IN RFB 1.585/2015 e Perguntas e Respostas IRPF 2026, da Receita Federal.</li>
          </ul>
      </app-folha>
    }
  `,
})
export class IrPage {
  protected readonly visoes: Opcao<'resumo' | 'darfs' | 'meses'>[] = [
    { id: 'resumo', rotulo: 'Resumo' }, { id: 'darfs', rotulo: 'DARFs' }, { id: 'meses', rotulo: 'Meses' },
  ];
  protected readonly visao = signal<'resumo' | 'darfs' | 'meses'>('resumo');
  protected readonly filtrosMeses = ['Todos', 'DARF', 'Imposto devido', 'Isento', 'Sem imposto'];
  protected readonly semAcoesLista: string[] = [];
  protected readonly itensMeses = computed<ItemListaGenerica[]>(() => this.meses().map((x) => {
    const vendas = x.vendasAcoes + x.vendasEtfBdr + x.vendasFII + x.vendasDayTrade;
    const estado = x.darf > 0 ? `DARF de ${fmtBRL(x.darf)}` : x.impostoDevido > 0 ? 'Imposto devido' : x.lucroIsento > 0 ? 'Isento' : 'Sem imposto';
    return { id: x.mes, titulo: nomeDoMes(x.mes), valor: fmtBRL(x.lucroAcoes + x.lucroEtfBdr + x.lucroFII + x.lucroDayTrade), resumo: estado, detalhe: `Vendas ${fmtBRL(vendas)}`, busca: estado, filtros: [x.darf > 0 ? 'DARF' : x.impostoDevido > 0 ? 'Imposto devido' : x.lucroIsento > 0 ? 'Isento' : 'Sem imposto'] };
  }));
  protected readonly paginaMeses = signal(0);
  private readonly tamanhoMeses = 4;
  protected readonly paginasMeses = computed(() => Math.max(1, Math.ceil(this.meses().length / this.tamanhoMeses)));
  protected readonly mesesPagina = computed(() => this.meses().slice(this.paginaMeses() * this.tamanhoMeses, (this.paginaMeses() + 1) * this.tamanhoMeses));
  protected readonly inicioMeses = computed(() => this.meses().length ? this.paginaMeses() * this.tamanhoMeses + 1 : 0);
  protected readonly fimMeses = computed(() => Math.min(this.meses().length, (this.paginaMeses() + 1) * this.tamanhoMeses));
  private readonly api = inject(ApiService);
  private readonly tela = inject(TelaService);
  protected readonly Math = Math;
  protected readonly nomeDoMes = nomeDoMes;
  protected acaoListaMes(evento: { tipo: string; ids: (string | number)[] }) {
    if (evento.tipo === 'abrir' && evento.ids.length) { this.mesDetalhe.set(String(evento.ids[0])); this.visao.set('resumo'); }
  }
  /** Abre no mês atual; o ano da apuração é o do mês escolhido. */
  protected readonly mes = signal(mesAtual());
  protected readonly anoAtual = Number(mesAtual().slice(0, 4));
  protected readonly ano = computed(() => Number(this.mes().slice(0, 4)));
  protected readonly folha = signal<'ajustes' | 'regras' | null>(null);
  protected readonly mesDetalhe = signal<string | null>(null);
  protected readonly detalhe = computed(() => this.res.value()?.meses.find((x) => x.mes === this.mesDetalhe()) ?? null);
  protected readonly m = computed(() => this.res.value()?.meses.find((x) => x.mes === this.mes()) ?? null);
  protected lucro(x: ApuracaoMensal) {
    return x.lucroAcoes + x.lucroEtfBdr + x.lucroFII + x.lucroDayTrade;
  }
  protected readonly lucroMes = computed(() => (this.m() ? this.lucro(this.m()!) : 0));
  protected prejuizo(x: ApuracaoMensal | null) {
    return x ? x.prejuizoAcumuladoComum + x.prejuizoAcumuladoFII + x.prejuizoAcumuladoDT : 0;
  }
  /** Quanto ainda dá para vender em ações no mês sem perder a isenção. */
  protected readonly margem = computed(() => Math.max(0, (this.res.value()?.config.limiteIsencaoAcoes ?? 0) - (this.m()?.vendasAcoes ?? 0)));
  protected readonly usado = computed(() => {
    const limite = this.res.value()?.config.limiteIsencaoAcoes ?? 0;
    return limite > 0 ? Math.min(1, (this.m()?.vendasAcoes ?? 0) / limite) : 1;
  });
  protected readonly alertasMes = computed(() => (this.res.value()?.alertasDividendos ?? []).filter((a) => a.mes.startsWith(this.mes())));
  protected readonly avisosMes = computed(() => (this.res.value()?.avisos ?? []).filter((a) => a.mes === this.mes()));
  protected readonly mesAberto = computed(() => this.mes() >= mesAtual());
  protected readonly darfsRecentes = computed(() => [...(this.res.value()?.darfs ?? [])].reverse());
  protected readonly sicalc = SICALC;
  protected readonly situacao = SITUACAO_DARF;
  protected readonly composicao = composicaoDarf;

  protected abrirRelatorio(r: RelatorioIR) {
    const html = gerarRelatorioDarf(r);
    const w = window.open('', '_blank');
    // Janela bloqueada pelo navegador: baixa o mesmo relatório como arquivo
    if (!w) return baixarArquivo(`DARFs ${r.ano}.html`, html, 'text/html;charset=utf-8');
    w.document.write(html);
    w.document.close();
    w.document.getElementById('imprimir')?.addEventListener('click', () => w.print());
  }

  protected baixarCsv(r: RelatorioIR) {
    const colunas: Coluna<VendaIR>[] = [
      { titulo: 'Data', valor: (v) => dataBr(v.data) }, { titulo: 'Ativo', valor: (v) => v.ticker }, { titulo: 'Tipo', valor: (v) => v.tipo },
      { titulo: 'Day trade', valor: (v) => (v.dayTrade ? 'Sim' : 'Não') }, { titulo: 'Quantidade', valor: (v) => String(v.quantidade).replace('.', ',') },
      { titulo: 'Venda bruta', valor: (v) => numBr(v.valorBruto) }, { titulo: 'Venda líquida de taxas', valor: (v) => numBr(v.valorVenda) },
      { titulo: 'Custo', valor: (v) => numBr(v.custo) }, { titulo: 'Resultado', valor: (v) => numBr(v.lucro) },
    ];
    baixarArquivo(`Vendas ${r.ano}.csv`, tabelaCSV(r.vendas, colunas));
  }

  protected async copiarDarf(d: DarfIR) {
    const ok = await copiarTexto(`Código: ${d.codigo}\nPeríodo de apuração: ${dataBr(d.periodoApuracao)}\nVencimento: ${dataBr(d.vencimento)}\nValor do principal: ${numBr(d.valor)}`);
    this.tela.avisar(ok ? 'Dados do DARF copiados.' : 'Não foi possível copiar.', ok ? undefined : 'aviso-erro');
  }

  protected readonly res = recurso<RelatorioIR>(() => `${API}/ir?ano=${this.ano()}`);
  protected readonly cls = sinalClasse;
  protected readonly cfg = signal<ConfigIR>({ prejuizoInicialComum: 0, prejuizoInicialFII: 0, prejuizoInicialDT: 0, limiteIsencaoAcoes: 20000 });
  private readonly cfgServidor = computed(() => this.res.value()?.config);
  protected readonly meses = computed(() =>
    (this.res.value()?.meses ?? [])
      .filter((m) => m.vendasAcoes || m.vendasEtfBdr || m.vendasFII || m.vendasDayTrade || m.lucroAcoes || m.lucroEtfBdr || m.lucroFII || m.lucroDayTrade || m.darf || m.impostoDevido)
      .sort((a, b) => b.mes.localeCompare(a.mes)),
  );

  constructor() {
    effect(() => { this.ano(); this.paginaMeses.set(0); });
    this.tela.usar({
      menu: () => [
        { rotulo: 'Prejuízos anteriores e limite', fn: () => this.folha.set('ajustes') },
        { rotulo: 'Regras consideradas', fn: () => this.folha.set('regras') },
      ],
    });
    // Com o formulário aberto, uma recarga automática não pode apagar o que está sendo digitado
    effect(() => {
      const c = this.cfgServidor();
      if (c && this.folha() !== 'ajustes') this.cfg.set({ ...c });
    });
  }

  protected campo(k: keyof ConfigIR, v: string) {
    this.cfg.update((c) => ({ ...c, [k]: Math.max(0, Number(v) || 0) }));
  }

  protected async salvar() {
    try {
      await this.api.salvarConfigIR(this.cfg());
      this.folha.set(null);
      this.tela.avisar('Imposto recalculado.');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
}
