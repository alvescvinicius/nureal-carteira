export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Arredonda quantidades para evitar resíduos de ponto flutuante (ex.: 0.30000000000000004). */
export const roundQ = (n: number) => Math.round(n * 1e8) / 1e8;

export const mesDe = (data: string) => data.slice(0, 7);

export function normalizar(s: string): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function hojeISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Lista de meses YYYY-MM entre a e b (inclusive). */
export function mesesEntre(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  while (y < yb || (y === yb && m <= mb)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}
