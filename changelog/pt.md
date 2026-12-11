# Histórico de alterações
## 0.3.3 — 2026.12.12

- A cápsula de modelo na tela inicial do Melete agora sincroniza automaticamente com o modelo em nuvem ativo do Antigravity ao trocar pelo Melete, trocar diretamente no Antigravity ou reabrir o painel, mantendo o modelo atual ao cancelar.
- Passa a ler apenas o seletor de modelo visível e ativo do host, volta ao rótulo de status genérico quando o modelo não pode ser confirmado, impede que respostas lentas de estado sobrescrevam seleções mais recentes e mantém o modo LiteRT local independente.

## 0.3.2 — 2026.12.12

- Depois de interromper uma revisão, o painel acompanha corretamente o progresso da próxima revisão iniciada.
- Agora é possível interromper uma análise em andamento sem salvar resultados parciais e reiniciar imediatamente. Em caso de falha, detalhes seguros de diagnóstico (etapa, status HTTP ou código de erro) aparecem sob a mensagem.
- Na página inicial, as figuras viram-se e continuam a fugir quando o ponteiro as segue. Depois regressam devagar ao lugar.
- Agradecemos a @Clever530 pela implementação original e pelos testes de interrupção e diagnóstico.

## 0.3.1 — 2026.12.10

- As referências são conferidas com o texto original antes de salvar. Se o registro de alterações não estiver disponível no idioma escolhido, ele aparece em inglês.
- Aprimora a abertura de pastas multiplataforma para abrir diretórios diretamente sem selecionar a pasta pai.
- Adiciona suporte completo ao coreano (`한국어`) na interface, barra lateral (`복기`), prompts, catálogo de 16 métodos, exportação HTML interativa offline e todas as 62 entradas de Vozes.
- Adiciona histórico de alterações em 9 idiomas (`CHANGELOG.md` + `changelog/<lang>.md`), alternando automaticamente conforme o idioma ativo com fallback para inglês.
- Suaviza a órbita do Sol e da Lua em um arco contínuo com fade no horizonte, eliminando saltos ao meio-dia/meia-noite e cortes bruscos às 6:00/18:00.
- Acelera a geração com referências curtas em memória (`[E01]` + verificação por âncora curta, retrocompatível), prefixo compartilhado nos três domínios públicos para Prefix Cache (mantendo Auto-observação estritamente isolada) e cache local incremental de sessões.

## 0.3.0 — 2026.12.09 Kairos Pro

- Simplifica a tela inicial com Cápsula do Tempo, Cápsula de Modelo e a transição «Entrar no espaço-tempo» com oito mostradores.
- Unifica compartilhamento e exportação de HTML interativo detalhado e corrige a abertura de pastas no Windows, macOS e Linux.

## 0.2.0

- Revisão anual ou personalizada em quatro domínios, exportação PNG/HTML offline, catálogo Seu Novo Mundo e verificação de atualizações.
