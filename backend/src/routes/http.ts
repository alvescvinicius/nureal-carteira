import { NextFunction, Request, Response } from 'express';
import { z, ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function validar<T extends z.ZodType>(schema: T, dados: unknown): z.infer<T> {
  return schema.parse(dados);
}

export function tratarErros(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ erro: 'Dados inválidos', detalhes: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  }
  const status = (err as { status?: number }).status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ erro: (err as Error).message ?? 'Erro interno' });
}

export const anoQuery = z.coerce.number().int().min(2000).max(2100).optional();
