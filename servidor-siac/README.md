# Servidor SIAC do Inventário Rodoviário

Recebe do app o número do contrato e a UF, consulta o SIAC pela API do SIGO (sigo.eng.br) e devolve contrato, empresa e planilha.
Separado do KM Check: pasta, processo, porta e endereço próprios. Node 20 ou mais novo, sem dependências.

## Rota

`POST /api/siac/contrato-completo` com `{"numero_contrato": "14 00123/2024", "fiscalizadora": "RN"}`
→ `{"resultado": {contrato, empresa, rodovia, extensao, valor_total, itens[]}}`

`GET /api/saude` → `{"ok": true}`

- Só aceita chamadas do site em `ORIGENS`.
- Limite de 6 consultas por minuto por IP.
- Cada contrato fica guardado 12 h em `cache/`.

## Instalação na VPS

```sh
useradd --system --no-create-home inventario
mkdir -p /opt/inventario-siac/cache
cp servidor.mjs siac.mjs /opt/inventario-siac/
chown -R inventario /opt/inventario-siac/cache
cp inventario-siac.service /etc/systemd/system/
```

Crie `/etc/inventario-siac.env` (dono root, `chmod 600`) **direto na VPS**. Esses valores não vão para o repositório nem para o chat:

```
PORTA=8790
ORIGENS=https://wagnerxm.github.io
SIGO_API_KEY=...
SIAC_CPF=...
SIAC_SENHA=...
```

```sh
systemctl daemon-reload && systemctl enable --now inventario-siac
curl -s localhost:8790/api/saude
```

Depois publique em HTTPS com o proxy que já existe na VPS (nginx), num endereço próprio, encaminhando para `127.0.0.1:8790`.
No app, em **Contrato no SIAC → Servidor do SIAC**, informe `https://<endereço>/api`.

## Teste sem SIGO

`MODO_TESTE=1 node servidor.mjs` devolve um contrato fictício.
