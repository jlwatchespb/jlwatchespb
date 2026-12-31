-- Acréscimos e descontos, plano de conta, centro de custo, dados do documento, taxa de cartão,
-- parcelas com valor e vencimento próprios no cadastro e reparcelamento do que está em aberto.

-- 1. Cadastros. O plano de conta tem natureza: receita (IN) ou despesa (OUT).
ALTER TABLE public.finance_options DROP CONSTRAINT finance_options_kind_check;
ALTER TABLE public.finance_options
    ADD CONSTRAINT finance_options_kind_check CHECK (kind IN ('account','category','method','chart','cost_center','document_type')),
    ADD COLUMN direction text CHECK (direction IN ('IN','OUT')),
    ADD CONSTRAINT finance_options_direction CHECK ((kind='chart')=(direction IS NOT NULL));
INSERT INTO public.finance_options(kind,name,direction) VALUES
 ('chart','Receita de vendas','IN'),('chart','Outras receitas','IN'),
 ('chart','Compra de mercadorias','OUT'),('chart','Importação e frete','OUT'),('chart','Despesas com vendas','OUT'),
 ('chart','Despesas administrativas','OUT'),('chart','Despesas com pessoal','OUT'),('chart','Despesas financeiras','OUT'),
 ('chart','Impostos e taxas','OUT'),
 ('cost_center','Administrativo',NULL),('cost_center','Comercial',NULL),
 ('document_type','NF-e',NULL),('document_type','NFS-e',NULL),('document_type','NFC-e',NULL),('document_type','Fatura',NULL),
 ('document_type','Boleto',NULL),('document_type','Recibo',NULL),('document_type','Comprovante',NULL),
 ('document_type','Contrato',NULL),('document_type','Outro documento',NULL);

-- A posição na lista é a quantidade de parcelas: fees[3] é a taxa em 3x. NULL é uma faixa que a bandeira não aceita.
CREATE TABLE public.finance_card_brands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
    account_id uuid NOT NULL REFERENCES public.finance_options,
    method_id uuid NOT NULL REFERENCES public.finance_options,
    fees numeric(7,4)[] NOT NULL CHECK (array_ndims(fees)=1 AND cardinality(fees)<=24
        AND cardinality(array_remove(fees,NULL))>0 AND 0 <= ALL(fees) AND 100 > ALL(fees)),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX finance_brand_names ON public.finance_card_brands(account_id,method_id,lower(name));
CREATE INDEX finance_brand_method ON public.finance_card_brands(method_id);

-- 2. Classificação e documento, no lançamento e na linha que tem classificação própria.
-- document: {type_id,number,series,issued_on,amount,key,notes}, montado por private.finance_document.
ALTER TABLE public.finance_entries
    ADD COLUMN chart_id uuid REFERENCES public.finance_options,
    ADD COLUMN cost_center_id uuid REFERENCES public.finance_options,
    ADD COLUMN document jsonb CHECK (jsonb_typeof(document)='object');
ALTER TABLE public.finance_row_details
    ADD COLUMN chart_id uuid REFERENCES public.finance_options,
    ADD COLUMN cost_center_id uuid REFERENCES public.finance_options,
    ADD COLUMN document jsonb CHECK (jsonb_typeof(document)='object');
CREATE INDEX finance_chart ON public.finance_entries(chart_id);
CREATE INDEX finance_cost_center ON public.finance_entries(cost_center_id);
CREATE INDEX finance_details_chart ON public.finance_row_details(chart_id);
CREATE INDEX finance_details_cost_center ON public.finance_row_details(cost_center_id);

-- 3. Acréscimos e descontos.
-- Na parcela em aberto: o acréscimo aumenta o valor cobrado (original_value) e o desconto é um abatimento.
-- Na baixa: só desconto. O título é quitado pelo valor cobrado e o caixa registra o líquido.
ALTER TABLE public.installments ADD COLUMN added_value numeric(12,2) NOT NULL DEFAULT 0
    CHECK (added_value>=0 AND added_value<original_value);
CREATE TABLE public.finance_adjustments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles,
    installment_id uuid REFERENCES public.installments ON DELETE CASCADE,
    movement_id uuid REFERENCES public.cash_movements ON DELETE CASCADE,
    settlement_id uuid REFERENCES public.settlements,
    kind text NOT NULL CHECK (kind IN ('interest','fine','surcharge','discount','fee')),
    mode text NOT NULL CHECK (mode IN ('fixed','percent')),
    informed numeric(14,4) NOT NULL CHECK (informed>=0 AND informed<'Infinity'),
    amount numeric(12,2) NOT NULL CHECK (amount>=0 AND amount<'Infinity'),
    brand_id uuid REFERENCES public.finance_card_brands,
    card_installments int CHECK (card_installments BETWEEN 1 AND 24),
    created_at timestamptz NOT NULL DEFAULT now(),
    removed_at timestamptz,
    removed_by uuid REFERENCES public.profiles,
    CHECK (num_nonnulls(installment_id,movement_id)=1),
    CHECK (amount>0 OR brand_id IS NOT NULL),
    CHECK ((brand_id IS NULL)=(card_installments IS NULL) AND (brand_id IS NULL OR kind='fee')),
    CHECK (movement_id IS NULL OR kind IN ('discount','fee'))
);
CREATE INDEX finance_lines_installment ON public.finance_adjustments(installment_id);
CREATE INDEX finance_lines_movement ON public.finance_adjustments(movement_id);
CREATE INDEX finance_lines_settlement ON public.finance_adjustments(settlement_id);
CREATE INDEX finance_lines_brand ON public.finance_adjustments(brand_id);
CREATE INDEX finance_lines_author ON public.finance_adjustments(user_id);
CREATE INDEX finance_lines_removed_by ON public.finance_adjustments(removed_by);

-- O caixa não é alterado: corrigir o líquido estorna a baixa e registra outra. O par antigo sai das listas.
ALTER TABLE public.settlements ADD COLUMN replaced boolean NOT NULL DEFAULT false;
ALTER TABLE public.cash_movements ADD COLUMN replaced_by uuid REFERENCES public.cash_movements;
CREATE INDEX cash_replaced ON public.cash_movements(replaced_by) WHERE replaced_by IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['finance_card_brands','finance_adjustments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY store_select ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_active_member()))',t);
 END LOOP;
END $$;

-- Desconto e acréscimo mudam o que se paga, não o custo do pedido coberto pelo título.
CREATE OR REPLACE VIEW public.purchase_finance WITH (security_invoker=true) AS
 SELECT p.id,p.number,p.supplier_id,p.origin,s.stage,tot.cost,fin.paid,fin.pending,
        tot.cost-fin.paid-fin.adjusted AS remaining, tot.cost-fin.paid-fin.adjusted-fin.pending AS available
 FROM public.purchases p JOIN public.purchase_statuses s ON s.code=p.status
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(i.quantity*(round(i.unit_value*p.exchange_rate,2)+round(i.service_value*p.exchange_rate,2)
      +round(i.freight_value*p.exchange_rate,2)+i.import_tax)),0) AS cost
   FROM public.purchase_items i WHERE i.purchase_id=p.id
 ) tot
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(b.paid_amount),0) AS paid, coalesce(sum(b.balance),0) AS pending,
          coalesce(sum(b.adjusted_amount-(SELECT coalesce(sum(i.added_value),0) FROM public.installments i
             WHERE i.payable_id=b.id AND i.status<>'canceled')),0) AS adjusted
   FROM public.finance_entries e JOIN public.payables b ON b.finance_entry_id=e.id
   WHERE e.purchase_id=p.id AND e.canceled_at IS NULL
 ) fin;

