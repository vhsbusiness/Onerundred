# Onerundred

Dashboard pessoal de produtividade. Primeira fase: quadros estilo Trello com
tarefas priorizadas, cronômetro por tarefa, sessão de trabalho e notas diária /
semanal / mensal de quanto foi feito.

Referência completa do app (dados, regras, API, IA, design, deploy): [docs/INTELIGENCIA.md](docs/INTELIGENCIA.md).

## Rodando localmente

Pré-requisito: Node.js 20+ (instalado via nvm em `~/.nvm`).

```bash
cp .env.example .env     # DATABASE_URL="file:./prisma/dev.db"
npm install              # também gera o client do Prisma (postinstall)
npx prisma migrate dev   # cria/atualiza o banco SQLite em prisma/dev.db
npm run dev              # http://localhost:3000
```

Se o terminal não encontrar o `node`, carregue o nvm primeiro:

```bash
source ~/.nvm/nvm.sh
```

## O que já existe

- **Dashboard** (`/`): nota de hoje, da semana e do mês; tempo trabalhado; sequência
  de dias ≥ 70%; barra feitas / em andamento / pendentes; gráfico dos últimos 14 dias;
  lista das tarefas de hoje com cronômetro e botão de concluir.
- **Sessão de trabalho**: começar, pausar, retomar e encerrar o dia no dashboard. Compara o tempo
  trabalhado com a soma das estimativas das tarefas do dia (ou com a meta diária
  das configurações) e dá um veredito. Tarefas recorrentes do novo dia aguardam o encerramento
  se a sessão começou no dia anterior; pausas não liberam essas tarefas.
- **Quadros** (`/quadros`): abre direto no último quadro visto (`?lista=1` mostra todos); vários quadros; cada quadro tem listas com prioridade
  (Alta / Média / Baixa) e tipo (Normal, Amanhã, Feitas). Tarefas têm prioridade,
  estimativa em minutos, descrição, dia agendado e cronômetro. Arrastar e soltar
  entre listas. Menu de cada lista: adicionar tarefa, copiar lista, mover todas
  as tarefas para outra lista, arquivar todas as tarefas, mover lista, tipo e excluir.
  Menu da lista também puxa todas as tarefas abertas de uma prioridade (Alta,
  Média ou Baixa) das outras listas, e "Desfazer última ação" reverte a última
  ação em lote (mover, arquivar, puxar, copiar lista/tarefa), guardada no banco.
  Botão direito na tarefa: abrir, copiar, arquivar. Imagens: cole com Ctrl+V ao
  criar a tarefa ou no modal (ou anexe arquivos); a primeira vira capa do cartão.
  Ficam no banco (`CardImage`), servidas por `/api/imagens/[id]` só para o dono.
- **Metas › Projetos** (`/metas`): projeto de N dias (ou sem data para acabar) com nome, descrição e
  obrigações diárias. Cada dia é marcado como feito ou não feito; dias sem
  marcação viram "não feito" na virada do dia (pode corrigir, com aviso para
  marcar feito só se cumpriu de verdade). Mostra sequência, % e calendário.
- **Lazer** (`/lazer`): blocos de lazer (jogos, séries…) de que horas até que
  horas, com cronômetro começar/parar, totais e gráfico de 14 dias.
- **Sono** (`/sono`): registro de cada noite (deitei, dormi, acordei, qualidade),
  médias de 7 e 30 dias, hora média de deitar/acordar e gráfico das últimas 14
  noites. Os registros entram na análise da IA.
- **Arquivadas** (`/arquivadas`): tarefas concluídas são arquivadas
  automaticamente no dia seguinte e continuam contando nas métricas. Mostra
  quando cada tarefa foi criada, concluída e arquivada; tem busca e "Excluir tudo".
- **Configurações** (`/configuracoes`): meta diária de trabalho.
- **Contas**: cadastro aberto, login por e-mail ou usuário, dados isolados por conta.
- **Admin** (`/admin`): painel do administrador (primeiro usuário cadastrado),
  com gasto de IA por usuário (chamadas, tokens e custo estimado em dólares,
  total e últimos 30 dias; preços por milhão de tokens ajustáveis em
  `AI_PRICE_INPUT_PER_M` e `AI_PRICE_OUTPUT_PER_M`, para o modelo principal).

## Confirmações

