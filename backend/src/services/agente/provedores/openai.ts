/** OpenAI Responses API, sem guardar nada no provedor (`store: false`). https://developers.openai.com/api/docs/guides/function-calling */
import { Chamada, ErroProvedor, originalDe, pedirJson, Provedor } from './contrato';

const BASE = 'https://api.openai.com/v1';

interface Item { type: string; id?: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string; refusal?: string }[] }
interface Resposta {
  status?: string;
  error?: { message?: string } | null;
  incomplete_details?: { reason?: string } | null;
  output?: Item[];
  usage?: { input_tokens?: number; input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }; output_tokens?: number };
}

const lerArgumentos = (s: string | undefined): unknown => {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return s; // a validação da ferramenta recusa e o modelo recebe o erro
  }
};

export const openai: Provedor = {
  id: 'openai',
  nome: 'OpenAI (GPT)',
  ondeCriar: 'https://platform.openai.com/api-keys',

  async responder(chave, p, sinal) {
    const input = p.mensagens.flatMap((m): unknown[] => {
      if (m.papel === 'pessoa') return [{ role: 'user', content: m.texto }];
      if (m.papel === 'ferramentas') return m.resultados.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.erro ? JSON.stringify({ erro: r.conteudo }) : r.conteudo }));
      const original = originalDe(m, 'openai', p.modelo) as Item[] | null;
      if (original) return original;
      return [
        ...(m.texto ? [{ role: 'assistant', content: m.texto }] : []),
        ...m.chamadas.map((c) => ({ type: 'function_call', call_id: c.id, name: c.nome, arguments: JSON.stringify(c.argumentos) })),
      ];
    });
    const j = await pedirJson<Resposta>(`${BASE}/responses`, {
      cabecalhos: { authorization: `Bearer ${chave}` }, sinal,
      corpo: {
        model: p.modelo, instructions: p.sistema, input, store: false, max_output_tokens: p.maximoTokens,
        ...(/^(gpt-[5-9]|o\d)/.test(p.modelo) ? { reasoning: { effort: 'medium' } } : {}),
        ...(p.ferramentas.length ? { tools: p.ferramentas.map((f) => ({ type: 'function', name: f.nome, description: f.descricao, parameters: f.esquema, strict: false })) } : {}),
      },
    });
    if (j.status === 'failed') throw new ErroProvedor('indisponivel', j.error?.message);
    const itens = j.output ?? [];
    const conteudos = itens.filter((i) => i.type === 'message').flatMap((i) => i.content ?? []);
    const texto = conteudos.filter((x) => x.type === 'output_text').map((x) => x.text ?? '').join('').trim();
    const recusada = conteudos.some((x) => x.type === 'refusal') || j.incomplete_details?.reason === 'content_filter';
    const cortada = j.status === 'incomplete' && !recusada;
    const chamadas: Chamada[] = recusada || cortada ? [] : itens.filter((i) => i.type === 'function_call').map((i) => ({ id: i.call_id!, nome: i.name!, argumentos: lerArgumentos(i.arguments) }));
    const cache = j.usage?.input_tokens_details?.cached_tokens ?? 0;
    const gravados = j.usage?.input_tokens_details?.cache_write_tokens ?? 0;
    return {
      texto, chamadas, fim: recusada ? 'RECUSADA' : cortada ? 'CORTADA' : chamadas.length ? 'FERRAMENTAS' : 'PRONTA', original: itens,
      uso: { entrada: Math.max(0, (j.usage?.input_tokens ?? 0) - cache - gravados), cache, gravadosCache: gravados, saida: j.usage?.output_tokens ?? 0 },
    };
  },

  async listarModelos(chave, sinal) {
    const j = await pedirJson<{ data?: { id: string }[] }>(`${BASE}/models`, { metodo: 'GET', cabecalhos: { authorization: `Bearer ${chave}` }, sinal });
    return (j.data ?? []).map((m) => m.id).filter((m) => /^(gpt-[5-9]|o\d)/.test(m) && !/image|audio|realtime|transcribe|tts|search|codex|chat/.test(m));
  },
};
