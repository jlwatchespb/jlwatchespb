-- O caixa original e as alocações de pagamentos continuam imutáveis. A classificação
-- efetiva é por movimento/parcela. O estorno usa a mesma conta da linha corrigida.
ALTER TABLE public.finance_entries ADD COLUMN superseded_by uuid REFERENCES public.finance_entries;
CREATE UNIQUE INDEX finance_replacement ON public.finance_entries(superseded_by) WHERE superseded_by IS NOT NULL;

CREATE TABLE public.finance_row_details (
    movement_id uuid REFERENCES public.cash_movements ON DELETE CASCADE,
    installment_id uuid REFERENCES public.installments ON DELETE CASCADE,
    row_id uuid GENERATED ALWAYS AS (coalesce(movement_id,installment_id)) STORED PRIMARY KEY,
    version int NOT NULL DEFAULT 1,
    posted_on date CHECK (isfinite(posted_on)),
    description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 240),
    notes text CHECK(length(notes)<=2000),
    competence date CHECK(isfinite(competence)),
    category_id uuid NOT NULL REFERENCES public.finance_options,
    method_id uuid REFERENCES public.finance_options,
    account_id uuid REFERENCES public.finance_options,
    linked_user_id uuid REFERENCES public.profiles,
    customer_id uuid REFERENCES public.customers,
    supplier_id uuid REFERENCES public.suppliers,
    CHECK(num_nonnulls(movement_id,installment_id)=1),
    CHECK(customer_id IS NULL OR supplier_id IS NULL)
);
ALTER TABLE public.finance_row_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_row_details FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.finance_row_details TO authenticated;
CREATE POLICY store_select ON public.finance_row_details FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE INDEX finance_details_movement ON public.finance_row_details(movement_id);
CREATE INDEX finance_details_installment ON public.finance_row_details(installment_id);
CREATE INDEX finance_details_account ON public.finance_row_details(account_id);
CREATE INDEX finance_details_method ON public.finance_row_details(method_id);
CREATE INDEX finance_details_category ON public.finance_row_details(category_id);
CREATE INDEX finance_details_person ON public.finance_row_details(linked_user_id);
CREATE INDEX finance_details_customer ON public.finance_row_details(customer_id);
CREATE INDEX finance_details_supplier ON public.finance_row_details(supplier_id);

