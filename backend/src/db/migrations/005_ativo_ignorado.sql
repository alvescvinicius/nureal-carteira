-- Ativo removido da carteira pelo usuário: as movimentações continuam gravadas (e a importação segue idempotente),
-- mas o ativo não entra em posições, IR, metas nem simulações. Reversível.
ALTER TABLE ativos
  ADD COLUMN ignorado TINYINT(1) NOT NULL DEFAULT 0;
