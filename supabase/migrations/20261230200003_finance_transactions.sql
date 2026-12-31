-- Uma loja. Os títulos reservam o saldo do pedido, só a baixa movimenta caixa.
-- Somente consulta do histórico antigo. Novos cadastros da loja são vendas.
REVOKE EXECUTE ON FUNCTION public.create_loan_contract(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE INSERT ON public.loan_contracts FROM anon,authenticated;

CREATE TABLE public.finance_options (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('account','category','method')),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 90),
    code text UNIQUE,
    opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance < 'Infinity'),
    active boolean NOT NULL DEFAULT true,
    is_default boolean NOT NULL DEFAULT false CHECK (NOT is_default OR (kind='account' AND active)),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX finance_one_default ON public.finance_options(is_default) WHERE is_default;
CREATE UNIQUE INDEX finance_option_names ON public.finance_options(kind,lower(name));
INSERT INTO public.finance_options(kind,name,code,is_default) VALUES
 ('account','Caixa','cashbox',true),('category','Compras','purchase',false),
 ('category','Vendas e trocas','sales',false),
 ('category','Outros','general',false),('method','Pix','pix',false),
 ('method','Dinheiro','cash',false),('method','Débito','debit_card',false),
 ('method','Crédito','credit_card',false),('method','Transferência','bank_transfer',false),('method','Outro','other',false);

CREATE TABLE public.finance_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles,
    purchase_id uuid REFERENCES public.purchases ON DELETE RESTRICT,
    supplier_id uuid REFERENCES public.suppliers,
    customer_id uuid REFERENCES public.customers,
    linked_user_id uuid REFERENCES public.profiles,
    category_id uuid NOT NULL REFERENCES public.finance_options,
    account_id uuid REFERENCES public.finance_options,
    method_id uuid REFERENCES public.finance_options,
    direction text NOT NULL CHECK (direction IN ('IN','OUT') AND (purchase_id IS NULL OR direction='OUT')),
    description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 240),
    notes text CHECK (length(notes)<=2000),
    competence date NOT NULL CHECK (isfinite(competence)),
    amount numeric(12,2) NOT NULL CHECK (amount>0 AND amount < 'Infinity'),
    immediate boolean NOT NULL,
    canceled_at timestamptz,
    revision int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (customer_id IS NULL OR supplier_id IS NULL)
);
CREATE INDEX finance_purchase ON public.finance_entries(purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX finance_author ON public.finance_entries(user_id);
CREATE INDEX finance_linked ON public.finance_entries(linked_user_id);
CREATE INDEX finance_account ON public.finance_entries(account_id);
CREATE INDEX finance_category ON public.finance_entries(category_id);
CREATE INDEX finance_method ON public.finance_entries(method_id);
CREATE INDEX finance_supplier ON public.finance_entries(supplier_id);
CREATE INDEX finance_customer ON public.finance_entries(customer_id);
CREATE TABLE private.finance_requests (
    id uuid PRIMARY KEY, actor uuid NOT NULL, payload jsonb NOT NULL, result jsonb
);
ALTER TABLE private.finance_requests ENABLE ROW LEVEL SECURITY;

-- Preserva o rateio legado mesmo quando a gravação do pedido recria as linhas.
CREATE TABLE public.purchase_payer_archive AS
 SELECT purchase_id,id AS line_id,position,payers,now() AS created_at FROM public.purchase_items WHERE payers <> '[]'::jsonb;
ALTER TABLE public.purchase_payer_archive ADD PRIMARY KEY(line_id);

ALTER TABLE public.receivables ADD COLUMN finance_entry_id uuid UNIQUE REFERENCES public.finance_entries,
    ALTER COLUMN customer_id DROP NOT NULL, DROP CONSTRAINT receivables_origin_check,
    ADD CONSTRAINT receivables_origin_check CHECK (
        num_nonnulls(deal_id,loan_contract_id,finance_entry_id)=1 AND (customer_id IS NOT NULL OR finance_entry_id IS NOT NULL));
ALTER TABLE public.payables ADD COLUMN finance_entry_id uuid UNIQUE REFERENCES public.finance_entries,
    ALTER COLUMN customer_id DROP NOT NULL,
    ADD CONSTRAINT payables_origin_check CHECK ((finance_entry_id IS NOT NULL AND deal_id IS NULL)
        OR (finance_entry_id IS NULL AND customer_id IS NOT NULL));
ALTER TABLE public.cash_movements
    ADD COLUMN account_id uuid REFERENCES public.finance_options,
    ADD COLUMN method_id uuid REFERENCES public.finance_options,
    ADD COLUMN linked_user_id uuid REFERENCES public.profiles;
CREATE INDEX cash_account_date ON public.cash_movements(account_id,movement_date);
CREATE INDEX cash_method ON public.cash_movements(method_id);
CREATE INDEX cash_linked_user ON public.cash_movements(linked_user_id);
CREATE UNIQUE INDEX finance_single_cash ON public.cash_movements(settlement_id) WHERE settlement_id IS NOT NULL;
CREATE UNIQUE INDEX cash_reversal_once ON public.cash_movements(reversal_of) WHERE reversal_of IS NOT NULL;

CREATE TABLE public.finance_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles,
    purchase_id uuid REFERENCES public.purchases ON DELETE RESTRICT,
    entry_id uuid REFERENCES public.finance_entries ON DELETE RESTRICT,
    movement_id uuid REFERENCES public.cash_movements ON DELETE RESTRICT,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
    description text CHECK (length(description)<=500),
    mime text NOT NULL CHECK (mime IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size int NOT NULL CHECK (size BETWEEN 1 AND 10485760),
    path text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(purchase_id,entry_id,movement_id)=1)
);
CREATE INDEX finance_docs_author ON public.finance_documents(user_id);
CREATE INDEX finance_docs_purchase ON public.finance_documents(purchase_id);
CREATE INDEX finance_docs_entry ON public.finance_documents(entry_id);
CREATE INDEX finance_docs_movement ON public.finance_documents(movement_id);
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES ('finance-documents','finance-documents',false,10485760,ARRAY['application/pdf','image/jpeg','image/png','image/webp']);

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['finance_options','finance_entries','finance_documents','purchase_payer_archive'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY store_select ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_active_member()))',t);
 END LOOP;
