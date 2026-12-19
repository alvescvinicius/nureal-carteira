-- Valor mínimo (R$) de cada compra ou venda das estratégias: ordens menores são descartadas (evita ruído). 0 = sem mínimo.
ALTER TABLE carteiras_virtuais ADD COLUMN valor_minimo_operacao DECIMAL(14,2) NOT NULL DEFAULT 0;
