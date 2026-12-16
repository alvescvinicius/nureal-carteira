-- A Movimentação agrega as negociações do dia em uma linha de liquidação. Quando a Negociação cobre a mesma
-- operação, a linha da Movimentação fica "inativa" (guardada para idempotência, ignorada nos cálculos).
ALTER TABLE movimentacoes
  ADD COLUMN ativa TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN supersedida_por INT NULL COMMENT 'importacao (Negociação) que passou a cobrir esta linha',
  ADD KEY ix_mov_ativa (ativa),
  ADD KEY ix_mov_supersedida (supersedida_por);
