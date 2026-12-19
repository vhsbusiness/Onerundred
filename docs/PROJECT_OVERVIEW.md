# Onerundred — Visão geral do projeto

> Documento de transferência de contexto (Claude Code → OpenAI Codex). Gerado em
> 28/10/2026 a partir do código, do `CLAUDE.md`, do `README.md`, de
> `docs/INTELIGENCIA.md` e dos arquivos de memória do agente anterior.
> Não contém segredos. Itens marcados com **[não confirmado]** não puderam ser
> verificados no repositório e devem ser checados antes de serem usados como fato.

## 1. O que é o Onerundred

Painel pessoal de produtividade em português do Brasil ("one" + "hundred", com R no
lugar do H). Desenvolvido para o dono do projeto (Vitor Hugo) usar no dia a dia e
medir se o dia foi bom, entregue uma função por vez desde 17/10/2026.

Produção: `https://app.onerundred.com` (Railway, Postgres). Repositório:
`git@github.com:vhsbusiness/Onerundred.git`, branch `main`.

## 2. Funcionalidades existentes (todas no ar)

### Quadros e tarefas (estilo Trello)
- Vários quadros por usuário; `/quadros` abre o último quadro visto (`?lista=1` mostra a grade).
- Listas com prioridade (Alta/Média/Baixa) e tipo (`normal`, `today` Hoje, `tomorrow` Amanhã, `done` Feitas). Arrastar listas e tarefas (dnd-kit; toque longo no celular).
- Tarefa: título, descrição, prioridade, estimativa (min), dia agendado, checklist, imagens (Ctrl+V/anexar), lembretes ligados, cronômetro, copiar, arquivar, excluir, mover para outra lista ou para outro quadro.
- Tarefa contínua: reaparece numa lista nos dias da semana escolhidos (pausar, mudar dias, parar).
- Menu da lista: adicionar, copiar lista, mover todas as tarefas, mover lista para outro quadro, puxar tarefas de uma prioridade, arquivar todas, organizar por importância (IA), desfazer última ação, mover esquerda/direita, tipo, excluir.
- Relógio na lista com a estimativa de horas para terminá-la.
- Arquivamento automático de tarefas concluídas no dia seguinte; aba Arquivadas agrupada por quadro de origem e por dia, com busca, filtro de quadro e exclusão global.
- Compartilhamento de quadros por @ (convite, aceitar/recusar, membros, sair).
- "Trazer dados": importa prints do Trello com IA (visão).

### Dashboard (`/`)
- Notas de hoje/semana/mês ponderadas por prioridade, "realocadas", trabalhado hoje com veredito, "para terminar hoje", sequência de dias ≥ 70%.
- Sessão de trabalho (começar/pausar/retomar/encerrar), com encerramento automático quando todas as tarefas de hoje ficam prontas e aviso 10 min depois.
- Performance 0–100 (tarefas 40, sono 25, lazer 15, metas 20) e constância (dias seguidos ≥ meta).
- Análise do dia pela IA, com memória de hábitos por usuário e período de observação.
- Revisão de qualquer dia passado e de períodos (3/7/14/30 dias ou intervalo).

### Rotina e metas
- Sono (`/sono`): uma noite por dia (deitei, dormi, acordei, qualidade), médias e gráfico.
- Lazer (`/lazer`): blocos por atividade, cronômetro, totais e gráfico.
- Metas › Projetos (`/metas`): compromissos de N dias marcados no dia seguinte ("fiz ontem").
- Metas › Metas (`/metas/basicas`): sono, trabalho por dia, lazer por dia, performance alvo.
- Lembretes (`/lembretes`): título, detalhe, dia, hora, repetição; viram push.

### Notificações push
- Web Push (VAPID) com agendador interno a cada 5 min e tipos: meta de ontem, trabalho longo (IA), resumo semanal (IA), equilíbrio (IA), atrasadas, registrar sono, lembretes, sessão encerrada.

### Contas e administração
- Cadastro aberto (configurável), login por e-mail ou usuário, sessão em cookie httpOnly 30 dias, perfil com foto e senha.
- Primeiro usuário cadastrado é admin. Painel `/admin`: contas, métricas, custo de IA, período de observação da IA, fechar cadastro, trocar para o design antigo só na própria conta.

