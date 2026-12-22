import { HistoricoB3Component } from '../shared/historico-b3.component';
import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { Importacao, ResultadoImportacao } from '../core/models';
import { Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { FORMATOS, NOME_FORMATO, hojeISO } from '../core/formatos';

interface ItemLote { nome: string; formato: 'movimentacao' | 'negociacao' | null; estado: 'aguardando' | 'ok' | 'erro'; texto: string }

const somaDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

@Component({
  selector: 'app-importar',
  imports: [RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, ...FORMATOS, HistoricoB3Component],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Importar da B3</h1><p class="suave">Reenviar arquivos ou períodos repetidos é seguro: nada é duplicado.</p></div>
    </header>
    <app-segmentos class="secao-rapida" rotulo="Importação" [opcoes]="visoes" [(valor)]="visao" />

    @if (visao() === 'importar') {
    @if (pendencias().length) {
      <section class="card">
        <h2>O que baixar agora</h2>
        <p class="pequeno suave">Na Área do Investidor › Extratos, escolha estes períodos e envie os dois arquivos juntos aqui embaixo.</p>
        <ul class="lista-simples">
          @for (x of pendencias(); track x.formato) {
            <li [class.neg]="x.atrasado"><strong>{{ x.nome }}</strong>: de {{ x.de | dataBr }} até hoje
              <span class="suave pequeno">(o último enviado vai até {{ x.ate | dataBr }})</span></li>
          }
        </ul>
      </section>
    }

    <section class="card">
      <h2>Extrato da B3</h2>
      <label class="dropzone" [class.sobre]="arrastando()"
        (dragover)="$event.preventDefault(); arrastando.set(true)" (dragleave)="arrastando.set(false)" (drop)="soltar($event)">
        <input type="file" accept=".xlsx,.csv" multiple (change)="escolher(entrada.files); entrada.value = ''" #entrada [disabled]="carregando()" />
        <strong>{{ arquivo()?.name ?? 'Escolher arquivos' }}</strong>
        <span class="suave">Excel ou CSV, de Negociação e Movimentação. Pode enviar vários de uma vez.</span>
      </label>
      <details style="margin-top: 10px">
        <summary>Como exportar na B3?</summary>
        <ol class="lista-simples pequeno">
          <li>Acesse a Área do Investidor (investidor.b3.com.br) › <strong>Extratos</strong>.</li>
          <li><strong>Negociação</strong>: cada compra e venda, com mercado e prazo. Escolha o período e baixe em Excel.</li>
          <li><strong>Movimentação</strong>: proventos, bonificações, desdobramentos, renda fixa e as liquidações. Baixe em Excel.</li>
          <li>Importe os dois: a Movimentação repete compras e vendas agregadas, e o sistema as desativa automaticamente quando a Negociação já as cobre.</li>
        </ol>
      </details>
    </section>

    <app-historico-b3 />

    @if (lote().length) {
      <section class="card">
        <h2>Importação de {{ lote().length }} arquivos</h2>
        <ul class="lista-simples">
          @for (l of lote(); track l.nome) {
            <li>
              <strong style="overflow-wrap: anywhere">{{ l.nome }}</strong>
              @if (l.formato) { <span class="badge">{{ nomeFormato(l.formato) }}</span> }
              <span [class.neg]="l.estado === 'erro'" [class.pos]="l.estado === 'ok'" [class.suave]="l.estado !== 'erro' && l.estado !== 'ok'"> · {{ l.texto }}</span>
            </li>
          }
        </ul>
        @if (!carregando()) {
          <div class="acoes" style="margin-top: 10px">
            <a class="btn btn-primario" routerLink="/carteira">Ver carteira</a>
            <button class="btn" type="button" (click)="lote.set([])">Fechar</button>
          </div>
        }
      </section>
    }

    @if (carregando() && !lote().length) { <p class="carregando">Analisando o arquivo…</p> }
    @if (erro()) { <div class="aviso aviso-erro">{{ erro() }}</div> }

    @if (previa(); as p) {
      <section class="card">
        <h2>Confira antes de gravar</h2>
        <p class="suave">
          <span class="badge">{{ nomeFormato(p.formato) }}</span>
          @if (p.periodo; as per) { · {{ per.inicio | dataBr }} a {{ per.fim | dataBr }} }
          · {{ p.totalLinhas }} linhas no arquivo
        </p>

        @if (p.status === 'ARQUIVO_JA_IMPORTADO') {
          <div class="aviso aviso-info">Este arquivo já foi importado (importação #{{ p.importacaoId }}). Nada será gravado.</div>
        } @else if (nadaAGravar()) {
          <div class="aviso aviso-info">Todas as operações deste arquivo já existem na base. Nada será gravado.</div>
        }

        <div class="resumo-import">
          <div><b class="pos">{{ p.novas }}</b><span>linhas novas a gravar</span></div>
          <div><b>{{ p.jaExistentes }}</b><span>já existentes (puladas)</span></div>
          <div><b>{{ p.coberturaOutroExtrato }}</b><span>coberta(s) pelo outro extrato</span></div>
          <div><b [class.neg]="temIgnoradaRuim(p.ignoradas)">{{ p.ignoradas.length }}</b><span>linhas ignoradas</span></div>
        </div>

        @if (p.coberturaOutroExtrato) {
          <p class="pequeno suave">
            @if (p.formato === 'negociacao') {
              {{ p.coberturaOutroExtrato }} liquidação(ões) já importadas da Movimentação serão marcadas como cobertas por esta Negociação (ficam guardadas, mas não entram nos cálculos).
            } @else {
              {{ p.coberturaOutroExtrato }} compra(s)/venda(s) deste arquivo já estão na Negociação e serão gravadas como inativas, para não contar em dobro.
            }
          </p>
        }

        @if (categorias().length) {
          <h3>O que será gravado</h3>
          <div class="chips">
            @for (c of categorias(); track c[0]) { <span class="badge">{{ c[0] }}: {{ c[1] }}</span> }
          </div>
        }
        @if (p.ignoradas.length) {
          <details open>
            <summary>{{ p.ignoradas.length }} linha(s) ignorada(s)</summary>
            <ul class="lista-simples pequeno">
              @for (i of p.ignoradas.slice(0, 50); track i.linha) { <li>Linha {{ i.linha }}: {{ i.motivo }}</li> }
            </ul>
          </details>
        }
        @if (p.avisos.length) {
          <details>
            <summary>{{ p.avisos.length }} aviso(s)</summary>
            <ul class="lista-simples pequeno">
              @for (a of p.avisos.slice(0, 50); track a.linha) { <li>Linha {{ a.linha }}: {{ a.aviso }}</li> }
            </ul>
          </details>
        }

        <div class="acoes" style="margin-top: 14px">
          <button class="btn btn-primario" [disabled]="nadaAGravar() || carregando()" (click)="confirmar()">Confirmar importação</button>
          <button class="btn" (click)="cancelar()">Cancelar</button>
        </div>
      </section>
    }

    @if (resultado(); as r) {
      <section class="card">
        <div class="aviso aviso-ok">
          Importação #{{ r.importacaoId }} concluída: <strong>{{ r.novas }}</strong> linhas gravadas
          @if (r.coberturaOutroExtrato) { · {{ r.coberturaOutroExtrato }} cobertas pelo outro extrato }
          @if (r.jaExistentes) { · {{ r.jaExistentes }} já existiam }
        </div>
        <div class="acoes">
          <a class="btn btn-primario" routerLink="/carteira">Ver carteira</a>
          <a class="btn" routerLink="/movimentacoes">Ver movimentações</a>
        </div>
      </section>
    }
    } @else {

    <section class="card">
      <h2>Importações realizadas</h2>
      <app-estado [carregando]="historico.isLoading() && !historico.value()" [erro]="historico.error()" />
      @if (historico.value(); as lista) {
        @if (lista.length) {
          <div class="controles-pagina"><span>{{ inicioHistorico() }}–{{ fimHistorico() }} de {{ lista.length }}</span><button class="btn btn-mini" type="button" [disabled]="paginaHistorico() === 0" (click)="paginaHistorico.update(p => p - 1)">‹</button><b>{{ paginaHistorico() + 1 }} / {{ paginasHistorico() }}</b><button class="btn btn-mini" type="button" [disabled]="paginaHistorico() + 1 >= paginasHistorico()" (click)="paginaHistorico.update(p => p + 1)">›</button></div>
          <ul class="lista">
            @for (i of historicoPagina(); track i.id) {
              <li><button class="item" type="button" (click)="aberta.set(i)">
                <span class="t">{{ nomeFormato(i.formato) }}</span><span class="v">{{ i.linhas_importadas }} linhas</span>
                <span class="s">{{ i.periodo_inicio | dataBr }} a {{ i.periodo_fim | dataBr }}</span><span class="x">em {{ i.criado_em | dataBr }}</span>
              </button></li>
            }
          </ul>
        } @else {
          <p class="vazio">Nenhuma importação ainda.</p>
        }
      }
    </section>
    }
    @if (aberta(); as i) {
      <app-folha [titulo]="'Extrato de ' + nomeFormato(i.formato)" (fechar)="aberta.set(null)">
        <dl class="pares">
          <div><dt>Arquivo</dt><dd style="overflow-wrap: anywhere">{{ i.arquivo }}</dd></div>
          <div><dt>Período</dt><dd>{{ i.periodo_inicio | dataBr }} a {{ i.periodo_fim | dataBr }}</dd></div>
          <div><dt>Gravadas</dt><dd>{{ i.linhas_importadas }}</dd></div>
          <div><dt>Já existiam</dt><dd>{{ i.linhas_duplicadas }}</dd></div>
          <div><dt>Cobertas pelo outro extrato</dt><dd>{{ i.linhas_outro_formato }}</dd></div>
          <div><dt>Ignoradas</dt><dd>{{ i.linhas_ignoradas }}</dd></div>
        </dl>
        <button class="btn btn-perigo" style="width: 100%; margin-top: 12px" type="button" (click)="excluir(i)">Excluir importação</button>
      </app-folha>
    }
  `,
})
export class ImportarPage {
  protected readonly visoes: Opcao<'importar' | 'historico'>[] = [
    { id: 'importar', rotulo: 'Importar' }, { id: 'historico', rotulo: 'Histórico' },
  ];
  protected readonly visao = signal<'importar' | 'historico'>('importar');
  protected readonly paginaHistorico = signal(0);
  private readonly tamanhoHistorico = 4;
  protected readonly paginasHistorico = computed(() => Math.max(1, Math.ceil((this.historico.value()?.length ?? 0) / this.tamanhoHistorico)));
  protected readonly historicoPagina = computed(() => (this.historico.value() ?? []).slice(this.paginaHistorico() * this.tamanhoHistorico, (this.paginaHistorico() + 1) * this.tamanhoHistorico));
  protected readonly inicioHistorico = computed(() => (this.historico.value()?.length ? this.paginaHistorico() * this.tamanhoHistorico + 1 : 0));
  protected readonly fimHistorico = computed(() => Math.min((this.paginaHistorico() + 1) * this.tamanhoHistorico, this.historico.value()?.length ?? 0));
  private readonly api = inject(ApiService);
  protected readonly historico = recurso<Importacao[]>(() => `${API}/importacoes`);

  private readonly tela = inject(TelaService);
  protected readonly aberta = signal<Importacao | null>(null);
  protected readonly arquivo = signal<File | null>(null);
  protected readonly previa = signal<ResultadoImportacao | null>(null);
  protected readonly resultado = signal<ResultadoImportacao | null>(null);
  protected readonly carregando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly arrastando = signal(false);
  /** Vários arquivos enviados juntos: gravados direto, Negociação antes da Movimentação. */
  protected readonly lote = signal<ItemLote[]>([]);

  /** Período a baixar de cada extrato: do dia seguinte ao fim do último enviado até hoje. */
  protected readonly pendencias = computed(() => {
    const lista = this.historico.value() ?? [];
    const hoje = hojeISO();
    return (['negociacao', 'movimentacao'] as const).flatMap((formato) => {
      const fim = lista.filter((i) => i.formato === formato && i.periodo_fim).map((i) => String(i.periodo_fim).slice(0, 10)).sort().pop();
      if (!fim) return [];
      const de = somaDias(fim, 1);
      if (de >= hoje) return [];
      return [{ formato, nome: NOME_FORMATO[formato], ate: fim, de, atrasado: somaDias(fim, 30) < hoje }];
    });
  });

  protected readonly nomeFormato = (f: string | null) => (f ? NOME_FORMATO[f] : '—');
  protected readonly categorias = computed(() => Object.entries(this.previa()?.porCategoria ?? {}));
  protected readonly nadaAGravar = computed(() => {
    const p = this.previa();
    return !p || p.status === 'ARQUIVO_JA_IMPORTADO' || (p.novas === 0 && p.coberturaOutroExtrato === 0);
  });

  protected soltar(ev: DragEvent) {
    ev.preventDefault();
    this.arrastando.set(false);
    this.escolher(ev.dataTransfer?.files);
  }

  protected escolher(arquivos: FileList | null | undefined) {
    const lista = [...(arquivos ?? [])];
    if (lista.length > 1) return void this.importarVarios(lista);
    return this.escolherUm(lista[0]);
  }

  private async importarVarios(arquivos: File[]) {
    this.resultado.set(null);
    this.previa.set(null);
    this.arquivo.set(null);
    this.erro.set(null);
    const itens: (ItemLote & { f: File; inicio: string })[] = arquivos.map((f) => ({ f, nome: f.name, formato: null, estado: 'aguardando', texto: 'aguardando', inicio: '' }));
    const mostrar = () => this.lote.set(itens.map(({ f: _f, inicio: _i, ...x }) => ({ ...x })));
    mostrar();
    this.carregando.set(true);
    try {
      // 1) Lê cada arquivo sem gravar, para saber o tipo e o período
      for (const it of itens) {
        if (!/\.(xlsx|csv)$/i.test(it.nome)) {
          Object.assign(it, { estado: 'erro', texto: 'formato não suportado (use .xlsx ou .csv da B3)' });
          mostrar();
          continue;
        }
        it.texto = 'analisando…';
        mostrar();
        try {
          const p = await this.api.importar(it.f, true);
          Object.assign(it, { formato: p.formato, inicio: p.periodo?.inicio ?? '', texto: 'na fila' });
        } catch (e) {
          Object.assign(it, { estado: 'erro', texto: msgErro(e) });
        }
        mostrar();
      }
      // 2) Grava: Negociação primeiro (a Movimentação reconhece o que ela já cobre), períodos mais antigos antes
      const ordem = itens.filter((i) => i.estado !== 'erro').sort((a, b) =>
        (a.formato === 'negociacao' ? 0 : 1) - (b.formato === 'negociacao' ? 0 : 1) || a.inicio.localeCompare(b.inicio));
      for (const it of ordem) {
        it.texto = 'gravando…';
        mostrar();
        try {
          const r = await this.api.importar(it.f, false);
          if (r.status === 'ARQUIVO_JA_IMPORTADO') Object.assign(it, { estado: 'ok', texto: 'já tinha sido importado' });
          else if (r.status === 'SEM_NOVIDADES') Object.assign(it, { estado: 'ok', texto: 'nada novo' });
          else Object.assign(it, { estado: 'ok', texto: `${r.novas} linha(s) gravada(s)${r.coberturaOutroExtrato ? `, ${r.coberturaOutroExtrato} coberta(s) pelo outro extrato` : ''}${r.jaExistentes ? `, ${r.jaExistentes} já existiam` : ''}` });
        } catch (e) {
          Object.assign(it, { estado: 'erro', texto: msgErro(e) });
        }
        mostrar();
      }
    } finally {
      this.carregando.set(false);
    }
  }

  protected async escolherUm(f: File | undefined) {
    if (!f) return;
    this.lote.set([]);
    this.resultado.set(null);
    this.previa.set(null);
    this.erro.set(null);
    if (!/\.(xlsx|csv)$/i.test(f.name)) {
      this.erro.set('Formato não suportado. Use o .xlsx (ou .csv) exportado da B3.');
      return;
    }
    this.arquivo.set(f);
    this.carregando.set(true);
    try {
      this.previa.set(await this.api.importar(f, true));
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.carregando.set(false);
    }
  }

  protected async confirmar() {
    const f = this.arquivo();
    if (!f) return;
    this.carregando.set(true);
    this.erro.set(null);
    try {
      this.resultado.set(await this.api.importar(f, false));
      this.previa.set(null);
      this.arquivo.set(null);
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.carregando.set(false);
    }
  }

  protected cancelar() {
    this.arquivo.set(null);
    this.previa.set(null);
    this.erro.set(null);
  }

  protected async excluir(i: Importacao) {
    if (!(await this.tela.confirmar('Excluir importação?', `${i.arquivo}: as ${i.movimentacoes_atuais} movimentações que ela trouxe são apagadas. Você pode importar o arquivo de novo depois.`, 'Excluir'))) return;
    this.aberta.set(null);
    try {
      await this.api.excluirImportacao(i.id);
      // O resultado e a prévia mostrados foram calculados antes da exclusão: descarta e refaz a prévia
      this.resultado.set(null);
      const f = this.arquivo();
      if (f) await this.escolherUm(f);
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  /** Renda fixa/Tesouro ignorados são esperados (lançados à mão); o resto merece atenção. */
  protected temIgnoradaRuim(l: { motivo: string }[]) {
    return l.some((i) => !/renda fixa/i.test(i.motivo));
  }
}
