-- Permite ao usuário da aplicação criar/usar também o banco de testes (carteira_teste)
GRANT ALL PRIVILEGES ON `carteira%`.* TO 'carteira'@'%';
FLUSH PRIVILEGES;
