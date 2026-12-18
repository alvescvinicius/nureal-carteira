import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, msgErro } from '../core/api.service';

interface ResultadoCotahist { arquivo: string; dias: number; ativos: number; pontosNovos: number; corrigidos: number; jaExistiam: number; desde: string | null; ate: string | null }

const br = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');

/** Importar → Histórico de cotações da B3 (COTAHIST): completa a base local dos backtests sem gastar consultas. */
@Component({
  selector: 'app-historico-b3',
  template: `
    <section class="card">
      <h2>Histórico de cotações da B3</h2>
      <p class="pequeno suave">Arquivo oficial e gratuito com o fechamento de todos os ativos. Completa o histórico usado nos backtests sem gastar consultas das fontes. O fechamento oficial substitui o de outras fontes; preço informado à mão é mantido.</p>
      <label class="dropzone">
        <input type="file" accept=".zip,.txt" (change)="enviar(entrada.files?.[0]); entrada.value = ''" #entrada [disabled]="enviando()" />
        <strong>{{ enviando() ? 'Importando… (o arquivo anual leva até 1 minuto)' : 'Escolher arquivo COTAHIST (.zip)' }}</strong>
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
