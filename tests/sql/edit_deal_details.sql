-- Em base de teste após as migrações.
BEGIN;
DO $$
DECLARE
    actor uuid := gen_random_uuid();
    customer uuid;
    sale uuid;
    stamp timestamptz;
    yesterday date := (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (actor, actor || '@example.org');
    INSERT INTO public.customers (user_id, name) VALUES (actor, 'Cliente teste') RETURNING id INTO customer;
    INSERT INTO public.deals (user_id, customer_id, deal_type, total_value, updated_at)
        VALUES (actor, customer, 'venda', 110, now() - interval '1 hour') RETURNING id, updated_at INTO sale, stamp;
    INSERT INTO public.receivables (user_id, deal_id, customer_id, total_amount, balance)
        VALUES (actor, sale, customer, 110, 110);

    ASSERT NOT has_function_privilege('anon', 'public.edit_deal_details(uuid,timestamptz,date,text)', 'execute');
    PERFORM set_config('request.jwt.claim.sub', actor::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM public.edit_deal_details(sale, stamp, yesterday, 'Bloqueado');
        RAISE EXCEPTION 'Usuário inativo conseguiu alterar venda';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    UPDATE public.profiles SET is_active = true WHERE id = actor;
    SET LOCAL ROLE authenticated;
    PERFORM public.edit_deal_details(sale, stamp, yesterday, '  Conferido  ');
    ASSERT EXISTS (SELECT FROM public.deals WHERE id = sale AND notes = 'Conferido' AND deal_date = yesterday
        AND total_value = 110 AND customer_id = customer);
    ASSERT EXISTS (SELECT FROM public.receivables WHERE deal_id = sale AND balance = 110);
    ASSERT (SELECT count(*) FROM public.audit_log WHERE entity_id = sale AND action_type = 'EDIT_DEAL_DETAILS') = 1;
    BEGIN
        PERFORM public.edit_deal_details(sale, stamp, yesterday, 'Edição antiga');
        RAISE EXCEPTION 'Aceitou alteração com versão desatualizada' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'Registro alterado ou excluído.';
    END;
    SELECT updated_at INTO stamp FROM public.deals WHERE id = sale;
    BEGIN
        PERFORM public.edit_deal_details(sale, stamp, yesterday + 2, 'Data futura');
        RAISE EXCEPTION 'Aceitou data futura' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'Data futura.';
    END;
END;
$$;
ROLLBACK;
