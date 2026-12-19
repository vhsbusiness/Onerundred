# Onerundred — Regras de negócio

> Parte da transferência de contexto. Cada regra aponta o arquivo onde vive.
> Mudar qualquer número aqui muda o que o usuário vê; a explicação em
> `src/components/settings/SettingsForm.tsx` e no README precisa acompanhar.

## 1. Prioridades, peso e nota (`src/lib/metrics.ts`)

- Prioridade da tarefa: 1 Alta (3 pontos), 2 Média (2), 3 Baixa (1). Prioridade da lista: 1 Alta ×1,5, 2 Média ×1, 3 Baixa ×0,5. Peso = pontos × multiplicador.
- Nota do período [início, fim) = peso concluído no período ÷ (peso concluído + peso aberto ao fim) × 100, arredondado. Sem nada a fazer → `null` ("sem tarefas").
- Aberta ao fim: existia antes do fim, não concluída, não arquivada, `scheduledFor ≤ último dia` e, se existe alguma lista do tipo `today` no conjunto, só se estiver nessa lista. A lista Hoje conta como referência **mesmo vazia** (tudo feito ou realocado = 100%). O dashboard decide isso pela existência da lista (`hasTodayList`), e o balão da nota mostra também a nota com todas as listas (`allLists`).
- Realocada: `CardPostponement(cardId, dayKey)` é criado quando uma tarefa sai da lista Hoje sem estar concluída; naquele dia ela pesa como aberta e aparece em `postponedCount`. Voltar para a Hoje ou concluir no mesmo dia apaga a realocação do dia (`registerPostponement` em `repo.ts`).
- Atrasada (`isOverdue`): aberta, `scheduledFor < hoje`, e a lista é `today` ou `normal` com prioridade Alta. Amanhã e listas Média/Baixa nunca atrasam.
- Tom da nota (`scoreTone`): ≥ 80 verde, ≥ 50 azul, < 50 laranja, `null` neutro.
- Veredito do trabalho (`workVerdict`): trabalhado ÷ planejado ≥ 1 "Meta batida"; ≥ 0,7 "No ritmo"; ≥ 0,35 "Abaixo do planejado"; senão "Começando o dia"; planejado 0 → "Sem meta para hoje".
- Sequência ≥ 70% (dashboard): dias seguidos com nota das tarefas ≥ 70.

## 2. Efeitos de lista e movimentação (`kindEffects`, `moveCard`, `registerPostponement` em `src/lib/repo.ts`)

- Entrar em `done` (Feitas): `completedAt = agora`; data futura vira hoje; cronômetro da tarefa encerra; pode encerrar a sessão de trabalho sozinha (ver §4).
- Sair de Feitas: reabre (`completedAt = null`).
- Entrar em `tomorrow` (Amanhã): se a data é hoje ou passada, vira amanhã.
- Entrar em lista normal/Hoje com data futura: vira hoje.
- Entrar em Hoje ou normal Alta vinda de outra lista com data passada: a data vira hoje (o atraso começa a contar da entrada), **exceto** se a tarefa já foi realocada antes (mantém a data; o atraso continua).
- Mover entre quadros é permitido (`/api/cards/move` com lista de outro quadro; `PATCH /api/lists/[id] { boardId }` move a lista inteira para o fim do outro quadro). `moveAllCards` (mover todas as tarefas) continua restrito ao mesmo quadro.
- Posições são reescritas em sequência (0..n) nas listas de origem e destino a cada movimento.

## 3. Manutenção diária (`runMaintenance` em `src/lib/repo.ts`)

Roda em leituras relevantes, no máximo uma vez por minuto por instância e sempre quando o dia vira:
1. Arquiva tarefas com `completedAt` anterior ao início de hoje.
2. Fecha sessões de trabalho e cronômetros de tarefa abertos há mais de 16 h, com `endedAt = início + 16 h` (`FORGOTTEN_AFTER_MS`). Sessões normais atravessam a meia-noite.
3. Move tarefas de listas Amanhã com `scheduledFor ≤ hoje` para a lista Hoje do quadro (ou a primeira lista normal), no fim.
4. Gera os cards das tarefas contínuas do dia (ver §6).
5. Apaga `AuthSession` expiradas.
6. Marca "não feito" (`auto = true`) nos dias de projeto anteriores a ontem sem marcação (`autoMarkMissedDays`).
7. Encerra cronômetros de lazer de dias anteriores (`autoStopForgottenLeisure`).

## 4. Sessão de trabalho e cronômetros (`src/lib/repo.ts`)

