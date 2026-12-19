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

Em **Agentes**, abra **Google Ads → Domínios** para cadastrar os domínios que você já comprou, um por linha, sem prefixo ou caminho. O cadastro não compra domínios nem muda o DNS. Só o administrador da lista pode usá-la. Uma ordem reserva um domínio disponível por sorteio e um prefixo entre `store`, `shop`, `app`, `buy`, `learn`, `now` e `news`. Por exemplo, o destino `https://learn.exemplo.shop/store` usa um CNAME para `learn` na zona `exemplo.shop`. Bloquear impede as próximas operações desse domínio e mantém a reserva e os registros existentes. Reativar restaura o estado anterior. O domínio usado não volta ao sorteio.

Em **Nova ordem**, informe o país e o número do perfil do AdsPower. O modelo **Aleatório** prioriza páginas ainda sem uso no histórico do Easefy. Dentro desse grupo, dá preferência às que também não estão em outras ordens pendentes. Quando todas já tiverem uso, sorteia entre todos os modelos, priorizando os que ficaram fora da fila. Também é possível escolher um modelo específico. O endereço e o modelo permanecem na ordem para as próximas etapas. O nome vem do domínio e a sugestão de textos vem do próprio modelo. Confira o idioma antes de aprovar. Escolha um ramo privado do mapa mental para registrar as etapas, os links e a autoria.

### AdsPower no Mac

1. Abra o AdsPower e mantenha a API local disponível na porta 50325. Abra `scripts/Abrir-AdsPower.command` e digite os números de perfis autorizados separados por espaços. Alternativamente, execute `node scripts/adspower-local.cjs --profile=114` com Node 24 e substitua 114 pelo perfil escolhido. O parâmetro pode ser repetido. Se o AdsPower exigir uma chave, configure `ADSPOWER_API_KEY` apenas no ambiente do processo local.
2. Mantenha a janela aberta e autorize o acesso à rede local quando o navegador pedir. Em produção, o conector escuta somente em 127.0.0.1:3218 e só aceita a origem https://app.onerundred.com. A opção de desenvolvimento `--dev` aceita exclusivamente http://127.0.0.1:3217. Ctrl+C encerra o conector.
3. Clique em **Abrir perfil e conferir conta**. O conector abre uma nova aba no perfil selecionado e confere o ID do cliente no título do Google Ads. Se o título mostrar apenas o nome, o conector abre o menu da conta nessa aba e confere a opção selecionada na lista de clientes, sem trocar de conta. Em caso de ambiguidade, a ordem aguarda uma nova conferência. Ao atualizar o conector, reinicie o processo no Mac. Se a sessão expirar ou houver verificação, faça o login diretamente na janela do Google. Uma conexão local bloqueada impede esta etapa. Não cole senhas nem credenciais no nome do perfil.
4. Para as conversões e depois para a campanha, use **Abrir Scripts e preparar código**. Confira a conta, copie o código para um novo script em **Ferramentas → Ações em massa → Scripts**, autorize no Google e execute uma única vez. O script confere conta e moeda. Não agende a execução. A prévia não gera comprovante. Copie somente a linha que começa por `ONERUNDRED:` nos registros para o campo de resultado no cartão. O servidor valida ordem, conta, etapa e identificadores. O registro manual é uma declaração de quem executou o script, sem verificação independente pela API. Não cole dados de outras abas.

### Canal do YouTube e tarefa pessoal

Quando o Easefy confirma a publicação, a ordem com perfil AdsPower cria uma única tarefa pessoal de alta prioridade para hoje. O agente usa a lista de alta prioridade marcada como Hoje no quadro de tarefas privado do dono da ordem. Também serve uma única lista normal de alta prioridade se não houver uma lista Hoje prioritária. Se houver ambiguidade, escolha uma única lista Hoje prioritária e clique em **Conferir tarefa** na ordem. Quadros compartilhados e com convites pendentes ficam de fora.

O título mostra o perfil AdsPower e o ID do cliente do Google Ads. A descrição indica a página, o editor do Easefy e o que fazer. Use o mesmo e-mail do Google Ads no perfil indicado, crie o canal e conclua a tarefa no seu quadro. O vínculo **Ver demanda do agente** abre a ordem original. O servidor confere o cartão a cada 10 segundos. Arquivar uma tarefa pendente ou removê-la do quadro original não confirma a criação do canal. A etapa também fica bloqueada se o quadro deixar de ser privado.

