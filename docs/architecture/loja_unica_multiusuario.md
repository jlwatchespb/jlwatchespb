# Loja única com vários usuários

O sistema atende só a JL Watches. Não há contas separadas, planos nem cobrança.
Os relatórios e planos anteriores nesta pasta descrevem a versão multi-tenant e ficam como histórico.

## Quem acessa

- Todos os usuários ativos têm o mesmo poder: veem, registram, editam e gerenciam outros usuários.
- Não existe cadastro público. Um usuário ativo cria o outro em **Configurações → Usuários**, com senha provisória.
- O primeiro usuário é criado no computador com `npm run user:create`.
- Toda conta nasce com `profiles.is_active = false`. Só o servidor (service role) ativa. Quem se cadastrar direto na
  API do Supabase continua sem ver nem gravar nada.
- Desativar corta os dados na hora e bloqueia novos logins. O histórico da pessoa permanece.

## Dados

- `user_id` nas tabelas do negócio é o **autor** do registro, não o dono. Um trigger impede trocar o autor.
- As políticas RLS exigem `is_active_member()`; ao inserir, `user_id` precisa ser o próprio usuário.
- `store_settings` tem uma única linha, com os dados da loja usados como credor nos contratos.
- O assistente de voz foi removido. Os registros anteriores permanecem no banco para preservar o histórico.
- **Desfazer** um recebimento continua sujeito às regras de autoria e auditoria da operação.
- Fotos ficam na pasta `loja/` do bucket privado `item-photos`.

## Testes

As suítes E2E dividem os dados da loja: rode uma por vez. Elas se recusam a rodar em banco com usuário real.
A loja já está em uso: teste só em banco separado (`supabase start`), com as variáveis apontando para ele.
