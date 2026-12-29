export function isSheet(path: string) {
  return /^\/app\/(?:(?:clientes|estoque|compras)\/[\w-]+(?:\/editar)?|(?:emprestimos|negocios|usuarios|configuracoes\/(?:tipos|status))\/[\w-]+|(?:vendas|trocas)\/nova|receber|conta\/(?:perfil|senha|loja|feedback))$/.test(path);
}
