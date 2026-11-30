# Vizzabot Control Center — MVP
Primeira versão de desenvolvimento, ainda não hospedada nem testada com Supabase/Termux. Não misture a pasta do bot com os arquivos públicos do painel. Não publique tokens, sessões WhatsApp, .env, config.local.json, arquivos de banco ou credenciais de aparelhos.

## Preparar o painel
1. O repositório separado Vizzabot-Control-Center já contém a interface em docs/. No GitHub, abra Settings > Pages, selecione Deploy from a branch, main e /docs. O código do bot pode continuar em seu repositório privado.
2. Crie um projeto Supabase dedicado. No SQL Editor, revise e execute schema.sql. O acesso do painel é limitado ao ID numérico GitHub do proprietário Vizzahck. O banco privado não é acessível diretamente pelo navegador.
3. Crie um aplicativo OAuth GitHub em Settings > Developer settings > OAuth Apps. Configure a callback fornecida pela tela de autenticação GitHub do Supabase. No Supabase, ative somente o provedor GitHub e informe o client ID e client secret no Dashboard, nunca no site.
4. Adicione a URL exata do painel como Site URL e redirect permitido no Supabase Authentication > URL Configuration. Evite wildcards.
5. Em docs/config.js, coloque a URL pública do projeto e a chave publishable (não a secret/service_role). Publique a página pelo Pages. O botão Entrar com GitHub usa OAuth, não um PAT digitado como senha.
6. Teste com a conta autorizada e outra conta: a segunda não pode listar dispositivos nem enviar ações. Não disponibilize o painel para uso real antes dos testes.

## Inscrever seu próprio aparelho
No painel, clique Cadastrar aparelho e copie a configuração JSON exibida uma única vez. No Termux, com o bot já instalado, **encerre a instância do Vizzabot que estiver rodando manualmente**. Salve a configuração em ~/.vizzabot-control.json (nano) e execute:
```bash
chmod 600 ~/.vizzabot-control.json
cd ~/Vizzabot.v5
node control-center/agent.mjs
```
Copie o arquivo agent.mjs deste repositório para control-center/agent.mjs na instalação local. O agente ainda não está integrado na branch de produção. Não execute dois agentes nem inicie manualmente o bot em paralelo. Use tmux para manter o agente ativo. Apenas aparelhos expressamente cadastrados recebem ações e você pode revogar suas credenciais. O agente consulta a fila via HTTPS, não abre portas e não recebe comandos de shell. O aparelho precisa permanecer ligado e conectado. Se o agente for encerrado ele tenta parar o processo do bot que iniciou. Para retomar após uma reinicialização é necessário iniciar o agente novamente.

## Repositório do bot privado
Antes de mudar a visibilidade do repositório do bot, configure uma deploy key SSH somente leitura para cada aparelho que executa git pull. Não reutilize a credencial do agente como credencial Git. Guarde a chave privada no aparelho. Teste o acesso autorizado após mudar a visibilidade. Não coloque o painel no mesmo repositório que o bot caso queira Pages gratuito e código do bot privado.

## Escopo real
- Autenticação GitHub por OAuth e verificação de identidade no servidor.
- Cadastro e revogação de agentes autorizados.
- Ligar, desligar e reiniciar somente o processo Vizzabot criado pelo agente.
- Heartbeat, RAM total/usada do aparelho e tempo de execução do processo.
- Histórico das últimas 30 ações e registro de aluguel com vencimento. O registro de aluguel ainda NÃO altera permissões ou suspende grupos do bot.
- Sem terminal arbitrário, sem acesso a outros aplicativos do aparelho, sem conteúdo de mensagens, sem pareamento remoto, sem métricas reais de comandos e sem atualização remota nesta fase.
- Sem garantia de conexão WhatsApp: estado ativo significa processo Node em execução.

Antes de usar em produção, valide RLS/RPC no Supabase com conta não autorizada e chave de aparelho revogada, teste o agente em aparelho próprio, confirme o acesso SSH do Git e verifique as cotas de serviço. Nenhum secret real foi incluído.


## Atualização 002 — Gerenciamento
Após o schema inicial, execute migrations/002-management.sql no SQL Editor do mesmo projeto. O painel continua funcionando com o schema anterior, mas sinaliza os recursos ainda indisponíveis. Atualize o código do bot na branch migration/v4-full e o arquivo agent.mjs local antes de testar o heartbeat v2. Reinicie o agente para detectar a migração.

O agente transmite estado da conexão do próprio bot, versão e contagem de comandos que retornaram do handler durante a execução atual, não nomes ou conteúdo. Para compartilhar também os quatro últimos dígitos do WhatsApp, o operador do aparelho deve acrescentar "shareWhatsAppSuffix": true ao JSON de configuração local. Por padrão isso fica desligado. Quando Baileys não fornece um identificador telefônico verificável, o final não é informado. O estado offline não equivale a desconexão confirmada do WhatsApp. Contagem de comandos é reiniciada a cada início do processo e não constitui histórico diário.

O novo painel inclui filtros, renomeação, renovação manual de aluguel, avisos locais de vencimento em 7 dias, uso de RAM acima de 90%, aparelhos offline, e cancelamento de ações ainda na fila. Não interrompe ações já executadas. Vencimentos ainda são registros informativos e não alteram automaticamente o bot. Teste em aparelho autorizado, verifique o isolamento entre duas credenciais e confirme que uma conta GitHub diferente não acessa nenhuma RPC administrativa antes de disponibilizar a clientes.