- Só uma `WorkSession` aberta por usuário; só um `TaskSession` aberto por usuário (iniciar outro fecha o anterior).
- Começar/retomar: abre sessão e limpa `workEndedDay`. Pausar: fecha sessão e cronômetro de tarefa. Encerrar: pausa + `workEndedDay = hoje`.
- Cronômetro da tarefa em andamento: verde até a estimativa (ou sem estimativa), amarelo acima dela e vermelho a partir de 150%. A troca de cor respeita a preferência de movimento reduzido.
- Com o app aberto e o áudio liberado pelo navegador, a sessão de trabalho emite um toque a cada intervalo de trabalho líquido do ciclo. Em Configurações, a conta escolhe se deseja ouvir o som e o intervalo em minutos inteiros (1 a 1440, padrão ligado a cada 90). Mudar a preferência vale para os próximos marcos do ciclo. Pausar conserva o progresso, encerrar reinicia a contagem do próximo ciclo e mudar de página ou atravessar a meia-noite não reinicia o intervalo. Se a aba acordar atrasada durante o mesmo ciclo, toca apenas o marco mais recente. Ao reabrir, considera apenas o último minuto. O botão Testar som nas configurações e no cronômetro usa o mesmo toque.
- Estado do dia: sessões iniciadas hoje (contam inteiras no dia em que começaram) mais a que estiver rodando. Um ciclo anterior ainda não encerrado mantém seus segmentos visíveis durante pausas/retomadas, para permitir encerrá-lo. `Setting.workCycleStartedAt` guarda o início do ciclo; encerrar remove essa referência.
- Editar uma sessão encerrada/pausada: botão de lápis no cronômetro de hoje ou na revisão de um dia pelo calendário. `PATCH /api/work/[id]` exige dono, datas ISO válidas, término depois do início e não futuro; rejeita sobreposição com outra sessão do usuário e alterações baseadas em horários antigos (409). Sessão rodando precisa ser pausada antes. Datas separadas permitem corrigir a passagem da meia-noite; o total inteiro continua no dia de início. Alterar a data de início transfere esse tempo para o novo dia. Pausas retroativas têm início e fim dentro da sessão, podem cruzar a meia-noite e não podem se sobrepor. O total trabalhado desconta essas pausas e continua no dia de início. A edição mantém os cronômetros das tarefas e o estado do ciclo; não reabre nem encerra trabalho. Atualiza a âncora do ciclo quando necessário. Relatórios recalculam os horários; análises de IA já gravadas só mudam pelo botão Atualizar, preservando histórico e limite diário de chamadas.
- A visão da IA da sessão usa a data de início para o tempo trabalhado e o planejamento; não usa o estado ao vivo de hoje. Tarefas agendadas para o dia seguinte ou criadas depois do encerramento não entram na meta dessa análise.
- Planejado do dia = soma das estimativas das tarefas abertas de hoje; se 0, `dailyGoalMinutes` (padrão 480).
- Iniciar o cronômetro de uma tarefa com a sessão pausada/encerrada reabre a sessão (`startTaskTimer`).
- Marcar o último item do checklist como feito inicia a tarefa (`updateChecklistItem`).
- Encerramento automático (`maybeAutoEndWork`): ao concluir uma tarefa, se não resta tarefa aberta de hoje (na lista Hoje; ou em qualquer lista que não seja Feitas se não houver lista Hoje) e a sessão não está encerrada, encerra e grava `Setting.workAutoEndedAt`; a notificação `workEnded` sai 10 min depois.
- "Para terminar hoje": estimativas das abertas de hoje; sem estimativa usa a média histórica (`averageTaskMinutes`: média do cronômetro das concluídas nos últimos 30 dias se houver ≥ 3 medições ≥ 1 min, senão média das estimativas, senão 30 min).

## 5. Performance e constância (`src/lib/performance.ts`)

- Pesos: tarefas 40, sono 25, lazer 15, metas 20; média ponderada só entre as frentes com dado no dia. Dia sem tarefas, sono e metas → sem nota (lazer sozinho não define).
- Sono: média de (duração ÷ meta, máx. 100), pontualidade ao deitar (se há `bedtimeTarget`), pontualidade ao acordar (se há `wakeTarget`). Pontualidade = 100 − 20 pontos por 30 min de atraso, com ajuste de virada da noite para deitar. Meta de sono padrão 8 h.
- Lazer: minutos ÷ meta (padrão 60 min), máx. 100.
- Metas: dias feitos ÷ (feitos + não feitos) dos projetos naquele dia; dias de hoje em diante mostram "marca-se amanhã".
- Constância: dias seguidos (até hoje) com performance ≥ `performanceTarget` (padrão 70, `PERF_GOOD`); hoje só entra se já está no alvo e não quebra a sequência. Calculada sobre 60 dias.
- Revisão de período: médias de performance e nota de tarefas, feitas, realocadas, trabalho, lazer, sono médio, constância. Intervalo de 2 a 90 dias.

## 6. Tarefas contínuas (`RecurringTask`, `src/lib/repo.ts`, `/api/recorrentes`)

- `weekdays` "0..6" (0 = domingo), padrão seg–sex. Ativa por padrão.
- Criar gera o card de hoje se hoje é um dos dias, **exceto quando há um ciclo de trabalho iniciado antes de hoje e ainda não encerrado**. A mesma trava vale para a manutenção; pausas e retomadas não liberam as tarefas do dia seguinte. Sem sessão anterior pendente, inclusive com sessão iniciada hoje, a geração continua normal.
- Encerrar manualmente ou ao concluir a última tarefa libera imediatamente as recorrências do dia corrente, sem esperar o limite de um minuto da manutenção. Começar uma sessão também verifica as ocorrências. O fechamento de timers esquecidos (>16 h) libera a trava.
- Adiar não consome o dia: `lastSpawnedKey` só avança na geração. Reserva do dia e criação do card ocorrem na mesma transação; chamadas repetidas/concorrentes não duplicam cards. Dias da semana e `active` continuam respeitados. Lista Amanhã agenda para amanhã. Não há preenchimento retroativo de dias perdidos nem remoção de cards já gerados antes desta correção.
- Pausar (`active=false`) não apaga nada; parar (DELETE) apaga a regra e os cards existentes ficam (`recurringId` → null).

## 7. Metas e projetos de treino

- Em **Metas**, os compromissos diários usam `Project.workout = null`. Só eles entram em marcações automáticas, lembretes de meta, contexto de metas da IA e componente Metas da performance. Os alvos de sono, lazer, trabalho e performance ficam em **Configurações das metas**.
- Em **Projetos**, cada projeto de treino tem um esporte inicial. Cada sessão guarda a data e a modalidade efetivamente praticada. Corrida e bike guardam distância em metros e duração em segundos. O pace em min/km deriva dessas medidas. Luta guarda a modalidade e o tempo praticado.
- Musculação tem planos por divisão A–G, independentes do dia da semana e registra uma cópia dos exercícios realizados com séries, repetições e carga opcional. Editar o plano não altera sessões passadas. O descanso padrão é de 60 segundos e o projeto guarda o intervalo escolhido ao iniciar o timer. A contagem usa a hora de término no dispositivo.
- No plano de musculação, cada exercício admite substituto opcional, repetições em faixa ou duração. Importar ficha (JPG, PNG, WebP ou PDF, até 8 MB) transcreve para uma prévia editável, sem prescrever exercícios. Grupos sem divisão exigem escolha; salvar atualiza só os treinos revisados, juntos. Não cria registros de treino realizado. Cada leitura entra no gasto de IA da própria conta.
- Treinos criados no formato anterior continuam acessíveis pelos links anteriores. Marcações manuais antigas ficam disponíveis para consulta no diário. Um dia marcado como feito não gera uma sessão esportiva com medidas presumidas.