-- A linha de caixa representa uma baixa inteira, inclusive quando ela cobre várias parcelas.
CREATE OR REPLACE VIEW public.finance_rows WITH (security_invoker=true) AS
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
 SELECT b.id,b.direction,b.amount,CASE WHEN b.reversal_of IS NULL THEN coalesce(x.posted_on,b.date) ELSE b.date END AS date,b.created_at,b.status,b.installment_number,b.total_installments,b.original_value,
    b.installment_number IS NULL AS realized,b.settlement_id,b.user_id,b.entry_id,e.purchase_id,p.number AS purchase_number,
    coalesce(CASE WHEN b.reversal_of IS NULL THEN x.description END,b.description,e.description,CASE WHEN b.loan IS NOT NULL THEN 'Histórico' ELSE 'Venda ou troca' END) AS description,
    coalesce(x.category_id,e.category_id,cat.id) AS category_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.account_id WHEN b.installment_number IS NOT NULL THEN e.account_id ELSE b.account_id END AS account_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.method_id WHEN b.installment_number IS NOT NULL THEN e.method_id ELSE coalesce(b.method_id,m.id) END AS method_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.linked_user_id WHEN b.installment_number IS NOT NULL THEN e.linked_user_id ELSE b.linked_user_id END AS linked_user_id,
    CASE WHEN e.purchase_id IS NOT NULL THEN 'Compra' WHEN b.loan IS NOT NULL THEN 'Histórico'
         WHEN b.deal IS NOT NULL THEN 'Venda ou troca' ELSE 'Avulsa' END AS origin,
    coalesce(cu.name,su.title,su.legal_name,su.document,CASE WHEN x.row_id IS NULL THEN p.origin END) AS party,
    (SELECT min(i.due_date) FROM public.installments i WHERE i.receivable_id=b.receivable_id OR i.payable_id=b.payable_id) AS first_due,
    coalesce(e.revision,x.version,0) AS revision,
    CASE WHEN x.row_id IS NOT NULL THEN x.notes ELSE e.notes END AS notes,
    CASE WHEN x.row_id IS NOT NULL THEN x.competence ELSE coalesce(e.competence,d.deal_date) END AS competence,
    e.amount AS entry_amount,party.supplier_id,party.customer_id,
    (e.id IS NOT NULL AND NOT EXISTS(SELECT FROM public.settlements st WHERE st.payable_id=b.payable_id OR st.receivable_id=b.receivable_id)) AS editable,
    coalesce(a.paid_amount,r.paid_amount,0) AS paid_amount,
    e.immediate AS entry_immediate,
    (b.loan IS NULL AND d.status IS DISTINCT FROM 'cancelada' AND b.status NOT IN ('reversal','reversed') AND e.canceled_at IS NULL) AS can_edit
 FROM linked b
 LEFT JOIN public.finance_row_details x ON x.row_id=coalesce(b.reversal_of,b.id)
 LEFT JOIN public.finance_entries e ON e.id=b.entry_id
 LEFT JOIN public.purchases p ON p.id=e.purchase_id
 LEFT JOIN public.payables a ON a.id=b.payable_id
 LEFT JOIN public.receivables r ON r.id=b.receivable_id
 LEFT JOIN public.deals d ON d.id=b.deal
 CROSS JOIN LATERAL (SELECT
    CASE WHEN x.row_id IS NOT NULL THEN x.customer_id ELSE coalesce(e.customer_id,b.customer,d.customer_id) END AS customer_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.supplier_id ELSE e.supplier_id END AS supplier_id) party
 LEFT JOIN public.customers cu ON cu.id=party.customer_id
 LEFT JOIN public.suppliers su ON su.id=party.supplier_id
 LEFT JOIN public.finance_options cat ON cat.code=CASE WHEN b.deal IS NOT NULL THEN 'sales' ELSE 'general' END
 LEFT JOIN public.finance_options m ON m.code=b.payment_method
 WHERE e.superseded_by IS NULL;

CREATE OR REPLACE VIEW public.finance_balances WITH (security_invoker=true) AS
 SELECT a.id,a.opening_balance+coalesce(sum(CASE WHEN c.direction='IN' THEN c.amount ELSE -c.amount END),0) AS balance
 FROM public.finance_options a LEFT JOIN (
    SELECT c.direction,c.amount,coalesce(x.account_id,c.account_id) AS account_id
    FROM public.cash_movements c LEFT JOIN public.finance_row_details x ON x.row_id=coalesce(c.reversal_of,c.id)
 ) c ON c.account_id=a.id WHERE a.kind='account' GROUP BY a.id;

-- Se a parcela teve sua própria classificação, congelá-la também na baixa.
-- A conta, o pagador e o método vêm do formulário da baixa.
CREATE FUNCTION private.copy_installment_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    INSERT INTO public.finance_row_details(movement_id,description,notes,competence,category_id,
        method_id,account_id,linked_user_id,customer_id,supplier_id)
    SELECT NEW.id,x.description,x.notes,x.competence,x.category_id,
           NEW.method_id,NEW.account_id,NEW.linked_user_id,x.customer_id,x.supplier_id
    FROM public.finance_row_details x
    WHERE x.installment_id=(SELECT min(p.installment_id::text)::uuid FROM public.payments p
          WHERE p.settlement_id=NEW.settlement_id HAVING count(*)=1);
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.copy_installment_details() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER finance_copy_installment AFTER INSERT ON public.cash_movements
    FOR EACH ROW WHEN (NEW.settlement_id IS NOT NULL AND NEW.reversal_of IS NULL)
    EXECUTE FUNCTION private.copy_installment_details();

