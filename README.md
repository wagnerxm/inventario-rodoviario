# Inventário rodoviário de campo (protótipo)

App web para levantar em campo os elementos dos Anexos II a V da Resolução DNIT nº 8/2023 e exportar a planilha no layout dos anexos. Funciona sem internet depois do primeiro acesso.

## Usar no celular

1. Abra o endereço do app no Chrome (Android) ou no Safari (iPhone).
2. Instale na tela inicial: menu ⋮ → **Instalar app** (Android) ou Compartilhar → **Adicionar à Tela de Início** (iPhone).
3. Permita a localização e a câmera quando o app pedir.
4. Abra o app uma vez com internet. Depois ele funciona sem sinal.

Para testar sem sair do lugar, abra com `?sim` no fim do endereço: o GPS é simulado, andando a 60 km/h.

## Fluxo no campo

- **Novo inventário:** cabeçalho do Anexo II.
- **Calibrar km:** num marco quilométrico, informe o km SNV e o sentido. O app soma a distância medida pelo GPS a partir dali. Recalibre a cada marco.
- **Elemento pontual:** abra a ficha; km e coordenada já vêm preenchidos.
- **Elemento linear:** "Iniciar aqui", siga pela rodovia e "Encerrar". A extensão sai da distância percorrida.
- **Exportar:** planilha .xlsx, pacote .zip com as fotos e cópia de segurança .json.

## Cuidados

- Os dados ficam só no aparelho. Exporte a cópia de segurança ao fim de cada dia.
- O odômetro só conta com o app aberto e a tela acesa.
- Limpar os dados do navegador apaga os inventários.

## Arquivos

| Arquivo | Conteúdo |
| --- | --- |
| `fichas.json` | Especificação das fichas: campos, listas, fórmulas, validações e resumo |
| `app.js` | Telas, GPS, fotos, cálculos e exportação |
| `xlsx.js` | Gerador de .xlsx e .zip sem dependências |
| `sw.js` | Cache para uso offline. **Mude `VERSAO` a cada atualização** |
| `servidor.js` | Servidor local para testar no computador: `node servidor.js` |
| `data/snv/` | Base do SNV do app: rodovias, segmentos (código, km, locais de início e fim) e eixo. **Gerada automaticamente**, não editar |
| `scripts/atualizar-snv.mjs` | Gera `data/snv/` a partir do GeoServer público do DNIT (INDE) |
| `.github/workflows/atualizar-snv.yml` | Roda o script todo dia 5 e quando acionado à mão em Actions → "Atualizar base do SNV" |

## Base do SNV

O cadastro do inventário escolhe UF e rodovia na base do SNV e baixa o eixo para o aparelho. Com ele, o km e o código SNV de cada registro saem do GPS, sem calibrar em marco, e o trecho e os códigos do cabeçalho vêm preenchidos. A base é do próprio app: não depende de outro sistema.
