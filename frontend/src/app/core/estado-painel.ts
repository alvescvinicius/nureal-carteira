export type EstadoPainel = 'aberto' | 'recolhido' | 'oculto';

export function lerEstadoPainel(valor: string | null, padrao: EstadoPainel): EstadoPainel {
  return valor === 'aberto' || valor === 'recolhido' || valor === 'oculto' ? valor : padrao;
}

export function chavePainel(usuario: string | null | undefined, id: string) {
  return 'nureal-paineis-v1:' + (usuario ?? 'local') + ':' + id;
}