END $$;

-- Somente as rotinas financeiras podem alterar os novos títulos e suas parcelas.
DO $$
DECLARE t text; op text; predicate text;
BEGIN
 FOREACH t IN ARRAY ARRAY['payables','receivables','installments','settlements'] LOOP
    predicate := CASE WHEN t IN ('payables','receivables') THEN 'finance_entry_id IS NULL' ELSE
       'NOT EXISTS (SELECT 1 FROM public.payables p WHERE p.id=payable_id AND p.finance_entry_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.receivables r WHERE r.id=receivable_id AND r.finance_entry_id IS NOT NULL)' END;
    FOREACH op IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
       EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated %s %s',
         'finance_guard_'||lower(op),t,op,
         CASE WHEN op <> 'INSERT' THEN 'USING ('||predicate||')' ELSE '' END,
         CASE WHEN op <> 'DELETE' THEN 'WITH CHECK ('||predicate||')' ELSE '' END);
    END LOOP;
 END LOOP;
END $$;

CREATE FUNCTION private.check_cash_details() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE original public.cash_movements; method_code text;
BEGIN
 IF NEW.reversal_of IS NOT NULL THEN
    SELECT * INTO STRICT original FROM public.cash_movements WHERE id=NEW.reversal_of;
    NEW.account_id := original.account_id;
    NEW.method_id := original.method_id;
    NEW.linked_user_id := original.linked_user_id;
    NEW.movement_date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
    RETURN NEW;
 END IF;
 IF NEW.account_id IS NULL THEN SELECT id INTO NEW.account_id FROM public.finance_options WHERE is_default; END IF;
 IF NOT EXISTS (SELECT FROM public.finance_options WHERE kind='account' AND active AND id=NEW.account_id) THEN
    RAISE EXCEPTION 'Selecione uma conta ativa.';
 END IF;
 IF NEW.method_id IS NULL THEN SELECT id INTO NEW.method_id FROM public.finance_options WHERE code=NEW.payment_method; END IF;
 SELECT coalesce(code,'other') INTO method_code FROM public.finance_options WHERE kind='method' AND active AND id=NEW.method_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Selecione uma forma de pagamento ativa.'; END IF;
 NEW.payment_method := method_code;
 IF NEW.linked_user_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.profiles WHERE id=NEW.linked_user_id AND is_active AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'Selecione um usuário ativo.';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.check_cash_details() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER finance_cash BEFORE INSERT ON public.cash_movements FOR EACH ROW EXECUTE FUNCTION private.check_cash_details();

CREATE VIEW public.purchase_finance WITH (security_invoker=true) AS
 SELECT p.id,p.number,p.supplier_id,p.origin,s.stage,tot.cost,fin.paid,fin.pending,
        tot.cost-fin.paid AS remaining, tot.cost-fin.paid-fin.pending AS available
 FROM public.purchases p JOIN public.purchase_statuses s ON s.code=p.status
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(i.quantity*(round(i.unit_value*p.exchange_rate,2)+round(i.service_value*p.exchange_rate,2)
      +round(i.freight_value*p.exchange_rate,2)+i.import_tax)),0) AS cost
   FROM public.purchase_items i WHERE i.purchase_id=p.id
 ) tot
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(b.paid_amount),0) AS paid, coalesce(sum(b.balance),0) AS pending
   FROM public.finance_entries e JOIN public.payables b ON b.finance_entry_id=e.id
   WHERE e.purchase_id=p.id AND e.canceled_at IS NULL
 ) fin;

CREATE FUNCTION private.guard_financed_purchase() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS (SELECT FROM public.purchase_statuses WHERE code=NEW.status AND stage='cancelado')
    AND EXISTS (SELECT FROM public.finance_entries WHERE purchase_id=NEW.id AND canceled_at IS NULL) THEN
    RAISE EXCEPTION 'Estorne os pagamentos e cancele as pendências antes de cancelar o pedido.' USING HINT='PURCHASE_FINANCED';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_financed_purchase() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_financed_purchase BEFORE UPDATE OF status ON public.purchases FOR EACH ROW EXECUTE FUNCTION private.guard_financed_purchase();


