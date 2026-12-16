-- Suporte completo ao extrato de Negociação da B3 e à idempotência de importação.

ALTER TABLE importacoes
  ADD COLUMN arquivo_hash CHAR(64) NULL AFTER arquivo,
  ADD COLUMN periodo_inicio DATE NULL,
  ADD COLUMN periodo_fim DATE NULL,
  ADD COLUMN linhas_outro_formato INT NOT NULL DEFAULT 0,
  ADD UNIQUE KEY uk_importacao_arquivo_hash (arquivo_hash);

ALTER TABLE movimentacoes
  ADD COLUMN origem ENUM('movimentacao','negociacao','manual') NOT NULL DEFAULT 'movimentacao' AFTER hash,
  ADD COLUMN mercado VARCHAR(60) NULL AFTER instituicao,
  ADD COLUMN prazo VARCHAR(30) NULL AFTER mercado,
  ADD COLUMN codigo_original VARCHAR(30) NULL AFTER ticker,
  ADD COLUMN linha_arquivo INT NULL,
  ADD KEY ix_mov_origem_data (origem, data);

UPDATE movimentacoes SET origem = 'manual' WHERE manual = 1;