### Aparência
- Tema escuro/claro por usuário.
- Design "Atelier" (v2) é o padrão de todos: trilho lateral recolhível no PC, tipografia Bricolage Grotesque / Instrument Sans / JetBrains Mono, grade de pontos, cores originais do app. O design antigo (v1) continua no código e o admin pode ver.
- PWA instalável no celular, barra inferior, área segura do iPhone.

## 3. O que NÃO existe

- Não há pagamentos, assinaturas ou integração financeira de nenhum tipo.
- Não há testes automatizados (nenhum `*.test.*`, nenhum script `test`). A verificação é `tsc`, `eslint`, build de produção e conferência manual no navegador (celular 375 px e desktop).
- Não há e-mail transacional, recuperação de senha por e-mail nem login social.
- Não há i18n: a interface é só pt-BR.

## 4. Documentos relacionados

- `docs/ARCHITECTURE.md` — stack, estrutura de diretórios, fluxo de requisição, banco e integrações.
- `docs/BUSINESS_RULES.md` — todas as regras de negócio com números.
- `docs/DEVELOPMENT.md` — comandos, ambiente, migrations, verificação e deploy.
- `docs/MIGRATION_HANDOFF.md` — estado atual, pendências, preferências do dono e regras para não quebrar nada.
- `docs/INTELIGENCIA.md` — referência longa em um arquivo só (inclui tabela completa da API e do modelo de dados).
- `CLAUDE.md` — notas curtas do agente anterior (continuam válidas).
- `README.md` — histórico das funcionalidades e instruções de uso.

## Prévia visual Studio (v3) — 29/10/2026

Nova linguagem visual preservando a paleta: navegação flutuante, dashboard editorial com resumo real do dia, cartões, campos, botões, tabelas e modais refinados; temas claro/escuro e dock no celular. Disponível exclusivamente para a conta proprietária administradora. Os demais usuários permanecem no Atelier v2, sem adesão automática. A versão v1 clássica permanece preservada no código. Esta alteração foi preparada localmente; publicação depende de autorização explícita.

## Atualização — Studio padrão global e fontes (29/10/2026)

Por instrução explícita do proprietário, Studio v3 deixa de ser uma prévia privada e passa a ser `DEFAULT_DESIGN` para todas as contas e para o login. Esta decisão substitui as restrições de prévia descritas acima. Contas comuns recebem v3 mesmo com cookies/preferências antigas; admins podem salvar uma escolha de comparação v2/v3 em `Setting.designPreview`, apenas na própria conta. O Atelier v2 e o clássico v1 continuam preservados. Nenhuma alteração de schema ou de dados de produção é necessária.

A tipografia do v3 foi unificada em Instrument Sans: texto, títulos, métricas, etiquetas e cronômetros de trabalho/lazer/tarefa usam a mesma família, mantendo os números tabulares. O cabeçalho com data e hora e o fundo pontilhado permanecem. Implementação preparada localmente; publicar somente mediante pedido explícito.

## Descrições formatadas — 29/10/2026

A descrição da tarefa usa um editor visual sempre ativo (Tiptap), sem alternância Editar/Visualizar. Negrito, itálico, riscado e listas aparecem diretamente no texto; links HTTP(S) abrem com clique/toque em outra aba. Atalhos de teclado e histórico de desfazer são fornecidos pelo editor. O campo existente continua armazenando Markdown; descrições antigas são importadas sem migration. HTML literal inicial é escapado e links são limitados a HTTP(S). Mudanças atualizam o estado do modal; blur e fechamento por Esc continuam salvando. Interface conferida em 375/1440 px. Implementação local, aguardando publicação explícita.

## Quadros de tarefas e organização — 30/10/2026

Ao criar um quadro, escolha Lista de tarefas (padrão) ou Organização. O proprietário também pode trocar em Opções do quadro → Tipo do quadro. Organização guarda cartões, descrições, imagens e checklists sem cronômetros, atrasos ou participação nas notas. Os quadros existentes continuam como Lista de tarefas. Foram preparadas migrations PostgreSQL e SQLite; publicação pendente de autorização.

