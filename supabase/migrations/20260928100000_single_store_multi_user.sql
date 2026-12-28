-- JL Watches: sistema de UMA loja com vários usuários (fim do multi-tenant e dos planos/assinaturas).
--   * user_id nas tabelas de negócio passa a ser o AUTOR do registro, não mais o dono;
--   * todo usuário ATIVO vê e movimenta os dados da loja inteira;
--   * conta nova nasce INATIVA: só a tela Usuários (service_role) ativa. Um cadastro feito direto na
--     API pública do Supabase Auth não enxerga nada.
-- Bancos com mais de um dono de dados não podem receber esta migration (juntaria os dados deles).

DO $$
BEGIN
    IF (SELECT count(DISTINCT user_id) FROM public.customers) > 1
       OR (SELECT count(DISTINCT user_id) FROM public.deals) > 1
       OR (SELECT count(DISTINCT user_id) FROM public.items) > 1 THEN
        RAISE EXCEPTION 'Este banco tem dados de mais de um usuário; a unificação exige revisão manual.';
    END IF;
END $$;

-- ------------------------------------------------------------------ usuários
ALTER TABLE public.profiles ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT false;
-- Quem já tinha dados antes da mudança continua com acesso
UPDATE public.profiles p SET is_active = true
WHERE EXISTS (SELECT 1 FROM public.customers c WHERE c.user_id = p.id)
   OR EXISTS (SELECT 1 FROM public.deals d WHERE d.user_id = p.id)
   OR EXISTS (SELECT 1 FROM public.items i WHERE i.user_id = p.id);

CREATE FUNCTION public.is_active_member() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_active);
$$;
REVOKE ALL ON FUNCTION public.is_active_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_member() TO authenticated, service_role;

-- ------------------------------------------------------------------ dados da loja (credor dos contratos)
CREATE TABLE public.store_settings (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    name TEXT NOT NULL DEFAULT 'JL Watches' CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    document TEXT CHECK (char_length(document) <= 20),
    address TEXT CHECK (char_length(address) <= 300),
    phone TEXT CHECK (char_length(phone) <= 30),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.store_settings (id) VALUES (true);
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.store_settings TO authenticated;
GRANT UPDATE (name, document, address, phone) ON public.store_settings TO authenticated;
CREATE POLICY store_settings_select ON public.store_settings FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE POLICY store_settings_update ON public.store_settings FOR UPDATE TO authenticated
    USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()));
CREATE TRIGGER set_store_settings_updated_at BEFORE UPDATE ON public.store_settings
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------------ fim de planos, assinaturas e isolamento por dono
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
             WHERE NOT tgisinternal AND p.pronamespace = 'public'::regnamespace
               AND p.proname IN ('enforce_write_access', 'enforce_customer_plan_limit', 'check_deal_item_owner', 'check_item_cost_owner')
    LOOP
        EXECUTE format('DROP TRIGGER %I ON %s', r.tgname, r.tbl);
    END LOOP;
END $$;
DROP FUNCTION public.enforce_write_access();
DROP FUNCTION public.enforce_customer_plan_limit();
DROP FUNCTION public.check_deal_item_owner();
DROP FUNCTION public.check_item_cost_owner();
DROP FUNCTION public.account_entitlements();
DROP FUNCTION public.subscription_access();
DROP TABLE public.billing_checkout_sessions, public.billing_events, public.subscriptions,
           public.plan_entitlements, public.account_closure_requests;

-- Cadastro: só o perfil, sempre inativo (metadados enviados pelo cliente não ativam ninguém)
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, phone)
    VALUES (NEW.id, NEW.email,
        LEFT(COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), 'Usuário'), 120),
        LEFT(NULLIF(trim(NEW.raw_user_meta_data->>'phone'), ''), 30))
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;
ALTER TABLE public.profiles
    DROP COLUMN subscription_status, DROP COLUMN trial_started_at, DROP COLUMN trial_ends_at,
    DROP COLUMN business_name, DROP COLUMN business_segment, DROP COLUMN document, DROP COLUMN address;

-- ------------------------------------------------------------------ regras de acesso (RLS)
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT schemaname, tablename, policyname FROM pg_policies
             WHERE (schemaname = 'public' AND tablename = ANY (ARRAY['profiles','deal_items','ai_interactions','conversation_context',
                        'voice_rate_limits','feedback_reports','customers','items','item_costs','deals','cash_movements','receivables','payables','payments','installments','adjustments','audit_log','renegotiations','settlements','loan_contracts','loan_contract_documents']))
                OR (schemaname = 'storage' AND tablename = 'objects'
                    AND COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%item-photos%')
    LOOP
        EXECUTE format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
    END LOOP;
END $$;

-- Perfis: todos os ativos se veem; cada um edita só o próprio nome e telefone
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, phone) ON public.profiles TO authenticated;
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated
    USING (id = (SELECT auth.uid()) OR (SELECT public.is_active_member()));
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
    USING (id = (SELECT auth.uid()) AND (SELECT public.is_active_member()))
    WITH CHECK (id = (SELECT auth.uid()));

-- Dados da loja: leitura e movimentação por qualquer usuário ativo; quem insere assina como autor.
-- Os GRANTs por tabela não mudam: histórico financeiro continua sem UPDATE/DELETE para o app.
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['customers','items','item_costs','deals','cash_movements','receivables','payables','payments','installments','adjustments','audit_log','renegotiations','settlements','loan_contracts','loan_contract_documents'] LOOP
        EXECUTE format('CREATE POLICY store_select ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_active_member()))', t);
        IF t <> 'loan_contract_documents' THEN
            EXECUTE format('CREATE POLICY store_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_active_member()))', t);
        END IF;
    END LOOP;
    FOREACH t IN ARRAY ARRAY['customers','items','item_costs','deals','receivables','payables','installments','renegotiations'] LOOP
        EXECUTE format('CREATE POLICY store_update ON public.%I FOR UPDATE TO authenticated USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()))', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['customers','items','item_costs','deals','receivables','payables','installments'] LOOP
        EXECUTE format('CREATE POLICY store_delete ON public.%I FOR DELETE TO authenticated USING ((SELECT public.is_active_member()))', t);
    END LOOP;
    -- Continuam pessoais: conversa de voz em andamento, histórico de IA e limite de uso
    FOREACH t IN ARRAY ARRAY['ai_interactions','conversation_context'] LOOP
        EXECUTE format('CREATE POLICY own_all ON public.%I FOR ALL TO authenticated USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_active_member())) WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_active_member()))', t);
    END LOOP;
END $$;
CREATE POLICY own_select ON public.voice_rate_limits FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY own_insert ON public.feedback_reports FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_active_member()));
CREATE POLICY store_all ON public.deal_items FOR ALL TO authenticated
    USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()));

CREATE POLICY item_photos_select ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'item-photos' AND (SELECT public.is_active_member()));
CREATE POLICY item_photos_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'item-photos' AND (SELECT public.is_active_member()));
CREATE POLICY item_photos_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'item-photos' AND (SELECT public.is_active_member()));

-- O autor do registro nunca muda, mesmo quando outro usuário edita
CREATE FUNCTION public.keep_record_author() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW.user_id := OLD.user_id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_record_author() FROM PUBLIC, anon, authenticated;
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['customers','items','item_costs','deals','receivables','payables','installments','renegotiations','loan_contracts'] LOOP
        EXECUTE format('CREATE TRIGGER keep_record_author BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.keep_record_author()', t);
    END LOOP;
END $$;

-- Apagar um usuário não pode apagar as vendas que ele registrou (antes: ON DELETE CASCADE)
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
             WHERE contype = 'f' AND confrelid = 'public.profiles'::regclass
               AND conrelid::regclass::text = ANY (ARRAY['customers','items','item_costs','deals','cash_movements','receivables','payables','payments','installments','adjustments','audit_log','renegotiations','settlements','loan_contracts','loan_contract_documents'])
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT', r.tbl, r.conname);
    END LOOP;
END $$;

-- ------------------------------------------------------------------ indicadores da loja inteira
DROP FUNCTION public.get_dashboard_indicators(UUID);
CREATE FUNCTION public.get_dashboard_indicators()
RETURNS TABLE(na_rua NUMERIC, atrasado NUMERIC, em_mercadoria NUMERIC, quanto_ganhou_mes NUMERIC)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
    IF NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY SELECT
        (SELECT COALESCE(SUM(i.balance), 0.00) FROM public.installments i
         WHERE i.receivable_id IS NOT NULL AND i.status IN ('pending', 'partially_paid', 'overdue')),
        (SELECT COALESCE(SUM(i.balance), 0.00) FROM public.installments i
         WHERE i.receivable_id IS NOT NULL AND i.due_date < CURRENT_DATE AND i.status IN ('pending', 'partially_paid', 'overdue')),
        (SELECT COALESCE(SUM(it.acquisition_cost + COALESCE((SELECT SUM(ic.amount) FROM public.item_costs ic WHERE ic.item_id = it.id), 0.00)), 0.00)
         FROM public.items it WHERE it.status IN ('disponivel', 'em_preparacao', 'reservado')),
        (SELECT COALESCE(SUM(d.recognized_profit), 0.00) FROM public.deals d
         WHERE d.status = 'concluida' AND d.deal_date >= DATE_TRUNC('month', CURRENT_DATE)::DATE);
END;
$$;
REVOKE ALL ON FUNCTION public.get_dashboard_indicators() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_indicators() TO authenticated, service_role;

