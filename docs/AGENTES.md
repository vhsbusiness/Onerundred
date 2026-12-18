# Agentes no Onerundred

## Operador de ofertas

Cada administrador tem um quadro privado chamado **Agentes**, criado no primeiro acesso à página de agentes ou à listagem de quadros. A página `/agentes` mostra o histórico recente. Arraste a órbita ou use as setas do teclado com um dos agentes em foco. Clique no operador para abrir as tarefas e consulte a fila pelo indicador de estado. A luz percorre a conexão ao receber eventos e ao consultar a fila. Com movimento reduzido, a ligação apenas acende.

### Preparar uma demanda

1. Em **Agentes → Abrir quadro**, crie uma tarefa principal ou secundária. A janela permite editar tarefas sem sair da órbita. Esc fecha primeiro a tarefa e depois o quadro. O quadro também continua disponível em **Quadros**. No mapa mental, selecione um ramo de texto, escolha **Agentes** e indique a lista de destino. O envio copia os textos, links e imagens do ramo e preserva o mapa. Desenhos livres não viram fotos.
2. Abra a tarefa. Revise os campos sugeridos pelo título e pela descrição. Por exemplo, use “Criar oferta de jaqueta para a Alemanha” e “Versão Easefy 3”. A leitura inicial usa regras em português. A IA do Easefy prepara os dados da oferta depois do envio.
3. Preencha **Material do produto** em inglês (até 1.000 caracteres, em uma linha). Anexe até 10 fotos no total. Marque uma como brinde. As restantes são do produto. O comando **Salvar e revisar** verifica pendências localmente.
4. Caso a tarefa dependa de você, use **Nova etapa** e escolha uma lista de um quadro de tarefas próprio, sem membros ou convites pendentes. Repita para adicionar outras etapas. Só o título da etapa e o contexto da demanda aparecem no cartão pessoal. Fotos e dados da oferta devem ficar na demanda do agente.
5. **Enviar ao agente** pede confirmação. O operador abre uma etapa de cada vez e aguarda sua conclusão. Após a última, retoma o preparo. Se faltavam dados ou configuração no momento do envio, revise a demanda e autorize novamente quando estiver completa. Cancelar o envio mantém os cartões pessoais já criados.
6. O rascunho permanece na lista original com o estado **Aguardando confirmação**. Confira os dados e o material, use **Salvar material** se precisar e escolha **Confirmar e gerar imagens**. O preparo e a geração podem consumir saldo. A publicação da oferta continua separada.
7. O operador consulta o Easefy sem repetir o envio. Só move o cartão para **Tarefas feitas** quando a oferta está em aprovação ou montada e todas as imagens estão prontas. Use **Atualizar andamento** para consultar na hora. Em caso de falha ou cancelamento, confira a oferta no Easefy. O cartão concluído oferece **Abrir oferta no Easefy**. Na tarefa também há **Copiar link da oferta**.
8. O operador verifica os rascunhos anteriormente marcados como concluídos, recupera o material da origem quando disponível e devolve as ofertas pendentes à lista original. Essa verificação não inicia geração.

### Reutilizar oferta

Na tarefa, abra **Reutilizar oferta**, pesquise pelo nome, escolha o resultado e clique em **Usar esta oferta**. A lista do Onerundred inclui outras ofertas salvas pelo administrador com fotos, país e brinde, inclusive concluídas. O Easefy exige conexão e mostra ofertas da conta integrada, exceto bolsas. Ao reutilizar, o campo de material recebe a composição da origem quando disponível e pode ser editado. A cópia preserva o original e as etapas da tarefa atual. Se a tarefa já tiver país, você pode mantê-lo ou usar o da oferta de origem.

Uma tarefa sem anexos pode copiar até nove fotos de produto e o brinde. Se o modelo tiver mais fotos, o formulário avisa quantas ficaram de fora. Para preservar anexos já existentes, o formulário só copia os campos quando a tarefa já tem imagens.

### Subagente de cores

Na órbita, clique na esfera rosa **Subagente de cores** e selecione uma tarefa editável para ir à composição ou aos anexos. Use uma foto por cor e marque o brinde. O servidor do Onerundred analisa as fotos de produto, estima o fundo, destaca uma cor no centro (centro esquerdo com quantidade par) e separa tons parecidos. Computa a cor do avatar pela visibilidade e a dos detalhes pela textura. A sugestão é uma análise visual local, sem custo de IA externa nem previsão de conversão.

Confira as miniaturas e use as setas ou os seletores da copy para ajustar. **Recalcular** propõe uma nova composição. **Salvar e revisar** guarda a ordem e as cores da copy. O Easefy recebe as escolhas somente no envio autorizado. O gerador usa a ordem como instrução para a imagem principal e as composições coletivas da copy. Confira o resultado na geração.

## Configuração do servidor

- Use Node 24 conforme o ambiente em `docs/DEVELOPMENT.md`. O schema em `prisma/schema.prisma` tem migrações correspondentes para PostgreSQL e SQLite. Gere o Prisma Client para o banco do ambiente e aplique a migração na entrega. Em produção o script de inicialização já executa `prisma migrate deploy`.
- Configure `EASEFY_URL` com a origem HTTPS do Easefy, sem caminho, e `EASEFY_API_KEY` apenas como segredo do servidor. Use a credencial de serviço limitada do Onerundred no Easefy. A chave é compartilhada pelas execuções dos administradores desta instância. Verifique as permissões e o saldo antes de ativar a integração. A credencial de serviço pode ser revogada no painel do Easefy.
- A busca usa GET em `/api/v1/ofertas`. A cópia consulta `/api/v1/ofertas/:id/reutilizar`. O preparo envia um POST autenticado para `/api/v1/ofertas`. O andamento usa a busca por slug e GET em `/api/v1/ofertas/:id`. Somente a confirmação no cartão permite POST em `/api/v1/ofertas/:id/gerar`. O serviço não busca links inseridos nas tarefas. A chave pessoal da API do Onerundred não concede acesso ao quadro de agentes.
- A fila consulta trabalhos persistidos a cada 10 segundos enquanto o processo Node está ativo. O envio explícito também aciona uma passagem da fila após a resposta HTTP. `DISABLE_AGENT_SCHEDULER=1` desliga a verificação periódica. Para garantir retomadas, mantenha o processo ativo. A prioridade principal vem antes da secundária em cada consulta.
- Se o resultado de um envio for incerto, confira os rascunhos no Easefy. Registre o link de revisão se já existir. Libere um novo envio somente se confirmar que não houve criação. Não há repetição automática de requisições ambíguas.
- `npm run test:agents` usa banco SQLite temporário, com fetch simulado e dados fictícios. Não exige conta externa. Execute com o cliente Prisma gerado para SQLite.
