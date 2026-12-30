# JL Watches | Interface desktop com sidebar e diálogos responsivos

Implemente a refatoração da área autenticada de [jlwatchespb/jlwatchespb](https://github.com/jlwatchespb/jlwatchespb). Entregue código funcional e testes. Use como referência a revisão [54de696](https://github.com/jlwatchespb/jlwatchespb/commit/54de696ed2a269871c5c7526751d38ff0e8c9589) da `main`. Confira a branch atual e incorpore mudanças posteriores sem reverter trabalho existente.

**Use este fluxo como critério de aceite.** Abra Estoque, busque “Seiko”, clique em uma mercadoria, confira a foto e os custos, altere o preço sugerido e salve. Tudo acontece sobre a lista. Ao fechar, a busca, o filtro e a rolagem continuam no lugar, e a linha já exibe o preço atualizado. No celular, o mesmo fluxo acontece sobre os cartões.

## 1. Estrutura e limites

- Antes de editar, leia `AGENTS.md` e os guias pertinentes em `node_modules/next/dist/docs/`, conforme o projeto orienta. Confira `package.json`, `docs/architecture/loja_unica_multiusuario.md` e `docs/architecture/compras.md`. A base revisada usa Node 24, Next.js 16.3.6 com App Router, React 19, TypeScript, Tailwind 4, Lucide e Supabase.
- Trabalhe em `src/app/app`, `src/components/app`, `src/components/ui` e nos estilos e testes relacionados. Comece pelo layout e pelo fluxo completo do estoque. Aplique o padrão aos demais módulos nesta mesma tarefa.
- Preserve `requireSession()` no servidor, as verificações de sessão das ações, RLS, URLs assinadas das fotos, cálculos, auditoria, RPCs e validações. A loja é única e compartilhada por usuários ativos. Mantenha login, recuperação de senha, páginas públicas e contratos de API funcionando. Não crie migrações, permissões, módulos de negócio ou dependências de UI desnecessárias.
- Use português do Brasil e a identidade da JL Watches. Preserve o monograma, Geist, fundo escuro, superfícies grafite, ação primária branca e as cores semânticas de pendência, atraso e erro em `src/app/globals.css`. Reutilize botões, campos, formatadores de moeda/data e estados vazios existentes.

## 2. Navegação e área útil

Refatore `src/components/app/app-shell.tsx`, `src/app/app/layout.tsx` e `src/components/ui/layout.tsx`. Separe a navegação global do `PageHeader` de cada módulo. Remova a barra horizontal global no desktop. Mantenha em cada página um cabeçalho local com título, resumo e ação principal alinhada à direita. Dispense a seta de voltar nas raízes dos módulos no desktop.

| Largura | Navegação | Área de trabalho |
| --- | --- | --- |
| A partir de 1280 px | Sidebar fixa à esquerda, expandida por padrão, cerca de 248 px. Recolhida, ocupa cerca de 72 px. | Conteúdo fluido, tabelas, filtros e ações na mesma faixa quando couberem. |
| 1024 a 1279 px | Mesma sidebar, inicialmente recolhida se não houver preferência salva. | Preserve espaço para a tabela. Oculte primeiro colunas secundárias, disponíveis na ficha. |
| Abaixo de 1024 px | Topo compacto com marca e botão Menu. Abra a navegação completa numa gaveta lateral sobreposta. | Cartões compactos em telas estreitas. Use duas colunas ou tabela no tablet quando houver espaço real. |

- Crie uma única definição tipada de navegação para sidebar e gaveta. Agrupe **Início** e **Pendências** em Visão geral, **Clientes**, **Estoque**, **Compras**, **Negócios** e **Empréstimos** em Operação, **Configurações** e **Conta** na base. Deixe **Falar** acessível em ambos os estados. Destaque Configurações em `/app/usuarios` e `/app/configuracoes/tipos`. Com um diálogo aberto, preserve a identificação do módulo de origem.
- Use ícones Lucide, indicação da página ativa, `aria-current`, controle com `aria-expanded` e nomes acessíveis. Recolhida, a sidebar exibe dicas ao passar o mouse ou focar. Salve apenas a preferência visual de expansão no navegador, com inicialização compatível com SSR e hidratação. A gaveta móvel começa fechada e tem estado independente.
- Abaixo de 1024 px, mantenha a barra inferior atual com **Início, Clientes, Falar, Estoque e Conta**. O microfone central continua acionável com um toque. A gaveta fecha ao escolher um destino, clicar fora ou pressionar Esc. Com gaveta ou diálogo aberto, deixe a navegação de fundo inativa.
- Remova o `max-w-5xl` global da área de trabalho e revise os `max-w-xl`, `max-w-2xl` e `max-w-4xl` locais. Use coluna principal com `min-width: 0`, espaços laterais de 24 a 32 px no desktop e 16 px no celular. Recolher a sidebar deve devolver largura ao conteúdo, sem sobreposição. Reserve o espaço da barra inferior só onde ela aparece. Preserve `#conteudo`, o atalho de acessibilidade, áreas seguras, aviso offline, PWA e service worker.

## 3. Início e listas

Na página inicial (`/app`), revise `src/app/app/page.tsx`, `home-voice.tsx`, `quick-actions-grid.tsx` e `onboarding-card.tsx`. Organize o desktop com os quatro indicadores no topo, mantendo seus valores e links. Abaixo, distribua ações rápidas e pendências em duas colunas na proporção 2:1. Se não houver pendências, deixe as ações ocuparem a largura disponível. Preserve primeiros passos, estados vazios e contagens condicionais. Reduza a área do microfone no desktop e evite repetir ali os atalhos de navegação já disponíveis na sidebar. No celular, mantenha a prioridade do toque e o acesso às seis ações rápidas e a Compras.

No desktop, implemente tabelas semânticas com cabeçalho claro, linhas de cerca de 52 a 64 px, miniaturas discretas, valores monetários tabulares à direita, foco visível e ações compactas. Use botões de largura adequada ao rótulo e evite esticar os botões pela linha no desktop. Coloque busca e filtros junto à tabela. Escolha a apresentação pela largura útil do módulo. No celular, use cartões com os mesmos dados essenciais e ações. Compartilhe filtros, seleção e dados entre apresentações, sem duplicar consultas, formulários ou IDs.

| Módulo | Conteúdo sugerido para a lista desktop |
| --- | --- |
| Estoque | Foto e mercadoria, marca/modelo, identificação, situação, custo total, venda sugerida e ações aplicáveis. |
| Clientes | Nome, telefone, saldo em aberto, atrasado e sinalização de avulso. |
| Compras | Pedido, data, país/fornecedor, unidades, custo em reais, previsão ou recebimento e status. |
| Negócios | Data, tipo, cliente, descrição, total e valores recebidos, pagos ou em aberto conforme o tipo. |
| Empréstimos | Cliente, principal, total com juros, saldo, próxima parcela e situação. |

Revise `stock-list.tsx`, `customer-list.tsx`, `deals-list.tsx` e as páginas de Compras e Empréstimos, que renderizam suas próprias listas. Preserve as buscas e filtros atuais. Diferencie lista vazia de pesquisa sem resultado. Clicar na linha ou no cartão abre a ficha. Ofereça um link ou botão identificável por teclado no nome. Botões internos, como **Vender**, executam apenas sua ação. Evite controles interativos aninhados.

## 4. Padrão de diálogo

Crie um componente acessível compartilhado, por exemplo `src/components/ui/responsive-dialog.tsx`. Centralize nele abertura, foco, bloqueio do fundo, título, botão de fechar, corpo e rodapé. Reaproveite os formulários de domínio. Cada módulo continua responsável por seus dados e ações.

- No desktop, use diálogo centralizado de até 520 px para ações curtas, 720–840 px para fichas e 960–1080 px para compras ou fluxos complexos. Limite a altura a cerca de 90dvh. Mantenha título, X e rodapé visíveis, com uma única rolagem no corpo. Remova o cabeçalho de página duplicado de dentro da ficha. Formulários largos podem usar duas colunas e campos relacionados lado a lado.
- No celular, use tela cheia para fichas e formulários longos, com `100dvh`, áreas seguras e uma coluna. Ações curtas podem abrir em painel inferior. Garanta acesso ao campo focado e ao rodapé com o teclado virtual aberto. Mantenha controles de toque de pelo menos 44 px, campos de 16 px e os campos nativos de data com 48 px de altura.
- Garanta nome acessível, foco inicial, ciclo de Tab e Shift+Tab, Esc, restauração do foco e bloqueio de interação e rolagem do fundo. Se a linha sair do filtro, devolva o foco à lista ou à busca. Respeite movimento reduzido. Confirme o descarte quando houver alterações pendentes, inclusive ao sair por X, Cancelar, clique externo ou Voltar.
- Mostre carregamento ao abrir. Carregue os detalhes sob demanda com o usuário autenticado. Trate erro com nova tentativa e registro ausente com saída segura. Ao trocar de registro, descarte respostas atrasadas. Evite montar um formulário por linha ou pré-carregar todas as fichas.
- Separe a gravação da navegação. Permita que os formulários informem o resultado ao diálogo por uma função tipada como `onSaved`. Revise `router.push`, `router.refresh` e links de retorno nos formulários e painéis. Durante a gravação, indique **Salvando…**, impeça envio duplo e aguarde o resultado. Em caso de erro, preserve os campos e mostre a mensagem no diálogo. Após um cadastro ou edição simples bem-sucedidos, atualize a lista e os indicadores afetados, feche o diálogo e anuncie o resultado. Confira se o registro mudou de filtro e nunca force a recarga total da página. Mantenha abertos os resumos e avisos que exigem ação posterior.

### URLs e continuidade

Use uma estratégia única de navegação para as fichas. Mantenha a leitura no servidor e limite os Client Components às partes interativas. Prefira preservar as URLs atuais com rotas interceptadas e paralelas do App Router se forem adequadas à versão instalada. Outra opção é controlar o diálogo na URL da tela de origem e adaptar as rotas antigas para abrir a mesma ficha. Escolha uma abordagem e valide os comportamentos abaixo.

1. Listas, Início, Configurações, Conta e Pendências continuam sendo páginas. Ao abrir uma ficha pela lista, atalho, estado vazio ou pendência, preserve a origem montada, com busca, filtros, posição e paginação quando houver.
2. Links diretos, nova aba, recarga e retorno após login devem carregar o mesmo registro ou formulário. Sem origem anterior, abra sobre a lista correspondente ou Início e feche para um destino interno seguro. Preserve `filtro`, `cliente`, `item`, `divida`, `voltar`, `confirmar=1`, `novo=1`, `version` e âncoras pertinentes. Continue validando retornos com `safeNextPath`.
3. Voltar fecha o diálogo aberto a partir da lista e Avançar restaura a ficha. Fechar por X não deve reabri-la imediatamente nem sair do app por um `back()` sem origem conhecida. Se usar `@modal`, implemente os fallbacks e o encerramento do slot ao trocar de módulo.
4. Detalhe e edição compartilham o mesmo diálogo. Para transições como cliente → receber ou compra → mercadoria, altere o conteúdo ativo e preserve o retorno. Mantenha os cadastros rápidos de `pickers.tsx` dentro do fluxo, com seleção do registro criado. Evite empilhar formulários e perder dados entre etapas.

## 5. Estoque como referência de implementação

A partir de `/app/estoque`, unifique `/app/estoque/novo`, `/app/estoque/[id]` e `/app/estoque/[id]/editar` usando `ItemForm`, `getItemDetail`, `listItemTypes` e os painéis existentes. Use `createItemFormAction` e `updateItemFormAction` de `src/app/actions/items.ts`.

1. **Nova mercadoria** abre a ficha vazia. Clicar em um produto existente abre a mesma ficha preenchida e pronta para editar os campos permitidos, sem precisar navegar até “Editar”. No topo, exiba nome, situação, indicação de avulsa ou custo pendente e botão de fechar.
2. Em **Dados**, coloque foto, nome, tipo, marca, modelo, campos de identificação condicionais, valor de compra, preço sugerido e observações. No desktop, deixe foto e resumo de valores à esquerda e campos à direita. Preserve a prévia, câmera, upload privado e imagem anterior ao editar.
3. Em **Custos** e **Histórico**, preserve composição do custo, margem em reais quando calculável, origem, pedido, troca, venda e links relacionados. Mantenha os dados digitados ao trocar de aba. Se a validação falhar, revele a aba do primeiro campo inválido e leve o foco até ele. Separe as ações imediatas dos painéis de custo e situação do envio do formulário principal. Evite formulários aninhados. Deixe claro o que já foi gravado e proteja o rascunho durante atualizações.
4. Reconcilie a divergência atual entre a ficha e a tela de edição. `updateItem` em `src/lib/domain/items.ts` aceita `disponivel`, `reservado` e `em_preparacao`. O controle manual de situação só alterna disponível e reservado. **Vender** só aparece para disponível. Ao reservar ou liberar, respeite as regras existentes. Mercadoria vendida é de consulta, com as exceções já previstas para custo pendente e vínculo de avulsos. Preserve `CostPendingPanel`, `ProvisionalItemPanel`, `ItemCostsPanel` e `ItemStatusToggle`.
5. No rodapé, use **Cancelar** e **Salvar mercadoria** ou **Salvar alterações**. Em consulta pura, use **Fechar**. Se a mercadoria foi salva, mas o envio da foto falhou ou `costsSaved` retornou `false`, mantenha o aviso e ofereça continuar com o ID salvo. Impeça recriação acidental. Se a abertura veio de outro formulário, devolva o item selecionado à etapa de origem.

## 6. Aplicação aos demais módulos

| Fluxo | Resultado esperado |
| --- | --- |
| `/app/clientes`, `/app/clientes/novo`, `/app/clientes/[id]` e `/app/clientes/[id]/editar` | Unifique `CustomerForm` e detalhes. Exiba cadastro, resumo financeiro, dívidas, parcelas e histórico. Preserve aviso de duplicidade, transformação e vínculo de avulsos, telefone, venda, recebimento, empréstimo e voz contextual. |
| `/app/compras`, `/app/compras/nova`, `/app/compras/[id]` e `/app/compras/[id]/editar` | Use diálogo largo com `PurchaseForm` e `PurchasePanel`. Agrupe dados do pedido, itens e totais. Preserve país, moeda, cotação, taxas, frete, sugestões, pagadores e rateio. Ao criar, apresente o pedido salvo no mesmo diálogo. Respeite `isPurchaseEditable`. Permita entrada única no estoque após conclusão, com confirmação, bloqueio posterior e acesso às mercadorias geradas. |
| `/app/negocios` | Hoje `DealsList` aponta o clique para o cliente. Abra uma ficha de leitura do próprio negócio com os dados de `DealCardView`. Em link direto, resolva o ID no servidor com as mesmas regras da lista. Deixe **Ver cliente** como ação separada. Preserve totais e saldos. Não ofereça edição financeira sem operação existente. |
| `/app/vendas/nova` e `/app/trocas/nova` | Reutilize `SaleWizard`, `TradeWizard` e `WizardStep` em um diálogo por fluxo. Deixe o resumo visível ao lado no desktop. Preserve pré-seleções, parcelas, pagamentos, volta da troca, validações, confirmação e `DoneScreen`. |
| `/app/receber` | Adapte `ReceiveFlow` para escolher cliente, dívida e parcela no diálogo. Preserve pagamento parcial, quitação, retorno entre etapas e o resultado com **Desfazer**. |
| `/app/emprestimos`, `/app/emprestimos/novo` e `/app/emprestimos/[id]` | Use `LoanForm` para cadastro e ficha com juros, parcelas, saldo, recebimento, renegociação e contrato. Preserve confirmação e resumo ao concluir. Mantenha `/app/emprestimos/[id]/contrato` como página imprimível com versões, emissão e PDF. Oculte também a sidebar na impressão. |
| `/app/pendencias` | Abra a ficha correspondente a partir de cada pendência. Atualize contadores e lista após resolver ou vincular. Preserve os atalhos `#custos` e `#mercadorias`. |
| `/app/configuracoes`, `/app/configuracoes/tipos` e `/app/usuarios` | Mantenha as páginas de navegação e listagem. Mova o cadastro inline de tipos e usuários para diálogos. Adapte edição de tipo, detalhes, troca de senha e ativação/desativação, respeitando as restrições do próprio usuário. |
| `/app/conta` | Organize resumos em grade no desktop. Abra perfil, senha, dados da loja e envio de relato em diálogos. Preserve exportação, suporte, `#feedback` e saída da conta. |

### Voz e sobreposição de diálogos

Preserve uma instância de `VoiceProvider` em `src/components/voice/voice-provider.tsx`. Registre em `VoiceScreen` o cliente, item ou empréstimo em primeiro plano e restaure o contexto ao voltar. O painel **Falar** já usa Esc, foco e bloqueio do scroll. Coordene as camadas para que somente a mais alta receba interação. Um Esc fecha a voz e devolve o foco ao diálogo ainda aberto, mantendo o rascunho. Preserve digitação alternativa, microfone e atualizações após comandos.

## 7. Validação e entrega

Atualize `tests/e2e/ui-responsive.e2e.ts`. Ele reprova qualquer `aside`, classe com “sidebar” ou rótulo contendo “menu” e ainda descreve a navegação desktop no topo. Substitua essas expectativas por verificações reais de visibilidade, localização e interação por largura. Revise os seletores que assumem o primeiro `header`, apenas `main h1` e formulários inline de tipos e usuários. Use papéis e nomes acessíveis dentro do diálogo ativo. Mantenha as verificações existentes de login, toque, áreas seguras, datas, voz, operações e ausência de overflow.

- [ ] Preserve a matriz atual de aparelhos de 360 a 1440 px e acrescente 1024×768, 1280×800 e 1920×1080. Teste também a transição 1023 → 1024 px. Verifique a largura útil, o estado recolhido após recarregar, a navegação por teclado e o fechamento da gaveta.
- [ ] Teste a jornada “Seiko” do início ao fim no desktop e no celular. Inclua cadastro, edição, validação, falha no servidor, envio duplo, cancelamento com alterações, troca de registro, consulta de vendido e correção de custo pendente. Garanta que salvar não exija F5.
- [ ] Teste abrir por link direto, recarregar, Voltar e Avançar, fechar e restaurar o foco. Confira que Esc no painel de voz não fecha a ficha. Verifique se o último campo e as ações permanecem acessíveis em telas baixas e com teclado virtual.
- [ ] Confira cliente → venda parcelada, recebimento → desfazer, troca, empréstimo → contrato, tipos → compra → entrada única → estoque, pendências, administração de usuários e conta. Atualize comentários que ainda proíbem sidebar ou tabelas.
- [ ] Execute `npm run lint`, `npm run typecheck`, `npm run test:unit` e `npm run build`. Para integração e UI, use exclusivamente um Supabase isolado de testes, sem usuários reais, com as variáveis verificadas. Execute as suítes uma de cada vez. Rode `npm run test:e2e`, depois sirva o build com `npx next start -p 3100` e execute `npm run test:ui` com `UI_BASE_URL=http://localhost:3100`, `CHROME_PATH` se necessário e `UI_SCREENSHOT_DIR` para as capturas. Nunca rode a limpeza de testes no banco da loja.

Ao terminar, mostre os arquivos principais alterados, a estratégia de navegação, os testes executados e os impedimentos concretos. Inclua capturas de Início, Estoque com sidebar aberta e recolhida, ficha de mercadoria no desktop e no celular e compra com vários itens. Use dados fictícios de teste. Se faltar infraestrutura, conclua as verificações disponíveis e identifique o que ficou sem validação.
