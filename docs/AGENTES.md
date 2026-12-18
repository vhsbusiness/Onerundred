# Agentes no Onerundred

## Operador de ofertas

Cada administrador tem um quadro privado chamado **Agentes**, criado no primeiro acesso à página de agentes ou à listagem de quadros. A página `/agentes` mostra o histórico recente. Arraste a órbita ou use as setas, clique no operador para abrir as tarefas e consulte a fila pelo indicador de estado. A luz percorre a conexão ao receber eventos e ao consultar a fila. Com movimento reduzido, a ligação apenas acende.

### Preparar uma demanda

1. Em **Quadros → Agentes**, crie uma tarefa principal ou secundária. No mapa mental, selecione um ramo de texto, escolha **Agentes** e indique a lista de destino. O envio copia os textos, links e imagens do ramo e preserva o mapa. Desenhos livres não viram fotos.
2. Abra a tarefa. Revise os campos sugeridos pelo título e pela descrição. Por exemplo, use “Criar oferta de jaqueta para a Alemanha” e “Versão Easefy 3”. A leitura inicial usa regras em português. A IA do Easefy prepara os dados da oferta depois do envio.
3. Anexe até 10 fotos no total. Marque uma como brinde. As restantes são do produto. O comando **Salvar e revisar** verifica pendências localmente.
4. Caso a tarefa dependa de você, use **Nova etapa** e escolha uma lista de um quadro de tarefas próprio, sem membros ou convites pendentes. Repita para adicionar outras etapas. Só o título da etapa e o contexto da demanda aparecem no cartão pessoal. Fotos e dados da oferta devem ficar na demanda do agente.
5. **Enviar ao agente** pede confirmação. O operador abre uma etapa de cada vez e aguarda sua conclusão. Após a última, retoma o preparo. Se faltavam dados ou configuração no momento do envio, revise a demanda e autorize novamente quando estiver completa. Cancelar o envio mantém os cartões pessoais já criados.
6. Ao receber a confirmação do Easefy, o operador move a tarefa para **Tarefas feitas** e disponibiliza **Revisar no Easefy**. A geração de imagens e a publicação continuam separadas. O preparo do rascunho pode consumir saldo.

## Configuração do servidor

- Use Node 24 conforme o ambiente em `docs/DEVELOPMENT.md`. O schema em `prisma/schema.prisma` tem migrações correspondentes para PostgreSQL e SQLite. Gere o Prisma Client para o banco do ambiente e aplique a migração na entrega. Em produção o script de inicialização já executa `prisma migrate deploy`.
- Configure `EASEFY_URL` com a origem HTTPS do Easefy, sem caminho, e `EASEFY_API_KEY` apenas como segredo do servidor. Prefira uma conta dedicada com a permissão de criação de ofertas. A chave é compartilhada pelas execuções dos administradores desta instância. Verifique as permissões e o saldo da conta antes de ativar a integração.
- A única chamada ao Easefy é um POST autenticado para `/api/v1/ofertas`. O serviço não busca links inseridos nas tarefas. A chave pessoal da API do Onerundred não concede acesso ao quadro de agentes.
- A fila consulta trabalhos persistidos a cada 10 segundos enquanto o processo Node está ativo. O envio explícito também aciona uma passagem da fila após a resposta HTTP. `DISABLE_AGENT_SCHEDULER=1` desliga a verificação periódica. Para garantir retomadas, mantenha o processo ativo. A prioridade principal vem antes da secundária em cada consulta.
- Se o resultado de um envio for incerto, confira os rascunhos no Easefy. Registre o link de revisão se já existir. Libere um novo envio somente se confirmar que não houve criação. Não há repetição automática de requisições ambíguas.
- `npm run test:agents` usa banco SQLite temporário, com fetch simulado e dados fictícios. Não exige conta externa. Execute com o cliente Prisma gerado para SQLite.
