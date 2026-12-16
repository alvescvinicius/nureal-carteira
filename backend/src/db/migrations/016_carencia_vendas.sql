-- Carência do dinheiro das vendas: só volta a comprar depois de liquidar (D+2) e ficar N dias corridos no caixa (RDB, IOF).
ALTER TABLE carteiras_virtuais ADD COLUMN carencia_venda_dias INT NOT NULL DEFAULT 0;