-- As rotinas abaixo são as mesmas de antes, com os campos novos.
CREATE OR REPLACE VIEW public.finance_rows WITH (security_invoker=true) AS
 WITH base AS (
    SELECT c.id,c.direction,c.amount,c.movement_date AS date,c.created_at,c.description,c.account_id,c.method_id,
           c.payment_method,c.linked_user_id,c.user_id,c.reversal_of,c.settlement_id,
           coalesce(c.deal_id,s.deal_id) AS deal_id,c.loan_contract_id,s.receivable_id,s.payable_id,
           NULL::int AS installment_number,NULL::int AS total_installments,NULL::numeric AS original_value,
           CASE WHEN c.reversal_of IS NOT NULL THEN 'reversal'
                WHEN EXISTS(SELECT FROM public.cash_movements r WHERE r.reversal_of=c.id) THEN 'reversed' ELSE 'paid' END AS status
    FROM public.cash_movements c LEFT JOIN public.settlements s ON s.id=c.settlement_id
    WHERE c.replaced_by IS NULL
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
    coalesce(cu.name,su.title,su.legal_name,su.document,party.name,CASE WHEN x.row_id IS NULL THEN p.origin END) AS party,
    (SELECT min(i.due_date) FROM public.installments i WHERE i.receivable_id=b.receivable_id OR i.payable_id=b.payable_id) AS first_due,
    coalesce(e.revision,x.version,0) AS revision,
    CASE WHEN x.row_id IS NOT NULL THEN x.notes ELSE e.notes END AS notes,
    CASE WHEN x.row_id IS NOT NULL THEN x.competence ELSE coalesce(e.competence,d.deal_date) END AS competence,
    e.amount AS entry_amount,party.supplier_id,party.customer_id,
    (e.id IS NOT NULL AND NOT EXISTS(SELECT FROM public.settlements st WHERE st.payable_id=b.payable_id OR st.receivable_id=b.receivable_id)
       AND NOT EXISTS(SELECT FROM public.installments i WHERE (i.payable_id=b.payable_id OR i.receivable_id=b.receivable_id) AND i.added_value>0)) AS editable,
    coalesce(a.paid_amount,r.paid_amount,0) AS paid_amount,
    e.immediate AS entry_immediate,
    (b.loan IS NULL AND d.status IS DISTINCT FROM 'cancelada' AND b.status NOT IN ('reversal','reversed') AND e.canceled_at IS NULL) AS can_edit,
    party.name AS party_name,party.document AS party_document,
    CASE WHEN x.row_id IS NOT NULL THEN x.chart_id ELSE e.chart_id END AS chart_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.cost_center_id ELSE e.cost_center_id END AS cost_center_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.document ELSE e.document END AS document,
    -- Na baixa, o valor cobrado antes dos descontos dela. Na parcela em aberto, o próprio saldo.
    b.amount+CASE WHEN b.installment_number IS NOT NULL THEN 0 ELSE (SELECT coalesce(sum(l.amount),0) FROM public.finance_adjustments l
       WHERE l.movement_id=b.id AND l.removed_at IS NULL) END AS gross_amount
 FROM linked b
 LEFT JOIN public.finance_row_details x ON x.row_id=coalesce(b.reversal_of,b.id)
 LEFT JOIN public.finance_entries e ON e.id=b.entry_id
 LEFT JOIN public.purchases p ON p.id=e.purchase_id
 LEFT JOIN public.payables a ON a.id=b.payable_id
 LEFT JOIN public.receivables r ON r.id=b.receivable_id
 LEFT JOIN public.deals d ON d.id=b.deal
 CROSS JOIN LATERAL (SELECT
    CASE WHEN x.row_id IS NOT NULL THEN x.customer_id ELSE coalesce(e.customer_id,b.customer,d.customer_id) END AS customer_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.supplier_id ELSE e.supplier_id END AS supplier_id,
    CASE WHEN x.row_id IS NOT NULL THEN x.party_name ELSE e.party_name END AS name,
    CASE WHEN x.row_id IS NOT NULL THEN x.party_document ELSE e.party_document END AS document) party
 LEFT JOIN public.customers cu ON cu.id=party.customer_id
 LEFT JOIN public.suppliers su ON su.id=party.supplier_id
 LEFT JOIN public.finance_options cat ON cat.code=CASE WHEN b.deal IS NOT NULL THEN 'sales' ELSE 'general' END
 LEFT JOIN public.finance_options m ON m.code=b.payment_method
 WHERE e.superseded_by IS NULL;

-- 4. Peças usadas pelas rotinas do financeiro. Nenhuma delas pode ser chamada pelo usuário.
CREATE FUNCTION private.finance_document(p jsonb,current jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc jsonb;
BEGIN
    IF p IS NULL OR jsonb_typeof(p)='null' THEN RETURN NULL; END IF;
    IF jsonb_typeof(p)<>'object' THEN RAISE EXCEPTION 'Confira os dados do documento.'; END IF;
    doc := jsonb_strip_nulls(jsonb_build_object('type_id',(p->>'type_id')::uuid,
        'number',nullif(trim(p->>'number'),''),'series',nullif(trim(p->>'series'),''),
        'issued_on',(p->>'issued_on')::date,'amount',(p->>'amount')::numeric,
        'key',nullif(trim(p->>'key'),''),'notes',nullif(trim(p->>'notes'),'')));
    IF doc->>'type_id' IS NULL THEN RAISE EXCEPTION 'Escolha o tipo de documento.'; END IF;
    IF length(doc->>'number')>60 OR length(doc->>'series')>20 OR length(doc->>'key')>120 OR length(doc->>'notes')>500
       OR NOT isfinite((doc->>'issued_on')::date)
       OR (doc->>'amount')::numeric<0 OR (doc->>'amount')::numeric>=1e10 OR round((doc->>'amount')::numeric,2)<>(doc->>'amount')::numeric THEN
        RAISE EXCEPTION 'Confira os dados do documento.';
    END IF;
    IF doc->>'type_id' IS DISTINCT FROM current->>'type_id' AND NOT EXISTS (
        SELECT FROM public.finance_options WHERE id=(doc->>'type_id')::uuid AND kind='document_type' AND active) THEN
        RAISE EXCEPTION 'Escolha um tipo de documento ativo.';
    END IF;
    RETURN doc;
END $$;

-- Plano de conta e centro de custo são opcionais. O que já estava gravado continua valendo mesmo desativado.
CREATE FUNCTION private.check_classification(chart uuid,cost_center uuid,direction text,old_chart uuid,old_center uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
    IF chart IS NOT NULL AND chart IS DISTINCT FROM old_chart AND NOT EXISTS (
        SELECT FROM public.finance_options o WHERE o.id=chart AND o.kind='chart' AND o.active AND o.direction=check_classification.direction) THEN
        RAISE EXCEPTION 'Selecione um plano de conta ativo, da mesma natureza do lançamento.';
    END IF;
    IF cost_center IS NOT NULL AND cost_center IS DISTINCT FROM old_center AND NOT EXISTS (
        SELECT FROM public.finance_options o WHERE o.id=cost_center AND o.kind='cost_center' AND o.active) THEN
        RAISE EXCEPTION 'Selecione um centro de custo ativo.';
    END IF;
END $$;

CREATE FUNCTION private.finance_line_name(kind text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE kind WHEN 'interest' THEN 'Juros' WHEN 'fine' THEN 'Multa' WHEN 'surcharge' THEN 'Outro acréscimo'
                  WHEN 'discount' THEN 'Desconto' ELSE 'Taxa de recebimento' END
$$;

-- Valor em reais de uma linha. A porcentagem incide sobre a base, nunca sobre o acumulado.
CREATE FUNCTION private.finance_line_amount(mode text,informed numeric,base numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
    IF mode IS NULL OR mode NOT IN ('fixed','percent') OR informed IS NULL OR informed<0 OR informed>=1e10
       OR round(informed,CASE mode WHEN 'fixed' THEN 2 ELSE 4 END)<>informed THEN
        RAISE EXCEPTION 'Confira o valor do ajuste.';
    END IF;
    RETURN CASE mode WHEN 'fixed' THEN informed ELSE round(base*informed/100,2) END;
END $$;

-- Lê os descontos enviados com um lançamento ou uma baixa: [{kind,mode,value,brand_id,card_installments}].
CREATE FUNCTION private.finance_lines(p jsonb,base numeric,incoming boolean,account uuid,method uuid) RETURNS public.finance_adjustments[]
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
    d jsonb;
    line public.finance_adjustments;
    lines public.finance_adjustments[] := '{}';
    total numeric := 0;
BEGIN
    IF p IS NULL OR jsonb_typeof(p)='null' THEN RETURN lines; END IF;
    IF jsonb_typeof(p)<>'array' OR jsonb_array_length(p)>20 THEN RAISE EXCEPTION 'Confira os descontos.'; END IF;
    FOR d IN SELECT value FROM jsonb_array_elements(p) LOOP
        line := NULL;
        line.id := gen_random_uuid();
        line.user_id := auth.uid();
        line.created_at := now();
        line.kind := d->>'kind';
        line.mode := d->>'mode';
        line.informed := (d->>'value')::numeric;
        line.brand_id := (d->>'brand_id')::uuid;
        line.card_installments := (d->>'card_installments')::int;
        line.amount := private.finance_line_amount(line.mode,(d->>'value')::numeric,base);
        IF line.kind IS NULL OR line.kind NOT IN ('discount','fee') OR (line.amount=0 AND line.brand_id IS NULL) THEN
            RAISE EXCEPTION 'Confira os descontos.';
        END IF;
        IF line.brand_id IS NOT NULL THEN
            IF NOT incoming THEN RAISE EXCEPTION 'A taxa da bandeira só se aplica a recebimentos.'; END IF;
            -- A taxa vem do cadastro. A repetição de uma linha já gravada mantém a taxa da época.
            IF NOT EXISTS (SELECT FROM public.finance_card_brands b WHERE b.id=line.brand_id AND b.active
                    AND b.account_id=account AND b.method_id=method AND b.fees[line.card_installments] IS NOT NULL
                    AND (line.mode='fixed' OR b.fees[line.card_installments]=line.informed))
               AND NOT EXISTS (SELECT FROM public.finance_adjustments a WHERE a.brand_id=line.brand_id
                    AND a.card_installments=line.card_installments AND a.mode=line.mode AND (a.mode='fixed' OR a.informed=line.informed)) THEN
                RAISE EXCEPTION 'A taxa da bandeira mudou ou não atende esta quantidade de parcelas. Confira antes de salvar.';
            END IF;
        END IF;
        total := total+line.amount;
        lines := array_append(lines,line);
    END LOOP;
    IF total>=base THEN RAISE EXCEPTION 'Os descontos precisam ser menores que o valor cobrado.'; END IF;
    RETURN lines;
END $$;

-- Desconto em uma parcela em aberto: abatimento, sem movimento de caixa.
CREATE FUNCTION private.discount_installment(part uuid,line public.finance_adjustments) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE i public.installments; done jsonb;
BEGIN
    SELECT * INTO STRICT i FROM public.installments WHERE id=part FOR UPDATE;
    IF line.amount>=i.balance THEN RAISE EXCEPTION 'O desconto precisa ser menor que o saldo da parcela.'; END IF;
    IF line.amount>0 THEN
        done := public.apply_obligation_settlement(jsonb_build_object('kind','adjustment','adjustment_type','discount',
            'receivable_id',i.receivable_id,'payable_id',i.payable_id,'installment_id',part,'amount',line.amount,
            'reason',private.finance_line_name(line.kind),'source','manual'));
    END IF;
    INSERT INTO public.finance_adjustments(user_id,installment_id,settlement_id,kind,mode,informed,amount,brand_id,card_installments)
    VALUES(auth.uid(),part,(done->>'settlement_id')::uuid,line.kind,line.mode,line.informed,line.amount,line.brand_id,line.card_installments);
END $$;

-- Baixa com descontos: o título é quitado por `gross` e o caixa recebe `gross` menos os descontos.
-- Cada desconto é um abatimento nas mesmas parcelas. Linhas que já existem passam para o novo movimento.
CREATE FUNCTION private.settle_with_lines(rid uuid,pid uuid,part uuid,gross numeric,lines public.finance_adjustments[],
    account uuid,method uuid,code text,person uuid,posted date,reason text) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
    line public.finance_adjustments;
    ready public.finance_adjustments[] := '{}';
    net numeric := gross;
    done jsonb;
    movement uuid;
BEGIN
    FOREACH line IN ARRAY lines LOOP
        line.settlement_id := NULL;
        IF line.amount>0 THEN
            done := public.apply_obligation_settlement(jsonb_build_object('kind','adjustment','adjustment_type','discount',
                'receivable_id',rid,'payable_id',pid,'installment_id',part,'amount',line.amount,
                'reason',private.finance_line_name(line.kind),'source','manual'));
            line.settlement_id := (done->>'settlement_id')::uuid;
        END IF;
        net := net-line.amount;
        ready := array_append(ready,line);
    END LOOP;
    done := public.apply_obligation_settlement(jsonb_build_object('kind','payment','receivable_id',rid,'payable_id',pid,
        'installment_id',part,'amount',net,'account_id',account,'method_id',method,'linked_user_id',person,
        'payment_method',code,'payment_date',posted,'reason',reason,'source','manual'));
    SELECT id INTO STRICT movement FROM public.cash_movements WHERE settlement_id=(done->>'settlement_id')::uuid;
    INSERT INTO public.finance_adjustments(id,user_id,movement_id,settlement_id,kind,mode,informed,amount,brand_id,card_installments,created_at)
    SELECT l.id,l.user_id,movement,l.settlement_id,l.kind,l.mode,l.informed,l.amount,l.brand_id,l.card_installments,l.created_at
    FROM unnest(ready) l
    ON CONFLICT(id) DO UPDATE SET movement_id=excluded.movement_id,settlement_id=excluded.settlement_id,removed_at=NULL,removed_by=NULL;
    RETURN movement;
END $$;

-- Estornar a baixa desfaz os descontos dela, por qualquer caminho (financeiro, ficha da venda ou do cliente).
CREATE FUNCTION private.reverse_finance_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE line public.finance_adjustments;
BEGIN
    UPDATE public.finance_adjustments SET removed_at=now(),removed_by=NEW.user_id
    WHERE settlement_id=NEW.reversal_of AND removed_at IS NULL;
    FOR line IN SELECT a.* FROM public.finance_adjustments a JOIN public.cash_movements c ON c.id=a.movement_id
        WHERE c.settlement_id=NEW.reversal_of AND a.removed_at IS NULL LOOP
        IF line.settlement_id IS NULL THEN
            UPDATE public.finance_adjustments SET removed_at=now(),removed_by=NEW.user_id WHERE id=line.id;
        ELSE
            PERFORM public.reverse_settlement(jsonb_build_object('settlement_id',line.settlement_id,'source','manual','reason',NEW.reason));
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
CREATE TRIGGER finance_reverse_lines AFTER INSERT ON public.settlements
    FOR EACH ROW WHEN (NEW.reversal_of IS NOT NULL) EXECUTE FUNCTION private.reverse_finance_lines();

-- Troca os descontos de uma baixa: estorna, registra outra com o mesmo valor cobrado e leva classificação, anexos e autoria.
CREATE FUNCTION private.rebuild_movement(target uuid,gross numeric,lines public.finance_adjustments[]) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
    c public.cash_movements;
    s public.settlements;
    olds uuid[];
    parts uuid[];
    fresh uuid;
BEGIN
    SELECT * INTO STRICT c FROM public.cash_movements WHERE id=target FOR UPDATE;
    IF c.settlement_id IS NOT NULL THEN
        SELECT * INTO STRICT s FROM public.settlements WHERE id=c.settlement_id;
        SELECT array_append(array_agg(a.settlement_id) FILTER (WHERE a.settlement_id IS NOT NULL),s.id) INTO olds
        FROM public.finance_adjustments a WHERE a.movement_id=target AND a.removed_at IS NULL;
        SELECT array_agg(DISTINCT u.installment_id) INTO parts FROM (
            SELECT installment_id FROM public.payments WHERE settlement_id=ANY(olds)
            UNION ALL SELECT installment_id FROM public.adjustments WHERE settlement_id=ANY(olds)) u;
        PERFORM public.reverse_settlement(jsonb_build_object('settlement_id',s.id,'source','manual','reason','Correção dos descontos'));
        fresh := private.settle_with_lines(s.receivable_id,s.payable_id,CASE WHEN cardinality(parts)=1 THEN parts[1] END,gross,lines,
            c.account_id,c.method_id,c.payment_method,c.linked_user_id,c.movement_date,c.description);
        UPDATE public.settlements SET replaced=true WHERE id=ANY(olds) OR reversal_of=ANY(olds);
        UPDATE public.settlements SET user_id=s.user_id,created_at=s.created_at
        WHERE id=(SELECT settlement_id FROM public.cash_movements WHERE id=fresh);
    ELSE
        INSERT INTO public.cash_movements(user_id,deal_id,direction,amount,payment_method,description,reversal_of)
        VALUES(auth.uid(),c.deal_id,CASE c.direction WHEN 'IN' THEN 'OUT' ELSE 'IN' END,c.amount,c.payment_method,'Correção dos descontos',c.id);
        INSERT INTO public.cash_movements(user_id,deal_id,direction,amount,payment_method,description,movement_date,account_id,method_id,linked_user_id)
        VALUES(c.user_id,c.deal_id,c.direction,gross-(SELECT coalesce(sum(l.amount),0) FROM unnest(lines) l),c.payment_method,c.description,
            c.movement_date,c.account_id,c.method_id,c.linked_user_id) RETURNING id INTO fresh;
        UPDATE public.finance_adjustments SET removed_at=now(),removed_by=auth.uid() WHERE movement_id=target AND removed_at IS NULL;
        INSERT INTO public.finance_adjustments(id,user_id,movement_id,kind,mode,informed,amount,brand_id,card_installments,created_at)
        SELECT l.id,l.user_id,fresh,l.kind,l.mode,l.informed,l.amount,l.brand_id,l.card_installments,l.created_at FROM unnest(lines) l
        ON CONFLICT(id) DO UPDATE SET movement_id=excluded.movement_id,removed_at=NULL,removed_by=NULL;
    END IF;
    -- Linhas já removidas acompanham o movimento, para o histórico continuar completo.
    UPDATE public.finance_adjustments SET movement_id=fresh WHERE movement_id=target;
    UPDATE public.cash_movements SET created_at=c.created_at,user_id=c.user_id WHERE id=fresh;
    UPDATE public.cash_movements SET replaced_by=fresh WHERE id=target OR reversal_of=target OR replaced_by=target;
    DELETE FROM public.finance_row_details WHERE movement_id=fresh;
    INSERT INTO public.finance_row_details(movement_id,version,posted_on,description,notes,competence,category_id,method_id,account_id,
        linked_user_id,customer_id,supplier_id,party_name,party_document,chart_id,cost_center_id,document)
    SELECT fresh,x.version+1,x.posted_on,x.description,x.notes,x.competence,x.category_id,x.method_id,x.account_id,
        x.linked_user_id,x.customer_id,x.supplier_id,x.party_name,x.party_document,x.chart_id,x.cost_center_id,x.document
    FROM public.finance_row_details x WHERE x.movement_id=target;
    UPDATE public.finance_documents SET movement_id=fresh WHERE movement_id=target;
    RETURN fresh;
END $$;

-- Lança (`adjust`) ou remove (`unadjust`) um acréscimo ou desconto. Devolve a linha que ficou na lista.
CREATE FUNCTION private.adjust_finance_row(p jsonb,f public.finance_rows) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
    line public.finance_adjustments;
    lines public.finance_adjustments[];
    i public.installments;
BEGIN
    IF NOT f.realized THEN SELECT * INTO STRICT i FROM public.installments WHERE id=f.id FOR UPDATE; END IF;
    SELECT coalesce(array_agg(a ORDER BY a.created_at,a.id),'{}') INTO lines
    FROM public.finance_adjustments a WHERE a.movement_id=f.id AND a.removed_at IS NULL;

    IF p->>'action'='unadjust' THEN
        SELECT * INTO line FROM public.finance_adjustments
        WHERE id=(p->>'line_id')::uuid AND coalesce(movement_id,installment_id)=f.id AND removed_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Este ajuste já foi removido. Atualize a tela.'; END IF;
        IF line.movement_id IS NOT NULL AND line.amount>0 THEN
            SELECT coalesce(array_agg(l),'{}') INTO lines FROM unnest(lines) l WHERE l.id<>line.id;
            RETURN private.rebuild_movement(f.id,f.gross_amount,lines);
        END IF;
        IF line.kind IN ('interest','fine','surcharge') THEN
            IF i.balance<line.amount THEN RAISE EXCEPTION 'Este acréscimo já foi pago. Estorne a baixa antes de removê-lo.'; END IF;
            UPDATE public.receivables SET total_amount=total_amount-line.amount WHERE id=i.receivable_id;
            UPDATE public.payables SET total_amount=total_amount-line.amount WHERE id=i.payable_id;
            UPDATE public.installments SET original_value=original_value-line.amount,added_value=added_value-line.amount,balance=balance-line.amount,
                status=public.installment_status_for(original_value-line.amount,paid_value,adjusted_value,renegotiated_value,due_date) WHERE id=i.id;
        ELSIF line.settlement_id IS NOT NULL THEN
            PERFORM public.reverse_settlement(jsonb_build_object('settlement_id',line.settlement_id,'source','manual','reason','Ajuste removido'));
        END IF;
        UPDATE public.finance_adjustments SET removed_at=now(),removed_by=auth.uid() WHERE id=line.id;
        RETURN f.id;
    END IF;

    line.kind := p->>'kind';
    line.mode := p->>'mode';
    line.informed := (p->>'value')::numeric;
    line.amount := private.finance_line_amount(line.mode,(p->>'value')::numeric,
        CASE WHEN f.realized THEN f.gross_amount ELSE i.original_value-i.added_value END);
    IF line.kind IS NULL OR line.kind NOT IN ('interest','fine','surcharge','discount','fee') OR line.amount<=0 THEN
        RAISE EXCEPTION 'Escolha o tipo do ajuste e informe um valor maior que zero.';
    END IF;
    IF line.kind='fee' AND f.direction='OUT' THEN RAISE EXCEPTION 'A taxa de recebimento só se aplica a recebimentos.'; END IF;
    IF line.kind IN ('interest','fine','surcharge') THEN
        IF f.realized THEN RAISE EXCEPTION 'Depois da baixa só é possível lançar desconto. Para cobrar um acréscimo, estorne a baixa.'; END IF;
        UPDATE public.receivables SET total_amount=total_amount+line.amount WHERE id=i.receivable_id;
        UPDATE public.payables SET total_amount=total_amount+line.amount WHERE id=i.payable_id;
        UPDATE public.installments SET original_value=original_value+line.amount,added_value=added_value+line.amount,balance=balance+line.amount WHERE id=i.id;
        INSERT INTO public.finance_adjustments(user_id,installment_id,kind,mode,informed,amount)
        VALUES(auth.uid(),i.id,line.kind,line.mode,line.informed,line.amount);
    ELSIF f.realized THEN
        IF line.amount>=f.amount THEN RAISE EXCEPTION 'Os descontos precisam ser menores que o valor cobrado.'; END IF;
        line.id := gen_random_uuid();
        line.user_id := auth.uid();
        line.created_at := now();
        RETURN private.rebuild_movement(f.id,f.gross_amount,array_append(lines,line));
    ELSE
        PERFORM private.discount_installment(i.id,line);
    END IF;
    RETURN f.id;
END $$;

-- Lê e confere [{amount,due}].
CREATE FUNCTION private.finance_parts(p jsonb) RETURNS TABLE(number int,amount numeric,due date)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
    IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 120 OR EXISTS (
        SELECT FROM jsonb_to_recordset(p) AS d(amount numeric,due date)
        WHERE d.amount IS NULL OR d.amount<=0 OR d.amount>=1e10 OR round(d.amount,2)<>d.amount OR d.due IS NULL OR NOT isfinite(d.due)) THEN
        RAISE EXCEPTION 'Informe o valor e o vencimento de cada parcela, no máximo 120.';
    END IF;
    RETURN QUERY SELECT row_number() OVER (ORDER BY (d.value->>'due')::date,d.ordinality)::int,(d.value->>'amount')::numeric,(d.value->>'due')::date
        FROM jsonb_array_elements(p) WITH ORDINALITY d;
END $$;

-- Refaz as parcelas em aberto do título. A parte já baixada de uma parcela fica como parcela quitada;
-- parcelas com acréscimo ou desconto ativo não participam.
CREATE FUNCTION private.reparcel_title(p jsonb,f public.finance_rows,rid uuid,pid uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
    today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
    ids uuid[];
    free uuid[];
    previous numeric;
    total numeric;
    before jsonb;
    part record;
    fresh uuid;
    first_id uuid;
    sample public.installments;
BEGIN
    IF rid IS NULL AND pid IS NULL THEN RAISE EXCEPTION 'Esta transação não tem parcelas em aberto.'; END IF;
    IF length(p->>'reason')>200 THEN RAISE EXCEPTION 'O motivo pode ter até 200 caracteres.'; END IF;
    PERFORM 1 FROM public.installments i WHERE i.receivable_id=rid OR i.payable_id=pid ORDER BY i.id FOR UPDATE;
    SELECT array_agg(i.id),sum(i.balance),jsonb_agg(jsonb_build_object('id',i.id,'amount',i.balance,'due',i.due_date) ORDER BY i.due_date,i.installment_number),
           array_agg(i.id ORDER BY i.due_date,i.installment_number) FILTER (WHERE i.paid_value+i.adjusted_value=0)
    INTO ids,previous,before,free
    FROM public.installments i WHERE (i.receivable_id=rid OR i.payable_id=pid) AND i.status IN ('pending','overdue','partially_paid') AND i.balance>0
      AND NOT EXISTS (SELECT FROM public.finance_adjustments a WHERE a.installment_id=i.id AND a.removed_at IS NULL);
    IF ids IS NULL OR previous IS DISTINCT FROM (p->>'previous_total')::numeric THEN
        RAISE EXCEPTION 'As parcelas em aberto mudaram. Atualize a tela.';
    END IF;
    SELECT sum(d.amount) INTO total FROM private.finance_parts(p->'parts') d;
    IF total<>previous THEN
        IF f.entry_id IS NULL THEN RAISE EXCEPTION 'O total acompanha a venda e não pode mudar no reparcelamento.'; END IF;
        IF f.purchase_id IS NOT NULL AND total-previous>(SELECT available FROM public.purchase_finance WHERE id=f.purchase_id) THEN
            RAISE EXCEPTION 'Valor maior que o disponível para lançamento no pedido.';
        END IF;
        UPDATE public.finance_entries SET amount=amount+total-previous WHERE id=f.entry_id;
        UPDATE public.receivables SET total_amount=total_amount+total-previous WHERE id=rid;
        UPDATE public.payables SET total_amount=total_amount+total-previous WHERE id=pid;
    END IF;
    SELECT * INTO STRICT sample FROM public.installments WHERE id=ids[1];
    UPDATE public.installments i SET original_value=i.paid_value+i.adjusted_value,balance=0,status='paid'
    WHERE i.id=ANY(ids) AND i.paid_value+i.adjusted_value>0;
    FOR part IN SELECT * FROM private.finance_parts(p->'parts') ORDER BY number LOOP
        fresh := free[part.number];
        IF fresh IS NOT NULL THEN
            UPDATE public.installments SET original_value=part.amount,balance=part.amount,due_date=part.due,
                status=CASE WHEN part.due<today THEN 'overdue' ELSE 'pending' END WHERE id=fresh;
        ELSE
            INSERT INTO public.installments(user_id,receivable_id,payable_id,installment_number,total_installments,original_value,balance,due_date,status,is_promissory)
            VALUES(auth.uid(),rid,pid,1,1,part.amount,part.amount,part.due,CASE WHEN part.due<today THEN 'overdue' ELSE 'pending' END,sample.is_promissory)
            RETURNING id INTO fresh;
            INSERT INTO public.finance_row_details(installment_id,description,notes,competence,category_id,method_id,account_id,linked_user_id,
                customer_id,supplier_id,party_name,party_document,chart_id,cost_center_id,document)
            SELECT fresh,x.description,x.notes,x.competence,x.category_id,x.method_id,x.account_id,x.linked_user_id,
                x.customer_id,x.supplier_id,x.party_name,x.party_document,x.chart_id,x.cost_center_id,x.document
            FROM public.finance_row_details x WHERE x.installment_id=sample.id;
        END IF;
        first_id := coalesce(first_id,fresh);
    END LOOP;
    -- Sobras: somem quando nunca tiveram baixa; as que têm histórico ficam canceladas.
    FOREACH fresh IN ARRAY coalesce(free[jsonb_array_length(p->'parts')+1:],'{}') LOOP
        IF EXISTS (SELECT FROM public.payments WHERE installment_id=fresh) OR EXISTS (SELECT FROM public.adjustments WHERE installment_id=fresh)
           OR EXISTS (SELECT FROM public.finance_adjustments WHERE installment_id=fresh) THEN
            UPDATE public.installments SET status='canceled',balance=0 WHERE id=fresh;
        ELSE
            DELETE FROM public.installments WHERE id=fresh;
        END IF;
    END LOOP;
    WITH ordered AS (
        SELECT i.id,row_number() OVER (ORDER BY (i.balance=0) DESC,i.due_date,i.installment_number,i.id) AS n,count(*) OVER () AS total
        FROM public.installments i WHERE (i.receivable_id=rid OR i.payable_id=pid) AND i.status NOT IN ('canceled','renegotiated')
    )
    UPDATE public.installments i SET installment_number=o.n,total_installments=o.total,balance=i.balance FROM ordered o WHERE i.id=o.id;
    INSERT INTO public.audit_log(user_id,entity_name,entity_id,action_type,source,payload_before,payload_after)
    VALUES(auth.uid(),CASE WHEN f.entry_id IS NOT NULL THEN 'finance_entries' WHEN rid IS NOT NULL THEN 'receivables' ELSE 'payables' END,
        coalesce(f.entry_id,rid,pid),'FINANCE_REPARCEL','MANUAL_WEB',jsonb_build_object('total',previous,'parts',before),p||jsonb_build_object('total',total));
    RETURN CASE WHEN EXISTS (SELECT FROM public.installments WHERE id=f.id AND balance>0) THEN f.id ELSE first_id END;
END $$;

DO $$
DECLARE fn regprocedure;
BEGIN
 FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='private'::regnamespace AND p.proname IN ('finance_document',
    'check_classification','finance_line_name','finance_line_amount','finance_lines','discount_installment','settle_with_lines',
    'reverse_finance_lines','rebuild_movement','adjust_finance_row','finance_parts','reparcel_title') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',fn);
 END LOOP;
END $$;

-- 5. Rotinas existentes, com os campos e as operações novas.
CREATE OR REPLACE FUNCTION private.copy_installment_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    INSERT INTO public.finance_row_details(movement_id,description,notes,competence,category_id,
        method_id,account_id,linked_user_id,customer_id,supplier_id,party_name,party_document,chart_id,cost_center_id,document)
    SELECT NEW.id,x.description,x.notes,x.competence,x.category_id,
           NEW.method_id,NEW.account_id,NEW.linked_user_id,x.customer_id,x.supplier_id,x.party_name,x.party_document,x.chart_id,x.cost_center_id,x.document
    FROM public.finance_row_details x
    WHERE x.installment_id=(SELECT min(p.installment_id::text)::uuid FROM public.payments p
          WHERE p.settlement_id=NEW.settlement_id HAVING count(*)=1);
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.edit_finance_transaction(p jsonb) RETURNS jsonb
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
    payee_name text := nullif(trim(p->>'party_name'),'');
    payee_document text := nullif(trim(p->>'party_document'),'');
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
    chart uuid;
    center uuid;
    doc jsonb;
    extra jsonb;
BEGIN
    IF actor IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
    END IF;
    IF req IS NULL OR target IS NULL OR coalesce(p->>'action','') NOT IN ('edit','redistribute','adjust','unadjust','reparcel') THEN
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
    IF p->>'action' IN ('adjust','unadjust','reparcel') THEN
        target := CASE WHEN p->>'action'='reparcel' THEN private.reparcel_title(p,current_row,rid,pid)
                       ELSE private.adjust_finance_row(p,current_row) END;
        UPDATE public.finance_entries SET revision=revision+1 WHERE id=old_entry;
        result := jsonb_build_object('entity',CASE WHEN current_row.realized THEN 'cash_movements' ELSE 'installments' END,'id',target,'entry_id',old_entry);
        UPDATE private.finance_requests SET result=edit.result WHERE id=req;
        RETURN result;
    END IF;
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
          AND NOT EXISTS (SELECT FROM public.adjustments WHERE installment_id=i.id)
          AND NOT EXISTS (SELECT FROM public.finance_adjustments WHERE installment_id=i.id AND removed_at IS NULL);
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
    IF num_nonnulls(client,supplier,payee_name)>1 THEN RAISE EXCEPTION 'Escolha um cliente, um fornecedor ou um avulso.'; END IF;
    IF payee_document IS NOT NULL AND payee_name IS NULL THEN RAISE EXCEPTION 'Informe o nome do avulso.'; END IF;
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

    -- Quem não envia os campos novos mantém o que está gravado.
    chart := CASE WHEN p ? 'chart_id' THEN (p->>'chart_id')::uuid ELSE current_row.chart_id END;
    center := CASE WHEN p ? 'cost_center_id' THEN (p->>'cost_center_id')::uuid ELSE current_row.cost_center_id END;
    doc := CASE WHEN p ? 'document' THEN private.finance_document(p->'document',current_row.document) ELSE current_row.document END;
    PERFORM private.check_classification(chart,center,p->>'direction',current_row.chart_id,current_row.cost_center_id);
    extra := jsonb_build_object('chart_id',chart,'cost_center_id',center,'document',doc);

    whole := current_row.editable AND NOT current_row.realized;
    IF NOT whole AND num<>1 THEN RAISE EXCEPTION 'A quantidade de parcelas está protegida.'; END IF;
    IF current_row.direction<>p->>'direction' AND (current_row.purchase_id IS NOT NULL OR old_entry IS NULL
        OR NOT (whole OR coalesce(entry.immediate,false))) THEN
        RAISE EXCEPTION 'Não é possível trocar o tipo desta transação.';
    END IF;
    IF NOT whole AND value_brl<>current_row.gross_amount AND NOT coalesce(entry.immediate,false) THEN
        RAISE EXCEPTION 'O valor vinculado a uma venda ou baixa não pode ser alterado isoladamente.';
    END IF;
    replace_entry := current_row.direction<>p->>'direction' OR
        (current_row.realized AND value_brl<>current_row.gross_amount);
    IF replace_entry AND NOT coalesce((p->>'confirm_replacement')::boolean,false) THEN
        RAISE EXCEPTION 'Confirme a substituição do lançamento antes de salvar.';
    END IF;
    SELECT array_agg(k ORDER BY k) INTO changed FROM (VALUES
        ('Tipo',current_row.direction<>p->>'direction'),
        ('Valor',value_brl IS DISTINCT FROM CASE WHEN whole THEN entry.amount ELSE current_row.gross_amount END),
        ('Conta',account IS DISTINCT FROM current_row.account_id),
        ('Forma de pagamento',method IS DISTINCT FROM current_row.method_id),
        ('Categoria',category IS DISTINCT FROM current_row.category_id),
        ('Plano de conta',chart IS DISTINCT FROM current_row.chart_id),
        ('Centro de custo',center IS DISTINCT FROM current_row.cost_center_id),
        ('Documento',doc IS DISTINCT FROM current_row.document),
        ('Usuário pagador',payer IS DISTINCT FROM current_row.linked_user_id),
        ('Contraparte',client IS DISTINCT FROM current_row.customer_id OR supplier IS DISTINCT FROM current_row.supplier_id
            OR payee_name IS DISTINCT FROM current_row.party_name OR payee_document IS DISTINCT FROM current_row.party_document),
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
            -- Os descontos da baixa são refeitos sobre o novo valor.
            SELECT extra||jsonb_build_object('adjustments',jsonb_agg(jsonb_build_object('kind',a.kind,'mode',a.mode,'value',a.informed,
                'brand_id',a.brand_id,'card_installments',a.card_installments) ORDER BY a.created_at,a.id)) INTO extra
            FROM public.finance_adjustments a WHERE a.movement_id=target AND a.removed_at IS NULL;
            PERFORM private.finance_command(jsonb_build_object('action','reverse','id',target,'request_id',gen_random_uuid()));
        ELSE
            IF value_brl=entry.amount AND posted=current_row.first_due AND num=current_row.total_installments THEN
                SELECT extra||jsonb_build_object('parts',jsonb_agg(jsonb_build_object('amount',i.original_value,'due',i.due_date))) INTO extra
                FROM public.installments i WHERE (i.payable_id=pid OR i.receivable_id=rid) AND i.status<>'canceled';
            END IF;
            PERFORM private.finance_command(jsonb_build_object('action','cancel','id',old_entry,'revision',entry.revision,'request_id',gen_random_uuid()));
        END IF;
        result := private.finance_command(p||extra||jsonb_build_object('action','create','id',NULL,'request_id',gen_random_uuid()));
        new_entry := (result->>'entry_id')::uuid;
        UPDATE public.finance_entries SET superseded_by=new_entry WHERE id=old_entry;
        UPDATE public.finance_documents SET entry_id=new_entry WHERE entry_id=old_entry;
        IF current_row.realized THEN
            UPDATE public.finance_documents SET movement_id=(result->>'id')::uuid WHERE movement_id=target;
        END IF;
        audit_target := new_entry;
    ELSIF whole AND (num<>current_row.total_installments OR posted<>current_row.first_due OR value_brl<>entry.amount) THEN
        -- Sem baixas, a rotina original já valida o limite do pedido e divide os centavos.
        result := private.finance_command(p||extra||jsonb_build_object('action','edit','id',old_entry,'request_id',gen_random_uuid(),'changed_fields',changed));
    ELSIF whole THEN
        UPDATE public.finance_entries SET description=memo,notes=p->>'notes',category_id=category,
            linked_user_id=payer,account_id=account,method_id=method,competence=competence_date,
            supplier_id=supplier,customer_id=client,party_name=payee_name,party_document=payee_document,
            chart_id=chart,cost_center_id=center,document=doc,revision=revision+1 WHERE id=old_entry;
        result := jsonb_build_object('entity','finance_entries','id',old_entry,'entry_id',old_entry);
    ELSE
        IF NOT current_row.realized AND current_row.date<>posted THEN
            PERFORM public.reschedule_installment(jsonb_build_object('installment_id',target,'new_due_date',posted,'source','manual'));
        END IF;
        INSERT INTO public.finance_row_details AS existing(movement_id,installment_id,posted_on,description,notes,
              competence,account_id,method_id,category_id,linked_user_id,customer_id,supplier_id,party_name,party_document,
              chart_id,cost_center_id,document)
        VALUES(CASE WHEN current_row.realized THEN target END,CASE WHEN NOT current_row.realized THEN target END,
              CASE WHEN current_row.realized THEN posted END,memo,p->>'notes',competence_date,account,method,category,payer,client,supplier,payee_name,payee_document,chart,center,doc)
        ON CONFLICT (row_id) DO UPDATE SET version=existing.version+1,posted_on=excluded.posted_on,
            description=excluded.description,notes=excluded.notes,competence=excluded.competence,
            account_id=excluded.account_id,method_id=excluded.method_id,category_id=excluded.category_id,
            linked_user_id=excluded.linked_user_id,customer_id=excluded.customer_id,supplier_id=excluded.supplier_id,
            party_name=excluded.party_name,party_document=excluded.party_document,
            chart_id=excluded.chart_id,cost_center_id=excluded.cost_center_id,document=excluded.document;
        IF old_entry IS NOT NULL THEN
            UPDATE public.finance_entries SET revision=revision+1 WHERE id=old_entry;
        END IF;
        result := CASE WHEN current_row.realized THEN jsonb_build_object('entity','cash_movements','id',target,'entry_id',old_entry)
                  WHEN old_entry IS NOT NULL THEN jsonb_build_object('entity','finance_entries','id',old_entry,'entry_id',old_entry)
                  ELSE jsonb_build_object('entity','installments','id',target) END;
    END IF;

    -- Leva para as outras parcelas em aberto só o que mudou entre categoria, plano de conta e centro de custo.
    IF old_entry IS NOT NULL AND NOT whole AND coalesce((p->>'apply_category')::boolean,false) THEN
        INSERT INTO public.finance_row_details AS existing(installment_id,description,notes,competence,
            account_id,method_id,category_id,linked_user_id,customer_id,supplier_id,party_name,party_document,chart_id,cost_center_id,document)
        SELECT f.id,f.description,f.notes,f.competence,f.account_id,f.method_id,
            CASE WHEN category IS DISTINCT FROM current_row.category_id THEN category ELSE f.category_id END,
            f.linked_user_id,f.customer_id,f.supplier_id,f.party_name,f.party_document,
            CASE WHEN chart IS DISTINCT FROM current_row.chart_id THEN chart ELSE f.chart_id END,
            CASE WHEN center IS DISTINCT FROM current_row.cost_center_id THEN center ELSE f.cost_center_id END,f.document
        FROM public.finance_rows f WHERE f.entry_id=old_entry AND NOT f.realized AND f.id<>target
        ON CONFLICT (row_id) DO UPDATE SET category_id=excluded.category_id,chart_id=excluded.chart_id,
            cost_center_id=excluded.cost_center_id,version=existing.version+1;
        changed := array_append(changed,'Classificação das parcelas em aberto');
    END IF;
    IF replace_entry OR NOT (whole AND (num<>current_row.total_installments OR posted<>current_row.first_due OR value_brl<>entry.amount)) THEN
        INSERT INTO public.audit_log(user_id,entity_name,entity_id,action_type,source,payload_before,payload_after)
        VALUES(actor,audit_entity,audit_target,CASE WHEN replace_entry THEN 'FINANCE_REPLACE' ELSE 'FINANCE_EDIT' END,
          'MANUAL_WEB',to_jsonb(current_row),p||jsonb_build_object('changed_fields',changed,'result',result));
    END IF;
    UPDATE private.finance_requests SET result=edit.result WHERE id=req;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION private.finance_command(p jsonb) RETURNS jsonb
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
 payee_name text := nullif(trim(p->>'party_name'),'');
 payee_document text := nullif(trim(p->>'party_document'),'');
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
 chart uuid := (p->>'chart_id')::uuid;
 center uuid := (p->>'cost_center_id')::uuid;
 doc jsonb;
 custom boolean := jsonb_typeof(p->'parts')='array' AND NOT coalesce((p->>'immediate')::boolean,false);
 lines public.finance_adjustments[] := '{}';
 line public.finance_adjustments;
 share numeric;
 done numeric;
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
    INSERT INTO public.finance_options(id,kind,name,direction,opening_balance,is_default,active)
    VALUES(coalesce(target,gen_random_uuid()),p->>'kind',trim(p->>'name'),CASE WHEN p->>'kind'='chart' THEN p->>'direction' END,CASE WHEN p->>'kind'='account' THEN coalesce((p->>'opening_balance')::numeric,0) ELSE 0 END,
        coalesce((p->>'is_default')::boolean,false),coalesce((p->>'active')::boolean,true))
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,direction=excluded.direction,opening_balance=excluded.opening_balance,
        is_default=excluded.is_default,active=excluded.active RETURNING id INTO target;
    IF NOT EXISTS (SELECT FROM public.finance_options WHERE is_default) THEN RAISE EXCEPTION 'Escolha outra conta padrão primeiro.'; END IF;
    IF p->>'kind' IN ('account','category','method') AND NOT EXISTS (SELECT FROM public.finance_options WHERE kind=p->>'kind' AND active) THEN RAISE EXCEPTION 'Mantenha pelo menos uma opção ativa.'; END IF;
 ELSIF op='brand' THEN
    entity := 'finance_card_brands';
    IF jsonb_typeof(p->'fees') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'fees') NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'Informe a taxa de pelo menos uma quantidade de parcelas.'; END IF;
    IF target IS NOT NULL THEN SELECT to_jsonb(b) INTO STRICT prior FROM public.finance_card_brands b WHERE b.id=target FOR UPDATE; END IF;
    IF NOT EXISTS(SELECT FROM public.finance_options WHERE id=account AND kind='account' AND active)
       OR NOT EXISTS(SELECT FROM public.finance_options WHERE id=method AND kind='method' AND active) THEN
       RAISE EXCEPTION 'Selecione uma conta e uma forma de pagamento ativas.';
    END IF;
    INSERT INTO public.finance_card_brands(id,name,account_id,method_id,fees,active)
    VALUES(coalesce(target,gen_random_uuid()),trim(p->>'name'),account,method,
        (SELECT array_agg((f.value#>>'{}')::numeric ORDER BY f.ordinality) FROM jsonb_array_elements(p->'fees') WITH ORDINALITY f),
        coalesce((p->>'active')::boolean,true))
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,account_id=excluded.account_id,method_id=excluded.method_id,
        fees=excluded.fees,active=excluded.active RETURNING id INTO target;
 ELSIF op IN ('create','edit','cancel','settle','reverse') THEN
    -- Descobre o vínculo antes de travar. Ordem de bloqueio: pedido, lançamento, título, parcela.
    IF op='settle' AND target IS NULL THEN
        -- Baixa pelo título inteiro (venda ou troca): quita das parcelas mais antigas para as mais novas.
        rid := (p->>'receivable_id')::uuid;
        pid := (p->>'payable_id')::uuid;
        IF num_nonnulls(rid,pid)<>1 THEN RAISE EXCEPTION 'Escolha o título da baixa.'; END IF;
    ELSIF op='settle' THEN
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
        PERFORM private.check_classification(chart,center,p->>'direction',entry.chart_id,entry.cost_center_id);
        -- Na substituição e na edição, o documento já foi conferido com o que estava gravado.
        doc := private.finance_document(p->'document',CASE WHEN p ? 'row_id' THEN p->'document' END);
        IF custom THEN
            SELECT count(*),sum(d.amount),min(d.due) INTO n,share,due FROM private.finance_parts(p->'parts') d;
            IF share<>val THEN RAISE EXCEPTION 'A soma das parcelas precisa ser igual ao valor total.'; END IF;
        END IF;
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
                supplier_id,customer_id,party_name,party_document,description,notes,competence,amount,immediate,chart_id,cost_center_id,document)
            VALUES(actor,purchase,p->>'direction',category,account,method,person,(p->>'supplier_id')::uuid,(p->>'customer_id')::uuid,payee_name,payee_document,
                trim(p->>'description'),p->>'notes',(p->>'competence')::date,val,immediate,chart,center,doc) RETURNING * INTO entry;
            IF entry.direction='IN' THEN
                INSERT INTO public.receivables(user_id,finance_entry_id,total_amount,balance) VALUES(actor,entry.id,val,val) RETURNING id INTO rid;
            ELSE
                INSERT INTO public.payables(user_id,finance_entry_id,total_amount,balance) VALUES(actor,entry.id,val,val) RETURNING id INTO pid;
            END IF;
        ELSE
            UPDATE public.finance_entries SET description=trim(p->>'description'),notes=p->>'notes',category_id=category,linked_user_id=person,
                account_id=account,method_id=method,competence=(p->>'competence')::date,amount=val,
                supplier_id=(p->>'supplier_id')::uuid,customer_id=(p->>'customer_id')::uuid,
                party_name=payee_name,party_document=payee_document,
                chart_id=chart,cost_center_id=center,document=doc,revision=revision+1 WHERE id=target;
            IF EXISTS (SELECT FROM public.finance_adjustments a JOIN public.installments i ON i.id=a.installment_id WHERE i.receivable_id=rid OR i.payable_id=pid)
               OR EXISTS (SELECT FROM public.adjustments a JOIN public.installments i ON i.id=a.installment_id WHERE i.receivable_id=rid OR i.payable_id=pid) THEN
                RAISE EXCEPTION 'Esta transação tem acréscimos ou descontos. Use o reparcelamento, na aba Parcelas.';
            END IF;
            -- As baixas já estornadas precisam conservar a referência à parcela.
            IF EXISTS (SELECT FROM public.installments i JOIN public.payments a ON a.installment_id=i.id WHERE i.receivable_id=rid OR i.payable_id=pid) THEN
                RAISE EXCEPTION 'Esta transação tem histórico de baixas. Cancele e lance novamente.';
            END IF;
            DELETE FROM public.installments WHERE receivable_id=rid OR payable_id=pid;
            UPDATE public.payables SET total_amount=val,balance=val WHERE id=pid;
            UPDATE public.receivables SET total_amount=val,balance=val WHERE id=rid;
        END IF;
        IF custom THEN
            INSERT INTO public.installments(user_id,receivable_id,payable_id,installment_number,total_installments,original_value,balance,due_date)
            SELECT actor,rid,pid,d.number,n,d.amount,d.amount,d.due FROM private.finance_parts(p->'parts') d;
        ELSE
            INSERT INTO public.installments(user_id,receivable_id,payable_id,installment_number,total_installments,original_value,balance,due_date)
              SELECT actor,rid,pid,k,n,x,x,(due+make_interval(months=>k-1))::date
              FROM generate_series(1,n) k CROSS JOIN LATERAL
              (SELECT (cents/n+CASE WHEN k<=cents%n THEN 1 ELSE 0 END)/100.0 AS x) v;
        END IF;
        target := entry.id;
    END IF;
    IF op IN ('create','settle') THEN
        lines := private.finance_lines(p->'adjustments',val,rid IS NOT NULL,account,method);
    END IF;
    IF op='create' AND NOT immediate AND cardinality(lines)>0 THEN
        -- Taxa ou desconto de um lançamento futuro: cada parcela leva a sua parte, sem perder centavos.
        FOREACH line IN ARRAY lines LOOP
            share := line.amount;
            done := 0;
            FOR part IN SELECT * FROM public.installments WHERE receivable_id=rid OR payable_id=pid ORDER BY installment_number LOOP
                line.amount := round(share*(done+part.original_value)/val,2)-round(share*done/val,2);
                done := done+part.original_value;
                IF line.mode='fixed' THEN line.informed := line.amount; END IF;
                IF line.amount>0 OR line.brand_id IS NOT NULL THEN PERFORM private.discount_installment(part.id,line); END IF;
            END LOOP;
        END LOOP;
        part := NULL;
    END IF;
    IF op='settle' OR (op='create' AND immediate) THEN
        target := private.settle_with_lines(rid,pid,part.id,val,lines,account,method,code,person,due,
           coalesce(nullif(trim(p->>'description'),''),entry.description));
        entity := 'cash_movements';
        UPDATE public.finance_entries SET revision=revision+1 WHERE id=entry.id;
        doc := CASE WHEN op='settle' THEN private.finance_document(p->'document',NULL) END;
        IF doc IS NOT NULL THEN
            INSERT INTO public.finance_row_details(movement_id,description,notes,competence,category_id,method_id,account_id,
                linked_user_id,customer_id,supplier_id,party_name,party_document,chart_id,cost_center_id,document)
            SELECT f.id,f.description,f.notes,f.competence,f.category_id,f.method_id,f.account_id,
                f.linked_user_id,f.customer_id,f.supplier_id,f.party_name,f.party_document,f.chart_id,f.cost_center_id,doc
            FROM public.finance_rows f WHERE f.id=target
            ON CONFLICT (row_id) DO UPDATE SET document=excluded.document;
        END IF;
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
CREATE OR REPLACE FUNCTION public.finance_command(p jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN p->>'action' IN ('edit','redistribute','adjust','unadjust','reparcel') AND p ? 'row_id' THEN private.edit_finance_transaction(p)
             ELSE private.finance_command(p) END
$$;

CREATE OR REPLACE VIEW public.finance_change_history WITH (security_invoker=true) AS
 WITH RECURSIVE lineage(original_id,successor) AS (
    SELECT id,superseded_by FROM public.finance_entries WHERE superseded_by IS NOT NULL
    UNION ALL
    SELECT l.original_id,e.superseded_by FROM lineage l JOIN public.finance_entries e ON e.id=l.successor
    WHERE e.superseded_by IS NOT NULL
 )
 SELECT coalesce(l.successor,a.entity_id) AS entity_id,a.user_id,a.created_at,a.action_type,
        a.payload_after->'changed_fields' AS fields,
        CASE WHEN a.action_type='FINANCE_REPLACE' THEN coalesce(a.payload_before->>'entry_amount',a.payload_before->>'amount')
             WHEN a.action_type='FINANCE_REPARCEL' THEN a.payload_before->>'total' END AS before_amount,
        CASE WHEN a.action_type='FINANCE_REPLACE' THEN a.payload_after->>'amount'
             WHEN a.action_type='FINANCE_REPARCEL' THEN a.payload_after->>'total' END AS after_amount,
        nullif(trim(a.payload_after->>'reason'),'') AS reason
 FROM public.audit_log a
 LEFT JOIN (SELECT l.* FROM lineage l JOIN public.finance_entries e ON e.id=l.successor AND e.superseded_by IS NULL) l
    ON l.original_id=a.entity_id
 WHERE a.action_type IN ('FINANCE_EDIT','FINANCE_CANCEL','FINANCE_REPLACE','FINANCE_DISTRIBUTE','FINANCE_REPARCEL')
   -- O cancelamento interno de uma substituição já aparece como substituição.
   AND NOT (a.action_type='FINANCE_CANCEL' AND l.original_id IS NOT NULL);

CREATE OR REPLACE FUNCTION public.finance_page(p jsonb) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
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
    AND (p->>'chart' IS NULL OR f.chart_id=(p->>'chart')::uuid)
    AND (p->>'cost_center' IS NULL OR f.cost_center_id=(p->>'cost_center')::uuid)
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

NOTIFY pgrst, 'reload schema';
