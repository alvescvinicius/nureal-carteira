import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  Ativo, Categoria, ConfigIR, Meta, Movimentacao, OperacaoSimulada, ProgressoMeta, ResultadoImportacao,
  ResultadoHistorico, ResultadoSimulacao, TipoAtivo,
} from './models';

/** Caminho da API relativo ao endereço do site: '/api', ou '/carteira/api' quando publicado em /carteira/. */
export const API = new URL('api', document.baseURI).pathname;

/** Operações de escrita. As leituras usam httpResource diretamente nas páginas. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  /** previa=true analisa o arquivo sem gravar nada. */
  importar(arquivo: File, previa = false) {
    const fd = new FormData();
    fd.append('arquivo', arquivo, arquivo.name);
    return firstValueFrom(
      this.http.post<ResultadoImportacao>(`${API}/importacoes`, fd, { params: previa ? { previa: 'true' } : {} }),
    );
  }
  excluirImportacao(id: number) {
    return firstValueFrom(this.http.delete<void>(`${API}/importacoes/${id}`));
  }

  salvarCotacao(ticker: string, preco: number) {
    return firstValueFrom(this.http.put(`${API}/cotacoes/${encodeURIComponent(ticker)}`, { preco }));
  }
  atualizarCotacoes(tickers?: string[]) {
    return firstValueFrom(this.http.post<ResultadoCotacoes>(`${API}/cotacoes/atualizar`, tickers?.length ? { tickers } : {}));
  }
  salvarRegistroRF(d: {
    tituloId?: number; nome?: string; instituicao?: string | null; indexador?: 'MANUAL' | 'CDI'; percentualCdi?: number | null; isentoIr?: boolean; data: string; saldo: number;
    rendimentoMensalPct: number; irPct: number; aporte: number; observacao?: string | null;
  }) {
    return firstValueFrom(this.http.post<{ tituloId: number; registroId: number; avisoCdi?: string }>(`${API}/renda-fixa/registros`, d));
  }
  atualizarCdi() {
    return firstValueFrom(this.http.post<{ pontos: number; ate: string | null }>(`${API}/renda-fixa/cdi/atualizar`, {}));
  }
  excluirRegistroRF(id: number) {
    return firstValueFrom(this.http.delete<void>(`${API}/renda-fixa/registros/${id}`));
  }
  excluirTituloRF(id: number) {
    return firstValueFrom(this.http.delete<void>(`${API}/renda-fixa/titulos/${id}`));
  }
  buscarHistorico(periodo: string) {
    return firstValueFrom(this.http.post<ResultadoHistorico>(`${API}/cotacoes/historico`, { periodo }));
  }
  statusCotacoes() {
    return firstValueFrom(this.http.get<StatusCotacoes>(`${API}/cotacoes/status`));
  }

  salvarAtivo(ticker: string, dados: { nome?: string; tipo?: TipoAtivo; setor?: string | null; aliquotaIr?: number | null; ignorado?: boolean }) {
    return firstValueFrom(this.http.put<Ativo>(`${API}/ativos/${encodeURIComponent(ticker)}`, dados));
  }

  salvarConfigIR(cfg: Partial<ConfigIR>) {
    return firstValueFrom(this.http.put<ConfigIR>(`${API}/configuracoes/ir`, cfg));
  }

  salvarMeta(ano: number, meta: Omit<Meta, 'ano'>) {
    return firstValueFrom(this.http.put<ProgressoMeta>(`${API}/metas/${ano}`, meta));
  }
  excluirMeta(ano: number) {
    return firstValueFrom(this.http.delete<void>(`${API}/metas/${ano}`));
  }

  simular(operacoes: OperacaoSimulada[], ano: number) {
    return firstValueFrom(this.http.post<ResultadoSimulacao>(`${API}/simulacao`, { operacoes, ano }));
  }

  criarMovimentacao(m: Partial<Movimentacao> & { categoria: Categoria; observacao?: string; aliquotaIr?: number }) {
    return firstValueFrom(this.http.post<{ id: number }>(`${API}/movimentacoes`, m));
  }
  atualizarTaxas(id: number, taxas: number) {
    return firstValueFrom(this.http.patch<void>(`${API}/movimentacoes/${id}`, { taxas }));
  }
  excluirMovimentacao(id: number) {
    return firstValueFrom(this.http.delete<void>(`${API}/movimentacoes/${id}`));
  }

  static params(obj: Record<string, string | number | undefined | null>): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return p;
  }
}

/** Extrai a mensagem de erro da API. */
export function msgErro(e: unknown): string {
  const err = e as { error?: { erro?: string; detalhes?: string[] }; message?: string; status?: number };
  if (err?.status === 0) return 'Não foi possível conectar à API. O backend está rodando em http://localhost:3000?';
  const base = err?.error?.erro ?? err?.message ?? 'Erro inesperado';
  return err?.error?.detalhes?.length ? `${base}: ${err.error.detalhes.join('; ')}` : base;
}

export interface ResultadoCotacoes {
  atualizadas: { ticker: string; preco: number }[];
  falhas: { ticker: string; erro: string }[];
  interrompidoPor?: string;
}

export interface StatusCotacoes {
  tokenConfigurado: boolean;
  /** Fontes ativas para o preço do dia, na ordem. */
  fontes?: string[];
  tickersPorRequisicao: number;
  ultimaAtualizacaoBrapi: string | null;
  /** Erro geral da última busca (token, cota mensal da brapi, limite por minuto). */
  ultimoErro?: { mensagem: string; em: string } | null;
  /** Histórico de preços em pausa por muito tempo (ex.: cota mensal da brapi esgotada). */
  ritmo?: { historicoPausadoAte?: string | null; motivoPausaHistorico?: string | null };
}

/** Texto e tipo de aviso para o resultado de uma atualização de cotações. */
export function resumoCotacoes(r: ResultadoCotacoes): { tipo: string; texto: string } {
  const n = r.atualizadas.length;
  if (r.interrompidoPor) return { tipo: 'aviso-erro', texto: `${r.interrompidoPor} ${n ? `${n} cotação(ões) foram atualizadas antes.` : 'Nada foi atualizado.'}` };
  if (!r.falhas.length) return { tipo: 'aviso-ok', texto: `${n} cotação(ões) atualizada(s) pela brapi.` };
  const lista = r.falhas.map((f) => `${f.ticker} (${f.erro})`).join('; ');
  return { tipo: 'aviso-alerta', texto: `${n} atualizada(s). Falhou: ${lista}. Informe esses preços manualmente.` };
}