-- Uma edição é atômica, inclusive quando é preciso substituir o lançamento.
CREATE FUNCTION private.edit_finance_transaction(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
<<edit>>
DECLARE
    actor uuid := auth.uid();
    req uuid := (p->>'request_id')::uuid;
    target uuid := (p->>'row_id')::uuid;
    current_row public.finance_rows;
    entry public.finance_entries;
    rid uuid;
    pid uuid;
    result jsonb;
    old_entry uuid;
    new_entry uuid;
    account uuid := (p->>'account_id')::uuid;
    method uuid := (p->>'method_id')::uuid;
    category uuid := (p->>'category_id')::uuid;
    payer uuid := (p->>'linked_user_id')::uuid;
    client uuid := (p->>'customer_id')::uuid;
    supplier uuid := (p->>'supplier_id')::uuid;
    posted date := (p->>'date')::date;
    competence_date date := (p->>'competence')::date;
    value_brl numeric := (p->>'amount')::numeric;
    num int := (p->>'count')::int;
    memo text := trim(p->>'description');
    whole boolean;
    replace_entry boolean;
    audit_target uuid;
    audit_entity text;
    changed text[];
    previous_parts jsonb;
    matched int;
    delta numeric;
BEGIN
    IF actor IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
    END IF;
    IF req IS NULL OR target IS NULL OR coalesce(p->>'action','') NOT IN ('edit','redistribute') THEN
        RAISE EXCEPTION 'Operação incompleta.';
    END IF;
    INSERT INTO private.finance_requests(id,actor,payload) VALUES(req,actor,p) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
        SELECT r.result INTO result FROM private.finance_requests r WHERE r.id=req AND r.actor=edit.actor AND r.payload=p;
        IF NOT FOUND THEN RAISE EXCEPTION 'Operação já registrada. Atualize a tela.'; END IF;
        RETURN result;
    END IF;

    SELECT * INTO current_row FROM public.finance_rows WHERE id=target;
    IF NOT FOUND THEN RAISE EXCEPTION 'A transação mudou. Atualize a lista.'; END IF;
    old_entry := current_row.entry_id;
    IF current_row.purchase_id IS NOT NULL THEN
        PERFORM 1 FROM public.purchases WHERE id=current_row.purchase_id FOR UPDATE;
        IF NOT FOUND OR EXISTS(SELECT FROM public.purchase_finance WHERE id=current_row.purchase_id AND stage='cancelado') THEN
            RAISE EXCEPTION 'Pedido indisponível para edição.';
        END IF;
    END IF;
    IF old_entry IS NOT NULL THEN
        SELECT * INTO STRICT entry FROM public.finance_entries WHERE id=old_entry FOR UPDATE;
    END IF;
    IF current_row.settlement_id IS NOT NULL THEN
        SELECT s.payable_id,s.receivable_id INTO pid,rid FROM public.settlements s WHERE s.id=current_row.settlement_id;
    ELSIF NOT current_row.realized THEN
        SELECT i.payable_id,i.receivable_id INTO pid,rid FROM public.installments i WHERE i.id=target;
    END IF;
    IF pid IS NOT NULL THEN PERFORM 1 FROM public.payables WHERE id=pid FOR UPDATE; END IF;
    IF rid IS NOT NULL THEN PERFORM 1 FROM public.receivables WHERE id=rid FOR UPDATE; END IF;
    IF current_row.realized THEN
        PERFORM 1 FROM public.cash_movements WHERE id=target FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.installments WHERE id=target FOR UPDATE;
    END IF;
    SELECT * INTO current_row FROM public.finance_rows WHERE id=target;
    IF NOT FOUND OR current_row.revision IS DISTINCT FROM (p->>'revision')::int
       OR current_row.date IS DISTINCT FROM (p->>'previous_date')::date
       OR current_row.amount IS DISTINCT FROM (p->>'previous_amount')::numeric THEN
        RAISE EXCEPTION 'A transação mudou. Atualize a lista antes de editar.';
    END IF;
    IF NOT current_row.can_edit THEN RAISE EXCEPTION 'Esta transação não permite edição.'; END IF;
    IF p->>'action'='redistribute' THEN
        IF pid IS NULL AND rid IS NULL OR jsonb_typeof(p->'parts') IS DISTINCT FROM 'array'
           OR jsonb_array_length(p->'parts') NOT BETWEEN 1 AND 120 THEN
           RAISE EXCEPTION 'Escolha as parcelas pendentes deste título.';
        END IF;
        PERFORM 1 FROM public.installments i
        WHERE i.payable_id=pid OR i.receivable_id=rid ORDER BY i.id FOR UPDATE;
        -- Só as linhas selecionadas e ainda intactas podem participar da redistribuição.
        WITH edits AS (
            SELECT * FROM jsonb_to_recordset(p->'parts') AS d(id uuid,amount numeric,due date,previous numeric,previous_due date)
        )
        SELECT count(DISTINCT i.id),sum(d.amount-i.original_value),
               jsonb_agg(jsonb_build_object('id',i.id,'amount',i.original_value,'due',i.due_date))
        INTO matched,delta,previous_parts
        FROM edits d JOIN public.installments i ON i.id=d.id
        WHERE (i.payable_id=pid OR i.receivable_id=rid) AND i.status IN ('pending','overdue')
          AND i.balance=i.original_value AND i.original_value=d.previous AND i.due_date=d.previous_due
          AND d.amount>0 AND d.amount<1e10 AND d.amount=round(d.amount,2) AND isfinite(d.due)
          AND NOT EXISTS (SELECT FROM public.payments WHERE installment_id=i.id)
          AND NOT EXISTS (SELECT FROM public.adjustments WHERE installment_id=i.id);
        IF matched<>jsonb_array_length(p->'parts') THEN
            RAISE EXCEPTION 'Revise os valores e datas. Uma das parcelas mudou ou já tem baixa.';
        END IF;
        IF delta IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'A soma deve preservar o valor em aberto.'; END IF;
        UPDATE public.installments i SET due_date=d.due,original_value=d.amount,balance=d.amount,
             status=CASE WHEN d.due<(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN 'overdue' ELSE 'pending' END
        FROM jsonb_to_recordset(p->'parts') AS d(id uuid,amount numeric,due date) WHERE i.id=d.id;
        UPDATE public.finance_entries SET revision=revision+1 WHERE id=old_entry;
        INSERT INTO public.audit_log(user_id,entity_name,entity_id,action_type,source,payload_before,payload_after)
        VALUES(actor,CASE WHEN old_entry IS NOT NULL THEN 'finance_entries' ELSE 'installments' END,
               coalesce(old_entry,target),'FINANCE_DISTRIBUTE','MANUAL_WEB',previous_parts,p);
        result:=jsonb_build_object('entity','installments','id',target,'entry_id',old_entry);
        UPDATE private.finance_requests SET result=edit.result WHERE id=req;
        RETURN result;
    END IF;
    IF current_row.purchase_id IS DISTINCT FROM (p->>'purchase_id')::uuid
       OR current_row.realized IS DISTINCT FROM (p->>'immediate')::boolean THEN
        RAISE EXCEPTION 'Não é possível alterar a origem ou a situação da transação.';
    END IF;
    IF memo IS NULL OR length(memo) NOT BETWEEN 1 AND 240 OR length(p->>'notes')>2000 THEN
        RAISE EXCEPTION 'Confira a descrição e as observações.';
    END IF;
    IF posted IS NULL OR NOT isfinite(posted) OR (current_row.realized AND posted>(now() AT TIME ZONE 'America/Sao_Paulo')::date)
       OR NOT isfinite(competence_date) OR (old_entry IS NOT NULL AND competence_date IS NULL) THEN
        RAISE EXCEPTION 'Confira a data e a competência.';
    END IF;
    IF old_entry IS NULL AND current_row.competence IS DISTINCT FROM competence_date THEN
        RAISE EXCEPTION 'A competência pertence ao documento de origem.';
    END IF;
    IF value_brl IS NULL OR value_brl<=0 OR value_brl>=1e10 OR round(value_brl,2)<>value_brl OR
       num IS NULL OR num NOT BETWEEN 1 AND 120 OR num>value_brl*100 OR
       p->>'direction' IS NULL OR p->>'direction' NOT IN ('IN','OUT') THEN
        RAISE EXCEPTION 'Confira o valor, o tipo e a quantidade de parcelas.';
    END IF;
    IF client IS NOT NULL AND supplier IS NOT NULL THEN RAISE EXCEPTION 'Escolha um cliente ou um fornecedor.'; END IF;
    IF (client IS DISTINCT FROM current_row.customer_id AND client IS NOT NULL AND NOT EXISTS (
         SELECT FROM public.customers WHERE id=client AND is_active)) OR
       (supplier IS DISTINCT FROM current_row.supplier_id AND supplier IS NOT NULL AND NOT EXISTS (
         SELECT FROM public.suppliers WHERE id=supplier AND is_active)) THEN
        RAISE EXCEPTION 'Escolha um cadastro ativo.';
    END IF;
    IF payer IS NOT NULL AND payer IS DISTINCT FROM current_row.linked_user_id AND NOT EXISTS (
        SELECT FROM public.profiles WHERE id=payer AND is_active AND removed_at IS NULL) THEN
        RAISE EXCEPTION 'Selecione um usuário pagador ativo.';
    END IF;
    IF (account IS DISTINCT FROM current_row.account_id AND NOT EXISTS (
        SELECT FROM public.finance_options WHERE id=account AND kind='account' AND active)) OR
       (method IS DISTINCT FROM current_row.method_id AND NOT EXISTS (
        SELECT FROM public.finance_options WHERE id=method AND kind='method' AND active)) OR
       (category IS DISTINCT FROM current_row.category_id AND NOT EXISTS (
        SELECT FROM public.finance_options WHERE id=category AND kind='category' AND active)) THEN
        RAISE EXCEPTION 'Selecione conta, método e categoria ativos.';
    END IF;

    whole := current_row.editable AND NOT current_row.realized;
    IF NOT whole AND num<>1 THEN RAISE EXCEPTION 'A quantidade de parcelas está protegida.'; END IF;
    IF current_row.direction<>p->>'direction' AND (current_row.purchase_id IS NOT NULL OR old_entry IS NULL
        OR NOT (whole OR coalesce(entry.immediate,false))) THEN
        RAISE EXCEPTION 'Não é possível trocar o tipo desta transação.';
    END IF;
    IF NOT whole AND value_brl<>current_row.amount AND NOT coalesce(entry.immediate,false) THEN
        RAISE EXCEPTION 'O valor vinculado a uma venda ou baixa não pode ser alterado isoladamente.';
    END IF;
    replace_entry := current_row.direction<>p->>'direction' OR
        (current_row.realized AND value_brl<>current_row.amount);
    IF replace_entry AND NOT coalesce((p->>'confirm_replacement')::boolean,false) THEN
        RAISE EXCEPTION 'Confirme a substituição do lançamento antes de salvar.';
    END IF;
    SELECT array_agg(k ORDER BY k) INTO changed FROM (VALUES
        ('Tipo',current_row.direction<>p->>'direction'),
        ('Valor',value_brl IS DISTINCT FROM CASE WHEN whole THEN entry.amount ELSE current_row.amount END),
        ('Conta',account IS DISTINCT FROM current_row.account_id),
        ('Forma de pagamento',method IS DISTINCT FROM current_row.method_id),
        ('Categoria',category IS DISTINCT FROM current_row.category_id),
        ('Usuário pagador',payer IS DISTINCT FROM current_row.linked_user_id),
        ('Contraparte',client IS DISTINCT FROM current_row.customer_id OR supplier IS DISTINCT FROM current_row.supplier_id),
        ('Data',posted IS DISTINCT FROM CASE WHEN whole THEN current_row.first_due ELSE current_row.date END),
        ('Competência',competence_date IS DISTINCT FROM current_row.competence),
        ('Descrição',memo IS DISTINCT FROM current_row.description),
        ('Observações',coalesce(p->>'notes','')<>coalesce(current_row.notes,'')),
        ('Parcelas',whole AND current_row.total_installments<>num)
    ) diff(k,modified) WHERE modified;
    audit_target := coalesce(old_entry,target);
    audit_entity := CASE WHEN old_entry IS NOT NULL THEN 'finance_entries'
                         WHEN current_row.realized THEN 'cash_movements' ELSE 'installments' END;
    IF replace_entry THEN
        -- O valor/tipo de um avulso (ou valor de um pagamento imediato do pedido)
        -- só muda por estorno e reposição. Qualquer falha desfaz a operação inteira.
        IF current_row.realized THEN
            PERFORM private.finance_command(jsonb_build_object('action','reverse','id',target,'request_id',gen_random_uuid()));
        ELSE
            PERFORM private.finance_command(jsonb_build_object('action','cancel','id',old_entry,'revision',entry.revision,'request_id',gen_random_uuid()));
        END IF;
        result := private.finance_command(p||jsonb_build_object('action','create','id',NULL,'request_id',gen_random_uuid()));
        new_entry := (result->>'entry_id')::uuid;
        UPDATE public.finance_entries SET superseded_by=new_entry WHERE id=old_entry;
        UPDATE public.finance_documents SET entry_id=new_entry WHERE entry_id=old_entry;
        IF current_row.realized THEN
            UPDATE public.finance_documents SET movement_id=(result->>'id')::uuid WHERE movement_id=target;
        END IF;
        audit_target := new_entry;
    ELSIF whole AND (num<>current_row.total_installments OR posted<>current_row.first_due OR value_brl<>entry.amount) THEN
        -- Sem baixas, a rotina original já valida o limite do pedido e divide os centavos.
        result := private.finance_command(p||jsonb_build_object('action','edit','id',old_entry,'request_id',gen_random_uuid(),'changed_fields',changed));
    ELSIF whole THEN
        UPDATE public.finance_entries SET description=memo,notes=p->>'notes',category_id=category,
            linked_user_id=payer,account_id=account,method_id=method,competence=competence_date,
            supplier_id=supplier,customer_id=client,revision=revision+1 WHERE id=old_entry;
        result := jsonb_build_object('entity','finance_entries','id',old_entry,'entry_id',old_entry);
    ELSE
        IF NOT current_row.realized AND current_row.date<>posted THEN
            PERFORM public.reschedule_installment(jsonb_build_object('installment_id',target,'new_due_date',posted,'source','manual'));
        END IF;
        INSERT INTO public.finance_row_details AS existing(movement_id,installment_id,posted_on,description,notes,
              competence,account_id,method_id,category_id,linked_user_id,customer_id,supplier_id)
        VALUES(CASE WHEN current_row.realized THEN target END,CASE WHEN NOT current_row.realized THEN target END,
              CASE WHEN current_row.realized THEN posted END,memo,p->>'notes',competence_date,account,method,category,payer,client,supplier)
        ON CONFLICT (row_id) DO UPDATE SET version=existing.version+1,posted_on=excluded.posted_on,
            description=excluded.description,notes=excluded.notes,competence=excluded.competence,
            account_id=excluded.account_id,method_id=excluded.method_id,category_id=excluded.category_id,
            linked_user_id=excluded.linked_user_id,customer_id=excluded.customer_id,supplier_id=excluded.supplier_id;
        IF old_entry IS NOT NULL THEN
            UPDATE public.finance_entries SET revision=revision+1 WHERE id=old_entry;
        END IF;
        result := CASE WHEN current_row.realized THEN jsonb_build_object('entity','cash_movements','id',target,'entry_id',old_entry)
                  WHEN old_entry IS NOT NULL THEN jsonb_build_object('entity','finance_entries','id',old_entry,'entry_id',old_entry)
                  ELSE jsonb_build_object('entity','installments','id',target) END;
    END IF;

    IF old_entry IS NOT NULL AND NOT whole AND coalesce((p->>'apply_category')::boolean,false) THEN
        INSERT INTO public.finance_row_details AS existing(installment_id,description,notes,competence,
            account_id,method_id,category_id,linked_user_id,customer_id,supplier_id)
        SELECT f.id,f.description,f.notes,f.competence,f.account_id,f.method_id,category,f.linked_user_id,f.customer_id,f.supplier_id
        FROM public.finance_rows f WHERE f.entry_id=old_entry AND NOT f.realized AND f.id<>target
        ON CONFLICT (row_id) DO UPDATE SET category_id=excluded.category_id,version=existing.version+1;
        changed := array_append(changed,'Categoria das parcelas em aberto');
    END IF;
    IF replace_entry OR NOT (whole AND (num<>current_row.total_installments OR posted<>current_row.first_due OR value_brl<>entry.amount)) THEN
        INSERT INTO public.audit_log(user_id,entity_name,entity_id,action_type,source,payload_before,payload_after)
        VALUES(actor,audit_entity,audit_target,CASE WHEN replace_entry THEN 'FINANCE_REPLACE' ELSE 'FINANCE_EDIT' END,
          'MANUAL_WEB',to_jsonb(current_row),p||jsonb_build_object('changed_fields',changed,'result',result));
    END IF;
    UPDATE private.finance_requests SET result=edit.result WHERE id=req;
    RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.edit_finance_transaction(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.edit_finance_transaction(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.finance_command(p jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN p->>'action' IN ('edit','redistribute') AND p ? 'row_id' THEN private.edit_finance_transaction(p)
             ELSE private.finance_command(p) END
$$;
-- A trilha de uma substituição inclui as edições dos lançamentos anteriores.
CREATE VIEW public.finance_change_history WITH (security_invoker=true) AS
 WITH RECURSIVE lineage(original_id,successor) AS (
    SELECT id,superseded_by FROM public.finance_entries WHERE superseded_by IS NOT NULL
    UNION ALL
    SELECT l.original_id,e.superseded_by FROM lineage l JOIN public.finance_entries e ON e.id=l.successor
    WHERE e.superseded_by IS NOT NULL
 )
 SELECT coalesce(l.successor,a.entity_id) AS entity_id,a.user_id,a.created_at,a.action_type,
        a.payload_after->'changed_fields' AS fields,
        CASE WHEN a.action_type='FINANCE_REPLACE' THEN coalesce(a.payload_before->>'entry_amount',a.payload_before->>'amount') END AS before_amount,
        CASE WHEN a.action_type='FINANCE_REPLACE' THEN a.payload_after->>'amount' END AS after_amount
 FROM public.audit_log a
 LEFT JOIN (SELECT l.* FROM lineage l JOIN public.finance_entries e ON e.id=l.successor AND e.superseded_by IS NULL) l
    ON l.original_id=a.entity_id
 WHERE a.action_type IN ('FINANCE_EDIT','FINANCE_CANCEL','FINANCE_REPLACE','FINANCE_DISTRIBUTE')
   -- O cancelamento interno de uma substituição já aparece como substituição.
   AND NOT (a.action_type='FINANCE_CANCEL' AND l.original_id IS NOT NULL);
REVOKE ALL ON public.finance_change_history FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.finance_change_history TO authenticated;

CREATE OR REPLACE VIEW public.finance_document_list WITH (security_invoker=true) AS
 SELECT d.id,d.name,d.description,d.size,d.user_id,d.created_at,d.entry_id,d.movement_id,
   coalesce(d.purchase_id,e.purchase_id) AS purchase_id,coalesce(x.description,c.description,e.description) AS source,
   coalesce(u.full_name,u.email) AS author
 FROM public.finance_documents d
 LEFT JOIN public.cash_movements c ON c.id=d.movement_id
 LEFT JOIN public.finance_row_details x ON x.row_id=c.id
 LEFT JOIN public.settlements s ON s.id=c.settlement_id
 LEFT JOIN public.payables b ON b.id=s.payable_id
 LEFT JOIN public.finance_entries e ON e.id=coalesce(d.entry_id,b.finance_entry_id)
 LEFT JOIN public.profiles u ON u.id=d.user_id;
NOTIFY pgrst, 'reload schema';
