/** Contrato único entre o agente e qualquer provedor de modelo. Cada adaptador traduz para a API dele. */
import { IdProvedor, Uso } from '../../../domain/agente/politicas';

export interface FerramentaModelo { nome: string; descricao: string; esquema: Record<string, unknown> }
export interface Chamada { id: string; nome: string; argumentos: unknown }

export type Mensagem =
  | { papel: 'pessoa'; texto: string }
  | {
    papel: 'modelo'; texto: string; chamadas: Chamada[];
    /**
     * A resposta como o provedor mandou, para devolver igual na próxima chamada (assinaturas e itens cifrados que os
     * modelos com raciocínio exigem). Só serve para o mesmo provedor e modelo; não vai para a tela.
     */
    original?: { provedor: IdProvedor; modelo: string; conteudo: unknown };
  }
  | { papel: 'ferramentas'; resultados: { id: string; nome: string; conteudo: string; erro: boolean }[] };

export interface PedidoModelo {
  modelo: string;
  sistema: string;
  mensagens: Mensagem[];
  ferramentas: FerramentaModelo[];
  maximoTokens: number;
}

export interface RespostaModelo {
  texto: string;
  chamadas: Chamada[];
  /** CORTADA: passou do tamanho máximo; as chamadas dela não podem ser executadas. */
  fim: 'PRONTA' | 'FERRAMENTAS' | 'CORTADA' | 'RECUSADA';
  uso: Uso;
  original: unknown;
}

export interface Provedor {
  id: IdProvedor;
  nome: string;
  /** Onde a pessoa cria a chave. */
  ondeCriar: string;
  responder(chave: string, pedido: PedidoModelo, sinal: AbortSignal): Promise<RespostaModelo>;
  /** Modelos que a chave enxerga. */
  listarModelos(chave: string, sinal: AbortSignal): Promise<string[]>;
}

export type TipoErroProvedor = 'credencial' | 'limite' | 'modelo' | 'pedido' | 'indisponivel' | 'tempo' | 'cancelada';
const MENSAGENS: Record<TipoErroProvedor, string> = {
  credencial: 'O provedor recusou a chave. Confira a chave em Ajustes.',
  limite: 'O provedor informou limite de uso ou falta de saldo na conta da API.',
  modelo: 'O modelo escolhido não existe ou não está liberado para esta chave.',
  pedido: 'O provedor não aceitou o pedido.',
  indisponivel: 'O provedor está fora do ar ou sobrecarregado.',
  tempo: 'O provedor demorou demais para responder.',
  cancelada: 'Chamada cancelada.',
};

export class ErroProvedor extends Error {
  constructor(readonly tipo: TipoErroProvedor, detalhe?: string, readonly esperarMs?: number) {
    const d = detalhe ? sanear(detalhe) : '';
    super(d ? `${MENSAGENS[tipo]} (${d})` : MENSAGENS[tipo]);
  }
  get temporario() {
    return this.tipo === 'limite' || this.tipo === 'indisponivel' || this.tipo === 'tempo';
  }
}

/** Tira do texto qualquer coisa parecida com uma chave e encurta. */
export const sanear = (s: string): string =>
  s.replace(/(sk-|AIza|AQ\.|key[-_ ]?[:=]\s*|bearer\s+)[\w\-.*]{4,}/gi, '[chave]').replace(/[A-Za-z0-9_\-]{32,}/g, '[…]').replace(/\s+/g, ' ').trim().slice(0, 200);

export function erroHttp(status: number, detalhe: string, esperar?: string | null): ErroProvedor {
  const s = Number(esperar);
  const ms = Number.isFinite(s) && s > 0 ? s * 1000 : undefined;
  if (status === 401 || status === 403 || /api key not valid|api_key_invalid/i.test(detalhe)) return new ErroProvedor('credencial', detalhe);
  if (status === 404) return new ErroProvedor('modelo', detalhe);
  if (status === 429 || status === 402) return new ErroProvedor('limite', detalhe, ms);
  if (status >= 500 || status === 408) return new ErroProvedor('indisponivel', undefined, ms);
  return new ErroProvedor('pedido', detalhe);
}

/** fetch com JSON e os erros traduzidos. O endereço é sempre fixo no adaptador: nunca vem da tela nem do modelo. */
export async function pedirJson<T>(url: string, o: { metodo?: 'GET' | 'POST'; cabecalhos: Record<string, string>; corpo?: unknown; sinal: AbortSignal }): Promise<T> {
  let r: Response;
  let texto: string;
  try {
    r = await fetch(url, {
      method: o.metodo ?? 'POST', signal: o.sinal, redirect: 'error',
      headers: { 'content-type': 'application/json', ...o.cabecalhos }, body: o.corpo === undefined ? undefined : JSON.stringify(o.corpo),
    });
    texto = await r.text();
  } catch (e) {
    throw erroDeRede(e, o.sinal);
  }
  let j: unknown = null;
  try {
    j = JSON.parse(texto);
  } catch {
    if (r.ok) throw new ErroProvedor('indisponivel', 'resposta ilegível');
  }
  if (!r.ok) throw erroHttp(r.status, String((j as { error?: { message?: string } } | null)?.error?.message ?? ''), r.headers.get('retry-after'));
  return j as T;
}

export function erroDeRede(e: unknown, sinal: AbortSignal): ErroProvedor {
  if (e instanceof ErroProvedor) return e;
  if (sinal.aborted) return new ErroProvedor((sinal.reason as Error)?.name === 'TimeoutError' ? 'tempo' : 'cancelada');
  return new ErroProvedor('indisponivel');
}

/** Resposta original só volta para o mesmo provedor e modelo; em troca de provedor, segue o texto normalizado. */
export const originalDe = (m: Extract<Mensagem, { papel: 'modelo' }>, provedor: IdProvedor, modelo: string): unknown | null =>
  m.original && m.original.provedor === provedor && m.original.modelo === modelo ? m.original.conteudo : null;
