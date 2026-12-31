-- Exclusão por linha. Os lançamentos financeiros e a autoria ficam no histórico.
ALTER TABLE public.deals ADD COLUMN removed_at timestamptz;
ALTER TABLE public.loan_contracts ADD COLUMN removed_at timestamptz;
ALTER TABLE public.profiles ADD COLUMN removed_at timestamptz,
    ADD CONSTRAINT removed_member_inactive CHECK (removed_at IS NULL OR NOT is_active);

CREATE SCHEMA IF NOT EXISTS private;

-- Um estorno que reabre saldo também devolve o registro à lista.
CREATE FUNCTION private.restore_open_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.deal_id IS NOT NULL THEN
        UPDATE public.deals SET removed_at = NULL WHERE id = NEW.deal_id AND removed_at IS NOT NULL;
    ELSIF TG_TABLE_NAME = 'receivables' THEN
        UPDATE public.loan_contracts SET removed_at = NULL WHERE id = NEW.loan_contract_id AND removed_at IS NOT NULL;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.restore_open_record() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER restore_open_record AFTER INSERT OR UPDATE ON public.receivables
    FOR EACH ROW WHEN (NEW.balance > 0) EXECUTE FUNCTION private.restore_open_record();
CREATE TRIGGER restore_open_record AFTER INSERT OR UPDATE ON public.payables
    FOR EACH ROW WHEN (NEW.balance > 0) EXECUTE FUNCTION private.restore_open_record();

-- A função privilegiada só aceita os módulos enumerados. Nenhuma permissão de
-- DELETE adicional nas tabelas. Vínculos protegidos por FK abortam a transação.
CREATE FUNCTION private.delete_list_record(p_kind text, p_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := auth.uid();
    target uuid;
    current_status public.purchase_statuses;
    audit_action text := 'DELETE_RECORD';
BEGIN
    IF p_kind = 'profiles' THEN
        PERFORM pg_advisory_xact_lock(hashtext('profiles.remove'));
    END IF;
    IF actor IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
    END IF;
    IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 80 THEN
        RAISE EXCEPTION 'Registro inválido.' USING ERRCODE = '22023';
    END IF;
    -- Os códigos iniciais de tipos e status são nomes, mas audit_log exige UUID.
    IF p_kind NOT IN ('item_types', 'purchase_statuses') THEN
        target := p_key::uuid;
    END IF;

    CASE p_kind
    WHEN 'customers' THEN
        DELETE FROM public.customers WHERE id = target;
    WHEN 'items' THEN
        PERFORM 1 FROM public.items WHERE id = target FOR UPDATE;
        IF EXISTS (SELECT FROM public.items WHERE id = target AND (purchase_item_id IS NOT NULL OR status = 'vendido'))
           OR EXISTS (SELECT FROM public.adjustments WHERE counter_item_id = target) THEN
            RAISE EXCEPTION 'Mercadoria vinculada.' USING ERRCODE = '23503';
        END IF;
        DELETE FROM public.items WHERE id = target;
    WHEN 'purchases' THEN
        PERFORM 1 FROM public.purchases WHERE id = target AND stocked_at IS NULL FOR UPDATE;
        IF NOT FOUND AND EXISTS (SELECT FROM public.purchases WHERE id = target) THEN
            RAISE EXCEPTION 'Pedido já no estoque.' USING HINT = 'STOCKED';
        END IF;
        -- Assim como na edição do pedido, solta produtos pré-cadastrados sem apagá-los.
        UPDATE public.items SET purchase_item_id = NULL
        WHERE purchase_item_id IN (SELECT id FROM public.purchase_items WHERE purchase_id = target);
        DELETE FROM public.purchases WHERE id = target AND stocked_at IS NULL;
    WHEN 'suppliers' THEN
        DELETE FROM public.suppliers WHERE id = target;
    WHEN 'item_types' THEN
        IF EXISTS (SELECT FROM public.items WHERE category = p_key) THEN
            RAISE EXCEPTION 'Tipo em uso.' USING ERRCODE = '23503';
        END IF;
        DELETE FROM public.item_types WHERE code = p_key;
    WHEN 'purchase_statuses' THEN
        PERFORM pg_advisory_xact_lock(hashtext('purchase_statuses'));
        SELECT * INTO current_status FROM public.purchase_statuses WHERE code = p_key FOR UPDATE;
        IF current_status.is_active AND NOT EXISTS (
            SELECT FROM public.purchase_statuses WHERE stage = current_status.stage AND is_active AND code <> p_key
        ) THEN
            RAISE EXCEPTION 'Último status ativo deste efeito.' USING HINT = 'STATUS_LAST';
        END IF;
        DELETE FROM public.purchase_statuses WHERE code = p_key;
    WHEN 'deals', 'loan_contracts' THEN
        audit_action := 'REMOVE_FROM_LIST';
        IF p_kind = 'deals' THEN
            PERFORM 1 FROM public.receivables WHERE deal_id = target FOR UPDATE;
            PERFORM 1 FROM public.payables WHERE deal_id = target FOR UPDATE;
            IF EXISTS (SELECT FROM public.receivables WHERE deal_id = target AND balance > 0)
               OR EXISTS (SELECT FROM public.payables WHERE deal_id = target AND balance > 0) THEN
                RAISE EXCEPTION 'Saldo em aberto.' USING HINT = 'OPEN_BALANCE';
            END IF;
            UPDATE public.deals SET removed_at = now() WHERE id = target AND removed_at IS NULL;
        ELSE
            PERFORM 1 FROM public.receivables WHERE loan_contract_id = target FOR UPDATE;
            IF EXISTS (SELECT FROM public.receivables WHERE loan_contract_id = target AND balance > 0) THEN
                RAISE EXCEPTION 'Saldo em aberto.' USING HINT = 'OPEN_BALANCE';
            END IF;
            UPDATE public.loan_contracts SET removed_at = now() WHERE id = target AND removed_at IS NULL;
        END IF;
    WHEN 'profiles' THEN
        IF target = actor THEN
            RAISE EXCEPTION 'Não é possível excluir seu acesso.' USING HINT = 'SELF';
        END IF;
        audit_action := 'REMOVE_MEMBER';
        UPDATE public.profiles SET is_active = false, removed_at = now() WHERE id = target AND removed_at IS NULL;
    ELSE
        RAISE EXCEPTION 'Módulo inválido.' USING ERRCODE = '22023';
    END CASE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Registro não encontrado.' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before)
    VALUES (actor, p_kind, coalesce(target, gen_random_uuid()), audit_action, 'MANUAL_WEB', jsonb_build_object('key', p_key));
END;
$$;

REVOKE ALL ON FUNCTION private.delete_list_record(text, text) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.delete_list_record(text, text) TO authenticated;

CREATE FUNCTION public.delete_list_record(p_kind text, p_key text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
    SELECT private.delete_list_record(p_kind, p_key);
$$;
REVOKE ALL ON FUNCTION public.delete_list_record(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_list_record(text, text) TO authenticated;