-- ------------------------------------------------------------------ voz: sem cota mensal; só proteção por minuto/hora
CREATE OR REPLACE FUNCTION public.consume_voice_rate_limit(p_bucket TEXT, p_limit_per_minute INTEGER, p_limit_per_hour INTEGER)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_minute TIMESTAMPTZ := date_trunc('minute', now());
    v_hour TIMESTAMPTZ := date_trunc('hour', now());
    v_minute_hits INT;
    v_hour_hits INT;
    v_allowed BOOLEAN;
    v_retry INT := 0;
BEGIN
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Autenticação necessária.' USING ERRCODE = '42501';
    END IF;
    IF p_bucket IS NULL OR p_bucket !~ '^[a-z0-9_:-]{1,40}$'
       OR p_limit_per_minute IS NULL OR p_limit_per_hour IS NULL
       OR p_limit_per_minute < 1 OR p_limit_per_hour < 1 THEN
        RAISE EXCEPTION 'Limites de voz inválidos.';
    END IF;

    INSERT INTO public.voice_rate_limits (user_id, bucket, window_kind, window_start, hits)
    VALUES (v_user_id, p_bucket, 'minute', v_minute, 1)
    ON CONFLICT (user_id, bucket, window_kind, window_start)
    DO UPDATE SET hits = public.voice_rate_limits.hits + 1 RETURNING hits INTO v_minute_hits;
    INSERT INTO public.voice_rate_limits (user_id, bucket, window_kind, window_start, hits)
    VALUES (v_user_id, p_bucket, 'hour', v_hour, 1)
    ON CONFLICT (user_id, bucket, window_kind, window_start)
    DO UPDATE SET hits = public.voice_rate_limits.hits + 1 RETURNING hits INTO v_hour_hits;

    v_allowed := v_minute_hits <= p_limit_per_minute AND v_hour_hits <= p_limit_per_hour;
    IF NOT v_allowed THEN
        v_retry := CEIL(EXTRACT(EPOCH FROM (CASE WHEN v_hour_hits > p_limit_per_hour
            THEN v_hour + INTERVAL '1 hour' ELSE v_minute + INTERVAL '1 minute' END) - now()))::INT;
    END IF;
    DELETE FROM public.voice_rate_limits WHERE user_id = v_user_id AND window_start < now() - INTERVAL '2 hours';

    RETURN jsonb_build_object('allowed', v_allowed, 'reason', CASE WHEN v_allowed THEN 'ok' ELSE 'rate_limited' END,
        'minute_hits', v_minute_hits, 'hour_hits', v_hour_hits,
        'limit_per_minute', p_limit_per_minute, 'limit_per_hour', p_limit_per_hour, 'retry_after_seconds', GREATEST(v_retry, 0));
END;
$$;

