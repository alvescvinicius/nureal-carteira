import { HistoricoB3Component } from '../shared/historico-b3.component';
import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API, ApiService, msgErro } from '../core/api.service';
import { Importacao, ResultadoImportacao } from '../core/models';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { FORMATOS, NOME_FORMATO } from '../core/formatos';

@Component({
  selector: 'app-importar',
  imports: [RouterLink, EstadoComponent, FolhaComponent, ...FORMATOS, HistoricoB3Component],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Importar da B3</h1><p class="suave">Reenviar arquivos ou períodos repetidos é seguro: nada é duplicado.</p></div>
    </header>

    <section class="card">
      <h2>Extrato da B3</h2>
      <label class="dropzone" [class.sobre]="arrastando()"
        (dragover)="$event.preventDefault(); arrastando.set(true)" (dragleave)="arrastando.set(false)" (drop)="soltar($event)">
        <input type="file" accept=".xlsx,.csv" (change)="escolher(entrada.files?.[0]); entrada.value = ''" #entrada />
        <strong>{{ arquivo()?.name ?? 'Escolher arquivo' }}</strong>
        <span class="suave">Excel ou CSV, de Negociação ou Movimentação</span>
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

    @if (carregando()) { <p class="carregando">Analisando o arquivo…</p> }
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

    <section class="card">
      <h2>Importações realizadas</h2>
      <app-estado [carregando]="historico.isLoading() && !historico.value()" [erro]="historico.error()" />
      @if (historico.value(); as lista) {
        @if (lista.length) {
          <ul class="lista">
            @for (i of lista; track i.id) {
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

  protected readonly nomeFormato = (f: string | null) => (f ? NOME_FORMATO[f] : '—');
  protected readonly categorias = computed(() => Object.entries(this.previa()?.porCategoria ?? {}));
  protected readonly nadaAGravar = computed(() => {
    const p = this.previa();
    return !p || p.status === 'ARQUIVO_JA_IMPORTADO' || (p.novas === 0 && p.coberturaOutroExtrato === 0);
  });

  protected soltar(ev: DragEvent) {
    ev.preventDefault();
    this.arrastando.set(false);
    this.escolher(ev.dataTransfer?.files?.[0]);
  }

  protected async escolher(f: File | undefined) {
    if (!f) return;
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
      if (f) await this.escolher(f);
    } catch (e) {
      this.erro.set(msgErro(e));
    }
  }

  /** Renda fixa/Tesouro ignorados são esperados (lançados à mão); o resto merece atenção. */
  protected temIgnoradaRuim(l: { motivo: string }[]) {
    return l.some((i) => !/renda fixa/i.test(i.motivo));
  }
}
