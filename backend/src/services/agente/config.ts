/** Configuração do agente por pessoa: provedor, modelo, chave, limites e o que ele pode ler. */
import type { RowDataPacket } from 'mysql2/promise';
import { env } from '../../config/env';
import { pool } from '../../db/pool';
import { FAIXAS_LIMITES, IdProvedor, Limites, LIMITES, LIMITES_PADRAO, MODELO_PADRAO, precoDoModelo, PRECOS } from '../../domain/agente/politicas';
import { chamarModelo, Conexao, consumoDoMes, registrarEvento } from './consumo';
import { provedor, provedores } from './provedores/registro';
import { cifrar, decifrar } from './segredos';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
export const lerJson = <T>(v: unknown): T | null => (v === null || v === undefined ? null : typeof v === 'string' ? JSON.parse(v) : (v as T));

export interface Capacidades { ferramentas: boolean; modelo: string; modelos: string[] }
interface Config { ativo: boolean; provedor: IdProvedor; modelos: Partial<Record<IdProvedor, string>>; limites: Limites; lerCarteira: boolean }

async function lerConfig(usuarioId: number): Promise<Config> {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_config WHERE usuario_id = ?', [usuarioId]);
  if (!r) return { ativo: false, provedor: 'gemini', modelos: {}, limites: LIMITES_PADRAO, lerCarteira: true };
  return {
    ativo: !!r.ativo, provedor: r.provedor, modelos: lerJson(r.modelos) ?? {}, lerCarteira: !!r.ler_carteira,
    limites: LIMITES.catch(LIMITES_PADRAO).parse({ ...LIMITES_PADRAO, ...lerJson<Limites>(r.limites) }),
  };
}

const modeloDe = (c: Config, p: IdProvedor) => c.modelos[p] || MODELO_PADRAO[p];
const dono = (usuarioId: number, p: IdProvedor) => `${usuarioId}:${p}`;

/** O que a tela mostra. A chave nunca sai: só os 4 últimos caracteres. */
export async function configDaTela(usuarioId: number) {
  const c = await lerConfig(usuarioId);
  const [creds] = await pool.query<RowDataPacket[]>('SELECT provedor, final, capacidades, testado_em FROM agente_credenciais WHERE usuario_id = ?', [usuarioId]);
  return {
    disponivel: env.agente.habilitado, ativo: c.ativo, provedor: c.provedor, lerCarteira: c.lerCarteira, limites: c.limites, faixas: FAIXAS_LIMITES,
    consumoMes: await consumoDoMes(usuarioId),
    provedores: provedores().map((p) => {
      const k = creds.find((x) => x.provedor === p.id);
      const modelo = modeloDe(c, p.id);
      const cap = lerJson<Capacidades>(k?.capacidades);
      return {
        id: p.id, nome: p.nome, ondeCriar: p.ondeCriar, modelo, chaveFinal: k ? String(k.final) : null,
        modelos: [...new Set([modelo, ...Object.keys(PRECOS[p.id]), ...(cap?.modelos ?? [])])],
        precoConhecido: precoDoModelo(p.id, modelo).conhecido, preco: { entrada: precoDoModelo(p.id, modelo).preco.entrada, saida: precoDoModelo(p.id, modelo).preco.saida },
        testadoEm: k?.testado_em ? String(k.testado_em) : null, conectado: !!cap && cap.modelo === modelo, ferramentas: cap && cap.modelo === modelo ? cap.ferramentas : null,
      };
    }),
  };
}

export interface MudancaConfig { ativo?: boolean; provedor?: IdProvedor; modelo?: string; limites?: Limites; lerCarteira?: boolean }

export async function salvarConfig(usuarioId: number, d: MudancaConfig) {
  const c = await lerConfig(usuarioId);
  const novo: Config = {
    ativo: d.ativo ?? c.ativo, provedor: d.provedor ?? c.provedor, limites: d.limites ?? c.limites, lerCarteira: d.lerCarteira ?? c.lerCarteira, modelos: { ...c.modelos },
  };
  provedor(novo.provedor);
  if (d.modelo) novo.modelos[novo.provedor] = d.modelo;
  if (d.ativo) await conexaoDe(usuarioId, novo); // só liga com a chave no lugar
  await pool.query(
    `INSERT INTO agente_config (usuario_id, ativo, provedor, modelos, limites, ler_carteira) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE ativo = VALUES(ativo), provedor = VALUES(provedor), modelos = VALUES(modelos), limites = VALUES(limites), ler_carteira = VALUES(ler_carteira)`,
    [usuarioId, novo.ativo ? 1 : 0, novo.provedor, JSON.stringify(novo.modelos), JSON.stringify(novo.limites), novo.lerCarteira ? 1 : 0],
  );
  if (d.ativo !== undefined && d.ativo !== c.ativo) await registrarEvento({ usuarioId, tipo: 'DECISAO', nome: d.ativo ? 'agente ligado' : 'agente desligado' });
  return configDaTela(usuarioId);
}