-- Preservam-se as assinaturas das RPCs antigas. Os novos campos JSON são opcionais.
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
    v_date date := coalesce((p_payload->>'payment_date')::date,(now() AT TIME ZONE 'America/Sao_Paulo')::date);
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

    IF NOT isfinite(v_date) OR v_date > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'Data de pagamento inválida.'; END IF;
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
            VALUES (v_user_id, v_inst.id, v_alloc, v_method, v_reason, v_date, v_settlement_id);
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
        INSERT INTO public.cash_movements (user_id, deal_id, direction, amount, payment_method, description, settlement_id, movement_date, account_id, method_id, linked_user_id)
        VALUES (
            v_user_id, v_deal_id,
            CASE WHEN v_receivable_id IS NOT NULL THEN 'IN' ELSE 'OUT' END,
            v_amount, v_method,
            COALESCE(v_reason, CASE WHEN v_receivable_id IS NOT NULL THEN 'Recebimento de parcela' ELSE 'Pagamento de parcela' END),
            v_settlement_id, v_date, (p_payload->>'account_id')::uuid, (p_payload->>'method_id')::uuid, (p_payload->>'linked_user_id')::uuid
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
            AS x(direction TEXT, amount NUMERIC, payment_method TEXT, description TEXT, account_id uuid, method_id uuid)
    LOOP
        IF v_cash.direction NOT IN ('IN', 'OUT') OR v_cash.amount IS NULL OR v_cash.amount < 0 THEN
            RAISE EXCEPTION 'Movimentação de caixa inválida.';
        END IF;

        v_method := CASE COALESCE(v_cash.payment_method, 'pix') WHEN 'card' THEN 'credit_card' ELSE COALESCE(v_cash.payment_method, 'pix') END;
        IF v_method NOT IN ('pix', 'cash', 'debit_card', 'credit_card', 'bank_transfer', 'other') THEN
            RAISE EXCEPTION 'Forma de pagamento inválida: %', v_method;
        END IF;

        IF v_cash.amount > 0 THEN
            INSERT INTO public.cash_movements (user_id, deal_id, direction, amount, payment_method, description, account_id, method_id, movement_date)
            VALUES (v_user_id, v_deal_id, v_cash.direction, v_cash.amount, v_method,
                    COALESCE(v_cash.description, 'Movimentação da negociação'), v_cash.account_id, v_cash.method_id, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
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

CREATE OR REPLACE FUNCTION public.save_purchase(p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_id UUID := (p_payload->>'id')::uuid;
    v_before public.purchases;
    v_number INT;
    v_line JSONB;
    v_position INT := 0;
    v_item public.items;
    v_item_id UUID;
    v_line_id UUID;
    v_linked UUID[] := ARRAY[]::UUID[];
    v_status TEXT;
    v_supplier UUID := (p_payload->>'supplier_id')::uuid;
    v_origin TEXT := LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120);
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'O pedido precisa ter entre 1 e 100 mercadorias.' USING ERRCODE = '22023';
    END IF;

    -- Com fornecedor cadastrado, origin guarda uma cópia do nome dele
    IF v_supplier IS NOT NULL THEN
        SELECT LEFT(COALESCE(title, legal_name, document), 120) INTO v_origin FROM public.suppliers WHERE id = v_supplier;
        IF NOT FOUND THEN RAISE EXCEPTION 'Fornecedor não encontrado.' USING ERRCODE = '22023'; END IF;
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('purchases.number'));
        SELECT COALESCE(MAX(number), 0) + 1 INTO v_number FROM public.purchases;
        -- Pedido novo começa no primeiro status em andamento
        SELECT code INTO STRICT v_status FROM public.purchase_statuses WHERE stage = 'aberto' AND is_active ORDER BY position LIMIT 1 FOR SHARE;
        INSERT INTO public.purchases (user_id, number, status, ordered_on, expected_on, origin_country, supplier_id, origin, shipping_method, currency, exchange_rate, notes)
        VALUES (v_user, v_number, v_status, (p_payload->>'ordered_on')::date, (p_payload->>'expected_on')::date, trim(p_payload->>'origin_country'),
                v_supplier, v_origin, LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
                p_payload->>'currency', (p_payload->>'exchange_rate')::numeric, LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000))
        RETURNING id INTO v_id;
    ELSE
        SELECT * INTO v_before FROM public.purchases WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002'; END IF;
        IF v_before.stocked_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.purchase_statuses WHERE code = v_before.status AND stage = 'cancelado') THEN
            RAISE EXCEPTION 'Pedido encerrado não pode ser alterado.' USING ERRCODE = '55000', HINT = 'PURCHASE_LOCKED';
        END IF;
        v_number := v_before.number;
        UPDATE public.purchases SET
            ordered_on = (p_payload->>'ordered_on')::date, expected_on = (p_payload->>'expected_on')::date,
            origin_country = trim(p_payload->>'origin_country'), supplier_id = v_supplier, origin = v_origin,
            shipping_method = LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80), currency = p_payload->>'currency',
            exchange_rate = (p_payload->>'exchange_rate')::numeric, notes = LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000)
        WHERE id = v_id;
        -- As linhas são refeitas: solta as mercadorias e vincula de novo as que continuam no pedido
        WITH freed AS (
            UPDATE public.items SET purchase_item_id = NULL
            WHERE purchase_item_id IN (SELECT id FROM public.purchase_items WHERE purchase_id = v_id) RETURNING id
        ) SELECT COALESCE(array_agg(id), v_linked) INTO v_linked FROM freed;
        DELETE FROM public.purchase_items WHERE purchase_id = v_id;
    END IF;

    FOR v_line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
        v_position := v_position + 1;
        v_item_id := (v_line->>'item_id')::uuid;
        IF v_item_id IS NOT NULL THEN
            SELECT * INTO v_item FROM public.items WHERE id = v_item_id FOR UPDATE;
            -- Vendida só continua se já era deste pedido; uma mercadoria nunca fica em dois pedidos (nem duas vezes no mesmo).
            -- A de pedido cancelado está livre: a linha de lá fica só com a cópia
            IF NOT FOUND OR EXISTS (SELECT 1 FROM public.purchase_items l JOIN public.purchases p ON p.id = l.purchase_id JOIN public.purchase_statuses s ON s.code = p.status
                                    WHERE l.id = v_item.purchase_item_id AND s.stage <> 'cancelado')
               OR NOT (v_item.status IN ('disponivel', 'reservado', 'em_preparacao') OR v_item_id = ANY (v_linked)) THEN
                RAISE EXCEPTION 'Mercadoria indisponível para o pedido.' USING ERRCODE = '55000', HINT = 'ITEM_UNAVAILABLE';
            END IF;
            -- A linha guarda uma cópia do que identifica a mercadoria
            v_line := v_line || jsonb_build_object('brand', v_item.brand, 'model', COALESCE(NULLIF(trim(v_item.model), ''), v_item.name), 'color', NULL,
                'item_type', (SELECT t.code FROM public.item_types t WHERE t.code = v_item.category));
        ELSIF v_line->>'item_type' IS NULL THEN
            RAISE EXCEPTION 'Informe o tipo de cada mercadoria.' USING ERRCODE = '22023';
        END IF;
        IF NULLIF(trim(v_line->>'model'), '') IS NULL THEN
            RAISE EXCEPTION 'Informe o modelo ou a descrição de cada mercadoria.' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.purchase_items (purchase_id, position, item_type, brand, model, color, quantity, declared_value, unit_value,
            service_percent, service_value, freight_value, import_tax, target_sale_price)
        VALUES (v_id, v_position, v_line->>'item_type', LEFT(NULLIF(trim(v_line->>'brand'), ''), 60), LEFT(trim(v_line->>'model'), 80),
            LEFT(NULLIF(trim(v_line->>'color'), ''), 80), COALESCE((v_line->>'quantity')::int, 1),
            (v_line->>'declared_value')::numeric, (v_line->>'unit_value')::numeric,
            (v_line->>'service_percent')::numeric, COALESCE((v_line->>'service_value')::numeric, 0),
            COALESCE((v_line->>'freight_value')::numeric, 0), COALESCE((v_line->>'import_tax')::numeric, 0),
            (v_line->>'target_sale_price')::numeric)
        RETURNING id INTO v_line_id;
        UPDATE public.items SET purchase_item_id = v_line_id WHERE id = v_item_id;
    END LOOP;

    IF EXISTS (SELECT FROM public.purchase_finance WHERE id=v_id AND available<0) THEN
        RAISE EXCEPTION 'O total não pode ficar abaixo do valor pago e agendado.' USING HINT='PURCHASE_FINANCED';
    END IF;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', v_id, CASE WHEN v_before.id IS NULL THEN 'CREATE_PURCHASE' ELSE 'UPDATE_PURCHASE' END, 'MANUAL_WEB',
            CASE WHEN v_before.id IS NULL THEN NULL ELSE to_jsonb(v_before) END, p_payload);
    RETURN jsonb_build_object('purchase_id', v_id, 'number', v_number);
