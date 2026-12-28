# Compras

Um pedido (`purchases`) é de qualquer país e moeda, tem várias mercadorias (`purchase_items`) e um status só:
Pedido feito → Enviado → Na alfândega → Concluído (ou Cancelado).

## País e moeda

- O país digitado sugere a moeda (`src/lib/currencies.ts`); país fora da lista pode ser escrito, escolhendo a moeda à mão.
- `exchange_rate` é quanto vale 1 unidade da moeda em reais, com até 8 casas. Compra em real usa 1, e a tela não pede cotação.
- Pedido novo começa sem país, moeda nem tipo: nada é presumido.

## Tipos de mercadoria

- Cadastrados em Configurações → Tipos de mercadoria (`item_types`) e usados em compras, estoque e trocas.
- `items.category` e `purchase_items.item_type` guardam o código; renomear o tipo não mexe no que já existe.
- `fields` diz quais campos de identificação o cadastro mostra (série, IMEI, placa). Tipo não se apaga, só se desativa.

## Custo de cada mercadoria

- Valor, taxa de serviço e frete são na moeda do pedido, **por unidade**. Taxa de importação e venda são em reais.
- Cada parcela × cotação é arredondada em centavos; o custo é a soma delas + taxa de importação.
- O frete entra **uma vez**. A planilha original somava duas vezes, por engano na fórmula.
- Valor declarado é informativo. "Quem pagou" guarda nome e porcentagem por mercadoria e precisa somar 100%.

## Entrada no estoque

- Só pedido **Concluído** libera. A RPC `stock_purchase` cria uma mercadoria por unidade, com o tipo escolhido no pedido.
- Valor de compra = valor convertido. Taxa de serviço, frete e importação viram custos separados da mercadoria.
- Acontece uma única vez (trava no banco). Depois o pedido não muda; correções são feitas na mercadoria.
- Não gera movimento de caixa nem conta a pagar.

## Código

Regras: `src/lib/domain/purchases.ts` e `src/lib/domain/item-types.ts`. Pedidos são gravados só pelas RPCs
`save_purchase`, `set_purchase_status` e `stock_purchase`.
Testes: `tests/unit/purchases.test.ts` e `tests/e2e/purchases.e2e.ts`.
