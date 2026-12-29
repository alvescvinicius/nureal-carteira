/** Chaves de API cifradas (AES-256-GCM). A chave da cifra sai do SESSAO_SEGREDO e nunca vai para o banco. */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../../config/env';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });

function chave(): Buffer {
  if (env.auth.segredo.length < 32) throw erro(409, 'Configure SESSAO_SEGREDO (32+ caracteres) no servidor para guardar a chave da IA.');
  return Buffer.from(hkdfSync('sha256', env.auth.segredo, '', 'agente-credenciais', 32));
}

/** `dono` amarra o texto cifrado à linha dele: copiado para outra pessoa ou provedor, não abre. */
export function cifrar(texto: string, dono: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave(), iv).setAAD(Buffer.from(dono));
  const corpo = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), corpo]);
}

export function decifrar(dado: Buffer, dono: string): string {
  try {
    const d = createDecipheriv('aes-256-gcm', chave(), dado.subarray(0, 12)).setAAD(Buffer.from(dono));
    d.setAuthTag(dado.subarray(12, 28));
    return Buffer.concat([d.update(dado.subarray(28)), d.final()]).toString('utf8');
  } catch (e) {
    if ((e as { status?: number }).status) throw e;
    throw erro(409, 'Não foi possível abrir a chave guardada (o segredo do servidor mudou). Informe a chave de novo em Ajustes.');
  }
}
