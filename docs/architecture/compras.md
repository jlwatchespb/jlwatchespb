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
- Valor declarado é informativo. "Quem pagou" guarda nome e porcentagem por mercadoria e precisa somar 100%.

## Mercadorias do pedido

- São mercadorias já cadastradas: **Adicionar mercadoria** cadastra uma nova e **Selecionar do estoque** escolhe uma que existe. O vínculo é `items.purchase_item_id`; a linha guarda uma cópia de tipo, marca e modelo.
- A cadastrada pelo pedido nasce "Em pedido" (`em_preparacao`): sem custo e fora da venda até a entrada. Se o pedido não for salvo, ela continua no estoque e pode ser selecionada depois.
- Vendida não pode ser selecionada, e uma mercadoria fica em um pedido só. A selecionada continua à venda enquanto o pedido está aberto.
- Linha sem mercadoria vinculada só existe em pedidos antigos: a mercadoria nasce na entrada.

## Entrada no estoque

- Só pedido com status de **recebido** libera. A RPC `stock_purchase` põe o custo do pedido na mercadoria vinculada, no lugar do valor de compra que ela tinha; custos lançados à mão ficam. Com quantidade maior que 1, cria as outras iguais, sem identificação e imagens.
- Valor de compra = valor convertido. Taxa de serviço, frete e importação viram custos separados da mercadoria (nomes fixos da RPC: Serviço, Frete, Importação ou, em real, Outro), mesmo que o tipo não os ofereça.
- Acontece uma única vez (trava no banco). Depois o pedido não muda; correções são feitas na mercadoria.
- Não gera movimento de caixa nem conta a pagar.

## Código

Regras: `src/lib/domain/purchases.ts` e `src/lib/domain/item-types.ts`. Pedidos são gravados só pelas RPCs
`save_purchase`, `set_purchase_status` e `stock_purchase`.
Testes: `tests/unit/purchases.test.ts` e `tests/e2e/purchases.e2e.ts`.
