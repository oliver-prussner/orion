-- Row count of every table in the public schema, one "table,count" line each.
-- Used to check that a restored backup holds exactly what was exported.
SELECT table_name || ',' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