export async function salvarChave(usuarioId: number, p: IdProvedor, chave: string) {
  provedor(p);
  await pool.query(
    `INSERT INTO agente_credenciais (usuario_id, provedor, segredo_cifrado, final) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE segredo_cifrado = VALUES(segredo_cifrado), final = VALUES(final), capacidades = NULL, testado_em = NULL`,
    [usuarioId, p, cifrar(chave, dono(usuarioId, p)), chave.slice(-4)],
  );
  await registrarEvento({ usuarioId, tipo: 'DECISAO', nome: 'chave informada', provedor: p });
  return configDaTela(usuarioId);
}

export async function removerChave(usuarioId: number, p: IdProvedor) {
  await pool.query('DELETE FROM agente_credenciais WHERE usuario_id = ? AND provedor = ?', [usuarioId, p]);
  await pool.query('UPDATE agente_config SET ativo = 0 WHERE usuario_id = ? AND provedor = ?', [usuarioId, p]);
  await registrarEvento({ usuarioId, tipo: 'DECISAO', nome: 'chave removida', provedor: p });
  return configDaTela(usuarioId);
}

async function conexaoDe(usuarioId: number, c: Config): Promise<Conexao> {
  const p = provedor(c.provedor);
  const [[k]] = await pool.query<RowDataPacket[]>('SELECT segredo_cifrado FROM agente_credenciais WHERE usuario_id = ? AND provedor = ?', [usuarioId, c.provedor]);
  if (!k) throw erro(409, `Informe a chave de API do ${p.nome} em Ajustes.`);
  return { usuarioId, provedor: c.provedor, modelo: modeloDe(c, c.provedor), chave: decifrar(k.segredo_cifrado as Buffer, dono(usuarioId, c.provedor)), limiteMensalUsd: c.limites.custoMensalUsd };
}

/** Conexão pronta para uso. Falha se o agente estiver desligado para a pessoa. */
export async function exigirAgente(usuarioId: number): Promise<{ conexao: Conexao; limites: Limites; lerCarteira: boolean }> {
  const c = await lerConfig(usuarioId);
  if (!env.agente.habilitado || !c.ativo) throw erro(409, 'O agente está desligado. Ligue em Ajustes → Agente de pesquisa.');
  return { conexao: await conexaoDe(usuarioId, c), limites: c.limites, lerCarteira: c.lerCarteira };
}

export const permissoes = async (usuarioId: number) => {
  const c = await lerConfig(usuarioId);
  return { limites: c.limites, lerCarteira: c.lerCarteira };
};

const TESTE = { nome: 'confirmar_conexao', descricao: 'Confirma que as ferramentas funcionam.', esquema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } };

/** Lista os modelos da chave e faz uma chamada pequena para ver se o modelo usa ferramentas. */
export async function testarConexao(usuarioId: number) {
  const c = await lerConfig(usuarioId);
  const conexao = await conexaoDe(usuarioId, c);
  const sinal = AbortSignal.timeout(60_000);
  const modelos = await provedor(c.provedor).listarModelos(conexao.chave, sinal).catch((e) => {
    throw erro(400, (e as Error).message);
  });
  const { resposta } = await chamarModelo(conexao, {
    sistema: 'Teste de conexão. Chame a ferramenta confirmar_conexao com ok = true e não escreva mais nada.',
    mensagens: [{ papel: 'pessoa', texto: 'Confirme a conexão.' }], ferramentas: [TESTE],
  }, { sinal }).catch((e) => {
    throw erro(400, (e as Error).message);
  });
  const cap: Capacidades = { ferramentas: resposta.chamadas.some((x) => x.nome === TESTE.nome), modelo: conexao.modelo, modelos: modelos.slice(0, 200) };
  await pool.query('UPDATE agente_credenciais SET capacidades = ?, testado_em = NOW() WHERE usuario_id = ? AND provedor = ?', [JSON.stringify(cap), usuarioId, c.provedor]);
  return configDaTela(usuarioId);
}