- `days` 1–365 ou 0 = sem fim (mostra alguns dias futuros). O dia marcável é sempre **ontem** (`markDayKey`); futuros não podem ser marcados.
- Dias anteriores a ontem sem marcação viram "não feito" automaticamente; o usuário pode corrigir (há aviso para marcar feito só se cumpriu). Lembrete push às 10:00 quando ontem está pendente.

## 8. Sono e lazer (`src/lib/sleep.ts`, `src/lib/leisure.ts`)

- Sono: uma noite por `dayKey` (dia em que acordou; upsert). Horas HH:MM: acordei é no próprio dia; deitei/dormi são do dia anterior quando maiores que a hora de acordar. Latência > 12 h rejeitada. Médias de 7/30 dias; horários médios com média circular.
- Lazer: bloco pertence ao dia em que começou; "até" < "de" significa que atravessou a meia-noite (o dia informado é o do fim). Bloco > 16 h rejeitado. Cronômetro: começar encerra qualquer outro em andamento. Atividades padrão: Jogos, Séries e filmes, Redes sociais, Esporte, Social, Leitura, Outro.

## 9. Lembretes (`src/lib/reminders.ts`)

- `repeat` `none|daily|weekly`. Lembrete único com `at` no passado (mais de 1 min) é rejeitado. Editar `at` reativa. Pode ter `cardId` (criado de dentro da tarefa; o formulário da aba Lembretes não oferece seleção de tarefa). Ao disparar, lembretes únicos ficam inativos (arquivados); repetitivos avançam a próxima data (se ficaram muito para trás, avançam até o futuro).

## 10. IA (`src/lib/ai.ts`, `src/lib/import.ts`, `src/lib/admin.ts`)

- Limites: 12 análises do dia por usuário por dia (`MAX_GENERATIONS_PER_DAY`), 12 visões de sessão por dia.
- Período de observação: dimensões precisam de N dias com dados (padrão tarefas 3, trabalho 3, sono 7 noites, lazer 7; `AppSetting`, 0 desliga). Tarefas + trabalho prontos liberam a análise completa; sono e lazer ficam fora das conclusões até ficarem prontos.
- A memória de hábitos (`AiMemory.summary`, até 1200 caracteres) é reescrita por completo a cada análise e entra na seguinte.
- A IA recebe as metas do usuário e deve dizer se ele está dentro ou fora de cada uma; metas `null` não são inventadas.
- O GPT-6.1 Terra atende as análises e importações. As famílias GPT-6, GPT-5 e o recebem `reasoning_effort: low`.
- Se o provedor indicar modelo inexistente ou indisponível, o app tenta uma vez com o GPT-6 Luna. Falhas de autenticação, saldo e validação de conteúdo não acionam essa troca.
- O Admin estima custos em USD por milhão de tokens de entrada e saída, respectivamente. Terra usa 1 e 5, Luna usa 0,10 e 0,50 e o histórico do GPT-5 mini mantém 0,25 e 2. `AI_PRICE_INPUT_PER_M` e `AI_PRICE_OUTPUT_PER_M` personalizam o preço do modelo principal.
- Importar prints: até 8 imagens, cada uma ≤ 6 MiB em base64; listas com o mesmo nome se fundem; tarefas duplicadas descartadas; só cria o que não existe.

## 11. Notificações (`src/lib/notifications.ts`)

- Tudo desligado por padrão, exceto `workEnded`. Tipos que dependem da IA (`longWork`, `weekly`, `balance`) só podem ser ligados após o período de observação de tarefas + trabalho.
- Janela: do horário alvo até +15 min (tick a cada 5 min) ou +60 min nos tipos diários; `NotificationLog(type, period)` impede repetição.
- Horários: `goalReminder` 10:00; `longWork` quando ≥ 5 h trabalhadas; `weekly` segunda 09:00; `balance` 20:00; `overdue` 09:00; `sleepLog` 10:00; `reminders` no horário; `workEnded` 10 min após o encerramento automático.

## 12. Contas (`src/lib/auth.ts`, `src/lib/admin.ts`)

- Primeiro usuário cadastrado vira admin. `AppSetting.allowRegistration` fecha o cadastro. Admin pode promover/rebaixar, desativar (derruba a sessão), reativar e excluir contas (cascata total).
- Avatar: data URL JPEG/PNG/WebP ≤ 300 KB.

## 13. Preferências de design

- `DEFAULT_DESIGN = "v2"` (Atelier) para todos; `Setting.design = "v1"` só pode ser salvo por admin, e `/api/auth/me` devolve `v2` para não-admins mesmo que exista outro valor.
- `DEFAULT_THEME = "dark"`.

## Comparação do design privado (v3)

- O padrão global continua `DEFAULT_DESIGN = "v2"`.
- Somente a conta proprietária com papel admin recebe Studio v3; outros admins e usuários continuam com seus visuais permitidos.
- Para o proprietário, o botão no painel alterna **Studio v3 ↔ Atelier v2**. Assim, "design anterior" agora significa o Atelier, não a versão clássica v1.
- A troca só é aplicada após a API confirmar o salvamento e persiste entre aparelhos. Ela não promove a versão para outras contas.
- Os cálculos, cronômetros, tarefas e demais regras de negócio não foram alterados por esta prévia.

