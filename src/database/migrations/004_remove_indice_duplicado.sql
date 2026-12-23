-- eventos_processados já impede trace_id repetido antes de a mensagem ser gravada.
-- Para desfazer: ALTER TABLE rinha.mensagens ADD CONSTRAINT mensagens_trace_id_key UNIQUE (trace_id);
SET LOCAL lock_timeout = '10s';
ALTER TABLE rinha.mensagens DROP CONSTRAINT mensagens_trace_id_key;