Nenhuma ação usa as caixas nativas do navegador: confirmações e avisos passam
pelo `ConfirmProvider` (`askConfirm` e `notify` em `src/components/ui/ConfirmProvider.tsx`),
no mesmo visual do app. As porcentagens do dashboard mostram um balão de
explicação ao passar o mouse (ou tocar). Campos de horário usam um seletor
próprio (`TimeField`), não o nativo do navegador.

## Mobile

Layout responsivo: no celular, barra inferior estilo app (Início, Quadros,
Metas, Sono, Lazer); o resto fica no menu do avatar. Respeita a área segura do
iPhone (entalhe) quando instalado na tela inicial. Botões de ação sempre
visíveis no toque, listas do quadro com rolagem lateral e encaixe, e arrasto de
tarefas por toque longo. Há manifesto PWA: no celular, "Adicionar à tela
inicial" abre o app em tela cheia com o ícone do Onerundred.

## Regras de negócio

- Peso da tarefa = prioridade da tarefa (Alta 3, Média 2, Baixa 1) ×
  prioridade da lista (Alta ×1,5, Média ×1, Baixa ×0,5).
- Nota do período = peso concluído ÷ (peso concluído + peso ainda aberto ao fim
  do período). Tarefas agendadas para depois do período não entram.
- Lista **Amanhã**: tarefas criadas nela ficam agendadas para o dia seguinte e
  são movidas automaticamente para a primeira lista normal quando o dia chega.
- Lista **Feitas**: mover uma tarefa para ela marca como concluída; tirar de lá
  reabre.
- Cronômetros esquecidos ligados são encerrados automaticamente na virada do dia.
- Só uma tarefa cronometrada por vez; parar a sessão de trabalho também para o
  cronômetro da tarefa.

Implementação em [src/lib/metrics.ts](src/lib/metrics.ts) e
[src/lib/repo.ts](src/lib/repo.ts).

## Estrutura

```
prisma/schema.prisma        modelos: Board, List, Card, TaskSession, WorkSession, Setting (Postgres)
prisma/migrations           migrations Postgres (Railway); migrations-sqlite = dev local
prisma.config.ts            escolhe schema/migrations pela DATABASE_URL
src/lib/db.ts               PrismaClient com adaptador SQLite ou Postgres
src/app/api/**              rotas HTTP (JSON)
src/lib/repo.ts             acesso ao banco e regras de negócio
src/lib/metrics.ts          cálculo das notas
src/components/dashboard    dashboard, temporizador, gráfico
src/components/board        quadro, listas, cartões, modal da tarefa
src/app/globals.css         tema (fundo escuro granulado, laranja/verde/azul pastel)
```

## Banco de dados: Postgres em produção, SQLite em dev

O Prisma só aceita um `provider` por schema, e o client gerado é amarrado a ele.
Como esta máquina não tem Docker nem Postgres instalado, a decisão foi:

- **`prisma/schema.prisma` é a fonte da verdade e usa `postgresql`** (Railway).
- **Dev local continua em SQLite** sem segundo schema para manter em dia:
  `prisma.config.ts` lê a `DATABASE_URL` e, quando ela começa com `file:`, gera
  `prisma/schema.sqlite.prisma` (ignorado pelo git) trocando só o provider, e
  aponta a CLI para ele. `npx prisma generate` então produz o client certo para
  o banco em uso.
- `src/lib/db.ts` escolhe o adaptador pela mesma variável
  (`@prisma/adapter-better-sqlite3` para `file:`, `@prisma/adapter-pg` para
  `postgresql://`). A lógica compartilhada está em `src/lib/database-url.ts`.
- Migrations ficam em duas pastas: `prisma/migrations` (Postgres, aplicadas no
  Railway por `prisma migrate deploy`) e `prisma/migrations-sqlite` (só dev).

Alternativa descartada: usar um Postgres do Railway também em dev. Funciona
(basta colocar a URL pública no `.env`), mas exige internet para abrir o app e
mistura dados de teste com produção se o banco for o mesmo. Se um dia houver
Docker, rodar Postgres local e apagar a pasta `migrations-sqlite` simplifica.

### Mudando o schema

```bash
# 1. edite prisma/schema.prisma
npx prisma migrate dev --name <nome>     # migration SQLite + aplica no dev.db + regenera client
npm run db:pg-migration -- <nome>        # migration Postgres em prisma/migrations (sem precisar de Postgres)
# 2. commite as duas migrations junto com o schema
```

`db:pg-migration` compara o schema atual com o último commitado (`git HEAD`),
então rode-o **antes** de commitar a alteração do schema.

