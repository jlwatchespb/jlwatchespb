# Compras

Um pedido (`purchases`) é de qualquer país e moeda, tem várias mercadorias (`purchase_items`) e um status só:
de fábrica, Pedido feito → Enviado → Na alfândega → Concluído (ou Cancelado).

## Status do pedido

- Cadastrados em Configurações → Status do pedido (`purchase_statuses`), com nome e cor do badge. `purchases.status` guarda o código.
- O nome é livre; o que o pedido permite vem de `stage`: **aberto** (em andamento), **recebido** (grava a data e libera a entrada no estoque) ou **cancelado** (trava o pedido e solta as mercadorias para outros).
- Pedido novo começa no primeiro status aberto ativo, na ordem de cadastro.
- Não se apaga, só se desativa; sempre resta um ativo de cada efeito, e o efeito não muda se algum pedido usa o status. Quem garante é o banco. Regras da tela em `src/lib/domain/purchase-statuses.ts`.

## Fornecedores

- Cadastrados em Configurações → Fornecedores (`suppliers`): título, CPF ou CNPJ, contato e endereço, com busca de CEP e CNPJ. Nada é obrigatório; o que for preenchido é conferido. Regras em `src/lib/domain/suppliers.ts`.
- O pedido escolhe um deles (`purchases.supplier_id`) ou nenhum. `purchases.origin` guarda uma cópia do nome e os nomes digitados em pedidos antigos.
- Não se apaga, só se desativa: sai das escolhas e continua nos pedidos que já o citam.

## País e moeda

- O país digitado sugere a moeda (`src/lib/currencies.ts`); país fora da lista pode ser escrito, escolhendo a moeda à mão.
- `exchange_rate` é quanto vale 1 unidade da moeda em reais, com até 8 casas. Compra em real usa 1, e a tela não pede cotação.
- Pedido novo começa sem país nem moeda: nada é presumido. O tipo só vem escolhido quando a loja tem um único tipo ativo.

## Tipos de mercadoria

- Cadastrados em Configurações → Tipos de mercadoria (`item_types`) e usados em compras, estoque e trocas.
- `items.category` e `purchase_items.item_type` guardam o código; renomear o tipo não mexe no que já existe.
- A loja começa só com **Relógio**; os demais são criados por ela. Tipo não se apaga, só se desativa.
- `item_types.fields` define os campos do cadastro, na ordem da tela: `{key, label, kind, …}`. `kind` pode ser `texto`, `numero` (casas decimais e máximo de dígitos), `booleano`, `cor` (lista pronta em `src/lib/colors.ts`), `medida` (unidade e valores sugeridos) ou `lista` (opções do tipo).
- Os valores ficam em `items.attributes`, pela `key`, que não muda quando o campo é renomeado. `marca` e `modelo` são exceção: ficam em `brand`/`model`, que as compras e as buscas usam.
- Tirar um campo ou uma opção do tipo não apaga o que as mercadorias já têm. Regras em `src/lib/domain/item-fields.ts`.

- `item_types.cost_types` são os nomes oferecidos ao adicionar um custo na mercadoria. `item_costs.category` guarda o próprio nome: renomear ou remover um tipo de custo não mexe nos custos já lançados. Mercadoria sem tipo aceita os de todos os tipos ativos.

## Custo de cada mercadoria

- Valor, taxa de serviço e frete são na moeda do pedido, **por unidade**. Taxa de importação e venda são em reais.
- Cada parcela × cotação é arredondada em centavos; o custo é a soma delas + taxa de importação.
- O frete entra **uma vez**. A planilha original somava duas vezes, por engano na fórmula.
- Valor declarado é informativo. O rateio antigo está arquivado em `purchase_payer_archive`. Só baixas financeiras entram no valor pago.

## Mercadorias do pedido

- São mercadorias já cadastradas: **Adicionar mercadoria** cadastra uma nova e **Selecionar do estoque** escolhe uma que existe. O vínculo é `items.purchase_item_id`; a linha guarda uma cópia de tipo, marca e modelo.
- A cadastrada pelo pedido nasce "Em pedido" (`em_preparacao`): sem custo e fora da venda até a entrada. Se o pedido não for salvo, ela continua no estoque e pode ser selecionada depois.
- Vendida não pode ser selecionada, e uma mercadoria fica em um pedido só. A selecionada continua à venda enquanto o pedido está aberto.
- Linha sem mercadoria vinculada só existe em pedidos antigos: a mercadoria nasce na entrada.

## Entrada no estoque

- Só pedido com status de **recebido** libera, pela opção **Dar entrada no estoque** no menu de ações da lista de compras. A RPC `stock_purchase` põe o custo do pedido na mercadoria vinculada, no lugar do valor de compra que ela tinha; custos lançados à mão ficam. Com quantidade maior que 1, cria as outras iguais, sem identificação e imagens.
- Valor de compra = valor convertido. Taxa de serviço, frete e importação viram custos separados da mercadoria (nomes fixos da RPC: Serviço, Frete, Importação ou, em real, Outro), mesmo que o tipo não os ofereça.
- Acontece uma única vez (trava no banco). Depois o pedido não muda; correções são feitas na mercadoria.
- Não gera movimento de caixa nem conta a pagar.

