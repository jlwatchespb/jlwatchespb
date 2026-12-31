export function isSheet(path: string) {
  return /^\/app\/(?:(?:clientes|estoque|compras|vendas)\/[\w-]+(?:\/editar)?|(?:emprestimos|negocios|usuarios|configuracoes\/(?:tipos|status|fornecedores))\/[\w-]+|trocas\/nova|receber|conta\/(?:perfil|senha|loja|feedback))$/.test(path);
}