## Atualização — Studio padrão global e fontes (29/10/2026)

Por instrução explícita do proprietário, Studio v3 deixa de ser uma prévia privada e passa a ser `DEFAULT_DESIGN` para todas as contas e para o login. Esta decisão substitui as restrições de prévia descritas acima. Contas comuns recebem v3 mesmo com cookies/preferências antigas; admins podem salvar uma escolha de comparação v2/v3 em `Setting.designPreview`, apenas na própria conta. O Atelier v2 e o clássico v1 continuam preservados. Nenhuma alteração de schema ou de dados de produção é necessária.

A tipografia do v3 foi unificada em Instrument Sans: texto, títulos, métricas, etiquetas e cronômetros de trabalho/lazer/tarefa usam a mesma família, mantendo os números tabulares. O cabeçalho com data e hora e o fundo pontilhado permanecem. Implementação preparada localmente; publicar somente mediante pedido explícito.

## Tipos de quadro — 30/10/2026

`Board.type`: `tasks` (Lista de tarefas, padrão e valor de todos os quadros existentes pela migration) ou `organization` (Organização). Criar quadro permite selecionar o tipo. Só o proprietário pode alterá-lo, com confirmação sobre o impacto nas métricas. Listas, cartões, descrições, imagens, checklists, compartilhamento e arquivamento manual são preservados.

Organização não participa das notas, performance de tarefas, tarefas de hoje, revisão de dias, estimativas, observação/contexto de novas análises de IA, resumo semanal e avisos de atraso. O filtro `taskBoardAccess` combina autorização com tipo; `boardAccess` continua permitindo editar e compartilhar ambos. Não mudar `boardAccess` globalmente para filtrar tipo. Sessões de trabalho já registradas e análises antigas permanecem; as notas recalculadas usam o tipo atual, como já ocorre com as listas/prioridades.

Organização não inicia cronômetros nem trabalho ao marcar checklist. A API rejeita iniciar cronômetro. A conversão para Organização e a transferência de tarefa/lista para Organização encerram cronômetros de tarefa abertos, preservando o histórico. A sessão geral de trabalho não é encerrada por essa conversão. Não há arquivamento diário, passagem automática de Amanhã nem geração recorrente nesse tipo. Tipos/datas antigos das listas e cartões são preservados para uma eventual volta a Lista de tarefas; só a organização manual se aplica enquanto for Organização.

## Médias de horário de sono — 31/10/2026

As médias de deitar, dormir e acordar alinham cada horário à data de despertar (`SleepLog.dayKey`): minutos locais mais a diferença de dias do calendário multiplicada por 1440. Só o resultado é convertido para HH:MM. Não usar o deslocamento fixo de 12 horas: ele fazia horários de despertar dos dois lados do meio-dia produzirem médias de madrugada. Ex.: 11h e 13h → 12h; deitar às 23h da véspera e à 1h do dia de despertar → 00h. Registros, durações, latência e janela de sete dias permanecem inalterados.

### Etiquetas de tarefas (01/11/2026)
- Cada cartão pode ter até 10 etiquetas, com nome de 1–32 caracteres e cor laranja, verde, azul ou vermelho. Nomes repetidos na mesma tarefa são rejeitados sem diferenciar maiúsculas/minúsculas.
- As etiquetas têm um catálogo por quadro (BoardLabel), compartilhado com seus membros. Remover de uma tarefa não apaga do catálogo. Editar a etiqueta de uma tarefa não modifica automaticamente as demais. Funcionam em quadros de tarefas e organização, sem efeito na pontuação ou cronômetros.
- PATCH /api/cards/[id] recebe `labels: [{name, color}]`. Usa a autorização existente por proprietário/membro do quadro. Cópias de tarefa/lista preservam etiquetas; transferências e arquivamento também.
- Persistência em Card.labels (JSON serializado em String, padrão `[]`), com migrações aditivas Postgres/SQLite `20261101191719_task_labels`. Nenhuma alteração do banco de produção foi executada durante o desenvolvimento.

### Catálogo de etiquetas por quadro (01/11/2026)
- GET /api/boards/[id]/etiquetas verifica acesso ao quadro antes de listar. Incorpora ao catálogo as etiquetas existentes em seus cartões (incluindo arquivados e transferidos/copiados), de forma idempotente por nome normalizado.
- Ao salvar etiquetas de uma tarefa, o catálogo é atualizado na mesma transação, preservando os nomes anteriores mesmo após removê-los da tarefa. O primeiro nome/cor salvo é a referência do catálogo; alterações locais em cartões não alteram outras tarefas.
- BoardLabel tem chave única (boardId, key), exclusão em cascata com o quadro. Migrações aditivas Postgres e SQLite: 20261101192440_board_labels.
- UI: botão Etiquetas recolhido por padrão; as etiquetas aplicadas continuam visíveis. Ao expandir, oferece seleção das salvas no quadro e formulário para criar/editar; não há catálogo global entre quadros.

### Evolução da performance nas revisões (01/11/2026)
- Revisão de um dia exibe os 14 dias encerrados na data selecionada, incluindo esse dia. Intervalos exibem os dias do próprio período (até 90), usando a mesma nota geral existente de tarefas, sono, lazer e metas.
- Dias sem dados aparecem sem nota, interrompem a linha e não viram zero. A variação em pontos compara o primeiro e o último dia com nota disponível; só aparece com pelo menos dois dias válidos.
- Gráfico tem referência da meta atual de performance e seleção por toque, mouse ou teclado com link para abrir o dia. Não altera cálculos nem grava notas históricas: mantém a recomputação com os registros e metas atuais do app.
- getPerformance aceita uma data final opcional (hoje por padrão). getPeriodReview passa a carregar todos os dias pedidos até 90; antes o limite interno de 60 truncava intervalos maiores.