-- ------------------------------------------------------------------ operações financeiras: mesma lógica, sem filtro por dono
CREATE OR REPLACE FUNCTION public.apply_obligation_settlement(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_kind TEXT;
    v_receivable_id UUID;
    v_payable_id UUID;
    v_installment_id UUID;
    v_settle_full BOOLEAN;
    v_amount NUMERIC(12, 2);
    v_remaining NUMERIC(12, 2);
    v_open_total NUMERIC(12, 2);
    v_alloc NUMERIC(12, 2);
    v_deal_id UUID;
    v_customer_id UUID;
    v_balance_before NUMERIC(12, 2);
    v_method TEXT;
    v_adj_type TEXT;
    v_reason TEXT;
    v_source TEXT;
    v_audit_source TEXT;
    v_settlement_id UUID;
    v_inst RECORD;
    v_allocations JSONB := '[]'::jsonb;
    v_final RECORD;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    v_kind := p_payload->>'kind';
    IF v_kind NOT IN ('payment', 'adjustment') THEN
        RAISE EXCEPTION 'Tipo de liquidação inválido: %', v_kind;
    END IF;

    v_receivable_id := NULLIF(p_payload->>'receivable_id', '')::UUID;
    v_payable_id := NULLIF(p_payload->>'payable_id', '')::UUID;
    IF (v_receivable_id IS NULL) = (v_payable_id IS NULL) THEN
        RAISE EXCEPTION 'Informe exatamente uma dívida (receivable_id ou payable_id).';
    END IF;

    v_installment_id := NULLIF(p_payload->>'installment_id', '')::UUID;
    v_settle_full := COALESCE((p_payload->>'settle_full')::BOOLEAN, false);
    v_amount := NULLIF(p_payload->>'amount', '')::NUMERIC;
    v_reason := p_payload->>'reason';
    v_source := CASE WHEN lower(COALESCE(p_payload->>'source', 'voice')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'voice' ELSE 'manual' END;
    v_audit_source := CASE WHEN v_source = 'voice' THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END;

    IF NOT v_settle_full AND (v_amount IS NULL OR v_amount <= 0) THEN
        RAISE EXCEPTION 'Valor da liquidação deve ser maior que zero.';
    END IF;

    IF v_receivable_id IS NOT NULL THEN
        SELECT deal_id, customer_id, balance INTO v_deal_id, v_customer_id, v_balance_before
        FROM public.receivables
        WHERE id = v_receivable_id AND status IN ('pending', 'partially_paid')
        FOR UPDATE;
    ELSE
        SELECT deal_id, customer_id, balance INTO v_deal_id, v_customer_id, v_balance_before
        FROM public.payables
        WHERE id = v_payable_id AND status IN ('pending', 'partially_paid')
        FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Dívida não encontrada ou já encerrada para este usuário.' USING ERRCODE = '42501';
    END IF;

    IF v_kind = 'payment' THEN
        v_method := CASE COALESCE(p_payload->>'payment_method', 'pix') WHEN 'card' THEN 'credit_card' ELSE COALESCE(p_payload->>'payment_method', 'pix') END;
        IF v_method NOT IN ('pix', 'cash', 'debit_card', 'credit_card', 'bank_transfer', 'other') THEN
            RAISE EXCEPTION 'Forma de pagamento inválida: %', v_method;
        END IF;
    ELSE
        v_adj_type := CASE COALESCE(p_payload->>'adjustment_type', 'discount')
            WHEN 'item_offset' THEN 'item_trade_in'
            WHEN 'service_offset' THEN 'service_labor'
            WHEN 'debt_offset' THEN 'write_off'
            WHEN 'manual_adjustment' THEN 'write_off'
            ELSE COALESCE(p_payload->>'adjustment_type', 'discount')
        END;
        IF v_adj_type NOT IN ('item_trade_in', 'service_labor', 'discount', 'write_off') THEN
            RAISE EXCEPTION 'Tipo de abatimento inválido: %', p_payload->>'adjustment_type';
        END IF;
    END IF;

    SELECT COALESCE(SUM(balance), 0) INTO v_open_total
    FROM public.installments
    WHERE true
      AND (receivable_id = v_receivable_id OR payable_id = v_payable_id)
      AND (v_installment_id IS NULL OR id = v_installment_id)
      AND status NOT IN ('paid', 'canceled', 'renegotiated')
      AND balance > 0;

    IF v_installment_id IS NOT NULL AND v_open_total = 0 THEN
        RAISE EXCEPTION 'Parcela % não pertence a esta dívida ou já está quitada.', v_installment_id USING ERRCODE = '42501';
    END IF;

    IF v_settle_full THEN
        v_amount := v_open_total;
    END IF;

    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'Não há saldo em aberto nesta dívida.';
    END IF;

    IF v_amount > v_open_total THEN
        RAISE EXCEPTION 'Valor de % excede o saldo em aberto de %.', v_amount, v_open_total USING HINT = 'EXCEEDS_BALANCE';
    END IF;

    INSERT INTO public.settlements (user_id, kind, receivable_id, payable_id, deal_id, customer_id, amount, payment_method, adjustment_type, reason, source)
    VALUES (v_user_id, v_kind, v_receivable_id, v_payable_id, v_deal_id, v_customer_id, v_amount, v_method, v_adj_type, v_reason, v_source)
    RETURNING id INTO v_settlement_id;

    v_remaining := v_amount;
    FOR v_inst IN
        SELECT id, installment_number, balance
        FROM public.installments
        WHERE true
          AND (receivable_id = v_receivable_id OR payable_id = v_payable_id)
          AND (v_installment_id IS NULL OR id = v_installment_id)
          AND status NOT IN ('paid', 'canceled', 'renegotiated')
          AND balance > 0
        ORDER BY due_date ASC, installment_number ASC
        FOR UPDATE
    LOOP
        EXIT WHEN v_remaining <= 0;
        v_alloc := LEAST(v_remaining, v_inst.balance);

        IF v_kind = 'payment' THEN
            INSERT INTO public.payments (user_id, installment_id, amount, payment_method, notes, payment_date, settlement_id)
            VALUES (v_user_id, v_inst.id, v_alloc, v_method, v_reason, CURRENT_DATE, v_settlement_id);
        ELSE
            INSERT INTO public.adjustments (user_id, deal_id, installment_id, adjustment_type, amount, reason, settlement_id)
            VALUES (v_user_id, v_deal_id, v_inst.id, v_adj_type, v_alloc, COALESCE(v_reason, 'Abatimento'), v_settlement_id);
        END IF;

        v_allocations := v_allocations || jsonb_build_object(
            'installment_id', v_inst.id,
            'installment_number', v_inst.installment_number,
            'amount', v_alloc,
            'balance_before', v_inst.balance,
            'balance_after', v_inst.balance - v_alloc
        );
        v_remaining := v_remaining - v_alloc;
    END LOOP;

    IF v_kind = 'payment' THEN
        INSERT INTO public.cash_movements (user_id, deal_id, direction, amount, payment_method, description, settlement_id)
        VALUES (
            v_user_id, v_deal_id,
            CASE WHEN v_receivable_id IS NOT NULL THEN 'IN' ELSE 'OUT' END,
            v_amount, v_method,
            COALESCE(v_reason, CASE WHEN v_receivable_id IS NOT NULL THEN 'Recebimento de parcela' ELSE 'Pagamento de parcela' END),
            v_settlement_id
        );
    END IF;

    IF v_receivable_id IS NOT NULL THEN
        SELECT balance, status INTO v_final FROM public.receivables WHERE id = v_receivable_id;
    ELSE
        SELECT balance, status INTO v_final FROM public.payables WHERE id = v_payable_id;
    END IF;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (
        v_user_id, 'settlements', v_settlement_id,
        CASE WHEN v_kind = 'payment' THEN 'REGISTER_PAYMENT' ELSE 'REGISTER_ADJUSTMENT' END,
        v_audit_source,
        jsonb_build_object('balance', v_balance_before),
        jsonb_build_object(
            'settlement_id', v_settlement_id, 'kind', v_kind, 'amount', v_amount, 'settle_full', v_settle_full,
            'receivable_id', v_receivable_id, 'payable_id', v_payable_id,
            'payment_method', v_method, 'adjustment_type', v_adj_type, 'reason', v_reason,
            'allocations', v_allocations, 'balance', v_final.balance, 'status', v_final.status
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'settlement_id', v_settlement_id,
        'kind', v_kind,
        'amount', v_amount,
        'deal_id', v_deal_id,
        'customer_id', v_customer_id,
        'receivable_id', v_receivable_id,
        'payable_id', v_payable_id,
        'allocations', v_allocations,
        'obligation_balance', v_final.balance,
        'obligation_status', v_final.status
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_loan_contract(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_customer_id UUID;
    v_idempotency_key TEXT;
    v_existing UUID;
    v_principal NUMERIC(12, 2);
    v_interest_type TEXT;
    v_rate NUMERIC(9, 4);
    v_interest NUMERIC(12, 2);
    v_total NUMERIC(12, 2);
    v_expected_interest NUMERIC(14, 4);
    v_count INT;
    v_start DATE;
    v_first_due DATE;
    v_source TEXT;
    v_method TEXT;
    v_inst_sum NUMERIC(14, 2);
    v_inst_count INT;
    v_bad INT;
    v_loan_id UUID;
    v_receivable_id UUID;
    v_inst RECORD;
    v_inst_id UUID;
    v_inst_ids UUID[] := ARRAY[]::UUID[];
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    v_idempotency_key := NULLIF(p_payload->>'idempotency_key', '');
    IF v_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existing FROM public.loan_contracts WHERE user_id = v_user_id AND idempotency_key = v_idempotency_key;
        IF v_existing IS NOT NULL THEN
            RETURN jsonb_build_object('success', true, 'loan_contract_id', v_existing, 'already_executed', true,
                'receivable_id', (SELECT id FROM public.receivables WHERE loan_contract_id = v_existing));
        END IF;
    END IF;

    v_customer_id := NULLIF(p_payload->>'customer_id', '')::UUID;
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Cliente obrigatório para registrar o empréstimo.';
    END IF;
    PERFORM 1 FROM public.customers WHERE id = v_customer_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cliente % não encontrado para este usuário.', v_customer_id USING ERRCODE = '42501';
    END IF;

    v_principal := NULLIF(p_payload->>'principal_amount', '')::NUMERIC;
    v_interest_type := p_payload->>'interest_type';
    v_rate := NULLIF(p_payload->>'interest_rate', '')::NUMERIC;
    v_interest := COALESCE(NULLIF(p_payload->>'interest_amount', '')::NUMERIC, 0);
    v_total := NULLIF(p_payload->>'total_amount', '')::NUMERIC;
    v_count := NULLIF(p_payload->>'installments_count', '')::INT;
    v_start := COALESCE(NULLIF(p_payload->>'start_date', '')::DATE, CURRENT_DATE);
    v_source := CASE WHEN lower(COALESCE(p_payload->>'source', 'manual')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'voice' ELSE 'manual' END;

    IF v_principal IS NULL OR v_principal <= 0 THEN
        RAISE EXCEPTION 'Valor emprestado deve ser maior que zero.';
    END IF;
    IF v_interest_type NOT IN ('percent_total', 'percent_monthly', 'fixed_amount') THEN
        RAISE EXCEPTION 'Tipo de juros inválido: %', v_interest_type;
    END IF;
    IF v_count IS NULL OR v_count < 1 OR v_count > 120 THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida.';
    END IF;
    IF v_interest < 0 THEN
        RAISE EXCEPTION 'Juros não pode ser negativo.';
    END IF;

    IF v_interest_type = 'fixed_amount' THEN
        v_rate := NULL;
    ELSE
        IF v_rate IS NULL OR v_rate < 0 THEN
            RAISE EXCEPTION 'Informe a taxa de juros.';
        END IF;
        v_expected_interest := v_principal * v_rate / 100 * CASE WHEN v_interest_type = 'percent_monthly' THEN v_count ELSE 1 END;
        IF abs(round(v_expected_interest, 2) - v_interest) > 0.01 THEN
            RAISE EXCEPTION 'Juros (%) não confere com a taxa informada (%).', v_interest, round(v_expected_interest, 2)
                USING HINT = 'INTEREST_MISMATCH';
        END IF;
    END IF;

    IF v_total IS NULL OR v_total <> v_principal + v_interest THEN
        RAISE EXCEPTION 'Total (%) precisa ser o valor emprestado mais os juros (%).', v_total, v_principal + v_interest
            USING HINT = 'TOTAL_MISMATCH';
    END IF;

    IF jsonb_typeof(p_payload->'installments') <> 'array' THEN
        RAISE EXCEPTION 'Parcelas do empréstimo não informadas.';
    END IF;

    SELECT COUNT(*), COALESCE(SUM((e->>'original_value')::NUMERIC), 0),
           COUNT(*) FILTER (WHERE (e->>'original_value')::NUMERIC <= 0
                               OR NULLIF(e->>'due_date', '') IS NULL
                               OR (e->>'due_date')::DATE < v_start
                               OR (e->>'installment_number')::INT NOT BETWEEN 1 AND v_count)
    INTO v_inst_count, v_inst_sum, v_bad
    FROM jsonb_array_elements(p_payload->'installments') e;

    IF v_inst_count <> v_count OR v_bad > 0
       OR (SELECT COUNT(DISTINCT (e->>'installment_number')::INT) FROM jsonb_array_elements(p_payload->'installments') e) <> v_count THEN
        RAISE EXCEPTION 'Grade de parcelas inválida.' USING HINT = 'SCHEDULE_INVALID';
    END IF;
    IF v_inst_sum <> v_total THEN
        RAISE EXCEPTION 'Parcelas (%) não fecham com o total do empréstimo (%).', v_inst_sum, v_total USING HINT = 'SCHEDULE_MISMATCH';
    END IF;

    SELECT MIN((e->>'due_date')::DATE) INTO v_first_due FROM jsonb_array_elements(p_payload->'installments') e;

    v_method := CASE COALESCE(NULLIF(p_payload->>'payment_method', ''), 'pix') WHEN 'card' THEN 'credit_card'
        ELSE COALESCE(NULLIF(p_payload->>'payment_method', ''), 'pix') END;
    IF v_method NOT IN ('pix', 'cash', 'debit_card', 'credit_card', 'bank_transfer', 'other') THEN
        RAISE EXCEPTION 'Forma de pagamento inválida: %', v_method;
    END IF;

    INSERT INTO public.loan_contracts (
        user_id, customer_id, principal_amount, interest_type, interest_rate, interest_amount, total_amount,
        installments_count, start_date, first_due_date, status, notes, source, idempotency_key
    ) VALUES (
        v_user_id, v_customer_id, v_principal, v_interest_type, v_rate, v_interest, v_total,
        v_count, v_start, v_first_due, 'active', NULLIF(LEFT(p_payload->>'notes', 1000), ''), v_source, v_idempotency_key
    ) RETURNING id INTO v_loan_id;

    INSERT INTO public.receivables (user_id, deal_id, loan_contract_id, customer_id, total_amount, paid_amount, balance, status)
    VALUES (v_user_id, NULL, v_loan_id, v_customer_id, v_total, 0.00, v_total, 'pending')
    RETURNING id INTO v_receivable_id;

    FOR v_inst IN
        SELECT * FROM jsonb_to_recordset(p_payload->'installments')
            AS y(installment_number INT, original_value NUMERIC, due_date DATE)
        ORDER BY installment_number
    LOOP
        INSERT INTO public.installments (
            user_id, receivable_id, installment_number, total_installments,
            original_value, paid_value, balance, due_date, status, is_promissory
        ) VALUES (
            v_user_id, v_receivable_id, v_inst.installment_number, v_count,
            v_inst.original_value, 0.00, v_inst.original_value, v_inst.due_date, 'pending', false
        ) RETURNING id INTO v_inst_id;
        v_inst_ids := v_inst_ids || v_inst_id;
    END LOOP;

    -- O dinheiro emprestado sai do caixa
    INSERT INTO public.cash_movements (user_id, deal_id, loan_contract_id, direction, amount, payment_method, movement_date, description)
    VALUES (v_user_id, NULL, v_loan_id, 'OUT', v_principal, v_method, v_start, 'Empréstimo concedido');

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_after)
    VALUES (v_user_id, 'loan_contracts', v_loan_id, 'CREATE_LOAN_CONTRACT',
            CASE WHEN v_source = 'voice' THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END,
            p_payload || jsonb_build_object('loan_contract_id', v_loan_id, 'receivable_id', v_receivable_id));

    RETURN jsonb_build_object(
        'success', true,
        'loan_contract_id', v_loan_id,
        'receivable_id', v_receivable_id,
        'installment_ids', to_jsonb(v_inst_ids)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.execute_deal_transaction(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_deal_id UUID;
    v_customer_id UUID;
    v_idempotency_key TEXT;
    v_existing_deal_id UUID;
    v_item RECORD;
    v_item_in RECORD;
    v_new_item_id UUID;
    v_cash RECORD;
    v_rec RECORD;
    v_rec_id UUID;
    v_inst RECORD;
    v_pay RECORD;
    v_pay_id UUID;
    v_adj RECORD;
    v_deal_type TEXT;
    v_total_value NUMERIC(12, 2);
    v_recognized_profit NUMERIC(12, 2);
    v_source_raw TEXT;
    v_deal_source TEXT;
    v_audit_source TEXT;
    v_deal_date DATE;
    v_notes TEXT;
    v_method TEXT;
    v_adj_type TEXT;
    v_inst_sum NUMERIC(12, 2);
    v_receivable_ids UUID[] := ARRAY[]::UUID[];
    v_payable_ids UUID[] := ARRAY[]::UUID[];
    v_items_in_ids UUID[] := ARRAY[]::UUID[];
    v_items_out_ids UUID[] := ARRAY[]::UUID[];
    v_out_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    -- Idempotência
    v_idempotency_key := NULLIF(p_payload->>'idempotency_key', '');
    IF v_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existing_deal_id
        FROM public.deals
        WHERE user_id = v_user_id AND idempotency_key = v_idempotency_key;

        IF v_existing_deal_id IS NOT NULL THEN
            RETURN jsonb_build_object('success', true, 'deal_id', v_existing_deal_id, 'already_executed', true);
        END IF;
    END IF;

    v_deal_type := COALESCE(p_payload->>'deal_type', 'venda');
    IF v_deal_type NOT IN ('venda', 'compra', 'troca', 'renegociacao', 'avulso') THEN
        RAISE EXCEPTION 'Tipo de negociação inválido: %', v_deal_type;
    END IF;

    v_total_value := COALESCE((p_payload->>'total_value')::NUMERIC, 0.00);
    v_recognized_profit := COALESCE((p_payload->>'recognized_profit')::NUMERIC, 0.00);
    v_deal_date := COALESCE((p_payload->>'deal_date')::DATE, CURRENT_DATE);
    v_notes := p_payload->>'notes';

    v_source_raw := lower(COALESCE(p_payload->>'source', 'voice'));
    v_deal_source := CASE WHEN v_source_raw IN ('voice', 'ia_voz', 'voice_assistant') THEN 'voice' ELSE 'manual' END;
    v_audit_source := CASE WHEN v_deal_source = 'voice' THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END;

    -- Cliente: obrigatório e pertencente ao usuário autenticado (nunca confiar no payload)
    v_customer_id := NULLIF(p_payload->>'customer_id', '')::UUID;
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Cliente obrigatório para registrar a negociação.';
    END IF;
    PERFORM 1 FROM public.customers WHERE id = v_customer_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cliente % não encontrado para este usuário.', v_customer_id USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.deals (
        user_id, customer_id, deal_type, total_value, recognized_profit,
        status, idempotency_key, notes, source, deal_date
    ) VALUES (
        v_user_id, v_customer_id, v_deal_type, v_total_value, v_recognized_profit,
        'concluida', v_idempotency_key, v_notes, v_deal_source, v_deal_date
    ) RETURNING id INTO v_deal_id;

    -- Itens de saída: do estoque (disponível ou reservado) OU vendidos sem estar no estoque.
    -- Sem item_id e com nome, a mercadoria nasce já vendida; custo desconhecido fica pendente e o
    -- lucro do negócio não é reconhecido até o custo ser informado (resolve_item_cost).
    FOR v_item IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'items_out', '[]'::jsonb))
            AS x(item_id UUID, evaluated_value NUMERIC, name TEXT, acquisition_cost NUMERIC, category TEXT)
    LOOP
        IF COALESCE(v_item.evaluated_value, 0) < 0 OR COALESCE(v_item.acquisition_cost, 0) < 0 THEN
            RAISE EXCEPTION 'Item de saída inválido no payload.';
        END IF;

        IF v_item.item_id IS NOT NULL THEN
            PERFORM 1 FROM public.items
            WHERE id = v_item.item_id AND status IN ('disponivel', 'reservado')
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Mercadoria % não encontrada ou não está disponível para venda.', v_item.item_id
                    USING ERRCODE = '42501';
            END IF;

            UPDATE public.items SET status = 'vendido', updated_at = NOW()
            WHERE id = v_item.item_id;
            v_out_id := v_item.item_id;
        ELSIF NULLIF(trim(v_item.name), '') IS NOT NULL THEN
            INSERT INTO public.items (user_id, name, category, acquisition_cost, cost_pending, status)
            VALUES (
                v_user_id,
                LEFT(trim(v_item.name), 160),
                v_item.category,
                COALESCE(v_item.acquisition_cost, 0.00),
                v_item.acquisition_cost IS NULL,
                'vendido'
            ) RETURNING id INTO v_out_id;
            v_items_out_ids := v_items_out_ids || v_out_id;
        ELSE
            RAISE EXCEPTION 'Item de saída inválido no payload.';
        END IF;

        INSERT INTO public.deal_items (deal_id, item_id, direction, evaluated_value)
        VALUES (v_deal_id, v_out_id, 'OUT', COALESCE(v_item.evaluated_value, 0.00));
    END LOOP;

    -- Custo desconhecido de qualquer item entregue: lucro pendente (nunca lucro inventado)
    IF EXISTS (
        SELECT 1 FROM public.deal_items di JOIN public.items i ON i.id = di.item_id
        WHERE di.deal_id = v_deal_id AND di.direction = 'OUT' AND i.cost_pending
    ) THEN
        UPDATE public.deals SET recognized_profit = 0.00, profit_pending = true WHERE id = v_deal_id;
    END IF;

    -- Itens de entrada: nova mercadoria no estoque do próprio usuário
    FOR v_item_in IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'items_in', '[]'::jsonb))
            AS x(name TEXT, evaluated_value NUMERIC, category TEXT)
    LOOP
        IF COALESCE(v_item_in.evaluated_value, 0) < 0 THEN
            RAISE EXCEPTION 'Valor de item recebido inválido.';
        END IF;

        INSERT INTO public.items (user_id, name, acquisition_cost, category, status)
        VALUES (
            v_user_id,
            COALESCE(NULLIF(trim(v_item_in.name), ''), 'Item Recebido na Troca'),
            COALESCE(v_item_in.evaluated_value, 0.00),
            v_item_in.category,
            'disponivel'
        ) RETURNING id INTO v_new_item_id;

        v_items_in_ids := v_items_in_ids || v_new_item_id;

        INSERT INTO public.deal_items (deal_id, item_id, direction, evaluated_value)
        VALUES (v_deal_id, v_new_item_id, 'IN', COALESCE(v_item_in.evaluated_value, 0.00));
    END LOOP;

    -- Movimentações de caixa
    FOR v_cash IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'cash_movements', '[]'::jsonb))
            AS x(direction TEXT, amount NUMERIC, payment_method TEXT, description TEXT)
    LOOP
        IF v_cash.direction NOT IN ('IN', 'OUT') OR v_cash.amount IS NULL OR v_cash.amount < 0 THEN
            RAISE EXCEPTION 'Movimentação de caixa inválida.';
        END IF;

        v_method := CASE COALESCE(v_cash.payment_method, 'pix') WHEN 'card' THEN 'credit_card' ELSE COALESCE(v_cash.payment_method, 'pix') END;
        IF v_method NOT IN ('pix', 'cash', 'debit_card', 'credit_card', 'bank_transfer', 'other') THEN
            RAISE EXCEPTION 'Forma de pagamento inválida: %', v_method;
        END IF;

        IF v_cash.amount > 0 THEN
            INSERT INTO public.cash_movements (user_id, deal_id, direction, amount, payment_method, description)
            VALUES (v_user_id, v_deal_id, v_cash.direction, v_cash.amount, v_method,
                    COALESCE(v_cash.description, 'Movimentação da negociação'));
        END IF;
    END LOOP;

    -- Contas a receber e parcelas (soma das parcelas deve fechar com o total)
    FOR v_rec IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'receivables', '[]'::jsonb))
            AS x(total_amount NUMERIC, installments JSONB)
    LOOP
        IF v_rec.total_amount IS NULL OR v_rec.total_amount <= 0 THEN
            RAISE EXCEPTION 'Valor a receber inválido.';
        END IF;

        SELECT COALESCE(SUM((e->>'original_value')::NUMERIC), 0) INTO v_inst_sum
        FROM jsonb_array_elements(COALESCE(v_rec.installments, '[]'::jsonb)) e;
        IF v_inst_sum <> v_rec.total_amount THEN
            RAISE EXCEPTION 'Parcelas (%) não fecham com o valor a receber (%).', v_inst_sum, v_rec.total_amount;
        END IF;

        INSERT INTO public.receivables (user_id, deal_id, customer_id, total_amount, paid_amount, balance, status)
        VALUES (v_user_id, v_deal_id, v_customer_id, v_rec.total_amount, 0.00, v_rec.total_amount, 'pending')
        RETURNING id INTO v_rec_id;

        v_receivable_ids := v_receivable_ids || v_rec_id;

        FOR v_inst IN
            SELECT * FROM jsonb_to_recordset(v_rec.installments)
                AS y(installment_number INT, total_installments INT, original_value NUMERIC, due_date DATE, is_promissory BOOLEAN)
        LOOP
            INSERT INTO public.installments (
                user_id, receivable_id, installment_number, total_installments,
                original_value, paid_value, balance, due_date, status, is_promissory
            ) VALUES (
                v_user_id, v_rec_id, v_inst.installment_number, v_inst.total_installments,
                v_inst.original_value, 0.00, v_inst.original_value, v_inst.due_date, 'pending',
                COALESCE(v_inst.is_promissory, false)
            );
        END LOOP;
    END LOOP;

    -- Contas a pagar e parcelas
    FOR v_pay IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'payables', '[]'::jsonb))
            AS x(total_amount NUMERIC, description TEXT, installments JSONB)
    LOOP
        IF v_pay.total_amount IS NULL OR v_pay.total_amount <= 0 THEN
            RAISE EXCEPTION 'Valor a pagar inválido.';
        END IF;

        SELECT COALESCE(SUM((e->>'original_value')::NUMERIC), 0) INTO v_inst_sum
        FROM jsonb_array_elements(COALESCE(v_pay.installments, '[]'::jsonb)) e;
        IF v_inst_sum <> v_pay.total_amount THEN
            RAISE EXCEPTION 'Parcelas (%) não fecham com o valor a pagar (%).', v_inst_sum, v_pay.total_amount;
        END IF;

        INSERT INTO public.payables (user_id, deal_id, customer_id, total_amount, paid_amount, balance, status)
        VALUES (v_user_id, v_deal_id, v_customer_id, v_pay.total_amount, 0.00, v_pay.total_amount, 'pending')
        RETURNING id INTO v_pay_id;

        v_payable_ids := v_payable_ids || v_pay_id;

        FOR v_inst IN
            SELECT * FROM jsonb_to_recordset(v_pay.installments)
                AS y(installment_number INT, total_installments INT, original_value NUMERIC, due_date DATE, is_promissory BOOLEAN)
        LOOP
            INSERT INTO public.installments (
                user_id, payable_id, installment_number, total_installments,
                original_value, paid_value, balance, due_date, status, is_promissory
            ) VALUES (
                v_user_id, v_pay_id, v_inst.installment_number, v_inst.total_installments,
                v_inst.original_value, 0.00, v_inst.original_value, v_inst.due_date, 'pending',
                COALESCE(v_inst.is_promissory, false)
            );
        END LOOP;
    END LOOP;

    -- Abatimentos da própria negociação (tipos canônicos do DealCommand → tipos do banco)
    FOR v_adj IN
        SELECT * FROM jsonb_to_recordset(COALESCE(p_payload->'adjustments', '[]'::jsonb))
            AS x(type TEXT, amount NUMERIC, reason TEXT)
    LOOP
        v_adj_type := CASE v_adj.type
            WHEN 'item_offset' THEN 'item_trade_in'
            WHEN 'service_offset' THEN 'service_labor'
            WHEN 'debt_offset' THEN 'write_off'
            WHEN 'manual_adjustment' THEN 'write_off'
            ELSE v_adj.type
        END;
        IF v_adj_type NOT IN ('item_trade_in', 'service_labor', 'discount', 'write_off') THEN
            RAISE EXCEPTION 'Tipo de abatimento inválido: %', v_adj.type;
        END IF;

        IF v_adj.amount > 0 THEN
            INSERT INTO public.adjustments (user_id, deal_id, adjustment_type, amount, reason)
            VALUES (v_user_id, v_deal_id, v_adj_type, v_adj.amount, COALESCE(v_adj.reason, 'Abatimento da negociação'));
        END IF;
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_after)
    VALUES (v_user_id, 'deals', v_deal_id, 'EXECUTE_DEAL_TRANSACTION_ATOMIC', v_audit_source, p_payload);

    RETURN jsonb_build_object(
        'success', true,
        'deal_id', v_deal_id,
        'receivable_ids', to_jsonb(v_receivable_ids),
        'payable_ids', to_jsonb(v_payable_ids),
        'items_in_ids', to_jsonb(v_items_in_ids),
        'items_out_ids', to_jsonb(v_items_out_ids)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_installment_adjustment_applied()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_inst public.installments%ROWTYPE;
    v_orig public.adjustments%ROWTYPE;
    v_new_adjusted NUMERIC(12, 2);
BEGIN
    IF NEW.installment_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT * INTO v_inst FROM public.installments WHERE id = NEW.installment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Parcela % não encontrada para este usuário.', NEW.installment_id USING ERRCODE = '42501';
    END IF;

    IF NEW.reversal_of IS NULL THEN
        IF v_inst.status IN ('paid', 'canceled', 'renegotiated') THEN
            RAISE EXCEPTION 'Parcela % já está quitada, cancelada ou renegociada.', v_inst.installment_number;
        END IF;
        IF NEW.amount > v_inst.balance THEN
            RAISE EXCEPTION 'Abatimento de % excede o saldo de % da parcela %.', NEW.amount, v_inst.balance, v_inst.installment_number
                USING HINT = 'EXCEEDS_BALANCE';
        END IF;
    ELSE
        SELECT * INTO v_orig FROM public.adjustments WHERE id = NEW.reversal_of;
        IF NOT FOUND OR v_orig.installment_id IS DISTINCT FROM NEW.installment_id
           OR v_orig.reversal_of IS NOT NULL OR NEW.amount <> -v_orig.amount THEN
            RAISE EXCEPTION 'Estorno de abatimento inválido.' USING ERRCODE = '42501';
        END IF;
        IF v_inst.status IN ('canceled', 'renegotiated') THEN
            RAISE EXCEPTION 'Parcela % foi renegociada ou cancelada depois do abatimento; estorno bloqueado.', v_inst.installment_number
                USING HINT = 'INSTALLMENT_REPLACED';
        END IF;
    END IF;

    v_new_adjusted := v_inst.adjusted_value + NEW.amount;
    IF v_new_adjusted < 0 THEN
        RAISE EXCEPTION 'Estorno deixaria o valor abatido negativo.';
    END IF;

    UPDATE public.installments
    SET adjusted_value = v_new_adjusted,
        balance = GREATEST(v_inst.original_value - v_inst.paid_value - v_new_adjusted - v_inst.renegotiated_value, 0.00),
        status = public.installment_status_for(v_inst.original_value, v_inst.paid_value, v_new_adjusted, v_inst.renegotiated_value, v_inst.due_date),
        updated_at = NOW()
    WHERE id = v_inst.id;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_installment_payment_received()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_inst public.installments%ROWTYPE;
    v_orig public.payments%ROWTYPE;
    v_new_paid NUMERIC(12, 2);
BEGIN
    SELECT * INTO v_inst FROM public.installments WHERE id = NEW.installment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Parcela % não encontrada para este usuário.', NEW.installment_id USING ERRCODE = '42501';
    END IF;

    IF NEW.reversal_of IS NULL THEN
        IF v_inst.status IN ('paid', 'canceled', 'renegotiated') THEN
            RAISE EXCEPTION 'Parcela % já está quitada, cancelada ou renegociada.', v_inst.installment_number;
        END IF;
        IF NEW.amount > v_inst.balance THEN
            RAISE EXCEPTION 'Pagamento de % excede o saldo de % da parcela %.', NEW.amount, v_inst.balance, v_inst.installment_number
                USING HINT = 'EXCEEDS_BALANCE';
        END IF;
    ELSE
        SELECT * INTO v_orig FROM public.payments WHERE id = NEW.reversal_of;
        IF NOT FOUND OR v_orig.installment_id <> NEW.installment_id
           OR v_orig.reversal_of IS NOT NULL OR NEW.amount <> -v_orig.amount THEN
            RAISE EXCEPTION 'Estorno de pagamento inválido.' USING ERRCODE = '42501';
        END IF;
        IF v_inst.status IN ('canceled', 'renegotiated') THEN
            RAISE EXCEPTION 'Parcela % foi renegociada ou cancelada depois do pagamento; estorno bloqueado.', v_inst.installment_number
                USING HINT = 'INSTALLMENT_REPLACED';
        END IF;
    END IF;

    v_new_paid := v_inst.paid_value + NEW.amount;
    IF v_new_paid < 0 THEN
        RAISE EXCEPTION 'Estorno deixaria o valor pago negativo.';
    END IF;

    UPDATE public.installments
    SET paid_value = v_new_paid,
        balance = GREATEST(v_inst.original_value - v_new_paid - v_inst.adjusted_value - v_inst.renegotiated_value, 0.00),
        status = public.installment_status_for(v_inst.original_value, v_new_paid, v_inst.adjusted_value, v_inst.renegotiated_value, v_inst.due_date),
        updated_at = NOW()
    WHERE id = v_inst.id;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_loan_document(p_loan_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_loan public.loan_contracts%ROWTYPE;
    v_store public.store_settings%ROWTYPE;
    v_customer public.customers%ROWTYPE;
    v_creditor JSONB;
    v_debtor JSONB;
    v_financial JSONB;
    v_terms JSONB;
    v_latest public.loan_contract_documents%ROWTYPE;
    v_document_id UUID;
    v_version INTEGER;
BEGIN
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_loan FROM public.loan_contracts
    WHERE id = p_loan_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Empréstimo não encontrado.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_store FROM public.store_settings WHERE id;
    SELECT * INTO v_customer FROM public.customers WHERE id = v_loan.customer_id;

    IF NULLIF(trim(v_store.name), '') IS NULL
       OR NULLIF(trim(v_store.document), '') IS NULL
       OR NULLIF(trim(v_store.address), '') IS NULL
       OR NULLIF(trim(v_customer.name), '') IS NULL
       OR NULLIF(trim(v_customer.document), '') IS NULL
       OR NULLIF(trim(v_customer.address), '') IS NULL THEN
        RAISE EXCEPTION 'Faltam nome, CPF/CNPJ ou endereço do credor ou devedor para emitir o contrato.' USING HINT = 'DOCUMENT_DATA_MISSING';
    END IF;

    v_creditor := jsonb_build_object('name', v_store.name, 'business_name', NULL,
        'document', v_store.document, 'address', v_store.address, 'phone', v_store.phone);
    v_debtor := jsonb_build_object('name', v_customer.name, 'document', v_customer.document,
        'address', v_customer.address, 'phone', v_customer.phone);
    v_financial := jsonb_build_object(
        'contract_number', v_loan.id::TEXT,
        'start_date', v_loan.start_date,
        'principal_amount', v_loan.principal_amount,
        'interest_type', v_loan.interest_type,
        'interest_rate', v_loan.interest_rate,
        'interest_amount', v_loan.interest_amount,
        'total_amount', v_loan.total_amount,
        'installments_count', v_loan.installments_count,
        'installments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('number', i.installment_number,
                'amount', i.original_value, 'due_date', i.due_date) ORDER BY i.installment_number)
            FROM public.receivables r JOIN public.installments i ON i.receivable_id = r.id
            WHERE r.loan_contract_id = v_loan.id
        ), '[]'::jsonb)
    );
    v_terms := jsonb_build_object('notes', v_loan.notes);

    SELECT * INTO v_latest FROM public.loan_contract_documents
    WHERE loan_contract_id = v_loan.id
    ORDER BY version DESC LIMIT 1;
    IF FOUND AND v_latest.creditor_snapshot = v_creditor
       AND v_latest.debtor_snapshot = v_debtor
       AND v_latest.financial_snapshot = v_financial
       AND v_latest.terms_snapshot = v_terms THEN
        RETURN jsonb_build_object('id', v_latest.id, 'version', v_latest.version, 'already_issued', true);
    END IF;

    v_version := COALESCE(v_latest.version, 0) + 1;
    INSERT INTO public.loan_contract_documents
        (loan_contract_id, user_id, version, creditor_snapshot, debtor_snapshot, financial_snapshot, terms_snapshot)
    VALUES (v_loan.id, v_user_id, v_version, v_creditor, v_debtor, v_financial, v_terms)
    RETURNING id INTO v_document_id;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_after)
    VALUES (v_user_id, 'loan_contract_documents', v_document_id, 'ISSUE_LOAN_DOCUMENT', 'MANUAL_WEB',
        jsonb_build_object('loan_contract_id', v_loan.id, 'version', v_version));

    RETURN jsonb_build_object('id', v_document_id, 'version', v_version, 'already_issued', false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.merge_provisional_customer(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_source public.customers%ROWTYPE;
    v_target public.customers%ROWTYPE;
    v_counts JSONB;
    n_deals INT; n_rec INT; n_pay INT; n_loans INT; n_set INT;
BEGIN
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_source FROM public.customers
    WHERE id = NULLIF(p_payload->>'source_id', '')::UUID FOR UPDATE;
    SELECT * INTO v_target FROM public.customers
    WHERE id = NULLIF(p_payload->>'target_id', '')::UUID FOR UPDATE;

    IF v_source.id IS NULL OR v_target.id IS NULL THEN
        RAISE EXCEPTION 'Cliente não encontrado para este usuário.' USING ERRCODE = '42501';
    END IF;
    IF v_source.id = v_target.id THEN
        RAISE EXCEPTION 'Escolha outro cliente para vincular.';
    END IF;
    IF NOT v_source.is_provisional THEN
        RAISE EXCEPTION 'Só cliente avulso pode ser vinculado.' USING HINT = 'NOT_PROVISIONAL';
    END IF;

    UPDATE public.deals SET customer_id = v_target.id WHERE customer_id = v_source.id;
    GET DIAGNOSTICS n_deals = ROW_COUNT;
    UPDATE public.receivables SET customer_id = v_target.id WHERE customer_id = v_source.id;
    GET DIAGNOSTICS n_rec = ROW_COUNT;
    UPDATE public.payables SET customer_id = v_target.id WHERE customer_id = v_source.id;
    GET DIAGNOSTICS n_pay = ROW_COUNT;
    UPDATE public.loan_contracts SET customer_id = v_target.id WHERE customer_id = v_source.id;
    GET DIAGNOSTICS n_loans = ROW_COUNT;
    UPDATE public.settlements SET customer_id = v_target.id WHERE customer_id = v_source.id;
    GET DIAGNOSTICS n_set = ROW_COUNT;
    UPDATE public.conversation_context
    SET last_customer_id = v_target.id, last_customer_name = v_target.name
    WHERE last_customer_id = v_source.id;

    DELETE FROM public.customers WHERE id = v_source.id;

    v_counts := jsonb_build_object('deals', n_deals, 'receivables', n_rec, 'payables', n_pay, 'loan_contracts', n_loans, 'settlements', n_set);
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user_id, 'customers', v_target.id, 'MERGE_PROVISIONAL_CUSTOMER', 'MANUAL_WEB',
            to_jsonb(v_source), jsonb_build_object('target_id', v_target.id, 'moved', v_counts));

    RETURN jsonb_build_object('success', true, 'target_id', v_target.id, 'moved', v_counts);
END;
$function$;

CREATE OR REPLACE FUNCTION public.merge_provisional_item(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_source public.items%ROWTYPE;
    v_target public.items%ROWTYPE;
    v_deal RECORD;
    v_cmv NUMERIC(14, 2);
    v_deals JSONB := '[]'::jsonb;
BEGIN
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_source FROM public.items
    WHERE id = NULLIF(p_payload->>'source_id', '')::UUID FOR UPDATE;
    SELECT * INTO v_target FROM public.items
    WHERE id = NULLIF(p_payload->>'target_id', '')::UUID FOR UPDATE;

    IF v_source.id IS NULL OR v_target.id IS NULL THEN
        RAISE EXCEPTION 'Mercadoria não encontrada para este usuário.' USING ERRCODE = '42501';
    END IF;
    IF NOT v_source.is_provisional THEN
        RAISE EXCEPTION 'Só mercadoria avulsa pode ser vinculada.' USING HINT = 'NOT_PROVISIONAL';
    END IF;
    IF v_target.is_provisional OR v_target.status NOT IN ('disponivel', 'reservado') THEN
        RAISE EXCEPTION 'Escolha uma mercadoria disponível no estoque.' USING HINT = 'TARGET_UNAVAILABLE';
    END IF;

    UPDATE public.deal_items SET item_id = v_target.id WHERE item_id = v_source.id;
    UPDATE public.item_costs SET item_id = v_target.id WHERE item_id = v_source.id;
    UPDATE public.items SET status = v_source.status, updated_at = NOW() WHERE id = v_target.id;
    UPDATE public.conversation_context SET last_item_id = v_target.id, last_item_name = v_target.name
    WHERE last_item_id = v_source.id;
    DELETE FROM public.items WHERE id = v_source.id;

    -- Lucro dos negócios afetados com o custo real da mercadoria do estoque
    FOR v_deal IN
        SELECT d.id, d.total_value FROM public.deals d
        WHERE true
          AND d.id IN (SELECT deal_id FROM public.deal_items WHERE item_id = v_target.id AND direction = 'OUT')
        FOR UPDATE
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM public.deal_items di JOIN public.items i ON i.id = di.item_id
            WHERE di.deal_id = v_deal.id AND di.direction = 'OUT' AND i.cost_pending
        ) THEN
            SELECT COALESCE(SUM(i.acquisition_cost + COALESCE((SELECT SUM(c.amount) FROM public.item_costs c WHERE c.item_id = i.id), 0)), 0)
            INTO v_cmv
            FROM public.deal_items di JOIN public.items i ON i.id = di.item_id
            WHERE di.deal_id = v_deal.id AND di.direction = 'OUT';
            UPDATE public.deals SET recognized_profit = v_deal.total_value - v_cmv, profit_pending = false WHERE id = v_deal.id;
            v_deals := v_deals || jsonb_build_object('deal_id', v_deal.id, 'recognized_profit', v_deal.total_value - v_cmv);
        END IF;
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user_id, 'items', v_target.id, 'MERGE_PROVISIONAL_ITEM', 'MANUAL_WEB',
            to_jsonb(v_source), jsonb_build_object('target_id', v_target.id, 'deals', v_deals));

    RETURN jsonb_build_object('success', true, 'target_id', v_target.id, 'deals', v_deals);
