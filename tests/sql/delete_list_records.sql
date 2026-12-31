-- Rodar depois das migrações em uma base de testes vazia. Não deixa dados.
BEGIN;
DO $$
DECLARE
    actor uuid := gen_random_uuid();
    other_user uuid := gen_random_uuid();
    buyer uuid;
    item uuid;
    purchase uuid;
    line uuid;
    supplier uuid;
    deal uuid;
    loan uuid;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (actor, actor || '@example.org'), (other_user, other_user || '@example.org');
    UPDATE public.profiles SET is_active = true WHERE id = actor;
    INSERT INTO public.customers (user_id, name) VALUES (actor, 'Cliente teste') RETURNING id INTO buyer;
    INSERT INTO public.suppliers (title) VALUES ('Fornecedor teste') RETURNING id INTO supplier;
    INSERT INTO public.purchases (user_id, number, status, ordered_on, exchange_rate, origin_country, currency, supplier_id)
        VALUES (actor, 10001, 'pedido', current_date, 1, 'Brasil', 'BRL', supplier) RETURNING id INTO purchase;
    INSERT INTO public.purchase_items (purchase_id, position, model, unit_value)
        VALUES (purchase, 1, 'Teste', 10) RETURNING id INTO line;
    INSERT INTO public.items (user_id, name, category, purchase_item_id)
        VALUES (actor, 'Peça', 'relogio', line) RETURNING id INTO item;
    INSERT INTO public.deals (user_id, customer_id, deal_type, total_value)
        VALUES (actor, buyer, 'venda', 50) RETURNING id INTO deal;
    INSERT INTO public.loan_contracts (user_id, customer_id, principal_amount, interest_type, total_amount, installments_count, first_due_date)
        VALUES (actor, buyer, 50, 'fixed_amount', 50, 1, current_date) RETURNING id INTO loan;
    INSERT INTO public.receivables (user_id, deal_id, loan_contract_id, customer_id, total_amount, balance)
        VALUES (actor, deal, NULL, buyer, 50, 50), (actor, NULL, loan, buyer, 50, 50);

    ASSERT NOT has_function_privilege('anon', 'public.delete_list_record(text,text)', 'execute');
    PERFORM set_config('request.jwt.claim.sub', other_user::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM public.delete_list_record('purchases', purchase::text);
        RAISE EXCEPTION 'Aceitou usuário inativo';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claim.sub', actor::text, true);
    BEGIN
        PERFORM public.delete_list_record('profiles', actor::text);
        RAISE EXCEPTION 'Aceitou excluir o próprio acesso' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE '%seu acesso%';
    END;
    BEGIN
        PERFORM public.delete_list_record('customers', buyer::text);
        RAISE EXCEPTION 'Excluiu cliente com histórico';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        PERFORM public.delete_list_record('suppliers', supplier::text);
        RAISE EXCEPTION 'Excluiu fornecedor em uso';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        PERFORM public.delete_list_record('item_types', 'relogio');
        RAISE EXCEPTION 'Excluiu tipo em uso';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        PERFORM public.delete_list_record('items', item::text);
        RAISE EXCEPTION 'Excluiu mercadoria vinculada';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        PERFORM public.delete_list_record('purchase_statuses', 'cancelada');
        RAISE EXCEPTION 'Excluiu último status' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Último status%';
    END;
    BEGIN
        PERFORM public.delete_list_record('deals', deal::text);
        RAISE EXCEPTION 'Ocultou saldo em aberto' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'Saldo em aberto.';
    END;
    BEGIN
        PERFORM public.delete_list_record('loan_contracts', loan::text);
        RAISE EXCEPTION 'Ocultou empréstimo em aberto' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'Saldo em aberto.';
    END;
    RESET ROLE;
    UPDATE public.purchases SET stocked_at = now() WHERE id = purchase;
    BEGIN
        PERFORM public.delete_list_record('purchases', purchase::text);
        RAISE EXCEPTION 'Excluiu pedido no estoque' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Pedido já%';
    END;
    UPDATE public.purchases SET stocked_at = NULL WHERE id = purchase;
    UPDATE public.receivables SET balance = 0, paid_amount = 50, status = 'paid' WHERE customer_id = buyer;
    UPDATE public.profiles SET is_active = true WHERE id = other_user;
    SET LOCAL ROLE authenticated;
    PERFORM public.delete_list_record('purchases', purchase::text);
    ASSERT NOT EXISTS (SELECT FROM public.purchase_items WHERE id = line);
    ASSERT EXISTS (SELECT FROM public.items WHERE id = item AND purchase_item_id IS NULL);
    PERFORM public.delete_list_record('items', item::text);
    PERFORM public.delete_list_record('suppliers', supplier::text);
    PERFORM public.delete_list_record('item_types', 'relogio');
    PERFORM public.delete_list_record('purchase_statuses', 'pedido');
    PERFORM public.delete_list_record('deals', deal::text);
    PERFORM public.delete_list_record('loan_contracts', loan::text);
    PERFORM public.delete_list_record('profiles', other_user::text);
    ASSERT EXISTS (SELECT FROM public.profiles WHERE id = other_user AND NOT is_active AND removed_at IS NOT NULL);
    ASSERT EXISTS (SELECT FROM public.deals WHERE id = deal AND removed_at IS NOT NULL);
    ASSERT EXISTS (SELECT FROM public.loan_contracts WHERE id = loan AND removed_at IS NOT NULL);
    INSERT INTO public.customers (user_id, name) VALUES (actor, 'Sem vínculos') RETURNING id INTO buyer;
    PERFORM public.delete_list_record('customers', buyer::text);
    ASSERT NOT EXISTS (SELECT FROM public.customers WHERE id = buyer);
    ASSERT (SELECT count(*) FROM public.audit_log WHERE user_id = actor AND action_type IN ('DELETE_RECORD','REMOVE_MEMBER','REMOVE_FROM_LIST')) = 9;
    RESET ROLE;
    UPDATE public.receivables SET balance = 50, paid_amount = 0, status = 'pending' WHERE deal_id = deal OR loan_contract_id = loan;
    ASSERT EXISTS (SELECT FROM public.deals WHERE id = deal AND removed_at IS NULL);
    ASSERT EXISTS (SELECT FROM public.loan_contracts WHERE id = loan AND removed_at IS NULL);
END;
$$;
ROLLBACK;
