/**
 * Celular: as tabelas viram cartões (CSS em styles.scss, "table.empilhada").
 * Aqui cada célula ganha o rótulo da coluna (data-label) a partir do cabeçalho, para todas as
 * tabelas do app, inclusive as que aparecem depois (MutationObserver).
 * Tabelas de grade (matriz de meses/períodos) usam class="tabela-grade" e ficam de fora.
 */
export function rotularTabelas(raiz: Document = document): void {
  let agendado = false;
  const rotular = () => {
    agendado = false;
    raiz.querySelectorAll<HTMLTableElement>('table:not(.tabela-grade)').forEach((t) => {
      const ths = Array.from(t.tHead?.rows[0]?.cells ?? []);
      if (!ths.length) return;
      const rotulos = ths.map((th) => (th.textContent ?? '').replace(/[▲▼]/g, '').trim());
      t.classList.add('empilhada');
      const linhas = [...Array.from(t.tBodies).flatMap((b) => Array.from(b.rows)), ...Array.from(t.tFoot?.rows ?? [])];
      for (const tr of linhas) {
        let col = 0;
        for (const td of Array.from(tr.cells)) {
          const r = td.colSpan > 1 ? '' : (rotulos[col] ?? '');
          if (td.getAttribute('data-label') !== r) td.setAttribute('data-label', r);
          col += td.colSpan || 1;
        }
      }
    });
  };
  const agendar = () => {
    if (agendado) return;
    agendado = true;
    requestAnimationFrame(rotular);
  };
  new MutationObserver(agendar).observe(raiz.body, { childList: true, subtree: true, characterData: true });
  agendar();
}