## Quadros compartilhados

No menu ⋯ do quadro, "Compartilhar quadro" abre a busca pelo @ do usuário e
envia um convite. O convidado vê no sininho ao lado do avatar (e recebe push,
se tiver notificações) e aceita ou recusa. Membros têm o mesmo acesso do dono
às listas e tarefas; só o dono convida, remove membros e exclui o quadro;
membros podem sair. Quadros compartilhados aparecem na lista com o selo
"compartilhado por @dono" e suas tarefas entram nas métricas de quem participa.
Código em `src/lib/sharing.ts`; o filtro de acesso é `boardAccess()` em `src/lib/repo.ts`.

## Contas e acesso

Qualquer pessoa pode criar uma conta (nome, e-mail, usuário e senha) e entrar
com e-mail ou usuário. Cada conta só vê os próprios quadros, tarefas, sessões e
preferências. Senhas são guardadas com hash scrypt; a sessão é um token
aleatório salvo no banco (tabela `AuthSession`) e num cookie httpOnly de 30 dias.

**O primeiro usuário cadastrado vira administrador.** A aba **Admin** (`/admin`)
mostra o total de contas, quem entrou hoje, tarefas feitas e tempo trabalhado por
todos, e permite promover/rebaixar admins, desativar, reativar ou excluir contas e
fechar/abrir o cadastro de novos usuários.

Implementação em `src/lib/auth.ts`, `src/lib/current-user.ts`, `src/lib/admin.ts`,
`src/proxy.ts` e `src/app/api/auth/*`.

## IA (OpenAI)

**Trazer dados do Trello.** Dentro de um quadro, o botão "Trazer dados" abre uma
janela onde o usuário envia um print do Trello (ou de qualquer lista de tarefas).
A IA lê a imagem (modelo com visão), mostra as listas e tarefas encontradas,
marca o que já existe no quadro e cria só o que falta, com prioridade e tipo de
lista inferidos. Tarefas já concluídas no print são opcionais. Rota
`POST/PUT /api/boards/[id]/importar`; código em `src/lib/import.ts`.

Com `OPENAI_API_KEY` definida (e `OPENAI_MODEL`, padrão `gpt-6.1-terra`), o dashboard
ganha o card **Análise do dia**: a IA lê as tarefas de hoje (prioridade, lista,
estimativa, tempo cronometrado, atrasos), as sessões de trabalho, o histórico de
14 dias e a distribuição de horários, e devolve nota explicada, sugestões, a ordem
das próximas tarefas e horários de trabalho, pausas e sono. A primeira análise do
dia é gerada sozinha ao abrir o dashboard; "Atualizar" gera outra (limite de 12 por
dia por usuário).

**Resetar inteligência.** Em Configurações, o usuário pode apagar a memória de
hábitos e o histórico de análises (com aviso e confirmação); a IA recomeça do zero.

**Período de observação.** Antes de opinar, a IA observa cada dimensão por um
mínimo de dias com dados (padrão: tarefas 3 dias, tempo de trabalho 3 dias, sono
7 noites, lazer 7 dias; ajustável no painel Admin). Depois disso a IA segue
aprendendo: a memória de hábitos é reescrita a cada análise. Tarefas e trabalho liberam a
análise completa; sono e lazer, enquanto não atingem o mínimo, ficam fora das
conclusões. O card mostra o progresso de cada dimensão.

A cada análise a IA também reescreve a **memória de hábitos** do usuário
(`AiMemory`): padrões de horário, ritmo, estimativas vs. realidade. Essa memória
entra na análise seguinte, então o modelo vai conhecendo cada pessoa. Código em
`src/lib/ai.ts`; rota `GET/POST /api/ai/insight`. Sem a chave, o card avisa que a
IA está desativada e o resto do app funciona normalmente.

## Deploy no Railway

