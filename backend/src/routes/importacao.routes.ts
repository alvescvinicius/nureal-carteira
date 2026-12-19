import { Router } from 'express';
import multer from 'multer';
import { registrarSnapshotHoje } from '../services/carteira.service';
import { importarArquivo } from '../services/importacao.service';
import { importarCotahist } from '../services/cotahist.service';
import { sincronizarB3, statusB3 } from '../services/b3Automatico.service';
import * as repo from '../services/repositorio';
import { acompanharTodosClonesDaReal } from '../services/laboratorio.service';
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
  if (relatorio.status === 'IMPORTADO') {
    await registrarSnapshotHoje().catch(() => undefined);
    // cenários copiados da carteira real recebem as movimentações novas (em segundo plano)
    void acompanharTodosClonesDaReal().catch((e) => console.error('Cenários que acompanham a carteira real:', e));
  }
  res.status(relatorio.status === 'IMPORTADO' ? 201 : 200).json(relatorio);
});

const uploadB3 = multer({ storage: multer.memoryStorage(), limits: { fileSize: 150 * 1024 * 1024, files: 1 } });

/** POST /api/importacoes/b3-historico (multipart, campo "arquivo": COTAHIST .zip ou .txt da B3): completa o histórico local. */
importacaoRoutes.post('/b3-historico', uploadB3.single('arquivo'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Envie o arquivo no campo "arquivo" (multipart/form-data).');
  const nome = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  if (!/\.(zip|txt)$/i.test(nome)) throw new HttpError(400, 'Use o arquivo COTAHIST da B3 (.zip ou .txt).');
  try {
    res.json(await importarCotahist(req.file.buffer, nome));
  } catch (e) {
    const msg = (e as Error).message;
    if ((e as { code?: string }).code || /ECONNREFUSED|ER_/.test(msg)) throw e;
    throw new HttpError(400, msg);
  }
});

/** GET /api/importacoes/b3-automatico: situação do download automático do histórico da B3. */
importacaoRoutes.get('/b3-automatico', async (_req, res) => {
  res.json(await statusB3());
});

/** POST /api/importacoes/b3-automatico: busca agora o que falta (espera até 50 s; o resto continua em segundo plano). */
importacaoRoutes.post('/b3-automatico', async (_req, res) => {
  const p = sincronizarB3({ forcar: true });
  p.catch((e) => console.error('Histórico da B3:', (e as Error).message));
  await Promise.race([p.catch(() => undefined), new Promise((ok) => setTimeout(ok, 50_000))]);
  res.json(await statusB3());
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
  void acompanharTodosClonesDaReal().catch((e) => console.error('Cenários que acompanham a carteira real:', e));
  res.status(204).end();
});
