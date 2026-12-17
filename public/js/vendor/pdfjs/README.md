# pdf.js 4.10.38 (Mozilla, licença Apache 2.0)

Cópia sem alterações de `pdfjs-dist@4.10.38` (`legacy/build/pdf.min.mjs` e `legacy/build/pdf.worker.min.mjs`, com a
extensão mudada para `.js`). Serve só para ler o texto das faturas do combustível no browser
(`public/js/fleet/fuel-import.js`). A versão "legacy" funciona também em browsers menos recentes.

Para atualizar: `npm pack pdfjs-dist@<versão>`, copiar os mesmos dois ficheiros e experimentar carregar uma fatura
verdadeira na página Combustível (com `npm run dev`).