END;
$function$;

CREATE OR REPLACE FUNCTION public.renegotiate_installments(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_receivable_id UUID;
    v_requested UUID[];
    v_selected UUID[];
    v_total NUMERIC(12, 2);
    v_count INT;
    v_amount NUMERIC(12, 2);
    v_due_day INT;
    v_first_due DATE;
    v_base_cents BIGINT;
    v_rest_cents BIGINT;
    v_value NUMERIC(12, 2);
    v_due DATE;
    v_max_number INT;
    v_reneg_id UUID;
    v_new_id UUID;
    v_new_ids UUID[] := ARRAY[]::UUID[];
    v_new_list JSONB := '[]'::jsonb;
    v_old_list JSONB;
    v_source TEXT;
    v_final RECORD;
    i INT;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    v_receivable_id := NULLIF(p_payload->>'receivable_id', '')::UUID;
    v_count := NULLIF(p_payload->>'new_count', '')::INT;
    v_amount := NULLIF(p_payload->>'new_installment_amount', '')::NUMERIC;
    v_due_day := NULLIF(p_payload->>'due_day', '')::INT;
    v_first_due := NULLIF(p_payload->>'first_due_date', '')::DATE;
    v_source := CASE WHEN lower(COALESCE(p_payload->>'source', 'voice')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'voice' ELSE 'manual' END;

    IF v_count IS NULL OR v_count < 1 OR v_count > 120 THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida.';
    END IF;
    IF v_due_day IS NOT NULL AND (v_due_day < 1 OR v_due_day > 31) THEN
        RAISE EXCEPTION 'Dia de vencimento inválido.';
    END IF;
    IF v_first_due IS NOT NULL AND v_first_due < CURRENT_DATE THEN
        RAISE EXCEPTION 'Primeiro vencimento não pode ser no passado.';
    END IF;

    PERFORM 1 FROM public.receivables
    WHERE id = v_receivable_id AND status IN ('pending', 'partially_paid')
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Dívida não encontrada ou já encerrada para este usuário.' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_payload->'installment_ids') = 'array' AND jsonb_array_length(p_payload->'installment_ids') > 0 THEN
        SELECT array_agg(value::UUID) INTO v_requested FROM jsonb_array_elements_text(p_payload->'installment_ids');
    END IF;

    SELECT array_agg(id ORDER BY due_date, installment_number), COALESCE(SUM(balance), 0)
    INTO v_selected, v_total
    FROM public.installments
    WHERE receivable_id = v_receivable_id
      AND status NOT IN ('paid', 'canceled', 'renegotiated') AND balance > 0
      AND (v_requested IS NULL OR id = ANY (v_requested));

    IF v_selected IS NULL THEN
        RAISE EXCEPTION 'Não há parcelas em aberto para renegociar.';
    END IF;
    IF v_requested IS NOT NULL AND cardinality(v_selected) <> cardinality(v_requested) THEN
        RAISE EXCEPTION 'Alguma parcela informada não pertence a esta dívida ou não está em aberto.' USING ERRCODE = '42501';
    END IF;

    -- A conta precisa fechar: nunca criar ou perder dinheiro na renegociação
    IF v_amount IS NOT NULL AND v_amount * v_count <> v_total THEN
        RAISE EXCEPTION 'Novo parcelamento (% x %) não fecha com o saldo renegociado (%).', v_count, v_amount, v_total
            USING HINT = 'SCHEDULE_MISMATCH';
    END IF;

    SELECT jsonb_agg(jsonb_build_object('id', id, 'installment_number', installment_number, 'balance', balance,
                                        'due_date', due_date, 'status', status) ORDER BY due_date, installment_number)
    INTO v_old_list
    FROM public.installments WHERE id = ANY (v_selected);

    INSERT INTO public.renegotiations (user_id, receivable_id, old_installment_ids, renegotiated_amount, new_count, source, reason)
    VALUES (v_user_id, v_receivable_id, v_selected, v_total, v_count, v_source, p_payload->>'reason')
    RETURNING id INTO v_reneg_id;

    UPDATE public.installments
    SET renegotiated_value = balance,
        balance = 0.00,
        status = 'renegotiated',
        replaced_by_renegotiation_id = v_reneg_id,
        updated_at = NOW()
    WHERE id = ANY (v_selected);

    SELECT COALESCE(MAX(installment_number), 0) INTO v_max_number FROM public.installments WHERE receivable_id = v_receivable_id;

    v_base_cents := FLOOR(v_total * 100 / v_count);
    v_rest_cents := (v_total * 100)::BIGINT - v_base_cents * v_count;

    FOR i IN 1..v_count LOOP
        v_value := (v_base_cents + CASE WHEN i <= v_rest_cents THEN 1 ELSE 0 END) / 100.0;
        v_due := CASE
            WHEN v_first_due IS NOT NULL THEN public.monthly_due_date(v_first_due - 1, EXTRACT(DAY FROM v_first_due)::INT, i - 1)
            WHEN v_due_day IS NOT NULL THEN public.monthly_due_date(CURRENT_DATE, v_due_day, i - 1)
            ELSE CURRENT_DATE + 30 * i
        END;

        INSERT INTO public.installments (user_id, receivable_id, installment_number, total_installments, original_value,
                                         paid_value, balance, due_date, status, renegotiation_id)
        VALUES (v_user_id, v_receivable_id, v_max_number + i, v_max_number + v_count, v_value, 0.00, v_value, v_due, 'pending', v_reneg_id)
        RETURNING id INTO v_new_id;

        v_new_ids := v_new_ids || v_new_id;
        v_new_list := v_new_list || jsonb_build_object('id', v_new_id, 'installment_number', v_max_number + i,
                                                       'amount', v_value, 'due_date', v_due);
    END LOOP;

    UPDATE public.renegotiations SET new_installment_ids = v_new_ids WHERE id = v_reneg_id;

    SELECT balance, status INTO v_final FROM public.receivables WHERE id = v_receivable_id;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user_id, 'renegotiations', v_reneg_id, 'RENEGOTIATE_INSTALLMENTS',
            CASE WHEN v_source = 'voice' THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END,
            jsonb_build_object('receivable_id', v_receivable_id, 'installments', v_old_list),
            jsonb_build_object('renegotiated_amount', v_total, 'new_installments', v_new_list, 'reason', p_payload->>'reason'));

    RETURN jsonb_build_object(
        'success', true,
        'renegotiation_id', v_reneg_id,
        'receivable_id', v_receivable_id,
        'renegotiated_amount', v_total,
        'old_installments', v_old_list,
        'new_installments', v_new_list,
        'obligation_balance', v_final.balance,
        'obligation_status', v_final.status
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reschedule_installment(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_installment_id UUID;
    v_new_due DATE;
    v_inst public.installments%ROWTYPE;
    v_new_status TEXT;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    v_installment_id := NULLIF(p_payload->>'installment_id', '')::UUID;
    v_new_due := NULLIF(p_payload->>'new_due_date', '')::DATE;
    IF v_installment_id IS NULL OR v_new_due IS NULL THEN
        RAISE EXCEPTION 'Parcela e nova data de vencimento são obrigatórias.';
    END IF;

    SELECT * INTO v_inst FROM public.installments WHERE id = v_installment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Parcela não encontrada para este usuário.' USING ERRCODE = '42501';
    END IF;
    IF v_inst.status IN ('paid', 'canceled', 'renegotiated') THEN
        RAISE EXCEPTION 'Parcela % já está quitada, cancelada ou renegociada.', v_inst.installment_number;
    END IF;

    v_new_status := CASE WHEN v_inst.status = 'overdue' AND v_new_due >= CURRENT_DATE THEN 'pending' ELSE v_inst.status END;

    UPDATE public.installments SET due_date = v_new_due, status = v_new_status, updated_at = NOW() WHERE id = v_inst.id;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (
        v_user_id, 'installments', v_inst.id, 'UPDATE_DUE_DATE',
        CASE WHEN lower(COALESCE(p_payload->>'source', 'voice')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END,
        jsonb_build_object('due_date', v_inst.due_date, 'status', v_inst.status),
        jsonb_build_object('due_date', v_new_due, 'status', v_new_status, 'reason', p_payload->>'reason')
    );

    RETURN jsonb_build_object('success', true, 'installment_id', v_inst.id, 'installment_number', v_inst.installment_number,
                              'previous_due_date', v_inst.due_date, 'new_due_date', v_new_due);
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_item_cost(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_item public.items%ROWTYPE;
    v_cost NUMERIC(12, 2);
    v_deal RECORD;
    v_cmv NUMERIC(14, 2);
    v_profit NUMERIC(14, 2);
    v_deals JSONB := '[]'::jsonb;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    v_cost := NULLIF(p_payload->>'acquisition_cost', '')::NUMERIC;
    IF v_cost IS NULL OR v_cost < 0 THEN
        RAISE EXCEPTION 'Informe o custo da mercadoria.';
    END IF;

    SELECT * INTO v_item FROM public.items
    WHERE id = NULLIF(p_payload->>'item_id', '')::UUID
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Mercadoria não encontrada para este usuário.' USING ERRCODE = '42501';
    END IF;
    IF NOT v_item.cost_pending THEN
        RAISE EXCEPTION 'O custo dessa mercadoria já foi informado.' USING HINT = 'COST_ALREADY_SET';
    END IF;

    UPDATE public.items SET acquisition_cost = v_cost, cost_pending = false, updated_at = NOW() WHERE id = v_item.id;

    FOR v_deal IN
        SELECT d.id, d.total_value FROM public.deals d
        WHERE true
          AND d.id IN (SELECT deal_id FROM public.deal_items WHERE item_id = v_item.id AND direction = 'OUT')
        FOR UPDATE
    LOOP
        -- Só reconhece o lucro quando nenhum item entregue no negócio continua sem custo
        IF NOT EXISTS (
            SELECT 1 FROM public.deal_items di JOIN public.items i ON i.id = di.item_id
            WHERE di.deal_id = v_deal.id AND di.direction = 'OUT' AND i.cost_pending
        ) THEN
            SELECT COALESCE(SUM(i.acquisition_cost + COALESCE((SELECT SUM(c.amount) FROM public.item_costs c WHERE c.item_id = i.id), 0)), 0)
            INTO v_cmv
            FROM public.deal_items di JOIN public.items i ON i.id = di.item_id
            WHERE di.deal_id = v_deal.id AND di.direction = 'OUT';

            v_profit := v_deal.total_value - v_cmv;
            UPDATE public.deals SET recognized_profit = v_profit, profit_pending = false WHERE id = v_deal.id;
            v_deals := v_deals || jsonb_build_object('deal_id', v_deal.id, 'recognized_profit', v_profit);
        END IF;
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (
        v_user_id, 'items', v_item.id, 'RESOLVE_ITEM_COST',
        CASE WHEN lower(COALESCE(p_payload->>'source', 'manual')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END,
        jsonb_build_object('acquisition_cost', v_item.acquisition_cost, 'cost_pending', true),
        jsonb_build_object('acquisition_cost', v_cost, 'cost_pending', false, 'deals', v_deals)
    );

    RETURN jsonb_build_object('success', true, 'item_id', v_item.id, 'acquisition_cost', v_cost, 'deals', v_deals);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reverse_settlement(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID;
    v_settlement public.settlements%ROWTYPE;
    v_existing UUID;
    v_reversal_id UUID;
    v_source TEXT;
    v_reason TEXT;
    v_row RECORD;
    v_balance_before NUMERIC(12, 2);
    v_final RECORD;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;

    -- settlements é só-inclusão (sem UPDATE para o usuário): a serialização é feita travando a dívida
    SELECT * INTO v_settlement FROM public.settlements
    WHERE id = NULLIF(p_payload->>'settlement_id', '')::UUID;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Operação não encontrada para este usuário.' USING ERRCODE = '42501';
    END IF;
    IF v_settlement.reversal_of IS NOT NULL THEN
        RAISE EXCEPTION 'Esta operação já é um estorno.' USING HINT = 'IS_REVERSAL';
    END IF;

    IF v_settlement.receivable_id IS NOT NULL THEN
        SELECT balance INTO v_balance_before FROM public.receivables WHERE id = v_settlement.receivable_id FOR UPDATE;
    ELSE
        SELECT balance INTO v_balance_before FROM public.payables WHERE id = v_settlement.payable_id FOR UPDATE;
    END IF;

    -- Idempotência: com a dívida travada, um segundo estorno concorrente espera e cai aqui
    SELECT id INTO v_existing FROM public.settlements WHERE reversal_of = v_settlement.id;
    IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('success', true, 'already_reversed', true, 'reversal_settlement_id', v_existing,
                                  'settlement_id', v_settlement.id, 'amount', v_settlement.amount, 'kind', v_settlement.kind);
    END IF;

    v_source := CASE WHEN lower(COALESCE(p_payload->>'source', 'voice')) IN ('voice', 'ia_voz', 'voice_assistant') THEN 'voice' ELSE 'manual' END;
    v_reason := COALESCE(p_payload->>'reason', 'Estorno');

    INSERT INTO public.settlements (user_id, kind, receivable_id, payable_id, deal_id, customer_id, amount,
                                    payment_method, adjustment_type, reason, source, reversal_of)
    VALUES (v_user_id, v_settlement.kind, v_settlement.receivable_id, v_settlement.payable_id, v_settlement.deal_id,
            v_settlement.customer_id, v_settlement.amount, v_settlement.payment_method, v_settlement.adjustment_type,
            v_reason, v_source, v_settlement.id)
    RETURNING id INTO v_reversal_id;

    FOR v_row IN SELECT * FROM public.payments WHERE settlement_id = v_settlement.id AND reversal_of IS NULL LOOP
        INSERT INTO public.payments (user_id, installment_id, amount, payment_method, notes, payment_date, settlement_id, reversal_of)
        VALUES (v_user_id, v_row.installment_id, -v_row.amount, v_row.payment_method, v_reason, CURRENT_DATE, v_reversal_id, v_row.id);
    END LOOP;

    FOR v_row IN SELECT * FROM public.adjustments WHERE settlement_id = v_settlement.id AND reversal_of IS NULL LOOP
        INSERT INTO public.adjustments (user_id, deal_id, installment_id, adjustment_type, amount, reason, settlement_id, reversal_of)
        VALUES (v_user_id, v_row.deal_id, v_row.installment_id, v_row.adjustment_type, -v_row.amount, v_reason, v_reversal_id, v_row.id);
    END LOOP;

    FOR v_row IN SELECT * FROM public.cash_movements WHERE settlement_id = v_settlement.id AND reversal_of IS NULL LOOP
        INSERT INTO public.cash_movements (user_id, deal_id, direction, amount, payment_method, description, settlement_id, reversal_of)
        VALUES (v_user_id, v_row.deal_id, CASE WHEN v_row.direction = 'IN' THEN 'OUT' ELSE 'IN' END, v_row.amount,
                v_row.payment_method, 'Estorno: ' || COALESCE(v_row.description, ''), v_reversal_id, v_row.id);
    END LOOP;

    IF v_settlement.receivable_id IS NOT NULL THEN
        SELECT balance, status INTO v_final FROM public.receivables WHERE id = v_settlement.receivable_id;
    ELSE
        SELECT balance, status INTO v_final FROM public.payables WHERE id = v_settlement.payable_id;
    END IF;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (
        v_user_id, 'settlements', v_reversal_id, 'REVERSE_SETTLEMENT',
        CASE WHEN v_source = 'voice' THEN 'VOICE_AI' ELSE 'MANUAL_WEB' END,
        jsonb_build_object('settlement_id', v_settlement.id, 'balance', v_balance_before),
        jsonb_build_object('reversal_settlement_id', v_reversal_id, 'kind', v_settlement.kind, 'amount', v_settlement.amount,
                           'reason', v_reason, 'balance', v_final.balance, 'status', v_final.status)
    );

    RETURN jsonb_build_object(
        'success', true,
        'already_reversed', false,
        'settlement_id', v_settlement.id,
        'reversal_settlement_id', v_reversal_id,
        'kind', v_settlement.kind,
        'amount', v_settlement.amount,
        'receivable_id', v_settlement.receivable_id,
        'obligation_balance', v_final.balance,
        'obligation_status', v_final.status
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_loan_contract_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NEW.loan_contract_id IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
        UPDATE public.loan_contracts
        SET status = CASE NEW.status WHEN 'paid' THEN 'paid' WHEN 'canceled' THEN 'canceled' ELSE 'active' END,
            updated_at = NOW()
        WHERE id = NEW.loan_contract_id;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_ai_telemetry(p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_input_type TEXT := COALESCE(p_payload->>'input_type', 'text');
BEGIN
    IF v_user_id IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado: operação requer autenticação.' USING ERRCODE = '42501';
    END IF;
    IF v_input_type NOT IN ('audio', 'text') THEN
        RAISE EXCEPTION 'input_type inválido.';
    END IF;

    INSERT INTO public.ai_telemetry (
        user_id, endpoint, input_type, stt_provider, llm_provider, llm_model, interpretation_source,
        intent, execution_status, stt_latency_ms, llm_latency_ms, execution_latency_ms, total_latency_ms,
        audio_size_bytes, audio_duration_seconds, prompt_tokens, completion_tokens, estimated_cost_usd,
        success, error_type
    ) VALUES (
        v_user_id,
        left(COALESCE(p_payload->>'endpoint', 'unknown'), 60),
        v_input_type,
        left(p_payload->>'stt_provider', 40),
        left(p_payload->>'llm_provider', 40),
        left(p_payload->>'llm_model', 80),
        left(p_payload->>'interpretation_source', 40),
        left(p_payload->>'intent', 60),
        left(p_payload->>'execution_status', 40),
        public.telemetry_clamp((p_payload->>'stt_latency_ms')::NUMERIC, 600000),
        public.telemetry_clamp((p_payload->>'llm_latency_ms')::NUMERIC, 600000),
        public.telemetry_clamp((p_payload->>'execution_latency_ms')::NUMERIC, 600000),
        public.telemetry_clamp((p_payload->>'total_latency_ms')::NUMERIC, 600000),
        public.telemetry_clamp((p_payload->>'audio_size_bytes')::NUMERIC, 50000000),
        public.telemetry_clamp((p_payload->>'audio_duration_seconds')::NUMERIC, 36000),
        public.telemetry_clamp((p_payload->>'prompt_tokens')::NUMERIC, 10000000),
        public.telemetry_clamp((p_payload->>'completion_tokens')::NUMERIC, 10000000),
        public.telemetry_clamp((p_payload->>'estimated_cost_usd')::NUMERIC, 1000),
        COALESCE((p_payload->>'success')::BOOLEAN, false),
        left(p_payload->>'error_type', 60)
    );
END;
$function$;