### Colaboradores
Qualquer conta ativa pode convidar outra pelo @ em Configurações. Cada par gestor/colaborador tem no máximo um vínculo nessa direção. O convite chega ao sininho e aos aparelhos com inscrição push. Só o destinatário pode aceitar. Qualquer uma das partes pode cancelar o vínculo. Convidar novamente cria um novo convite e exige outro aceite.

O relatório é de consulta. A página verifica no servidor, em cada requisição, o gestor autenticado, o vínculo aceito e a conta ativa do colaborador. O calendário seleciona o dia das sessões de trabalho e das tarefas dos quadros próprios de trabalho. A nota usa apenas essas tarefas, inclusive no histórico dos últimos sete dias. Configurações lista as colaborações aceitas com acesso direto ao relatório. O compartilhamento abrange histórico e registros futuros, conforme informado no aceite. O vínculo não concede acesso de edição nem participação nos quadros.

O aceite de um novo convite de colaboração inclui consulta aos quadros próprios e anexos, conforme informado no convite. A leitura também é habilitada nos vínculos já aceitos. Convites pendentes não liberam acesso. A consulta usa uma página própria e verifica o vínculo a cada requisição. Quadros em que ambos já participam abrem com o acesso habitual.

Um pedido de edição está associado ao vínculo e ao quadro. O dono vê o pedido no sininho, aceita ou recusa em Colaboradores. Ao aprovar, o gestor entra como membro daquele quadro e passa a ser gerenciado pelas regras normais de compartilhamento. Encerrar a colaboração elimina a consulta por vínculo e os pedidos pendentes. Para retirar um compartilhamento já concedido, o dono remove o membro no quadro.

### Mapas mentais
Em Quadros, o formato Padrão cria listas de tarefas. Mapa mental cria uma ideia central com o nome do quadro. Cada ramo pertence a uma ideia do mesmo mapa. Excluir um ramo remove seus descendentes, e a raiz pode ser renomeada ou movida. Ideias não entram na pontuação nem recebem cronômetros. O formato do mapa é escolhido na criação, e listas e tarefas só podem ser transferidas entre quadros com listas.

O dono e os membros do quadro podem editar as ideias e suas posições. A consulta pelo relatório de colaboração permite navegar pelo mapa e solicitar edição com as mesmas permissões dos demais quadros.

Um clique edita o texto do ramo. Tab salva o texto e cria um filho sempre à direita do ramo selecionado, inclusive quando o pai está do lado esquerdo do mapa. O botão de adicionar sub-ramo segue essa mesma direção. Enter salva e cria um ramo irmão à direita do mesmo pai. Na ideia central, Enter apenas salva o texto e não cria nenhum ramo, pois não existe pai. A formatação e o link pertencem à ideia; fixar a posição impede o arraste, mas permite editar o texto. A tela cheia e o zoom são locais; a escolha de fundo claro fica neste navegador para este quadro.

Cada tipo de quadro tem um ícone padrão: checklist para tarefas, pasta para organização e ramificação para mapa mental. A interface usa ícones pequenos para identificar os tipos. O seletor de ícones foi retirado da criação e do menu dos quadros.

No mapa mental, textos novos começam sem moldura. Clique esquerdo ou toque seleciona o texto e abre a formatação. No computador, clicar com o botão direito no fundo abre o menu para criar texto ou cartão naquele ponto. Arrastar com o esquerdo no fundo seleciona os ramos dentro do retângulo. Arrastar com o esquerdo sobre um ramo move o ramo ou a seleção. O arraste com o direito ou com o botão do meio desloca a visualização do mapa, inclusive quando começa sobre um ramo. No celular, arrastar com o dedo move o ramo ou percorre o fundo, e o botão Selecionar área permite marcar vários ramos. Delete ou a lixeira excluem a seleção e seus descendentes. A ideia central também pode ser excluída; seus descendentes seguem a mesma regra de exclusão e podem ser recuperados pelo Desfazer. Recolher um ramo só oculta os descendentes nesta visualização. Ctrl+Z, ⌘Z e o botão Desfazer recuperam as últimas 30 ações deste usuário neste mapa, incluindo importações e exclusões com todos os filhos. O servidor verifica novamente o acesso e os dados afetados antes de desfazer. Dentro do texto em edição, o atalho desfaz primeiro a digitação.

O fundo do mapa mantém os pontinhos nos temas claro e escuro. As cores têm prévia imediata e são salvas ao confirmar o seletor. Alterar a cor, mover ou excluir vários ramos gera uma única ação para desfazer. Os cartões da grade de Quadros usam os mesmos tons, bordas e vidro sutil do dashboard, com ícones de traço e adaptação ao tema escolhido pelo usuário.


### Edição do mapa mental — 03/11/2026

- A ideia central oferece adição à esquerda e à direita e o modo Auto. Auto fica desativado inicialmente para preservar posições existentes. Quando ativado, organiza os ramos conectados ao criar, remover, mover ou formatar; respeita o lado escolhido de cada ligação. Blocos fixados e seus descendentes mantêm as posições. Objetos soltos não entram nessa organização. Auto é uma preferência persistida na ideia central, compartilhada pelo quadro.
- Tab continua criando um filho à direita; Enter, um irmão à direita do pai. Sem pai, Enter apenas salva. Sem qualquer seleção, Enter cria um texto independente perto do centro visível. A barra lateral cria textos soltos e o menu do fundo também oferece cartões soltos; eles podem receber sub-ramos.
- Colar imagens com Ctrl+V/⌘V ou usar Inserir imagem cria objetos independentes, movíveis, redimensionáveis e removíveis. O navegador reduz a imagem (até 1280px na maior dimensão); a API aceita PNG/JPEG/WebP com tamanho limitado a 700 KiB de data URL e até 50 imagens por quadro. Não há upload externo. O acesso é o mesmo do quadro, inclusive consulta autorizada por colaboração; leitores não podem alterar imagens.
- A seleção múltipla oferece moldura, tamanho (8–72 px), negrito, cores, marca-texto, link, fixação e limpeza de estilo. Valores diferentes mostram estado misto. Cada alteração em grupo é transacional e produz uma ação de desfazer; se outro editor alterar um campo afetado, o desfazer rejeita a operação inteira.
- Criação/exclusão e sua reorganização automática formam uma única ação para desfazer. A ideia central, seus ramos e objetos independentes podem ser excluídos e recuperados. O histórico anterior permanece compatível.
- Fundo claro branco com pontinhos; pontos discretos nos dois temas. Todas as conexões usam a mesma espessura. O campo de texto herda o contorno de seleção do bloco, sem outro contorno interno. Barra de ferramentas vertical no computador e horizontal no celular.

