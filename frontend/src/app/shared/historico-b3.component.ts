import { HttpClient } from '@angular/common/http';
import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';

interface ResultadoCotahist { arquivo: string; dias: number; ativos: number; pontosNovos: number; corrigidos: number; jaExistiam: number; desde: string | null; ate: string | null }

interface StatusB3 { ativo: boolean; url: string; desde: string | null; ultimoDia: string | null; ultimaVerificacao: string | null; executando: boolean; atual: { chave: string; etapa: 'baixando' | 'importando'; desde: string } | null; pendentes: string[]; arquivosImportados: number; erro: { mensagem: string; em: string } | null }

/** "A2024" → "ano de 2024", "M112026" → "11/2026", "D18122026" → "18/12/2026". */
const nomeArquivo = (c: string) =>
  c.startsWith('A') ? `ano de ${c.slice(1)}` : c.startsWith('M') ? `${c.slice(1, 3)}/${c.slice(3)}` : `${c.slice(1, 3)}/${c.slice(3, 5)}/${c.slice(5)}`;

const br = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');

/** Importar → Histórico de cotações da B3 (COTAHIST): completa a base local dos backtests sem gastar consultas. */
@Component({
  selector: 'app-historico-b3',
  template: `
    <section class="card">
      <h2>Histórico de cotações da B3</h2>
      <p class="pequeno suave">Arquivo oficial e gratuito com o fechamento de todos os ativos. Completa o histórico usado nos backtests sem gastar consultas das fontes. O fechamento oficial substitui o de outras fontes; preço informado à mão é mantido.</p>
      @if (status.value(); as s) {
        @if (s.ativo) {
          <div class="aviso" [class.aviso-erro]="s.erro" [class.aviso-ok]="!s.erro" style="margin-bottom: 10px">
            <b>Download automático ligado.</b>
            @if (s.ultimoDia) { Último pregão oficial gravado: {{ br(s.ultimoDia) }}. } @else { Nenhum arquivo baixado ainda. }
            Histórico desde {{ br(s.desde) }}.
            @if (pendentes(); as p) { Faltam {{ p }}. }
            @if (s.atual; as a) { <br /><span class="girando-texto">{{ a.etapa === 'baixando' ? 'Baixando' : 'Gravando' }} {{ nomeArquivo(a.chave) }} desde {{ hora(a.desde) }}{{ a.chave.startsWith('A') ? ' (o arquivo do ano tem ~90 MB e leva alguns minutos)' : '' }}…</span> }
            @if (s.erro; as e) { <br />{{ e.mensagem }} Enquanto isso, dá para enviar o arquivo à mão abaixo. }
            <div style="margin-top: 8px">
              <button type="button" class="btn" (click)="buscarAgora()" [disabled]="buscando() || s.executando">{{ buscando() || s.executando ? 'Buscando na B3…' : 'Buscar agora' }}</button>
            </div>
          </div>
        } @else {
          <p class="pequeno suave">Download automático desligado no servidor (B3_AUTOMATICO=false): envie o arquivo à mão.</p>
        }
      }
      <label class="dropzone">
        <input type="file" accept=".zip,.txt" (change)="enviar(entrada.files?.[0]); entrada.value = ''" #entrada [disabled]="enviando()" />
        <strong>{{ enviando() ? 'Importando… (o arquivo anual leva até 1 minuto)' : 'Enviar arquivo COTAHIST à mão (.zip)' }}</strong>
        <span class="suave">Anual, mensal ou diário</span>
      </label>
      <details style="margin-top: 10px">
        <summary>Onde baixar?</summary>
        <ol class="lista-simples pequeno">
          <li>Abra <a href="https://www.b3.com.br/pt_br/market-data-e-indices/servicos-de-dados/market-data/historico/mercado-a-vista/cotacoes-historicas/" target="_blank" rel="noopener">b3.com.br › Cotações históricas</a>.</li>
          <li>Baixe o arquivo do ano (ex.: 2025) para o passado, e o mensal ou diário para os dias recentes.</li>
          <li>Envie o .zip aqui, sem descompactar.</li>
        </ol>
        <p class="pequeno suave">Os preços da B3 não vêm ajustados por desdobramentos e proventos.</p>
      </details>
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
      @if (resultado(); as r) {
        <div class="aviso aviso-ok" style="margin-top: 10px">
          {{ r.arquivo }}: {{ r.pontosNovos }} fechamento(s) novo(s) de {{ r.ativos }} ativo(s), {{ r.dias }} pregão(ões) de {{ br(r.desde) }} a {{ br(r.ate) }}.
          @if (r.corrigidos) { {{ r.corrigidos }} fechamento(s) que vieram de outra fonte foram trocados pelo oficial. }
        </div>
      }
    </section>
  `,
})
export class HistoricoB3Component {
  private readonly http = inject(HttpClient);
  protected readonly enviando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly resultado = signal<ResultadoCotahist | null>(null);
  protected readonly br = br;
  protected readonly status = recurso<StatusB3>(() => `${API}/importacoes/b3-automatico`);
  protected readonly buscando = signal(false);
  protected readonly nomeArquivo = nomeArquivo;
  protected readonly hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  constructor() {
    // Enquanto o servidor baixa, confere a cada 5 s para mostrar o andamento
    let timer: ReturnType<typeof setInterval> | undefined;
    effect(() => {
      const rodando = !!this.status.value()?.executando || this.buscando();
      if (rodando && !timer) timer = setInterval(() => this.status.reload(), 5000);
      if (!rodando && timer) {
        clearInterval(timer);
        timer = undefined;
      }
    });
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  /** Resumo do que falta: até 3 arquivos pelo nome, depois só a contagem. */
  protected readonly pendentes = computed(() => {
    const p = this.status.value()?.pendentes ?? [];
    if (!p.length) return null;
    const nomes = p.slice(0, 3).map(nomeArquivo).join(', ');
    return p.length > 3 ? `${p.length} arquivos (${nomes}…)` : nomes;
  });

  protected async buscarAgora() {
    this.buscando.set(true);
    try {
      await firstValueFrom(this.http.post<StatusB3>(`${API}/importacoes/b3-automatico`, {}));
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.buscando.set(false);
      this.status.reload();
    }
  }

  protected async enviar(f: File | undefined) {
    if (!f) return;
    this.erro.set(null);
    this.resultado.set(null);
    if (!/\.(zip|txt)$/i.test(f.name)) {
      this.erro.set('Use o arquivo COTAHIST da B3 (.zip ou .txt).');
      return;
    }
    this.enviando.set(true);
    try {
      const fd = new FormData();
      fd.append('arquivo', f, f.name);
      this.resultado.set(await firstValueFrom(this.http.post<ResultadoCotahist>(`${API}/importacoes/b3-historico`, fd)));
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