As ordens com perfil dispensam a API do YouTube. A conclusão da tarefa por você libera o vídeo. No cartão, baixe o MP4 ou use um vídeo pronto e envie pelo YouTube Studio no mesmo perfil. Confira o canal, a duração e a visibilidade antes de confirmar o link. O servidor valida o formato do endereço e registra sua confirmação. Ele não acessa o canal para conferir o conteúdo. No mapa mental, o canal e o link do vídeo aparecem como confirmados por você.

### Conexões de servidor

Use variáveis protegidas no servidor para o Easefy, a GoDaddy e a geração de vídeo. Cada conexão externa é comum aos administradores desta instalação. Configure somente contas próprias ou gerenciadas com autorização. Nunca coloque senhas, segredos, tokens ou dados de pagamento em uma ordem, anexo ou log. O painel mostra presença de configuração. O acesso efetivo é validado durante a execução.

| Integração | Configuração e validação |
| --- | --- |
| [Google Ads Scripts](https://developers.google.com/google-ads/scripts/docs/authorization) | Autorize os scripts na conta correta do perfil local. O fluxo do AdsPower dispensa credencial de Google Ads no servidor. |
| Easefy | Mantenha `EASEFY_URL`. Configure `EASEFY_AQUECIMENTO_API_KEY` com a chave de serviço exclusiva de páginas. No Easefy, siga o procedimento de registro e revogação no README. A primeira prova de conexão é a lista de modelos. |
| [GoDaddy](https://developer.godaddy.com/en/docs/api-users/domains/manage/dns) | O token de conta tem alcance maior que o estoque cadastrado. O serviço restringe a zona e o endereço exato a cada operação. Use as permissões domains.domain:read e domains.dns:update com `GODADDY_PAT` ou `GODADDY_API_KEY` e `GODADDY_API_SECRET`. Confira o nome e o alvo do CNAME antes de aceitar. O agente rejeita conflitos detectados. A leitura e a criação são chamadas separadas. |
| [Vídeo no Google Cloud](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-text) | O cartão prioriza a API. Use um projeto com faturamento e acesso ao modelo Gemini Omni 1.2 Flash. Defina `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_CLIENT_EMAIL` e `GOOGLE_CLOUD_PRIVATE_KEY` de conta de serviço dedicada com permissões mínimas de geração. O envio ao YouTube informa o uso de conteúdo sintético. Deixar sem preencher desativa a geração paga. |

### Execução e custos

1. O agente consulta os registros do subdomínio sorteado e interrompe se existir conflito ou faltar acesso de leitura na GoDaddy. A página é criada em rascunho somente após a confirmação da geração paga da foto no Easefy. O mesmo identificador de pedido acompanha as tentativas. Confira o conteúdo no editor antes de publicar.
2. Autorize o CNAME e a publicação em etapas separadas. A fila aguarda DNS e certificado. Reconfere o resultado aproximadamente a cada 30 segundos, por até 40 consultas. O servidor precisa estar ativo.
3. Quando a página estiver publicada, conclua a tarefa pessoal de criação do canal. A geração opcional do vídeo no Cloud requer confirmação de custo. Salve o MP4 no Mac. Enquanto o cartão estiver aberto, você pode baixá-lo novamente sem gerar outro. Uma falha no download pode ocorrer após a cobrança. Confira o consumo antes de autorizar uma nova geração. Envie pelo Studio, informe o uso de conteúdo sintético quando aplicável e salve o link na ordem.
4. Confira as ações de compra e de visualização. As ações compatíveis são reutilizadas. Em caso de ambiguidade ou de risco para campanhas em execução, revise a conta no Google Ads. Instale e teste as tags no site, confirme a identidade e faça o cadastro de pagamento diretamente no Google. O agente recebe apenas a sua confirmação.
5. Revise o país, as metas padrão, a URL, o vídeo e a declaração de conteúdo comercial. A campanha Demand Gen para YouTube é criada pausada com orçamento médio de R$ 30 por dia. Se o mínimo permitido exceder o valor, a operação para. O cartão guarda o link e só é concluído após confirmação da campanha pausada. Ativação manual no Google Ads. O agente não produz visitas ou conversões artificiais.

Páginas, DNS e geração de vídeo usam o servidor. O acesso ao Google Ads, a criação do canal e o envio do vídeo usam o Mac com o perfil escolhido. Para testar sem custos, execute `npm run test:agents` com o cliente SQLite. O teste simula as integrações, a tarefa do canal e a retomada da ordem.
