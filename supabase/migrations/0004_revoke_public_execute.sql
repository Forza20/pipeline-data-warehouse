-- Security: no EXECUTE for PUBLIC on the pipeline's functions.
-- Functions in the pipeline schemas (mp_<domain>_s<seed>_bronze/silver/gold) could be
-- run by PUBLIC, anon and authenticated. They were out of reach, because those roles
-- have no USAGE on the schemas, but one change under "Exposed schemas" would have
-- opened them. Only postgres (the owner) runs them: pipeline_loader only loads
-- raw_lines, and powerbi_reader only reads gold tables.
--
-- 1. Take EXECUTE away in the schemas that exist now.
-- 2. Default privilege: new functions created by postgres no longer get EXECUTE for
--    PUBLIC. Supabase's own defaults for the public schema are unchanged.

do $$
declare
    s text;
begin
    for s in
        select nspname from pg_namespace
        where nspname like 'mp\_%'
    loop
        execute format('revoke execute on all functions in schema %I from public, anon, authenticated', s);
        execute format('revoke execute on all procedures in schema %I from public, anon, authenticated', s);
    end loop;
end
$$;

alter default privileges for role postgres revoke execute on functions from public;
