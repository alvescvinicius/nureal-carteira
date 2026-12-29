/** Provedores disponíveis. Para incluir outro, escreva o adaptador do `contrato.ts` e acrescente aqui e em `politicas.ts`. */
import { env } from '../../../config/env';
import { IdProvedor } from '../../../domain/agente/politicas';
import { claude } from './claude';
import type { Provedor } from './contrato';
import { gemini } from './gemini';
import { openai } from './openai';
import { simulado } from './simulado';

/** A ordem é a da tela. */
export const provedores = (): Provedor[] => [gemini, openai, claude, ...(env.agente.simulado ? [simulado] : [])];

export function provedor(id: IdProvedor): Provedor {
  const p = provedores().find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('Provedor de IA não disponível.'), { status: 400 });
  return p;
}
