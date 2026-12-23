-- Com as tabelas vazias, o PostgreSQL guarda planos que leem a tabela inteira
-- e só os refaz após o ANALYZE automático. Isso derruba o RPS no início da rodada.
ALTER FUNCTION rinha.processar_evento(text, text, text, text)
    SET enable_seqscan = off SET enable_hashjoin = off SET enable_mergejoin = off;
ALTER FUNCTION rinha.processar_mensagens_lote(text[], text[], text[])
    SET enable_seqscan = off SET enable_hashjoin = off SET enable_mergejoin = off;
