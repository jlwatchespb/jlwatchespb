-- Somente na base de testes. Simula chamadas PostgREST de dois usuários.
BEGIN;
DO $$
DECLARE
 actor uuid := gen_random_uuid();
 person uuid := gen_random_uuid();
 purchase uuid;
 request jsonb;
 result jsonb;
 summary public.purchase_finance;
 eid uuid;
 mid uuid;
 part uuid;
 page jsonb;
 account uuid;
 method uuid;
 corrected uuid;
 correction jsonb;
 edited public.finance_rows;
 initial_cash uuid;
 partial_id uuid;
 second_account uuid;
 buyer uuid;
 product uuid;
 other_product uuid;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.org'),(person,person||'@example.org');
 UPDATE public.profiles SET is_active=true WHERE id IN (actor,person);
 INSERT INTO public.purchases(user_id,number,status,ordered_on,exchange_rate,origin_country,currency)
 VALUES(actor,10001,'pedido',current_date,5,'EUA','USD') RETURNING id INTO purchase;
 INSERT INTO public.purchase_items(purchase_id,position,model,unit_value,service_value,freight_value,import_tax,quantity)
 VALUES(purchase,1,'Teste',900,50,40,50,2);
 INSERT INTO public.customers(user_id,name) VALUES(actor,'Cliente de teste') RETURNING id INTO buyer;
 INSERT INTO public.items(user_id,name,category,acquisition_cost) VALUES(actor,'Produto teste','relogio',50) RETURNING id INTO product;
 INSERT INTO public.items(user_id,name,category,acquisition_cost) VALUES(actor,'Outro produto','relogio',50) RETURNING id INTO other_product;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 SET LOCAL ROLE authenticated;
 ASSERT NOT has_function_privilege('authenticated','public.create_loan_contract(jsonb)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.loan_contracts','insert');
 ASSERT NOT has_function_privilege('anon','public.finance_command(jsonb)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.finance_entries','insert');
 account := (public.finance_command(jsonb_build_object('action','option','request_id',gen_random_uuid(),
    'kind','account','name','Banco','opening_balance',5000))->>'id')::uuid;
 request := jsonb_build_object('action','create','request_id',gen_random_uuid(),'direction','OUT','purchase_id',purchase,
    'category_id',(SELECT id FROM public.finance_options WHERE code='purchase'),'account_id',account,
    'method_id',(SELECT id FROM public.finance_options WHERE code='pix'),'description','Pagamento',
    'linked_user_id',person,'amount',4000,'immediate',true,'date',current_date-1,'competence',current_date-1);
 result := public.finance_command(request);
 ASSERT public.finance_command(request)=result;
 mid := (result->>'id')::uuid;
 ASSERT (SELECT balance=1000 FROM public.finance_balances WHERE id=account);
 ASSERT (SELECT user_id=actor AND linked_user_id=person FROM public.cash_movements WHERE id=mid);
 request := request||jsonb_build_object('request_id',gen_random_uuid(),'immediate',false,'count',3,'amount',2000);
 eid := (public.finance_command(request)->>'entry_id')::uuid;
 SELECT * INTO STRICT summary FROM public.purchase_finance WHERE id=purchase;
 ASSERT summary.cost=10000 AND summary.paid=4000 AND summary.pending=2000 AND summary.available=4000 AND summary.remaining=6000;
 page := public.finance_page(jsonb_build_object('purchase',purchase));
 ASSERT (page->>'count')::int=4 AND (page->>'payable')::numeric=2000 AND (page->>'expense')::numeric=4000;
 BEGIN
   PERFORM public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'amount',4000.01));
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Valor maior%'; END;
 BEGIN
   PERFORM public.set_purchase_status(purchase,'cancelada');
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Estorne%'; END;
 BEGIN
   PERFORM public.save_purchase(jsonb_build_object('id',purchase,'ordered_on',current_date,'origin_country','Brasil',
       'currency','BRL','exchange_rate',1,'items',jsonb_build_array(jsonb_build_object('item_type','relogio','model','Outro','unit_value',50))));
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'O total%'; END;
 SELECT id INTO STRICT part FROM public.finance_rows WHERE entry_id=eid AND installment_number=1;
 ASSERT (SELECT amount=666.67 FROM public.finance_rows WHERE id=part);
 result := public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'action','settle','id',part,'amount',100));
 ASSERT (SELECT paid=4100 AND pending=1900 AND available=4000 FROM public.purchase_finance WHERE id=purchase);
 PERFORM public.finance_command(jsonb_build_object('action','reverse','request_id',gen_random_uuid(),'id',result->>'id'));
 ASSERT (SELECT paid=4000 AND pending=2000 FROM public.purchase_finance WHERE id=purchase);
 PERFORM public.finance_command(jsonb_build_object('action','cancel','request_id',gen_random_uuid(),'id',eid,'revision',3));
 PERFORM public.finance_command(jsonb_build_object('action','reverse','request_id',gen_random_uuid(),'id',mid));
 ASSERT (SELECT paid=0 AND pending=0 AND available=10000 FROM public.purchase_finance WHERE id=purchase);
 ASSERT (SELECT balance=5000 FROM public.finance_balances WHERE id=account);
 request := request||jsonb_build_object('request_id',gen_random_uuid(),'purchase_id',NULL,'direction','IN','amount',200);
 eid := (public.finance_command(request)->>'entry_id')::uuid;
 PERFORM public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'action','edit','id',eid,'amount',120,'count',1,'revision',1));
 ASSERT (SELECT amount=120 FROM public.finance_rows WHERE entry_id=eid);
 -- Venda com forma personalizada, entrada e recebimento parcial pela operação já existente.
 method := (public.finance_command(jsonb_build_object('action','option','request_id',gen_random_uuid(),
    'kind','method','name','Forma teste'))->>'id')::uuid;
 result := public.execute_deal_transaction(jsonb_build_object('customer_id',buyer,'deal_type','venda','total_value',300,'source','manual',
   'items_out',jsonb_build_array(jsonb_build_object('item_id',product,'evaluated_value',300)),
   'cash_movements',jsonb_build_array(jsonb_build_object('direction','IN','amount',100,'payment_method','other','method_id',method,'account_id',account)),
   'receivables',jsonb_build_array(jsonb_build_object('total_amount',200,'installments',jsonb_build_array(
     jsonb_build_object('installment_number',1,'total_installments',1,'original_value',200,'due_date',current_date))))));
 ASSERT (SELECT balance=5100 FROM public.finance_balances WHERE id=account);
 ASSERT (SELECT count(*)=1 FROM public.finance_rows WHERE method_id=method AND party='Cliente de teste');
 PERFORM public.apply_obligation_settlement(jsonb_build_object('kind','payment','source','manual','amount',60,
    'payment_method','other','method_id',method,'account_id',account,'receivable_id',result->'receivable_ids'->>0));
 -- O recebimento herda o id da venda, sem informar o vínculo.
 ASSERT (SELECT count(*)=1 FROM public.cash_movements c JOIN public.receivables r ON r.deal_id=c.deal_id
    WHERE r.id=(result->'receivable_ids'->>0)::uuid AND c.amount=60 AND c.settlement_id IS NOT NULL);
 ASSERT (SELECT balance=5160 FROM public.finance_balances WHERE id=account);
 page:=public.finance_page(jsonb_build_object('tab','flow','method',method));
 ASSERT (page->>'count')::int=2 AND (page->>'income')::numeric=160;
 ASSERT (SELECT count(*)=1 FROM public.finance_rows WHERE status='partial' AND amount=140);
 -- Uma baixa de venda aceita correções de cadastro, sem mudar o documento ou o principal.
 second_account := (SELECT id FROM public.finance_options WHERE is_default);
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE method_id=method AND amount=60;
 correction := to_jsonb(edited)||jsonb_build_object('action','edit','request_id',gen_random_uuid(),
   'row_id',edited.id,'previous_date',edited.date,'previous_amount',edited.amount,'count',1,
   'immediate',true,'date',current_date-2,'description','Recebimento corrigido','account_id',second_account,
   'customer_id',NULL,'linked_user_id',person,'notes','Outra conta');
 BEGIN
   PERFORM public.finance_command(correction||jsonb_build_object('amount',90,'confirm_replacement',true));
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'O valor vinculado%'; END;
 result := public.finance_command(correction);
 ASSERT public.finance_command(correction)=result;
 ASSERT (SELECT balance=5100 FROM public.finance_balances WHERE id=account);
 ASSERT (SELECT balance=60 FROM public.finance_balances WHERE id=second_account);
 ASSERT (SELECT account_id=second_account AND linked_user_id=person AND date=current_date-2 AND
    notes='Outra conta' AND customer_id IS NULL AND party IS NULL FROM public.finance_rows WHERE id=edited.id);
 ASSERT (SELECT account_id=account AND amount=60 FROM public.cash_movements WHERE id=edited.id);
 ASSERT (SELECT count(*)=1 FROM public.audit_log WHERE entity_id=edited.id AND action_type='FINANCE_EDIT');
 BEGIN
   PERFORM public.finance_command(correction||jsonb_build_object('request_id',gen_random_uuid()));
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'A transação mudou%'; END;
 PERFORM public.finance_command(jsonb_build_object('action','reverse','request_id',gen_random_uuid(),'id',edited.id));
 ASSERT (SELECT balance=0 FROM public.finance_balances WHERE id=second_account);
 ASSERT (SELECT balance=5100 FROM public.finance_balances WHERE id=account);
 ASSERT (SELECT count(*)=2 FROM public.finance_rows WHERE account_id=second_account AND status IN ('reversed','reversal'));
 BEGIN
   PERFORM public.finance_command(correction||jsonb_build_object('request_id',gen_random_uuid(),'revision',1,'previous_date',current_date-2));
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Esta transação não permite%'; END;
 -- A entrada de venda não passa por settlements.
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE method_id=method AND amount=100;
 PERFORM public.finance_command(to_jsonb(edited)||jsonb_build_object('action','edit','request_id',gen_random_uuid(),
   'row_id',edited.id,'previous_date',edited.date,'previous_amount',100,'count',1,'immediate',true,
   'description','Sinal','method_id',(SELECT id FROM public.finance_options WHERE code='pix')));
 ASSERT (SELECT description='Sinal' AND amount=100 FROM public.finance_rows WHERE id=edited.id);

 -- Impede trocar uma baixa que ultrapassaria o saldo do pedido. Tudo é revertido no mesmo comando.
 request := request||jsonb_build_object('request_id',gen_random_uuid(),'purchase_id',purchase,'direction','OUT','amount',500,'immediate',true,'count',1);
 initial_cash := (public.finance_command(request)->>'id')::uuid;
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE id=initial_cash;
 RESET ROLE;
 INSERT INTO public.finance_documents(user_id,movement_id,name,size,mime,path)
    VALUES(actor,initial_cash,'original.pdf',100,'application/pdf','teste-edicao');
 SET LOCAL ROLE authenticated;
 correction := request||jsonb_build_object('request_id',gen_random_uuid(),'action','edit','row_id',initial_cash,
    'previous_date',edited.date,'previous_amount',500,'revision',edited.revision,'amount',10001,'confirm_replacement',true);
 BEGIN
   PERFORM public.finance_command(correction);
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Valor maior%'; END;
 ASSERT (SELECT paid=500 FROM public.purchase_finance WHERE id=purchase);
 ASSERT (SELECT status='paid' FROM public.finance_rows WHERE id=initial_cash);
 correction := correction||jsonb_build_object('amount',750);
 result := public.finance_command(correction);
 corrected := (result->>'id')::uuid;
 ASSERT corrected<>initial_cash AND public.finance_command(correction)=result;
 ASSERT (SELECT paid=750 AND remaining=9250 FROM public.purchase_finance WHERE id=purchase);
 ASSERT (SELECT balance=4350 FROM public.finance_balances WHERE id=account);
 ASSERT (SELECT count(*)=1 FROM public.finance_rows WHERE purchase_id=purchase AND amount=750 AND id=corrected);
 ASSERT (SELECT count(*)=0 FROM public.finance_rows WHERE id=initial_cash);
 ASSERT (SELECT count(*)=1 FROM public.finance_document_list WHERE movement_id=corrected);
 ASSERT (SELECT count(*)=1 FROM public.finance_change_history WHERE action_type='FINANCE_REPLACE' AND before_amount='500.00' AND after_amount='750');
 ASSERT (SELECT count(*)=1 FROM public.audit_log WHERE action_type='FINANCE_REPLACE' AND entity_id=(result->>'entry_id')::uuid);

 -- A parcela parcialmente baixada só muda a própria data. A categoria pode seguir para as abertas.
 request := request||jsonb_build_object('request_id',gen_random_uuid(),'amount',600,'immediate',false,'count',2);
 eid := (public.finance_command(request)->>'entry_id')::uuid;
 SELECT id INTO part FROM public.finance_rows WHERE entry_id=eid AND installment_number=1;
 partial_id := (public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'action','settle','id',part,'amount',50))->>'id')::uuid;
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE id=part;
 correction := request||jsonb_build_object('action','edit','request_id',gen_random_uuid(),'row_id',part,'previous_date',edited.date,
    'previous_amount',250,'revision',edited.revision,'amount',250,'count',1,'description','Restante','date',current_date+10,
    'category_id',(SELECT id FROM public.finance_options WHERE code='general'),'apply_category',true);
 PERFORM public.finance_command(correction);
 ASSERT (SELECT date=current_date+10 AND amount=250 AND description='Restante' FROM public.finance_rows WHERE id=part);
 ASSERT (SELECT count(*)=2 FROM public.finance_rows WHERE entry_id=eid AND category_id=(correction->>'category_id')::uuid);
 ASSERT (SELECT category_id<>(correction->>'category_id')::uuid FROM public.finance_rows WHERE id=partial_id);
 result := public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'action','settle','id',part,'amount',20));
 ASSERT (SELECT category_id=(correction->>'category_id')::uuid AND description='Restante' FROM public.finance_rows WHERE id=(result->>'id')::uuid);
 ASSERT (SELECT paid=820 AND pending=530 FROM public.purchase_finance WHERE id=purchase);
 -- Redistribuir permite ajustar vencimentos e valores sem afetar o caixa.
 request:=request||jsonb_build_object('request_id',gen_random_uuid(),'count',2,'amount',120);
 eid:=(public.finance_command(request)->>'entry_id')::uuid;
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE entry_id=eid AND installment_number=1;
 correction:=jsonb_build_object('row_id',edited.id,'action','redistribute','previous_amount',edited.amount,
    'previous_date',edited.date,'revision',edited.revision,'request_id',gen_random_uuid(),
    'parts',(SELECT jsonb_agg(jsonb_build_object('id',f.id,'previous',f.amount,'previous_due',f.date,
              'amount',CASE WHEN f.installment_number=1 THEN 80 ELSE 40 END,'due',current_date+f.installment_number))
              FROM public.finance_rows f WHERE f.entry_id=eid));
 BEGIN
    PERFORM public.finance_command(jsonb_set(correction,'{parts,0,amount}','81'));
    ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'A soma%'; END;
 PERFORM public.finance_command(correction);
 ASSERT (SELECT amount=80 AND date=current_date+1 FROM public.finance_rows WHERE id=edited.id);
 ASSERT (SELECT pending=650 AND paid=820 FROM public.purchase_finance WHERE id=purchase);
 ASSERT (SELECT count(*)=1 FROM public.finance_change_history WHERE entity_id=eid AND action_type='FINANCE_DISTRIBUTE');
 -- O mesmo ajuste vale para as parcelas de uma venda, sem mudar o total do título.
 result := public.execute_deal_transaction(jsonb_build_object('customer_id',buyer,'deal_type','venda','total_value',300,'source','manual',
   'items_out',jsonb_build_array(jsonb_build_object('item_id',other_product,'evaluated_value',300)),
   'receivables',jsonb_build_array(jsonb_build_object('total_amount',300,'installments',jsonb_build_array(
     jsonb_build_object('installment_number',1,'total_installments',2,'original_value',150,'due_date',current_date+30),
     jsonb_build_object('installment_number',2,'total_installments',2,'original_value',150,'due_date',current_date+60))))));
 SELECT f.* INTO STRICT edited FROM public.finance_rows f JOIN public.installments i ON i.id=f.id
   WHERE i.receivable_id=(result->'receivable_ids'->>0)::uuid AND f.installment_number=1;
 PERFORM public.finance_command(jsonb_build_object('row_id',edited.id,'action','redistribute','previous_amount',edited.amount,
    'previous_date',edited.date,'revision',edited.revision,'request_id',gen_random_uuid(),
    'parts',(SELECT jsonb_agg(jsonb_build_object('id',i.id,'previous',i.original_value,'previous_due',i.due_date,
              'amount',CASE WHEN i.installment_number=1 THEN 100 ELSE 200 END,'due',i.due_date+5))
              FROM public.installments i WHERE i.receivable_id=(result->'receivable_ids'->>0)::uuid)));
 ASSERT (SELECT amount=100 AND date=current_date+35 FROM public.finance_rows WHERE id=edited.id);
 ASSERT (SELECT total_amount=300 AND balance=300 FROM public.receivables WHERE id=(result->'receivable_ids'->>0)::uuid);
 ASSERT (SELECT count(*)=1 FROM public.finance_change_history WHERE entity_id=edited.id AND action_type='FINANCE_DISTRIBUTE');
 -- Trocar o tipo de um avulso pendente aparece no histórico como uma única substituição.
 eid := (public.finance_command(request||jsonb_build_object('request_id',gen_random_uuid(),'purchase_id',NULL,'direction','IN','count',1,'amount',50))->>'entry_id')::uuid;
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE entry_id=eid;
 correction := to_jsonb(edited)||jsonb_build_object('action','edit','row_id',edited.id,'previous_date',edited.date,
    'previous_amount',50,'count',1,'immediate',false,'request_id',gen_random_uuid());
 PERFORM public.finance_command(correction||jsonb_build_object('amount',70));
 ASSERT (SELECT fields='["Valor"]'::jsonb FROM public.finance_change_history WHERE entity_id=eid);
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE entry_id=eid;
 result := public.finance_command(to_jsonb(edited)||jsonb_build_object('action','edit','row_id',edited.id,'previous_date',edited.date,
    'previous_amount',70,'count',1,'immediate',false,'request_id',gen_random_uuid(),'direction','OUT','confirm_replacement',true));
 ASSERT (SELECT array_agg(action_type ORDER BY action_type)=ARRAY['FINANCE_EDIT','FINANCE_REPLACE']
    FROM public.finance_change_history WHERE entity_id=(result->>'entry_id')::uuid);
 -- Pagador ou recebedor avulso: nome e documento, sem cadastro e nunca junto com um.
 correction := request||jsonb_build_object('action','create','purchase_id',NULL,'direction','OUT','count',2,'amount',90,'immediate',false,
    'party_name',' João Entregador ','party_document','529.982.247-25');
 eid := (public.finance_command(correction||jsonb_build_object('request_id',gen_random_uuid()))->>'entry_id')::uuid;
 ASSERT (SELECT count(*)=2 FROM public.finance_rows WHERE entry_id=eid AND party='João Entregador' AND party_name=party AND party_document='529.982.247-25');
 ASSERT (public.finance_page(jsonb_build_object('q','entregador'))->>'count')::int=2;
 BEGIN
   PERFORM public.finance_command(correction||jsonb_build_object('request_id',gen_random_uuid(),'customer_id',buyer));
   ASSERT false;
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
   PERFORM public.finance_command(correction||jsonb_build_object('request_id',gen_random_uuid(),'party_document','123'));
   ASSERT false;
 EXCEPTION WHEN check_violation THEN NULL; END;
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE entry_id=eid AND installment_number=1;
 correction := to_jsonb(edited)||jsonb_build_object('action','edit','row_id',edited.id,'previous_date',edited.date,'previous_amount',edited.amount,
    'amount',90,'count',2,'immediate',false,'party_name','Maria','party_document',NULL,'request_id',gen_random_uuid());
 PERFORM public.finance_command(correction);
 ASSERT (SELECT count(*)=2 FROM public.finance_rows WHERE entry_id=eid AND party='Maria' AND party_document IS NULL);
 ASSERT (SELECT fields='["Contraparte"]'::jsonb FROM public.finance_change_history WHERE entity_id=eid);
 -- A baixa herda o avulso, e a correção dela pode trocá-lo por um cadastro sem mexer no título.
 result := public.finance_command(correction||jsonb_build_object('action','settle','id',edited.id,'amount',45,'date',current_date,'request_id',gen_random_uuid())-'row_id');
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE id=(result->>'id')::uuid;
 ASSERT edited.party='Maria';
 correction := to_jsonb(edited)||jsonb_build_object('action','edit','row_id',edited.id,'previous_date',edited.date,'previous_amount',edited.amount,
    'count',1,'immediate',true,'customer_id',buyer,'request_id',gen_random_uuid());
 BEGIN
   PERFORM public.finance_command(correction);
   ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Escolha um cliente, um fornecedor%'; END;
 PERFORM public.finance_command(correction||jsonb_build_object('party_name',NULL));
 ASSERT (SELECT party='Cliente de teste' AND party_name IS NULL FROM public.finance_rows WHERE id=edited.id);
 -- A parcela ajustada guarda o próprio avulso e o leva para a baixa.
 SELECT * INTO STRICT edited FROM public.finance_rows WHERE entry_id=eid AND NOT realized;
 ASSERT edited.party='Maria';
 correction := to_jsonb(edited)||jsonb_build_object('action','edit','row_id',edited.id,'previous_date',edited.date,'previous_amount',edited.amount,
    'count',1,'immediate',false,'party_name','Pedro','party_document','11.222.333/0001-81','request_id',gen_random_uuid());
 PERFORM public.finance_command(correction);
 result := public.finance_command(correction||jsonb_build_object('action','settle','id',edited.id,'amount',45,'date',current_date,'request_id',gen_random_uuid())-'row_id');
 ASSERT (SELECT party='Pedro' AND party_document='11.222.333/0001-81' FROM public.finance_rows WHERE id=(result->>'id')::uuid);
 ASSERT NOT has_table_privilege('authenticated','public.finance_row_details','update');
 ASSERT NOT has_function_privilege('anon','private.edit_finance_transaction(jsonb)','execute');
 -- Somente o servidor registra documentos. Um comprovante aparece uma única vez no pedido.
 RESET ROLE;
 INSERT INTO public.finance_documents(user_id,movement_id,name,size,mime,path)
    VALUES(actor,mid,'comprovante.pdf',1234,'application/pdf','arquivo-teste');
 SET LOCAL ROLE authenticated;
 ASSERT (SELECT count(*)=2 FROM public.finance_document_list WHERE purchase_id=purchase);
 ASSERT NOT has_table_privilege('authenticated','public.finance_documents','insert');
 RESET ROLE;
 UPDATE public.profiles SET is_active=false WHERE id=actor;
 SET LOCAL ROLE authenticated;
 ASSERT (SELECT count(*)=0 FROM public.finance_document_list);
 ASSERT (SELECT count(*)=0 FROM public.finance_rows);
 BEGIN
   PERFORM public.finance_command(request);
   ASSERT false;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
END $$;
ROLLBACK;