Correção de renomeação: edição do título da lista isolada do arrasto; Enter/clique fora salvam, Esc cancela; falhas mantêm o texto para tentar novamente; nomes longos quebram linha. Verificado em celular e desktop.

## Vidro e edição de checklist — 31/10/2026

Studio v3: vidro via CSS apenas na barra lateral, navegação inferior e botões (`.btn` / botões `.pill`). Paleta preservada, blur com prefixo WebKit, fundo opaco de fallback e preferência por transparência reduzida. Cartões, listas, formulários e conteúdo não recebem blur. Não foi instalado expo-glass-effect: é um componente nativo iOS, sem efeito de vidro no app Next.js/web. Versões antigas de design preservadas.

Clicar no texto do checklist permite editar inline; Enter/blur salvam, Esc cancela sem fechar o modal. O texto continua limitado a 200 caracteres. Alterar texto não marca como concluído nem inicia tarefa/sessão. Erros preservam o rascunho; checkbox continua independente. Verificações: lint, TypeScript, build, 375/1440px, vidro em claro/escuro, comportamento da edição e persistência via API. Alterações locais, sem deploy.

Complemento visual (31/10/2026): a pedido do usuário, o vidro também foi aplicado aos painéis do dashboard (métricas, análise, sessão de trabalho, performance e painéis inferiores). Escopo limitado a `.dashboard-layout` no Studio v3. Blur apenas nas superfícies externas para evitar camadas excessivas; cartões internos têm transparência e reflexo. Conferido em 375/1440px e claro/escuro; demais telas e versões antigas preservadas. Ainda não publicado.


## Vidro com transparência reduzida — 04/11/2026

O Studio v3 mantém os reflexos suaves e as bordas de vidro mesmo quando o Chrome recebe `prefers-reduced-transparency: reduce` (por exemplo, com efeitos de transparência desligados no Windows). O fundo fica opaco e o desfoque continua desligado conforme a preferência, mas o gradiente decorativo não é removido. Navegação usa a superfície padrão; hover dos botões também usa fundo opaco. Temas claro/escuro, demais versões e comportamento do aplicativo permanecem preservados. Não é uma regra por user-agent nem requer alterar configurações do computador.

## Ajustes do mapa mental — 04/11/2026

Reconectar uma subárvore arrastando sobre outro item, com indicação do destino e desfazer/refazer da operação inteira. Colagem em um texto aberto preserva a formatação suportada pelo bloco. Paleta com cores prontas/personalizadas e grade quadrada no canvas, tanto claro quanto escuro. Detalhes e limites em `MIND_MAP_REFERENCE.md`. Alterações locais, sem publicar nesta etapa.


## Bullets e quadros favoritos — 04/11/2026

Na descrição das tarefas, `-` ou `.` seguido de espaço no início do parágrafo cria a mesma lista de bullets do botão do editor. A formatação continua salva em Markdown.

Cada conta pode favoritar até cinco quadros, inclusive compartilhados, usando a estrela na grade ou no cabeçalho do quadro. Os atalhos aparecem abaixo de Quadros na barra lateral enquanto o mouse está sobre o grupo; também ficam acessíveis pelo foco do teclado. A barra recolhida mostra os ícones com os nomes no tooltip. No celular, as estrelas continuam acessíveis na grade e no quadro.

Favoritos usam `Setting.favoriteBoardIds`, sem migration, com limite e acesso validados na API `GET/PUT /api/boards/favoritos`. Quadros excluídos ou sem acesso são filtrados e deixam de ocupar vagas na próxima leitura. Falhas ao salvar preservam a seleção confirmada. Alteração local, sem publicação.

## Formatação de trechos do mapa mental — 17/11/2026

Durante a edição, selecione palavras para aplicar negrito, cor do texto ou realce apenas ao trecho. Sem seleção de texto, a barra continua formatando o bloco inteiro. Os trechos são salvos junto do texto, preservados ao copiar/colar e exportar SVG/PNG e participam do desfazer/refazer. O limite continua em 2.000 caracteres; o banco armazena intervalos validados em `MindNode.textSpans`, sem HTML arbitrário.