### Desenho livre e movimento — 03/11/2026

- O botão de cartão da barra do mapa foi substituído pelo Lápis. Criar cartão continua no menu do botão direito. O lápis desenha com mouse, caneta ou toque, permite escolher cor e espessura (1–12 unidades do mapa) e permanece ativo para vários traços. O botão direito continua movendo a visualização; Esc sai do lápis e cancela um traço em andamento. Um gesto cancelado não é salvo.
- Cada traço concluído vira um objeto independente persistido. Selecionar permite mudar cor/espessura, fixar posição, mover e excluir, inclusive em grupo. Ctrl+Z/⌘Z recupera os desenhos pelo histórico do quadro. Leitores podem consultar, mas não desenhar nem editar. Desenhos não recebem ramos e não influenciam a posição dos ramos no modo Auto.
- O mapa usa transições curtas na entrada/remoção de itens, formatação, zoom por botão, enquadramento e reorganização. Desenho, arraste e movimento com o botão direito respondem diretamente ao gesto. A preferência do dispositivo por movimento reduzido desativa as animações.
- Opacidade dos pontos: 22% no fundo escuro e 18% no claro, usando os tokens de cor do mapa. A alteração fica restrita ao mapa mental.

### Correções do mapa — 03/11/2026

- O lápis inclui a posição exata em que o botão/dedo foi solto. Assim, gestos rápidos que terminam antes do próximo evento de movimento não viram apenas um ponto. Cliques sem deslocamento continuam criando um ponto; Esc e cancelamento do gesto continuam descartando o traço em andamento.
- Por solicitação do dono, a ideia central pode ser excluída pela lixeira, Delete ou seleção em grupo, com todos os descendentes como nos demais ramos. Objetos soltos não selecionados permanecem. O mapa pode ficar vazio e continuar recebendo textos, desenhos, imagens e importações. O Desfazer recupera os nós, IDs, posições e estilos. Se outro membro importar uma nova ideia central antes, o desfazer rejeita a restauração conflitante sem alterar os dados.
- Importação do Miro: a IA deve transcrever os emojis/símbolos literalmente e informar negrito por ideia. A prévia apresenta os mesmos emojis e o negrito antes da confirmação. Todos os novos ramos importados são criados à direita de seu pai, sem alternância entre os lados. Dados existentes não são reposicionados pela importação; a regra se aplica à nova importação.
- Caminhos repetidos não duplicam ideias. Negrito identificado pode ser acrescentado a ideias existentes, mas uma leitura sem negrito não remove o estilo manual já presente. Criação e formatação da importação formam uma única ação de desfazer. Em mapa sem ideia central, uma nova central é criada com o nome do quadro apenas ao aplicar caminhos não vazios; uma prévia vazia não altera nada.

### Cópias, raízes independentes e lápis — 03/11/2026

- Todo texto sem pai é o ramo inicial de sua própria árvore, inclusive textos criados pelo Enter sem seleção. Cada raiz oferece Auto e adição de ramos à esquerda/direita. Imagens e desenhos não são raízes. Auto reorganiza apenas as árvores afetadas pela ação, preservando as outras. A restauração de uma raiz pode coexistir com outra raiz criada posteriormente; isso substitui a restrição de raiz única da seção anterior. Proteções contra mudanças de outros membros nos itens afetados continuam válidas.
- Copiar seleção (botão ou Ctrl+C/⌘C) captura exatamente os itens selecionados e as ligações entre eles. Não inclui descendentes não selecionados. Ao colar neste mesmo mapa (Ctrl+V/⌘V, botão ou menu do fundo), cria novos IDs e mantém títulos, emojis, estilos, links, imagens, desenhos, Auto e posições relativas. Pais fora da seleção não recebem uma ligação para a cópia. Colagens sucessivas deslocam o conjunto em 40 unidades para distingui-lo do original; pelo menu, usam o ponto escolhido. A colagem não reorganiza nenhum conjunto pelo Auto e é uma única ação de desfazer. Copiar parcialmente um texto em edição continua usando a seleção nativa de texto.
- Limite por cópia: 1.000 itens e 8 MiB. Continua valendo o limite de 50 imagens no mapa. A seleção fica também na memória da página para os controles de copiar/colar no celular quando o navegador não permite gravar o clipboard. A escrita continua exigindo dono/membro. Esta função é para itens do próprio Onerundred neste mapa, não para interpretar o formato privado do clipboard do Miro.
- Perder a captura do ponteiro não cancela mais um rabisco: o movimento e a soltura são acompanhados pelo documento até finalizar. Pointercancel e Esc continuam cancelando. A prévia fica visível até a confirmação na leitura do quadro; desenhos salvos não têm animação de entrada que os faça desaparecer momentaneamente. Falha de rede oferece “Tentar salvar desenhos”, com identificador idempotente para evitar duplicatas. Essa prévia pendente está em memória, não é um armazenamento offline durável.
- Uma atualização temporária que falha não desmonta o quadro já aberto; mostra um aviso e permite tentar novamente. Leituras antigas não substituem uma resposta mais recente.