## Código

Regras: `src/lib/domain/purchases.ts` e `src/lib/domain/item-types.ts`. Pedidos são gravados só pelas RPCs
`save_purchase`, `set_purchase_status` e `stock_purchase`.
Testes: `tests/unit/purchases.test.ts` e `tests/e2e/purchases.e2e.ts`.

## Financeiro do pedido

A ficha tem as abas Geral e Mercadorias. Depois de salva, ganha também Anexos e Financeiro. A conta a pagar nasce em **Nova transação**. O valor disponível é o custo em reais menos as baixas líquidas e o saldo das parcelas agendadas. O saldo a pagar inclui as parcelas agendadas. A entrada no estoque é independente da quitação.

A RPC `finance_command` trava o pedido, valida o saldo em centavos e aceita uma chave por operação. Transações imediatas criam e liquidam um título de uma parcela na mesma chamada. O estorno imediato cancela o título. Nas despesas agendadas o estorno reabre a parcela. O autor e a pessoa vinculada são independentes.

A edição passa por `private.edit_finance_transaction`, também via `finance_command`. Conta, forma de pagamento, data, categoria, descrição e contraparte de uma baixa ficam em `finance_row_details`, e `cash_movements` continua imutável. Mudar o valor ou o tipo de um lançamento avulso ou imediato exige confirmação e gera estorno e reposição na mesma transação. O valor de vendas e de baixas parceladas é protegido. A ação `redistribute` ajusta valores e vencimentos das parcelas intactas sem alterar a soma. `finance_change_history` reúne essas mudanças na aba Histórico.

A janela segue a do ERP Oficina. As abas são Detalhes, Parcelas, Acréscimos e descontos, a contraparte (Cliente, Fornecedor ou Usuário), o documento de origem (Pedido, Venda ou Troca, só quando existe), Anexos e Histórico. Os dados das abas de consulta vêm de `transactionActivity`. A troca da contraparte é feita em Detalhes; a baixa e o estorno ficam nas ações da lista.

Clientes, fornecedores, usuários e mercadorias são escolhidos pelos seletores de `src/components/app/selects`: um botão mostra o vínculo atual e abre a lista com busca, e um clique escolhe e fecha. A lista é lida ao abrir. Cliente e fornecedor podem ser cadastrados na própria janela.

A contraparte é um cliente, um fornecedor, um usuário (`linked_user_id`) ou o que foi digitado em nome e CPF/CNPJ. Na baixa, a contraparte já está no título, e o usuário que pagou ou recebeu é informado à parte; ao editar essa baixa, os dois vínculos são mantidos. Os dois campos ficam sempre na janela: com cadastro vinculado, mostram os dados dele e ficam travados; ao desvincular, mantêm o conteúdo e voltam a ser editáveis. O que é digitado fica em `party_name` e `party_document`, em `finance_entries` e `finance_row_details`, e o banco não aceita esses campos junto com um cadastro. Regras em `src/lib/domain/finance-party.ts`.

O vínculo de uma transação vem de onde ela é registrada e não é escolhido na janela. Na aba Financeiro do pedido, `finance_entries.purchase_id` recebe o pedido. Na aba Financeiro da venda ou troca, a transação liquida o saldo dela por `apply_obligation_settlement`, das parcelas mais antigas para as mais novas, e o caixa herda o `deal_id`. No módulo Financeiro o lançamento é sempre avulso.

Juros, multa, outros acréscimos, descontos e taxa de recebimento são linhas de `finance_adjustments`. Na parcela em aberto, o acréscimo aumenta o valor cobrado e o desconto é um abatimento. Na baixa só cabe desconto: o título é quitado pelo valor cobrado e `cash_movements` registra o líquido. Como o caixa é imutável, mudar os descontos de uma baixa estorna o movimento e registra outro, com outro id; o par antigo sai das listas (`replaced_by`, `replaced`). O percentual incide sobre o valor de face, nunca sobre o acumulado. As bandeiras ficam em `finance_card_brands`, por conta e forma de pagamento, com uma taxa por quantidade de parcelas. Regras em `src/lib/domain/finance-adjustments.ts`.

O lançamento futuro aceita valor e vencimento por parcela (`parts`). A ação `reparcel` refaz o que está em aberto, com motivo opcional no histórico; o total só pode mudar fora das vendas, e parcelas com acréscimo ou desconto ativo não entram. Regras em `src/lib/finance/installment-plan.ts`.

Plano de conta (por natureza), centro de custo e tipo de documento são opções de `finance_options`, editadas em Cadastros financeiros. Os dois primeiros são opcionais na transação. O documento relacionado fica em `document`, só como referência: o valor dele não altera o da transação.

O módulo usa `finance_page` para consultar movimentos e parcelas, com filtros e paginação. O extrato deriva apenas de `cash_movements`. Movimentos anteriores ficam sem conta. O histórico anterior de contratos é preservado e a criação de empréstimos foi desativada.

Documentos privados do pedido, da transação e de suas baixas ficam em `finance-documents`. As ações do servidor exigem sessão ativa para emitir links temporários. A aba de anexos consolida os vínculos sem duplicar documentos.

Teste a migration em banco descartável com `tests/sql/finance_transactions.sql` antes de aplicar na loja.