END;
$$;


CREATE FUNCTION private.finance_command(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
<<cmd>>
DECLARE
 actor uuid := auth.uid();
 req uuid := (p->>'request_id')::uuid;
 op text := p->>'action';
 target uuid := (p->>'id')::uuid;
 purchase uuid := (p->>'purchase_id')::uuid;
 entry public.finance_entries;
 part public.installments;
 movement public.cash_movements;
 opt public.finance_options;
 account uuid := (p->>'account_id')::uuid;
 method uuid := (p->>'method_id')::uuid;
 category uuid := (p->>'category_id')::uuid;
 person uuid := (p->>'linked_user_id')::uuid;
 code text;
 val numeric(12,2) := (p->>'amount')::numeric;
 n int := coalesce((p->>'count')::int,1);
 due date := (p->>'date')::date;
 cents bigint;
 rid uuid;
 pid uuid;
 result jsonb;
 prior jsonb;
 entity text := 'finance_entries';
 immediate boolean := coalesce((p->>'immediate')::boolean,false);
BEGIN
 IF actor IS NULL OR NOT public.is_active_member() THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF req IS NULL THEN RAISE EXCEPTION 'Identificação da operação ausente.'; END IF;
 INSERT INTO private.finance_requests(id,actor,payload) VALUES(req,actor,p) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
    SELECT r.result INTO result FROM private.finance_requests r WHERE id=req AND r.actor=cmd.actor AND r.payload=p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Operação já registrada. Atualize a tela.'; END IF;
    RETURN result;
 END IF;
 IF op='option' THEN
    entity := 'finance_options';
    PERFORM pg_advisory_xact_lock(hashtext('finance_options'));
    IF target IS NOT NULL THEN
       SELECT * INTO STRICT opt FROM public.finance_options WHERE id=target AND kind=p->>'kind' FOR UPDATE;
       prior := to_jsonb(opt);
    END IF;
    IF (p->>'is_default')::boolean THEN UPDATE public.finance_options SET is_default=false WHERE is_default; END IF;
    INSERT INTO public.finance_options(id,kind,name,opening_balance,is_default,active)
    VALUES(coalesce(target,gen_random_uuid()),p->>'kind',trim(p->>'name'),CASE WHEN p->>'kind'='account' THEN coalesce((p->>'opening_balance')::numeric,0) ELSE 0 END,
        coalesce((p->>'is_default')::boolean,false),coalesce((p->>'active')::boolean,true))
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,opening_balance=excluded.opening_balance,
        is_default=excluded.is_default,active=excluded.active RETURNING id INTO target;
    IF NOT EXISTS (SELECT FROM public.finance_options WHERE is_default) THEN RAISE EXCEPTION 'Escolha outra conta padrão primeiro.'; END IF;
    IF NOT EXISTS (SELECT FROM public.finance_options WHERE kind=p->>'kind' AND active) THEN RAISE EXCEPTION 'Mantenha pelo menos uma opção ativa.'; END IF;
 ELSIF op IN ('create','edit','cancel','settle','reverse') THEN
    -- Descobre o vínculo antes de travar. Ordem de bloqueio: pedido, lançamento, título, parcela.
    IF op='settle' THEN
        SELECT * INTO STRICT part FROM public.installments WHERE id=target;
        rid := part.receivable_id;
        pid := part.payable_id;
    ELSIF op='reverse' THEN
        SELECT * INTO STRICT movement FROM public.cash_movements WHERE id=target AND reversal_of IS NULL AND settlement_id IS NOT NULL;
        SELECT receivable_id,payable_id INTO STRICT rid,pid FROM public.settlements WHERE id=movement.settlement_id AND kind='payment';
    END IF;
    IF op IN ('settle','reverse') THEN
        SELECT coalesce((SELECT finance_entry_id FROM public.payables WHERE id=pid),
                        (SELECT finance_entry_id FROM public.receivables WHERE id=rid)) INTO entry.id;
    ELSIF op IN ('edit','cancel') THEN
        IF target IS NULL THEN RAISE EXCEPTION 'Lançamento ausente.'; END IF;
        entry.id := target;
    END IF;
    IF entry.id IS NOT NULL THEN
        SELECT purchase_id INTO STRICT purchase FROM public.finance_entries WHERE id=entry.id;
    END IF;
    IF purchase IS NOT NULL THEN
        PERFORM 1 FROM public.purchases WHERE id=purchase FOR UPDATE;
        IF NOT FOUND OR EXISTS(SELECT FROM public.purchase_finance WHERE id=purchase AND stage='cancelado') THEN
           RAISE EXCEPTION 'Pedido indisponível para lançamento.';
        END IF;
    END IF;
    IF entry.id IS NOT NULL THEN
        SELECT e.* INTO STRICT entry FROM public.finance_entries e WHERE e.id=entry.id FOR UPDATE;
        prior := to_jsonb(entry);
        IF entry.canceled_at IS NOT NULL THEN RAISE EXCEPTION 'Esta transação foi cancelada.'; END IF;
        IF op IN ('edit','cancel') THEN
            IF entry.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'A transação foi alterada. Atualize a tela.'; END IF;
            SELECT id INTO pid FROM public.payables WHERE finance_entry_id=entry.id FOR UPDATE;
            SELECT id INTO rid FROM public.receivables WHERE finance_entry_id=entry.id FOR UPDATE;
            IF EXISTS (SELECT FROM public.installments WHERE (receivable_id=rid OR payable_id=pid) AND paid_value>0) THEN
               RAISE EXCEPTION 'Estorne as baixas antes de alterar ou cancelar a transação.';
            END IF;
        END IF;
    END IF;
    IF op IN ('create','edit','settle') THEN
        IF val IS NULL OR val<=0 OR val='NaN' OR due IS NULL OR NOT isfinite(due) THEN RAISE EXCEPTION 'Confira o valor e a data.'; END IF;
        IF op='settle' AND val>part.balance THEN RAISE EXCEPTION 'Valor maior que o saldo em aberto.'; END IF;
        IF person IS NOT NULL AND NOT EXISTS(SELECT FROM public.profiles WHERE id=person AND is_active AND removed_at IS NULL) THEN
            RAISE EXCEPTION 'Selecione um usuário ativo.';
        END IF;
        SELECT coalesce(o.code,'other') INTO code FROM public.finance_options o WHERE o.id=method AND o.kind='method' AND o.active;
        IF NOT FOUND OR NOT EXISTS(SELECT FROM public.finance_options WHERE kind='account' AND active AND id=account) THEN
           RAISE EXCEPTION 'Selecione uma conta e uma forma de pagamento ativas.';
        END IF;
    END IF;
    IF op IN ('create','edit') THEN
        cents := (val*100)::bigint;
        IF n NOT BETWEEN 1 AND 120 OR n>cents OR (immediate AND n<>1) THEN RAISE EXCEPTION 'Confira a quantidade de parcelas.'; END IF;
        IF NOT EXISTS(SELECT FROM public.finance_options WHERE kind='category' AND active AND id=category) THEN RAISE EXCEPTION 'Selecione uma categoria ativa.'; END IF;
        IF op='edit' AND (entry.direction<>p->>'direction' OR immediate OR entry.purchase_id IS DISTINCT FROM (p->>'purchase_id')::uuid) THEN
            RAISE EXCEPTION 'Use a baixa para pagar ou receber uma pendência.';
        END IF;
        IF purchase IS NOT NULL AND val > (SELECT available FROM public.purchase_finance WHERE id=purchase)+coalesce(entry.amount,0) THEN
           RAISE EXCEPTION 'Valor maior que o disponível para lançamento no pedido.';
        END IF;
        IF op='create' THEN
            INSERT INTO public.finance_entries(user_id,purchase_id,direction,category_id,account_id,method_id,linked_user_id,
                supplier_id,customer_id,description,notes,competence,amount,immediate)
            VALUES(actor,purchase,p->>'direction',category,account,method,person,(p->>'supplier_id')::uuid,(p->>'customer_id')::uuid,
                trim(p->>'description'),p->>'notes',(p->>'competence')::date,val,immediate) RETURNING * INTO entry;
            IF entry.direction='IN' THEN
                INSERT INTO public.receivables(user_id,finance_entry_id,total_amount,balance) VALUES(actor,entry.id,val,val) RETURNING id INTO rid;
            ELSE
                INSERT INTO public.payables(user_id,finance_entry_id,total_amount,balance) VALUES(actor,entry.id,val,val) RETURNING id INTO pid;
            END IF;
        ELSE
            UPDATE public.finance_entries SET description=trim(p->>'description'),notes=p->>'notes',category_id=category,linked_user_id=person,
                account_id=account,method_id=method,competence=(p->>'competence')::date,amount=val,
                supplier_id=(p->>'supplier_id')::uuid,customer_id=(p->>'customer_id')::uuid,revision=revision+1 WHERE id=target;
            -- As baixas já estornadas precisam conservar a referência à parcela.
            IF EXISTS (SELECT FROM public.installments i JOIN public.payments a ON a.installment_id=i.id WHERE i.receivable_id=rid OR i.payable_id=pid) THEN
                RAISE EXCEPTION 'Esta transação tem histórico de baixas. Cancele e lance novamente.';
            END IF;
            DELETE FROM public.installments WHERE receivable_id=rid OR payable_id=pid;
            UPDATE public.payables SET total_amount=val,balance=val WHERE id=pid;
            UPDATE public.receivables SET total_amount=val,balance=val WHERE id=rid;
        END IF;
        INSERT INTO public.installments(user_id,receivable_id,payable_id,installment_number,total_installments,original_value,balance,due_date)
          SELECT actor,rid,pid,k,n,x,x,(due+make_interval(months=>k-1))::date
          FROM generate_series(1,n) k CROSS JOIN LATERAL
          (SELECT (cents/n+CASE WHEN k<=cents%n THEN 1 ELSE 0 END)/100.0 AS x) v;
        target := entry.id;
    END IF;
    IF op='settle' OR (op='create' AND immediate) THEN
        result := public.apply_obligation_settlement(jsonb_build_object('kind','payment','receivable_id',rid,'payable_id',pid,
           'installment_id',part.id,'amount',val,'account_id',account,'method_id',method,'linked_user_id',person,
           'payment_method',code,'payment_date',due,'reason',coalesce(nullif(trim(p->>'description'),''),entry.description),'source','manual'));
        SELECT id INTO STRICT target FROM public.cash_movements WHERE settlement_id=(result->>'settlement_id')::uuid;
        entity := 'cash_movements';
        UPDATE public.finance_entries SET revision=revision+1 WHERE id=entry.id;
    ELSIF op='reverse' THEN
        PERFORM public.reverse_settlement(jsonb_build_object('settlement_id',movement.settlement_id,'source','manual','reason','Estorno pelo Financeiro'));
        entity := 'cash_movements';
        UPDATE public.finance_entries SET revision=revision+1 WHERE id=entry.id;
    END IF;
    IF op='cancel' OR (op='reverse' AND entry.immediate) THEN
        UPDATE public.finance_entries SET canceled_at=now(),revision=revision+1 WHERE id=entry.id;
        UPDATE public.installments SET status='canceled',balance=0 WHERE receivable_id=rid OR payable_id=pid;
        UPDATE public.receivables SET status='canceled',balance=0 WHERE id=rid;
        UPDATE public.payables SET status='canceled',balance=0 WHERE id=pid;
    END IF;
 ELSE RAISE EXCEPTION 'Operação inválida.';
 END IF;
 INSERT INTO public.audit_log(user_id,entity_name,entity_id,action_type,source,payload_before,payload_after)
 VALUES(actor,entity,target,'FINANCE_'||upper(op),'MANUAL_WEB',prior,p);
 result := jsonb_build_object('id',target,'entry_id',entry.id,'entity',entity);
 UPDATE private.finance_requests SET result=cmd.result WHERE id=req;
 RETURN result;
END;
$$;
CREATE FUNCTION public.finance_command(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.finance_command(p)
$$;
REVOKE ALL ON FUNCTION public.finance_command(jsonb),private.finance_command(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.finance_command(jsonb),private.finance_command(jsonb) TO authenticated;


-- A linha de caixa representa uma baixa inteira, inclusive quando ela cobre várias parcelas.
CREATE VIEW public.finance_rows WITH (security_invoker=true) AS
 WITH base AS (
    SELECT c.id,c.direction,c.amount,c.movement_date AS date,c.created_at,c.description,c.account_id,c.method_id,
           c.payment_method,c.linked_user_id,c.user_id,c.reversal_of,c.settlement_id,
           coalesce(c.deal_id,s.deal_id) AS deal_id,c.loan_contract_id,s.receivable_id,s.payable_id,
           NULL::int AS installment_number,NULL::int AS total_installments,NULL::numeric AS original_value,
           CASE WHEN c.reversal_of IS NOT NULL THEN 'reversal'
                WHEN EXISTS(SELECT FROM public.cash_movements r WHERE r.reversal_of=c.id) THEN 'reversed' ELSE 'paid' END AS status
    FROM public.cash_movements c LEFT JOIN public.settlements s ON s.id=c.settlement_id
    UNION ALL
    SELECT i.id,CASE WHEN i.payable_id IS NULL THEN 'IN' ELSE 'OUT' END,i.balance,i.due_date,i.created_at,
           NULL,NULL,NULL,NULL,NULL,i.user_id,NULL,NULL,NULL,NULL,i.receivable_id,i.payable_id,
           i.installment_number,i.total_installments,i.original_value,
           CASE WHEN i.due_date<(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN 'overdue'
                WHEN i.paid_value>0 THEN 'partial' ELSE 'pending' END
    FROM public.installments i WHERE i.status IN ('pending','partially_paid','overdue') AND i.balance>0
 ), linked AS (
    SELECT b.*,coalesce(b.loan_contract_id,r.loan_contract_id) AS loan,
      coalesce(b.deal_id,r.deal_id,a.deal_id) AS deal,coalesce(a.finance_entry_id,r.finance_entry_id) AS entry_id,
      coalesce(r.customer_id,a.customer_id) AS customer
    FROM base b LEFT JOIN public.receivables r ON r.id=b.receivable_id LEFT JOIN public.payables a ON a.id=b.payable_id
 )
 SELECT b.id,b.direction,b.amount,b.date,b.created_at,b.status,b.installment_number,b.total_installments,b.original_value,
    b.installment_number IS NULL AS realized,b.settlement_id,b.user_id,b.entry_id,e.purchase_id,p.number AS purchase_number,
    coalesce(b.description,e.description,CASE WHEN b.loan IS NOT NULL THEN 'Histórico' ELSE 'Venda ou troca' END) AS description,
    coalesce(e.category_id,cat.id) AS category_id,
    CASE WHEN b.installment_number IS NOT NULL THEN e.account_id ELSE b.account_id END AS account_id,
    CASE WHEN b.installment_number IS NOT NULL THEN e.method_id ELSE coalesce(b.method_id,m.id) END AS method_id,
    CASE WHEN b.installment_number IS NOT NULL THEN e.linked_user_id ELSE b.linked_user_id END AS linked_user_id,
    CASE WHEN e.purchase_id IS NOT NULL THEN 'Compra' WHEN b.loan IS NOT NULL THEN 'Histórico'
         WHEN b.deal IS NOT NULL THEN 'Venda ou troca' ELSE 'Avulsa' END AS origin,
    coalesce(cu.name,su.title,su.legal_name,su.document,p.origin) AS party,
    (SELECT min(i.due_date) FROM public.installments i WHERE i.receivable_id=b.receivable_id OR i.payable_id=b.payable_id) AS first_due,
    e.revision,e.notes,e.competence,e.amount AS entry_amount,e.supplier_id,e.customer_id,
    (e.id IS NOT NULL AND NOT EXISTS(SELECT FROM public.settlements st WHERE st.payable_id=b.payable_id OR st.receivable_id=b.receivable_id)) AS editable,
    coalesce(a.paid_amount,r.paid_amount,0) AS paid_amount
 FROM linked b
 LEFT JOIN public.finance_entries e ON e.id=b.entry_id
 LEFT JOIN public.purchases p ON p.id=e.purchase_id
 LEFT JOIN public.payables a ON a.id=b.payable_id
 LEFT JOIN public.receivables r ON r.id=b.receivable_id
 LEFT JOIN public.deals d ON d.id=b.deal
 LEFT JOIN public.customers cu ON cu.id=coalesce(e.customer_id,b.customer,d.customer_id)
 LEFT JOIN public.suppliers su ON su.id=e.supplier_id
 LEFT JOIN public.finance_options cat ON cat.code=CASE WHEN b.deal IS NOT NULL THEN 'sales' ELSE 'general' END
 LEFT JOIN public.finance_options m ON m.code=b.payment_method;

CREATE VIEW public.finance_balances WITH (security_invoker=true) AS
 SELECT a.id,a.opening_balance+coalesce(sum(CASE WHEN c.direction='IN' THEN c.amount ELSE -c.amount END),0) AS balance
 FROM public.finance_options a LEFT JOIN public.cash_movements c ON c.account_id=a.id WHERE a.kind='account' GROUP BY a.id;
REVOKE ALL ON public.purchase_finance,public.finance_rows,public.finance_balances FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_finance,public.finance_rows,public.finance_balances TO authenticated;

CREATE FUNCTION public.finance_page(p jsonb) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH filtered AS MATERIALIZED (
   SELECT f.* FROM public.finance_rows f
   WHERE (p->>'purchase' IS NULL OR f.purchase_id=(p->>'purchase')::uuid)
    AND (p->>'status' IS NULL OR f.status=p->>'status')
    AND (p->>'origin' IS NULL OR f.origin=p->>'origin')
    AND (p->>'from' IS NULL OR f.date >= (p->>'from')::date)
    AND (p->>'to' IS NULL OR f.date <= (p->>'to')::date)
    AND (p->>'account' IS NULL OR coalesce(f.account_id::text,'none')=p->>'account')
    AND (p->>'method' IS NULL OR f.method_id=(p->>'method')::uuid)
    AND (p->>'category' IS NULL OR f.category_id=(p->>'category')::uuid)
    AND (p->>'person' IS NULL OR f.linked_user_id=(p->>'person')::uuid)
    AND (p->>'q' IS NULL OR strpos(lower(concat_ws(' ',f.description,f.party,f.origin,f.purchase_number)),lower(p->>'q'))>0)
 ), tab AS (
   SELECT * FROM filtered WHERE CASE p->>'tab'
    WHEN 'flow' THEN realized
    WHEN 'in' THEN NOT realized AND direction='IN'
    WHEN 'out' THEN NOT realized AND direction='OUT'
    WHEN 'paid' THEN status='paid'
    ELSE true END
 ), page AS (
   SELECT * FROM tab ORDER BY CASE WHEN p->>'tab' IN ('in','out') THEN date END ASC,date DESC,created_at DESC,id
   LIMIT 30 OFFSET greatest(0,coalesce((p->>'page')::int,0))*30::bigint
 )
 SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(page) FROM page),'[]'::jsonb),
  'count',(SELECT count(*) FROM tab),
  'income',coalesce(sum(amount) FILTER(WHERE realized AND direction='IN'),0),
  'expense',coalesce(sum(amount) FILTER(WHERE realized AND direction='OUT'),0),
  'receivable',coalesce(sum(amount) FILTER(WHERE NOT realized AND direction='IN'),0),
  'payable',coalesce(sum(amount) FILTER(WHERE NOT realized AND direction='OUT'),0))
 FROM filtered
$$;
REVOKE ALL ON FUNCTION public.finance_page(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.finance_page(jsonb) TO authenticated;

-- Metadados só são gravados pelo servidor após conferir o objeto no Storage.
GRANT SELECT,INSERT,DELETE ON public.finance_documents TO service_role;
CREATE FUNCTION private.guard_finance_document() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE parent uuid := coalesce(NEW.purchase_id,NEW.entry_id,NEW.movement_id);
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('document:'||parent));
 IF (SELECT count(*) FROM public.finance_documents WHERE purchase_id=NEW.purchase_id OR entry_id=NEW.entry_id OR movement_id=NEW.movement_id)>=10 THEN
   RAISE EXCEPTION 'Limite de 10 anexos atingido.';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_finance_document() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER finance_doc_limit BEFORE INSERT ON public.finance_documents FOR EACH ROW EXECUTE FUNCTION private.guard_finance_document();

CREATE VIEW public.finance_document_list WITH (security_invoker=true) AS
 SELECT d.id,d.name,d.description,d.size,d.user_id,d.created_at,d.entry_id,d.movement_id,
   coalesce(d.purchase_id,e.purchase_id) AS purchase_id,coalesce(c.description,e.description) AS source,
   coalesce(u.full_name,u.email) AS author
 FROM public.finance_documents d
 LEFT JOIN public.cash_movements c ON c.id=d.movement_id
 LEFT JOIN public.settlements s ON s.id=c.settlement_id
 LEFT JOIN public.payables b ON b.id=s.payable_id
 LEFT JOIN public.finance_entries e ON e.id=coalesce(d.entry_id,b.finance_entry_id)
 LEFT JOIN public.profiles u ON u.id=d.user_id;
REVOKE ALL ON public.finance_document_list FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.finance_document_list TO authenticated;