### Movimento e organização do mapa — 04/11/2026 (substitui regras anteriores conflitantes)

- Mover um bloco leva toda sua subárvore, incluindo filhos recolhidos, exatamente uma vez. Itens fixados impedem o movimento do conjunto. O movimento manual pausa Auto somente nas raízes afetadas; desfazer recupera posição, título em edição e estado anterior de Auto juntos.
- Auto organiza alturas das subárvores, alinha níveis e evita sobreposição considerando dimensões de texto. “Organizar agora” faz uma organização pontual sem ligar/desligar Auto. Raízes, itens fixados e árvores não afetadas permanecem no lugar.
- Linhas retas/curvas são uma preferência visual local por quadro (`mind-lines:<id>`), independente de Auto e sem alteração das posições.
- Dimensões de bloco: largura 72–1200, altura 24–1200; null significa automático. A altura efetiva respeita o mínimo da fonte. A fonte mantém seu tamanho; ampliar o bloco não amplia as letras. O espaço das conexões acompanha o tamanho, deslocando a subárvore se necessário. Itens fixados impedem um redimensionamento que exigiria movê-los. Shift+Enter insere quebra; Enter/Tab mantêm as regras de irmão/filho.
- Conectar a outro ramo move o conjunto para a direita do novo pai. Tornar independente preserva a posição e desliga Auto nessa nova raiz. O servidor rejeita descendente como pai, ciclos, imagem/desenho como pai e destinos fora do quadro.
- Refazer recupera uma ação desfeita; nova edição limpa a fila de refazer deste usuário. Alterações incompatíveis de outro membro impedem desfazer/refazer. Mantém o limite de 30 ações por usuário/quadro.
- Ctrl/⌘+D duplica os ramos selecionados com todos os descendentes; Copiar seleção continua capturando exatamente os itens explicitamente selecionados. O limite da cópia continua 1.000 itens/8 MiB.
- Busca revela os ancestrais recolhidos. Setas e atalhos de ferramenta atuam fora de campos de digitação; atalhos nativos de texto continuam disponíveis.
- Exportação inclui todo o mapa, mesmo ramos recolhidos. SVG é vetorial; PNG limita o lado maior a 4096 px; texto mantém hierarquia/títulos/links. Não modifica os dados do quadro.

### Reconexão por arraste e colagem formatada — 04/11/2026

- Reconectar leva todos os descendentes, incluindo recolhidos, para a direita do novo pai; uma ação de histórico restaura título em edição, ligação e posições. O backend continua exigindo escrita no quadro, sem ciclos ou ligações entre quadros. Itens fixados impedem mover a subárvore. Auto continua respeitando as regras existentes nas árvores envolvidas.
- Colar uma frase formatada em um item aberto atualiza texto e os estilos suportados do **bloco**. Não altera cor da conexão, hierarquia, posição ou travamento por dados do clipboard. Cada bloco aceita até 2.000 caracteres. Cópia de vários blocos deve ser colada no fundo do mapa; não inserir sua representação JSON num título.


## Bullets e quadros favoritos — 04/11/2026

Na descrição das tarefas, `-` ou `.` seguido de espaço no início do parágrafo cria a mesma lista de bullets do botão do editor. A formatação continua salva em Markdown.

Cada conta pode favoritar até cinco quadros, inclusive compartilhados, usando a estrela na grade ou no cabeçalho do quadro. Os atalhos aparecem abaixo de Quadros na barra lateral enquanto o mouse está sobre o grupo; também ficam acessíveis pelo foco do teclado. A barra recolhida mostra os ícones com os nomes no tooltip. No celular, as estrelas continuam acessíveis na grade e no quadro.

Favoritos usam `Setting.favoriteBoardIds`, sem migration, com limite e acesso validados na API `GET/PUT /api/boards/favoritos`. Quadros excluídos ou sem acesso são filtrados e deixam de ocupar vagas na próxima leitura. Falhas ao salvar preservam a seleção confirmada. Alteração local, sem publicação.

### Origem das tarefas arquivadas

A origem é o quadro de criação da tarefa (inclusive de uma cópia, importação ou ocorrência recorrente). Mover uma tarefa ou sua lista não altera a origem. Em Arquivadas, o acesso à tarefa depende do quadro atual; se o quadro de origem foi excluído ou não está acessível, o agrupamento usa o quadro atual sem revelar a origem. Para dados anteriores ao registro da origem, usa-se o quadro conhecido na migração. As datas continuam agrupadas pelo dia da conclusão ou, para tarefas não concluídas, do arquivamento.


## Financeiro e projetos de dieta

Cada usuário possui dois espaços financeiros independentes, Pessoal e Empresa. Contas e limites pertencem a um espaço. Os valores são armazenados em centavos. Apenas lançamentos realizados afetam os saldos. Uma transferência debita a origem e credita o destino no mesmo espaço. Os limites mensais consideram as despesas pagas da categoria.

O Financeiro aceita prints e PDFs lidos por IA e extratos OFX ou CSV em reais. A prévia permite corrigir valores, datas, categorias e transferências. Confirmar contabiliza as linhas selecionadas em uma única operação. O mesmo arquivo pode ser reenviado. Identificadores OFX reconhecem operações em exportações diferentes, e possíveis coincidências por data, valor e descrição aparecem desmarcadas para conferência.

Cada dieta tem um cardápio por data. A cópia preenche um dia vazio e começa com todas as refeições por consumir. A marcação de consumo vale até o dia atual. A imagem de um projeto de dieta ou treino pertence ao usuário do projeto.

## Chaves de API pessoais