1. Suba o repositório para o GitHub (sem `.env`; o `.gitignore` já cuida disso).
2. No [Railway](https://railway.com), **New Project → Deploy from GitHub repo**
   e escolha o repositório. O `railway.json` já define build
   (`npm run build` = `prisma generate && next build`) e start
   (`npm run start` = `prisma migrate deploy && next start`).
3. No mesmo projeto, **+ New → Database → PostgreSQL**.
4. No serviço do app, aba **Variables**, adicione:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (referência ao serviço
     Postgres; use o nome que o Railway deu ao banco). Ela precisa existir já
     no **build**, porque é ela que faz o `prisma generate` gerar o client
     Postgres.
   - `OPENAI_API_KEY` e `OPENAI_MODEL` (opcional, padrão `gpt-6.1-terra`) para a IA.
   - `TZ` = `America/Sao_Paulo` (o dia "de hoje" das tarefas usa o fuso do
     servidor; o Railway roda em UTC).
5. Aba **Settings → Networking → Generate Domain** para ter uma URL pública.
6. Cada push na branch configurada dispara um deploy; o start aplica as
   migrations pendentes antes de subir o Next.

Para testar o caminho Postgres localmente, basta apontar `DATABASE_URL` no
`.env` para a URL pública do banco do Railway e rodar `npx prisma generate`
seguido de `npm run dev` (volte para `file:` e gere de novo ao terminar).

## Próximos passos planejados

- Mais usos da IA: planejar a semana, revisar estimativas, relatório semanal.
- Métricas de sono e rotina.

### Tipos de quadro

**Lista de tarefas** é o padrão e participa da produtividade. **Organização** serve para informações, links e checklists, sem cronômetros, atrasos ou influência nas notas. Escolha ao criar ou, sendo dono, em Opções do quadro → Tipo do quadro. Trocar o tipo preserva os cartões; converter para Organização encerra cronômetros de tarefa em andamento.


## Bullets e quadros favoritos — 04/11/2026

Na descrição das tarefas, `-` ou `.` seguido de espaço no início do parágrafo cria a mesma lista de bullets do botão do editor. A formatação continua salva em Markdown.

Cada conta pode favoritar até cinco quadros, inclusive compartilhados, usando a estrela na grade ou no cabeçalho do quadro. Os atalhos aparecem abaixo de Quadros na barra lateral enquanto o mouse está sobre o grupo; também ficam acessíveis pelo foco do teclado. A barra recolhida mostra os ícones com os nomes no tooltip. No celular, as estrelas continuam acessíveis na grade e no quadro.

Favoritos usam `Setting.favoriteBoardIds`, sem migration, com limite e acesso validados na API `GET/PUT /api/boards/favoritos`. Quadros excluídos ou sem acesso são filtrados e deixam de ocupar vagas na próxima leitura. Falhas ao salvar preservam a seleção confirmada. Alteração local, sem publicação.

## Análise completa do dia e treinos por divisão — 18/11/2026

A Análise do dia considera tarefas concluídas, sessões de trabalho, treinos efetivamente registrados, metas do dia, refeições marcadas como consumidas, sono, lazer e um resumo financeiro separado entre Pessoal e Empresa. A lista de registros considerados fica salva com a análise; clique em Atualizar para incorporar novas atividades. Planos não contam como realizados e ausência de registro não prova que uma atividade foi esquecida. As notas fixas de tarefas e performance continuam com as mesmas fórmulas.

Os planos de musculação usam Treino A até G. Os exercícios existentes são preservados na ordem anterior (segunda → A, terça → B, …, domingo → G). Em Registrar treino, escolha a divisão, inicie o cronômetro e marque os exercícios realizados. A data é independente da divisão. O histórico guarda o treino escolhido e uma cópia dos exercícios marcados; alterar o plano não muda os registros anteriores.

No checklist da tarefa, digite uma vírgula para criar o item e continuar no próximo. Colar `Primeiro, Segundo, Terceiro` cria os três de uma vez. Enter e Adicionar continuam disponíveis; espaços e itens vazios são ignorados. Até 50 itens por tarefa, com 200 caracteres por item.


### Metas para guardar

Em **Financeiro → Metas para guardar → Nova meta**, escolha frequência diária, semanal ou mensal e duração do projeto. Informe o valor de cada contribuição para calcular o total, ou o total desejado para calcular as contribuições. Registre quanto guardou em cada período, inclusive quando não guardou nada. Progresso e histórico são próprios de Pessoal/Empresa. O lembrete opcional usa as notificações ativadas em Perfil, no horário escolhido. Os registros não alteram os saldos bancários.

O **lápis ao lado do nome da meta financeira** permite editar seus dados. O formulário abre preenchido, recalcula a prévia e preserva os valores guardados. Para preservar o histórico, datas de períodos já registrados não podem ser removidas ou alteradas.

## Agentes

O [guia do Operador de ofertas](docs/AGENTES.md) descreve o quadro exclusivo do admin, as etapas pessoais e a conexão com o Easefy.
