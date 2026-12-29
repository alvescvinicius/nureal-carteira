/** Gemini API (generateContent). https://aistudio.google.com/docs/function-calling?generate-content=true */
import { randomUUID } from 'node:crypto';
import { Chamada, ErroProvedor, originalDe, pedirJson, Provedor } from './contrato';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface Parte { text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { id?: string; name: string; args?: unknown }; functionResponse?: unknown }
interface Conteudo { role: 'user' | 'model'; parts: Parte[] }
interface Resposta {
  candidates?: { content?: Conteudo; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; cachedContentTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; toolUsePromptTokenCount?: number };
}

const RECUSAS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);
/** Ids criados aqui quando o modelo não manda um: não podem voltar para a API. */
const PROPRIO = 'local-';

export const gemini: Provedor = {
  id: 'gemini',
  nome: 'Gemini',
  ondeCriar: 'https://aistudio.google.com/apikey',

  async responder(chave, p, sinal) {
    const contents: Conteudo[] = p.mensagens.map((m): Conteudo => {
      if (m.papel === 'pessoa') return { role: 'user', parts: [{ text: m.texto }] };
      if (m.papel === 'ferramentas') {
        return {
          role: 'user',
          parts: m.resultados.map((r) => ({ functionResponse: { ...(r.id.startsWith(PROPRIO) ? {} : { id: r.id }), name: r.nome, response: r.erro ? { error: r.conteudo } : { result: r.conteudo } } })),
        };
      }
      const original = originalDe(m, 'gemini', p.modelo) as Conteudo | null;
      if (original) return original;
      // Sem a assinatura do modelo não dá para repetir a chamada como chamada: vai descrita em texto
      const chamadas = m.chamadas.map((c) => `[ferramenta usada: ${c.nome} ${JSON.stringify(c.argumentos)}]`).join('\n');
      return { role: 'model', parts: [{ text: [m.texto, chamadas].filter(Boolean).join('\n') || '…' }] };
    });
    // Resultado de chamada que virou texto também vai em texto
    contents.forEach((c, i) => {
      const anterior = contents[i - 1];
      if (c.parts.some((x) => x.functionResponse) && !anterior?.parts.some((x) => x.functionCall)) {
        const m = p.mensagens[i];
        if (m.papel === 'ferramentas') c.parts = m.resultados.map((r) => ({ text: `[resultado de ${r.nome}] ${r.conteudo}` }));
      }
    });
    const j = await pedirJson<Resposta>(`${BASE}/models/${encodeURIComponent(p.modelo)}:generateContent`, {
      cabecalhos: { 'x-goog-api-key': chave }, sinal,
      corpo: {
        systemInstruction: { parts: [{ text: p.sistema }] }, contents,
        ...(p.ferramentas.length ? { tools: [{ functionDeclarations: p.ferramentas.map((f) => ({ name: f.nome, description: f.descricao, parametersJsonSchema: f.esquema })) }] } : {}),
        generationConfig: { maxOutputTokens: p.maximoTokens },
      },
    });
    const c = j.candidates?.[0];
    const u = j.usageMetadata ?? {};
    const cache = u.cachedContentTokenCount ?? 0;
    const uso = { entrada: Math.max(0, (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0) - cache), cache, gravadosCache: 0, saida: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
    const partes = c?.content?.parts ?? [];
    const texto = partes.filter((x) => x.text && !x.thought).map((x) => x.text).join('').trim();
    const recusada = !!j.promptFeedback?.blockReason || RECUSAS.has(c?.finishReason ?? '');
    const cortada = c?.finishReason === 'MAX_TOKENS';
    if (!recusada && !cortada && !partes.length) throw new ErroProvedor('indisponivel', `resposta vazia${c?.finishReason ? `: ${c.finishReason}` : ''}`);
    const chamadas: Chamada[] = partes.flatMap((x) => (x.functionCall ? [{ id: x.functionCall.id ?? `${PROPRIO}${randomUUID()}`, nome: x.functionCall.name, argumentos: x.functionCall.args ?? {} }] : []));
    return { texto, chamadas: recusada || cortada ? [] : chamadas, fim: recusada ? 'RECUSADA' : cortada ? 'CORTADA' : chamadas.length ? 'FERRAMENTAS' : 'PRONTA', uso, original: c?.content ?? null };
  },

  async listarModelos(chave, sinal) {
    const j = await pedirJson<{ models?: { name: string; supportedGenerationMethods?: string[] }[] }>(`${BASE}/models?pageSize=1000`, { metodo: 'GET', cabecalhos: { 'x-goog-api-key': chave }, sinal });
    return (j.models ?? []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m) => m.name.replace(/^models\//, ''))
      .filter((m) => m.startsWith('gemini') && !/image|tts|audio|live|embedding|robotics|computer/.test(m));
  },
};