O administrador libera a emissão por usuário. A criação exige a senha atual. Cada área recebe permissão de leitura ou de leitura e edição. Financeiro pessoal e empresarial possuem permissões próprias. O segredo completo é exibido na criação e o servidor guarda o hash. Revogar uma chave, desativar a conta ou retirar a liberação invalida o acesso. A reativação exige criar outra chave. As ações de administração e emissão de credenciais exigem uma sessão de usuário.

## Análise do dia ampliada e divisões de treino — 18/11/2026

- O contexto inclui sessões esportivas salvas (modalidade, divisão, duração, distância, exercícios), marcações de metas pela data a que pertencem, refeições consumidas/planejadas e totais financeiros Pessoal/Empresa separados. Registros de projetos hoje arquivados continuam válidos para a data original. Marcar ontem hoje não transforma a meta em uma realização de hoje. Ausência de marcação não é prova de falha, especialmente nas metas que só podem ser marcadas amanhã.
- A nota IA reconhece realizações fora do trabalho. Não mistura duração de treino com trabalho nem soma transferências a receita/despesa. Sem novas fórmulas para notas de tarefas/performance. As regras de observação e o limite de 12 gerações permanecem; atividade registrada permite a primeira geração automática mesmo sem tarefas, se a observação estiver liberada.
- O snapshot `AiInsight.content.activitySummary` é produzido pelo servidor e exibido na análise. Análises anteriores permanecem consultáveis; Atualizar gera uma análise com os registros atuais. Histórico de sono/lazer/trabalho fica limitado ao dia escolhido, sem usar dias posteriores na retrospectiva.
- Planos A–G reutilizam as chaves existentes de WorkoutPlan.weekday: [1,2,3,4,5,6,0]. Nenhum exercício é removido ou transferido. A sessão seleciona explicitamente um treino e pode realizá-lo em qualquer data; `WorkoutLog.planSlot` opcional identifica a divisão no histórico. Registros antigos ficam sem divisão presumida. Importação continua com prévia editável e identifica letras A–G.
- Sessão em andamento mantém a cópia dos exercícios, seleção e checklist ao recarregar. Trocar divisão com progresso exige confirmação e reinicia somente o rascunho; durante o cronômetro ativo a seleção fica bloqueada até pausar. Só exercícios marcados são salvos.

## Inclusão de checklist por vírgulas — 24/11/2026

- No campo de adicionar itens, cada vírgula envia o texto anterior; o trecho ainda incompleto permanece para continuar digitando. Colar nomes separados por vírgula envia também o último nome, mesmo sem vírgula final. Espaços nas extremidades e segmentos vazios são ignorados; nomes iguais continuam sendo itens distintos.
- Enter e Adicionar continuam funcionando. Editar um item existente preserva vírgulas como texto e não o divide.
- O POST do checklist aceita `items: [{id, text}]` para salvar um lote em transação, mantendo a opção legada `text`. Mantém o limite de 50 itens por tarefa e 200 caracteres por item. Um lote que excede o limite é rejeitado inteiro; não trunca a colagem. IDs estáveis permitem repetir uma tentativa sem duplicar itens já gravados.
- A digitação continua disponível enquanto salva; envios são ordenados. Falhas mantêm os itens pendentes visíveis, com tentar novamente/editar. Adicionar não conclui itens nem inicia cronômetros.


## Metas financeiras com prazo — 25/11/2026

- Em Financeiro, cada conta mantém metas próprias de Pessoal e Empresa. Cada meta tem nome, início, término e frequência diária, semanal ou mensal. Não depende de cadastrar uma conta bancária.
- O usuário escolhe valor por período (total = valor × quantidade de períodos) ou total desejado (dividido exatamente em centavos). Centavos restantes são distribuídos nos primeiros períodos. A duração aceita de 1 a 3.660 dias; cada período precisa ter pelo menos um centavo.
- Períodos se ancoram no início: dias, blocos de sete dias ou meses civis pelo aniversário mensal, ajustado ao último dia disponível. O último período incompleto também tem uma contribuição. A prévia mostra quantidade, intervalo de valores, data final e total.
- Registrar informa o total guardado por período, incluindo zero para “Não guardei”. A meta do período é cumprida quando guardado ≥ previsto. Ausência de registro não é considerada zero. Editar substitui o valor anterior; não soma duas vezes. Períodos futuros não aceitam registro. Registros passados podem ser corrigidos.
- O progresso total soma os registros da meta; não debita contas nem cria despesas/transferências. Nome, valor, forma de cálculo, prazo, frequência e lembrete podem ser editados pelo lápis. Valores já guardados são mantidos; valores previstos e cumprimento são recalculados. Datas de períodos que já têm registro (inclusive zero) não podem mudar ou ser removidas. Excluir uma meta remove apenas seu histórico de economia.
- Lembrete opcional por meta (padrão ligado às 20h) no fim de cada período, no horário de Brasília. Usa o agendador e os aparelhos já inscritos em Web Push, respeitando o interruptor geral de notificações. Sem permissão/aparelho não há push; a interface oferece atalho para ativação. Período registrado é ignorado. Há um envio por meta/período, com chave única; falhas de entrega liberam nova tentativa. Após indisponibilidade, avisa o período pendente mais recente e mantém os demais visíveis no histórico.
- A API financeira existente inclui `savings` na leitura. `POST /api/financeiro/{space}/metas` cria, `PATCH` edita com `id` e `original` (os campos da definição recebida na leitura), `DELETE` exclui por id, e `POST .../registros-meta` salva/substitui por `id`, `periodStart`, `amount`. As permissões existentes de API Pessoal/Empresa valem para essas operações.

- Edição e registro de períodos usam transação serializável. Uma edição desatualizada não sobrescreve alterações de outra aba; reenviar a mesma alteração já salva não duplica a meta. Alterar períodos sem registros ajusta os avisos correspondentes e mantém a deduplicação dos períodos que continuam iguais.
