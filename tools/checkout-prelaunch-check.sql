-- WOLF Store checkout safety regression — run before enabling live sales.
-- Read-only; does not create accounts, orders, offers, or payments.
-- All 12 checks should pass in the current closed-checkout state.
-- A passing result is NOT proof of payment-provider integration or launch readiness.
-- Run again after any permission or checkout changes; assess intended live rollout separately.
select check_name, passed from (values
('no_live_offers',not exists(select 1 from wolf_private.offers where enabled)),
('no_sales',not exists(select 1 from public.wolf_sales)),
('no_legacy_orders',not exists(select 1 from public.orders)),
('anon_private_schema_blocked',not has_schema_privilege('anon','wolf_private','USAGE')),
('authenticated_private_schema_blocked',not has_schema_privilege('authenticated','wolf_private','USAGE')),
('anon_no_direct_sales_write',not has_table_privilege('anon','public.wolf_sales','INSERT,UPDATE,DELETE')),
('authenticated_no_direct_sales_write',not has_table_privilege('authenticated','public.wolf_sales','INSERT,UPDATE,DELETE')),
('anon_no_buy_rpc',not has_function_privilege('anon','public.ws_buy(uuid,bigint,text,text,uuid)','EXECUTE')),
('legacy_checkout_disabled',not has_function_privilege('authenticated','public.wolf_create_order(bigint,text,text,uuid)','EXECUTE') and not has_function_privilege('anon','public.wolf_create_order(bigint,text,text,uuid)','EXECUTE')),
('anon_no_private_table_access',not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='wolf_private' and c.relkind in ('r','p') and has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE'))),
('authenticated_no_private_table_access',not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='wolf_private' and c.relkind in ('r','p') and has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'))),
('sales_row_security',exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='wolf_sales' and c.relrowsecurity))
) checks(check_name,passed);
