# Compras (importações)

Um pedido (`purchases`) tem vários relógios (`purchase_items`) e um status só:
Pedido feito → Enviado → Na alfândega → Concluído (ou Cancelado).

## Custo de cada relógio

- Valor do relógio, taxa de serviço e frete são em iene, **por unidade**. Taxa de importação e venda são em reais.
- Cada parcela em iene × cotação do pedido é arredondada em centavos; o custo é a soma delas + taxa de importação.
- O frete entra **uma vez**. A planilha original somava duas vezes, por engano na fórmula.
- Valor declarado é informativo. "Quem pagou" guarda nome e porcentagem por relógio e precisa somar 100%.

## Entrada no estoque

- Só pedido **Concluído** libera. A RPC `stock_purchase` cria uma mercadoria por unidade, categoria `relogio`.
- Valor de compra = relógio convertido. Taxa de serviço, frete e importação viram custos separados da mercadoria.
- Acontece uma única vez (trava no banco). Depois o pedido não muda; correções são feitas na mercadoria.
- Não gera movimento de caixa nem conta a pagar.

## Código

Regras: `src/lib/domain/purchases.ts`. Escrita só pelas RPCs `save_purchase`, `set_purchase_status` e `stock_purchase`.
Testes: `tests/unit/purchases.test.ts` e `tests/e2e/purchases.e2e.ts`.
