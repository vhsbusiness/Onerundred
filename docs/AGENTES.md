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

## Google Ads

Em **Agentes**, abra **Google Ads** ou **Abrir quadro → Nova ordem de Google Ads**. O acesso é exclusivo de administradores. Uma ordem reúne uma conta de anunciante em reais, produto, marca, país, subdomínio, modelo do Easefy e canal do YouTube. Os dados variam por ordem. O formulário aceita o ID do canal ou o endereço com `/channel/`. É possível criar a ordem antes de conectar os serviços.

Ao salvar, o Onerundred sugere títulos e descrição por modelos de texto locais. Confira o idioma, a marca e a correspondência entre o produto, o modelo da página e o criativo antes de autorizar qualquer criação. Selecione um ramo de mapa privado para que o agente registre cada etapa concluída, com links e autoria. Se o ramo for removido, bloqueado ou compartilhado, a gravação no mapa para.

### Conexões de servidor

Use variáveis protegidas no servidor. Cada conexão externa é comum aos administradores desta instalação. Configure somente contas próprias ou gerenciadas com autorização. Nunca coloque senhas, segredos, tokens ou dados de pagamento em uma ordem, anexo ou log. O painel mostra presença de configuração. O acesso efetivo é validado durante a execução.

| Integração | Configuração e validação |
| --- | --- |
| [Google Ads](https://developers.google.com/google-ads/api/rest/auth) | Configure `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN` com escopo adwords e `GOOGLE_ADS_CUSTOMER_IDS` com os IDs autorizados separados por vírgulas. Se houver conta gerente, use `GOOGLE_ADS_LOGIN_CUSTOMER_ID`. Valide a conta em modo de leitura antes de autorizar as ações. |
| Easefy | Mantenha `EASEFY_URL`. Configure `EASEFY_AQUECIMENTO_API_KEY` com a chave de serviço exclusiva de páginas. No Easefy, siga o procedimento de registro e revogação no README. A primeira prova de conexão é a lista de modelos. |
| [GoDaddy](https://developer.godaddy.com/en/docs/api-users/domains/manage/dns) | Ative o acesso à API de DNS da sua zona com `GODADDY_PAT` ou `GODADDY_API_KEY` e `GODADDY_API_SECRET`. Confira o nome e o alvo do CNAME antes de aceitar. O agente rejeita conflitos detectados. A leitura e a criação são chamadas separadas. |
| [YouTube](https://developers.google.com/youtube/v3/docs/videos/insert) | Crie o canal, configure o OAuth do proprietário com youtube.readonly e youtube.upload em `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`. O canal informado deve ser o autorizado. O YouTube pode restringir vídeos de projetos sem auditoria a privados. |
| [Google Cloud opcional](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-text) | Use um projeto com faturamento e acesso ao modelo Gemini Omni 1.2 Flash. Defina `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_CLIENT_EMAIL` e `GOOGLE_CLOUD_PRIVATE_KEY` de conta de serviço dedicada com permissões mínimas de geração. Deixar sem preencher desativa a opção paga. |

### Execução e custos

1. A página é criada em rascunho somente após a confirmação da geração paga da foto no Easefy. O mesmo identificador de pedido acompanha as tentativas. Confira o conteúdo no editor antes de publicar.
2. Autorize o CNAME e a publicação em etapas separadas. A fila aguarda DNS e certificado. Reconfere o resultado aproximadamente a cada 30 segundos, por até 40 consultas. O servidor precisa estar ativo.
3. Para aproveitar o saldo do Flow, copie o prompt, gere o vídeo no navegador e informe o link no YouTube ou anexe o MP4 ou WebM de até 24 MiB. Se optar pelo Cloud, confirme a geração e o envio como não listado. Não há nova tentativa de geração automática. O arquivo passa pela memória do servidor. Uma falha no envio pode ocorrer após a cobrança. Confira o consumo e o canal antes de repetir. A duração é verificada pelo YouTube após o processamento.
4. Confira as ações de compra e de visualização. As ações compatíveis são reutilizadas. Em caso de ambiguidade ou de risco para campanhas em execução, revise a conta no Google Ads. Instale e teste as tags no site, confirme a identidade e faça o cadastro de pagamento diretamente no Google. O agente recebe apenas a sua confirmação.
5. Revise o país, as metas padrão, a URL, o vídeo e a declaração de conteúdo comercial. A campanha Demand Gen para YouTube é criada pausada com orçamento médio de R$ 30 por dia. Se o mínimo permitido exceder o valor, a operação para. O cartão guarda o link e só é concluído após confirmação da campanha pausada. Ativação manual no Google Ads. O agente não produz visitas ou conversões artificiais.

O fluxo usa o servidor do Onerundred e não controla perfis do AdsPower ou o computador do administrador. Para testar sem custos, execute `npm run test:agents` com o cliente SQLite. O teste simula as integrações, incluindo a autorização do vídeo e a retomada depois de uma falha.
