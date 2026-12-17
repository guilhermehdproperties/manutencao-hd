# Manutenção HD Properties

Aplicação para organizar a manutenção das casas da HD Properties, pensada para o telemóvel:

- **Tarefas:** cada tarefa é atribuída a uma pessoa ou a **Todos** (qualquer pessoa da equipa), aparece no calendário (vermelho por fazer, verde feita) e conclui-se com o botão verde. Quem tem a tarefa pode mudar a data e a hora, passá-la a outra pessoa ou ficar com uma tarefa para todos; tudo fica no histórico da tarefa.
- **Orçamentos (pipeline):** cada orçamento passa pelas fases **Pedido → Por decidir → Aprovado → Feito → Pago** (ou **Recusado**). No telemóvel aparecem em lista por fase; no computador, num quadro com uma coluna por fase. Vários orçamentos para o mesmo trabalho comparam-se lado a lado (o mais barato fica assinalado) e, ao aprovar um, os outros passam a recusados. Ao aprovar pode criar-se logo a tarefa de acompanhar o trabalho; a tarefa mostra o orçamento e tem o botão *Trabalho feito*. Cada orçamento guarda os documentos (orçamento, fatura ou outro) e o histórico de quem fez o quê.
- **Fornecedores:** lista com especialidade, telefone e email, botões para ligar, WhatsApp (telemóveis) e email, e o histórico de orçamentos e o total pago a cada um.
- **Gastos (administração):** o que foi pago em cada ano (pelo valor final da fatura), por mês, por casa e por fornecedor, o que está aprovado e ainda por pagar, e a folha para o Excel.
- **Alojamentos:** a lista de todas as casas, no topo da aplicação (no telemóvel, no fim da barra de baixo), com a morada, a zona, o número de registo AL e as notas de cada casa e botões para a ficha da conformidade, a casa na manutenção e o seguro. As casas acrescentam-se e arquivam-se aqui (nunca se apagam); nas tarefas e nos orçamentos escolhem-se da lista.
- **Finanças:** as casas com renda (cada contrato, com uma ou mais casas, e a renda, as contas, a limpeza e a manutenção de cada mês, e quanto sobra) e as casas à comissão (a faturação, a parte da HD Properties e as despesas de cada casa), um mês de cada vez, com a folha para o Excel. A manutenção vem sozinha dos orçamentos pagos. Um email lembra a contabilidade de pagar as rendas antes do dia de pagamento.
- **Avisos por email:** na Frota, na Conformidade e seguros, nos Recursos Humanos e nas Finanças, a página *Avisos* diz para quem vão os emails, quantos dias antes de cada data e a partir de que hora; tem um botão para enviar um email de teste e a lista dos últimos avisos.
- **Notificações no telemóvel:** depois de instalada no ecrã principal, a aplicação avisa quando uma tarefa é atribuída, passada ou mudada de data (só às pessoas envolvidas) e às 8h do dia de cada tarefa por fazer. A administração recebe um aviso quando alguém conclui uma tarefa, no dia 1 de cada mês (relatório do mês anterior pronto), quando um orçamento fica por decidir e quando um trabalho fica feito (para pagar). Quem registou um orçamento é avisado quando é aprovado ou recusado, e recebe um lembrete se um pedido estiver há 7 dias sem resposta.
- **Relatório mensal:** por pessoa, as tarefas feitas a tempo, feitas com atraso, não feitas e por fazer, e quantas vezes adiou tarefas. Consulta-se na aplicação e descarrega-se para o Excel ou em PDF.
- **Contas por pessoa:** quem gere as pessoas cria as contas em *Pessoas* (no topo da aplicação), escolhe as áreas de cada pessoa (Manutenção, Frota, Conformidade e seguros, Recursos Humanos, Finanças) e envia a cada pessoa um link (válido 7 dias, de uso único) para escolher a palavra-passe.

## Quem vê o quê

| | Administração | Equipa |
|---|---|---|
| Tarefas | Todas; cria, altera e apaga | As suas e as que são para todos; muda a data, a hora e a pessoa, conclui e reabre. Cria tarefas para si, para outra pessoa ou para todos |
| Relatório mensal | Vê e descarrega | — |
| Orçamentos | Todos; aprova, recusa, marca como pago, corrige a fase, altera e apaga | Todos; regista pedidos e orçamentos, marca "Já chegou" e "Trabalho feito", junta documentos e altera os que registou |
| Fornecedores | Cria, altera e arquiva | Vê, cria e atualiza os contactos |
| Gastos | Vê e descarrega | — |
| Alojamentos (casas) | Cria, altera e arquiva | Vê |

Quem tem a Conformidade e seguros também acrescenta, altera e arquiva casas em *Alojamentos*. *Pessoas* (contas e acessos de cada área) é só para quem gere as pessoas, tenha ou não a administração da manutenção.

## Instalar no telemóvel

- **iPhone (iOS 16.4 ou mais recente):** abrir no Safari → *Partilhar* → *Adicionar ao ecrã principal*. Abrir pelo ícone e, em *Conta*, carregar em *Ativar notificações*.
- **Android:** abrir no Chrome → menu ⋮ → *Instalar aplicação*. Em *Conta*, carregar em *Ativar notificações*.

## Onde corre (custo 0 €)

Cloudflare, plano gratuito: o Worker `manutencao-hd`, a base de dados D1 `manutencao-hd`, o espaço `manutencao-hd-ficheiros` para os documentos e uma verificação de hora a hora para os avisos das 8h. Cada alteração no ramo `main` do GitHub é publicada automaticamente.

Não há segredos para configurar: o segredo das sessões e as chaves das notificações (VAPID) são criados na primeira utilização e guardados na base de dados.

### Pôr online (uma vez)

1. Na Cloudflare: **Workers & Pages → Create → Import a repository**, escolher `guilhermehdproperties/manutencao-hd` e carregar em **Deploy**.
2. A primeira conta é criada diretamente na base de dados (com a administração da manutenção, as outras áreas e a gestão das pessoas), com um link para escolher a palavra-passe. Depois, as outras contas criam-se na aplicação, em *Pessoas*.

## Segurança

- A palavra-passe é reforçada no próprio aparelho (PBKDF2) e nunca chega ao servidor; o servidor guarda só um resumo com sal.
- Sessões num cookie assinado (`HttpOnly`, `SameSite=Lax`), válidas 180 dias. Mudar a palavra-passe ou desativar a conta termina as sessões.
- Pedidos que alteram dados exigem o cabeçalho `X-Manutencao` (protege contra formulários de outros sites).
- Tentativas de entrada limitadas: 10 por conta e 30 por endereço em 15 minutos.
- As notificações só são enviadas para os serviços oficiais (Google, Apple, Mozilla, Microsoft) e vão cifradas (RFC 8291).

---

## Para programadores

```bash
npm install
echo "PUSH_ANY_ENDPOINT=1" > .dev.vars   # só nos testes locais
npm run dev     # http://localhost:8787
npm test
```

- `public/`: a aplicação no browser (HTML, CSS e módulos JavaScript, sem build). `sw.js` recebe as notificações.
- `public/js/dates.js`, `public/js/kdf.js` e `public/js/stages.js` (fases dos orçamentos e quem as pode mudar): usados no browser e no servidor.
- `views-quotes.js` e `forms-quotes.js`: ecrãs e janelas dos orçamentos, fornecedores e gastos.
- `worker/`: o servidor (`index.js` recebe os pedidos e corre a verificação de hora a hora; `api*.js` são as operações; `push.js` cifra e envia as notificações; `notify.js` decide quando avisar; `report.js` e `spending.js` fazem o relatório mensal e os gastos).
