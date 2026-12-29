/** Claude, pelo SDK oficial da Anthropic. */
import Anthropic from '@anthropic-ai/sdk';
import { Chamada, erroDeRede, erroHttp, ErroProvedor, originalDe, Provedor } from './contrato';

type Beta = Anthropic.Beta.Messages.BetaMessageParam;

const cliente = (chave: string) => new Anthropic({ apiKey: chave, baseURL: 'https://api.anthropic.com', maxRetries: 0 });
/** Modelos que aceitam o nível de esforço e, em caso de recusa, a troca de modelo feita pelo próprio servidor. */
const COM_ESFORCO = /^claude-(opus|sonnet|fable|haiku)-5/;
const COM_SUBSTITUTO = /^claude-(opus-5|sonnet-5-5|fable-5)/;

function traduzir(e: unknown, sinal: AbortSignal): ErroProvedor {
  if (sinal.aborted) return erroDeRede(e, sinal);
  if (e instanceof Anthropic.APIError && e.status) return erroHttp(e.status, e.message, e.headers?.get('retry-after'));
  return erroDeRede(e, sinal);
}

export const claude: Provedor = {
  id: 'claude',
  nome: 'Claude',
  ondeCriar: 'https://platform.claude.com/settings/keys',

  async responder(chave, p, sinal) {
    const messages = p.mensagens.map((m): Beta => {
      if (m.papel === 'pessoa') return { role: 'user', content: m.texto };
      if (m.papel === 'ferramentas') return { role: 'user', content: m.resultados.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.conteudo, is_error: r.erro })) };
      const original = originalDe(m, 'claude', p.modelo) as Beta['content'] | null;
      if (original) return { role: 'assistant', content: original };
      return {
        role: 'assistant',
        content: [
          ...(m.texto || !m.chamadas.length ? [{ type: 'text' as const, text: m.texto || '…' }] : []),
          ...m.chamadas.map((c) => ({ type: 'tool_use' as const, id: c.id.replace(/[^\w-]/g, '_'), name: c.nome, input: (c.argumentos ?? {}) as Record<string, unknown> })),
        ],
      };
    });
    // Ids vindos de outro provedor podem ter caracteres que a API recusa
    for (const m of messages) if (m.role === 'user' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_result') b.tool_use_id = b.tool_use_id.replace(/[^\w-]/g, '_');
    let r: Anthropic.Beta.Messages.BetaMessage;
    try {
      r = await cliente(chave).beta.messages.create({
        model: p.modelo, max_tokens: p.maximoTokens, system: p.sistema, messages, cache_control: { type: 'ephemeral' },
        ...(p.ferramentas.length ? { tools: p.ferramentas.map((f) => ({ name: f.nome, description: f.descricao, input_schema: f.esquema as Anthropic.Beta.Messages.BetaTool['input_schema'] })) } : {}),
        ...(COM_ESFORCO.test(p.modelo) ? { output_config: { effort: 'medium' as const } } : {}),
        ...(COM_SUBSTITUTO.test(p.modelo) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      }, { signal: sinal });
    } catch (e) {
      throw traduzir(e, sinal);
    }
    const texto = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
    const recusada = r.stop_reason === 'refusal';
    const cortada = r.stop_reason === 'max_tokens' || r.stop_reason === 'model_context_window_exceeded';
    const chamadas: Chamada[] = recusada || cortada ? [] : r.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, nome: b.name, argumentos: b.input }] : []));
    return {
      texto, chamadas, fim: recusada ? 'RECUSADA' : cortada ? 'CORTADA' : chamadas.length ? 'FERRAMENTAS' : 'PRONTA', original: r.content,
      uso: { entrada: r.usage.input_tokens, cache: r.usage.cache_read_input_tokens ?? 0, gravadosCache: r.usage.cache_creation_input_tokens ?? 0, saida: r.usage.output_tokens },
    };
  },

  async listarModelos(chave, sinal) {
    try {
      const out: string[] = [];
      for await (const m of cliente(chave).models.list({ limit: 100 }, { signal: sinal })) out.push(m.id);
      return out;
    } catch (e) {
      throw traduzir(e, sinal);
    }
  },
};
