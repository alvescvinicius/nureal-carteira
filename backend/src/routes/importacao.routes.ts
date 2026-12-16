import { Router } from 'express';
import multer from 'multer';
import { registrarSnapshotHoje } from '../services/carteira.service';
import { importarArquivo } from '../services/importacao.service';
import * as repo from '../services/repositorio';
import { HttpError } from './http';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
export const importacaoRoutes = Router();

const flag = (v: unknown) => ['1', 'true', 'sim'].includes(String(v ?? '').toLowerCase());

/**
 * POST /api/importacoes            (multipart, campo "arquivo": .xlsx ou .csv da B3)
 *   ?previa=true                   analisa sem gravar
 *   ?incluirOutroFormato=true      grava inclusive operações que parecem já ter vindo do outro extrato
 * Respostas: 201 IMPORTADO | 200 PREVIA, SEM_NOVIDADES, ARQUIVO_JA_IMPORTADO | 400 arquivo inválido
 */
importacaoRoutes.post('/', upload.single('arquivo'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Envie o arquivo no campo "arquivo" (multipart/form-data).');
  const nome = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  if (!/\.(xlsx|csv)$/i.test(nome)) throw new HttpError(400, 'Formato não suportado. Use o .xlsx (ou .csv) exportado da Área do Investidor da B3.');

  let relatorio;
  try {
    relatorio = await importarArquivo(req.file.buffer, nome, {
      gravar: !flag(req.query.previa),
      incluirOutroFormato: flag(req.query.incluirOutroFormato),
    });
  } catch (e) {
    const msg = (e as Error).message;
    if ((e as { code?: string }).code || /ECONNREFUSED|ER_/.test(msg)) throw e; // erro de banco → 500
    throw new HttpError(400, msg); // erro de leitura/formato do arquivo
  }
  if (relatorio.status === 'IMPORTADO') await registrarSnapshotHoje().catch(() => undefined);
  res.status(relatorio.status === 'IMPORTADO' ? 201 : 200).json(relatorio);
});

importacaoRoutes.get('/', async (_req, res) => {
  res.json(await repo.listarImportacoes());
});

importacaoRoutes.get('/:id', async (req, res) => {
  const imp = await repo.buscarImportacao(Number(req.params.id));
  if (!imp) throw new HttpError(404, 'Importação não encontrada.');
  res.json(imp);
});

importacaoRoutes.delete('/:id', async (req, res) => {
  if (!(await repo.excluirImportacao(Number(req.params.id)))) throw new HttpError(404, 'Importação não encontrada.');
  res.status(204).end();
});
