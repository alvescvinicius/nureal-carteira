-- Última configuração do backtest de cada cenário (período, partida, estratégias, ajustes, ativos para comprar).
-- O "Backtest" do cartão do cenário usa a mesma configuração da tela, para os dois números serem iguais.
ALTER TABLE carteiras_virtuais ADD COLUMN config_backtest JSON NULL;
