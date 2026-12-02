// Consulta ao SIAC pela API do SIGO (sigo.eng.br), igual ao que o ControlCheck fazia.
// Recebe "14 00123/2024" e a UF da SRE e devolve:
//   { contrato, empresa, rodovia, extensao, valor_total,
//     itens: [{ grupo, grupo_nome, codigo, descricao, unidade, quantidade, preco, valor }] }
//
// Variáveis (só na VPS, em /etc/inventario-siac.env):
//   SIGO_API_KEY   chave da API do SIGO
//   SIAC_CPF       CPF do SIAC usado nas consultas
//   SIAC_SENHA     senha do SIAC
//   SIGO_BASE      opcional; padrão https://sigo.eng.br/api/siac/v1
// MODO_TESTE=1 devolve um contrato fictício, sem chamar o SIGO.

const SIGO_BASE = (process.env.SIGO_BASE || 'https://sigo.eng.br/api/siac/v1').replace(/\/+$/, '');
const ESPERA = 3000, MAX_ESPERAS = 40; // ~2 min

const erro = (msg, status = 502, publico = msg) => Object.assign(new Error(msg), { status, publico });
const pausa = ms => new Promise(r => setTimeout(r, ms));

/* O SIGO é assíncrono: cria a consulta e depois pergunta até ela ficar pronta. */
async function consultarSigo(tipo, numero, uf) {
  const chave = process.env.SIGO_API_KEY;
  const auth = { Authorization: `Bearer ${chave}` };
  let r;
  try {
    r = await fetch(`${SIGO_BASE}/consultas`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo, numero_contrato: numero, fiscalizadora: uf, cpf: process.env.SIAC_CPF, senha: process.env.SIAC_SENHA, formato: 'json' }),
      signal: AbortSignal.timeout(30000)
    });
  } catch (e) { throw erro(`SIGO inacessível: ${e.message}`, 502, 'O SIGO não respondeu.'); }
  const cria = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw erro(`SIGO recusou a chave (HTTP ${r.status})`, 502, 'O SIGO recusou a chave de API do servidor.');
  if (!r.ok || !cria.id) throw erro(`SIGO HTTP ${r.status}: ${cria.erro || cria.error || ''}`, 502, cria.erro || cria.error || 'O SIGO não aceitou a consulta.');

  for (let i = 0; i < MAX_ESPERAS; i++) {
    await pausa(ESPERA);
    let p;
    try {
      const pr = await fetch(`${SIGO_BASE}/consultas/${encodeURIComponent(cria.id)}`, { headers: auth, signal: AbortSignal.timeout(15000) });
      if (!pr.ok) continue;
      p = await pr.json();
    } catch { continue; }
    if (p.status === 'concluida') return p.resultado || {};
    if (p.status === 'erro') throw erro(`SIGO: ${p.erro}`, 502, p.erro || 'O SIAC devolveu erro.');
  }
  throw erro('SIGO: consulta não concluiu em 2 minutos', 504, 'O SIAC demorou mais de 2 minutos. Tente de novo.');
}

export async function consultarContrato(numero, uf) {
  if (process.env.MODO_TESTE === '1') return {
    contrato: numero, empresa: 'EMPRESA DE TESTE LTDA', rodovia: `BR-101/${uf}`, extensao: '85,3 km', valor_total: 1234567.89,
    itens: [{ grupo: 1, grupo_nome: 'Conservação', codigo: '1', descricao: 'Item de teste', unidade: 'km', quantidade: 1, preco: 1, valor: 1 }]
  };
  if (!process.env.SIGO_API_KEY || !process.env.SIAC_CPF || !process.env.SIAC_SENHA)
    throw erro('SIGO_API_KEY, SIAC_CPF ou SIAC_SENHA ausentes', 503, 'O servidor ainda não tem o acesso ao SIGO/SIAC configurado.');

  // Resumo traz a planilha; o histórico traz a empresa. O histórico é opcional.
  const [resumo, historico] = await Promise.all([
    consultarSigo('resumo-contrato', numero, uf),
    consultarSigo('historico', numero, uf).catch(e => { console.warn('histórico:', e.message); return {}; })
  ]);
  return {
    contrato: resumo.contrato || numero,
    empresa: historico.empresa || resumo.empresa || '',
    rodovia: resumo.rodovia || historico.rodovia || '',
    extensao: resumo.extensao || historico.extensao || '',
    valor_total: resumo.valor_total || 0,
    itens: resumo.itens || []
  };
}
