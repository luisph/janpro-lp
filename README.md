# Jan-Pro · LPs de Serviços com estimativa

Arquivos públicos lidos pelas landing pages de Serviços da Jan-Pro (RD Station), servidos pelo jsDelivr.

- `janpro-lp.js`: lógica da conversa (perguntas, cálculo, webhooks, conversões, WhatsApp). Mudou aqui, muda em todas as LPs.
- `cidades/<cidade>.json`: configuração de cada LP (preços, cidades atendidas, consultor, textos). Gerado pelo n8n a partir da planilha editada pela Jan-Pro.

URLs:
- https://cdn.jsdelivr.net/gh/luisph/janpro-lp@main/janpro-lp.js
- https://cdn.jsdelivr.net/gh/luisph/janpro-lp@main/cidades/bh.json

Depois de alterar um arquivo, limpar o cache do jsDelivr:
`https://purge.jsdelivr.net/gh/luisph/janpro-lp@main/<caminho do arquivo>`
