// Testes do motor de cálculo do protótipo. Uso: node tests/test_motor.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\* ===== ENGINE:START =====[^\n]*\n([\s\S]*?)\/\* ===== ENGINE:END ===== \*\//);
assert(m, 'bloco ENGINE não encontrado em index.html');
const BM = new Function(m[1] + '; return BM;')();
const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dados_exemplo', 'dados_exemplo.json'), 'utf8'));

let ok = 0;
const t = (nome, fn) => { try { fn(); ok++; console.log('ok   ' + nome); } catch (e) { console.error('FALHA ' + nome + '\n     ' + e.message); process.exitCode = 1; } };
const P = { prazo: 7, seguranca: 7, semanas: 3, base: 'contado' };

t('parseCSV: aspas, ponto e vírgula e BOM', () => {
  const r = BM.parseCSV('\uFEFFsku;descricao;custo\r\nA1;"Cabeçote; 16V";"1.234,50"\r\nA2;Turbina;10\r\n');
  assert.strictEqual(r.length, 2); assert.strictEqual(r[0].descricao, 'Cabeçote; 16V'); assert.strictEqual(BM.num(r[0].custo), 1234.5);
});

t('curva ABC: A cobre até 80% da receita e as curvas são consistentes', () => {
  const abc = BM.classifyABC(demo.skus);
  const lista = abc.list;
  const ultimaA = lista.filter((x) => x.curva === 'A').pop();
  const primeiraB = lista.find((x) => x.curva === 'B');
  assert(ultimaA.acum >= 0.8 && ultimaA.acum < 0.8 + 0.2, 'último A deve cruzar o corte');
  assert(lista.filter((x) => x.curva === 'A').every((x) => x.acum - x.share < 0.8));
  assert(primeiraB.rank > ultimaA.rank);
  assert(Math.abs(lista[lista.length - 1].acum - 1) < 1e-9);
});

t('similaridade: só pares da mesma categoria com score ≥ mínimo, em ordem decrescente', () => {
  const pairs = BM.similarPairs(demo.skus, 0.45);
  const cat = new Map(demo.skus.map((s) => [s.sku, s.categoria]));
  assert(pairs.length > 0);
  pairs.forEach((p) => { assert(p.score >= 0.45); assert.strictEqual(cat.get(p.a), cat.get(p.b)); assert(p.oemComum.length > 0); });
  for (let i = 1; i < pairs.length; i++) assert(pairs[i - 1].score >= pairs[i].score);
});

t('plano: conta conhecida (demanda 2/dia, saldo 10, prazo 7, segurança 7)', () => {
  const s = { sku: 'X', descricao: '', categoria: 'CABEÇOTE', fornecedor: 'F', custo: 100, preco: 150, vendas_28d: 56 };
  const r = BM.planRow(s, { sku: 'X', sis: 10, cont: 10 }, 'A', P);
  // meta acumulada: 2*(7+14)=42, 2*(14+14)=56, 2*(21+14)=70; saldo 10 -> 32, 46, 60
  assert.deepStrictEqual(r.sem, [32, 14, 14]); assert.strictEqual(r.total, 60); assert.strictEqual(r.valor, 6000);
  assert.strictEqual(r.cobertura, 5); assert.strictEqual(r.urgente, true);
});

t('plano: usa contagem ou sistema conforme a base e sinaliza divergência', () => {
  const s = { sku: 'X', descricao: '', categoria: 'C', fornecedor: 'F', custo: 1, preco: 2, vendas_28d: 28 };
  const a = BM.planRow(s, { sis: 20, cont: 5 }, 'A', P), b = BM.planRow(s, { sis: 20, cont: 5 }, 'A', { ...P, base: 'sistema' });
  assert.strictEqual(a.S, 5); assert.strictEqual(b.S, 20); assert.strictEqual(a.divergente, true);
  assert(a.total > b.total);
});


t('bloco A/B: divergente ou saldo negativo vai para o Bloco B; saldo confiável fica no Bloco A', () => {
  const s = { sku: 'X', descricao: '', categoria: 'C', fornecedor: 'F', custo: 1, preco: 2, vendas_28d: 28 };
  assert.strictEqual(BM.planRow(s, { sis: 10, cont: 10 }, 'A', P).bloco, 'A');
  assert.strictEqual(BM.planRow(s, { sis: 10, cont: 11 }, 'A', P).bloco, 'A');   // dentro da tolerância de 1 un
  assert.strictEqual(BM.planRow(s, { sis: 10, cont: 4 }, 'A', P).bloco, 'B');
  assert.strictEqual(BM.planRow(s, { sis: -2, cont: 0 }, 'A', P).bloco, 'B');
  assert.strictEqual(BM.planRow(s, { sis: -2, cont: 0 }, 'A', P).negativo, true);
});

function montar(p) {
  const skus = demo.skus, abc = BM.classifyABC(skus);
  const ult = demo.contagens.map((r) => r.data).sort().pop();
  const snap = new Map(demo.contagens.filter((r) => r.data === ult).map((r) => [r.sku, { sku: r.sku, sis: r.estoque_sistema, cont: r.estoque_contado }]));
  const rows = skus.map((s) => BM.planRow(s, snap.get(s.sku), abc.map[s.sku].curva, p));
  return { skus, abc, rows, rowMap: new Map(rows.map((r) => [r.sku, r])), plano: rows.filter((r) => r.total > 0) };
}
const valid = demo.validacoes.filter((v) => v.status === 'VALIDADO').map((v) => ({ a: v.sku_a, b: v.sku_b, score: 1 }));

t('otimização: economia = custo base − custo do pedido otimizado', () => {
  const M = montar(P), adj = BM.adjacency(valid);
  const rowsA = M.plano.filter((r) => r.curva === 'A');
  const acoes = BM.optimize(rowsA, M.rowMap, adj, P);
  const otim = BM.pedidoOtimizado(M.plano, M.rowMap, acoes);
  const base = M.plano.reduce((s, r) => s + r.valor, 0), eco = acoes.reduce((s, a) => s + a.economia, 0), ot = otim.reduce((s, l) => s + l.valor, 0);
  assert(acoes.length > 0, 'esperava ao menos uma ação com os dados de exemplo');
  assert(eco > 0); assert(Math.abs(base - eco - ot) < 0.01, `base ${base} − eco ${eco} ≠ otim ${ot}`);
  otim.forEach((l) => assert(l.qtd > 0));
});

t('otimização: só ações com par validado quando adjacência é só de validados', () => {
  const M = montar(P), adj = BM.adjacency(valid);
  const set = new Set(valid.map((v) => BM.pairKey(v.a, v.b)));
  BM.optimize(M.plano.filter((r) => r.curva === 'A'), M.rowMap, adj, P).forEach((a) => assert(set.has(BM.pairKey(a.origem.sku, a.destino.sku))));
});

t('otimização: substituir sempre troca por custo menor; excedente nunca passa do disponível', () => {
  const M = montar(P), adj = BM.adjacency(valid);
  const acoes = BM.optimize(M.plano, M.rowMap, adj, P);
  acoes.filter((a) => a.tipo === 'SUBSTITUIR').forEach((a) => assert(a.destino.custo < a.origem.custo));
  const usado = {};
  acoes.filter((a) => a.tipo === 'USAR EXCEDENTE').forEach((a) => { usado[a.destino.sku] = (usado[a.destino.sku] || 0) + a.qtd; });
  Object.entries(usado).forEach(([sku, q]) => { const d = M.rowMap.get(sku); assert(q <= Math.floor(d.S - d.dDia * (21 + 14)) + 1e-9); });
  acoes.forEach((a) => assert(a.qtd > 0 && a.qtd <= a.origem.total));
});

t('otimização: incluir pares pendentes nunca reduz a economia', () => {
  const M = montar(P), pend = BM.similarPairs(demo.skus, 0.45);
  const eco = (adj) => BM.optimize(M.plano.filter((r) => r.curva === 'A'), M.rowMap, adj, P).reduce((s, a) => s + a.economia, 0);
  assert(eco(BM.adjacency([...valid, ...pend])) >= eco(BM.adjacency(valid)) - 1e-6);
});

t('acuracidade: exata ≤ tolerância 1 un, e total = soma das curvas', () => {
  const abc = BM.classifyABC(demo.skus), ult = demo.contagens.map((r) => r.data).sort().pop();
  const snap = demo.contagens.filter((r) => r.data === ult).map((r) => ({ sku: r.sku, sis: r.estoque_sistema, cont: r.estoque_contado }));
  const acc = BM.acuracidade(snap, (s) => abc.map[s].curva, () => 0);
  ['A', 'B', 'C', 'TOTAL'].forEach((c) => assert(acc[c].pExata <= acc[c].pTol1 + 1e-12));
  assert.strictEqual(acc.TOTAL.n, acc.A.n + acc.B.n + acc.C.n); assert.strictEqual(acc.TOTAL.exata, acc.A.exata + acc.B.exata + acc.C.exata);
  const h = BM.historicoAcuracidade(demo.contagens.map((r) => ({ data: r.data, sku: r.sku, sis: r.estoque_sistema, cont: r.estoque_contado })), (s) => abc.map[s].curva);
  assert.strictEqual(h.length, 5); assert(h[0].data < h[4].data);
});

t('monitor de pedidos: status, atraso e regra de ruptura evitada', () => {
  const curva = () => 'A', ref = '2026-11-09';
  const base = { sku: 'X', qtd_planejada: '10', qtd_comprada: '10', data_prevista: '2026-11-05', ruptura_prevista: '2026-11-08', ruptura_registrada: 'N' };
  const { rows, by } = BM.monitorPedidos([
    { ...base, pedido_id: '1', qtd_recebida: '10', data_recebimento: '2026-11-05' },  // no prazo + evita ruptura
    { ...base, pedido_id: '2', qtd_recebida: '10', data_recebimento: '2026-11-07' },  // com atraso, ainda antes da ruptura
    { ...base, pedido_id: '3', qtd_recebida: '10', data_recebimento: '2026-11-05', ruptura_registrada: 'S' }, // ruptura registrada: não conta
    { ...base, pedido_id: '4', qtd_recebida: '', data_recebimento: '' },              // atrasado (hoje > prevista)
    { ...base, pedido_id: '5', qtd_recebida: '5', data_recebimento: '2026-11-05' },   // parcial
    { ...base, pedido_id: '6', data_prevista: '2026-11-20', qtd_recebida: '', data_recebimento: '' }, // em aberto
  ], curva, ref);
  const st = Object.fromEntries(rows.map((r) => [r.pedido_id, r.status]));
  assert.deepStrictEqual(st, { 1: 'NO PRAZO', 2: 'COM ATRASO', 3: 'NO PRAZO', 4: 'ATRASADO', 5: 'PARCIAL', 6: 'EM ABERTO' });
  assert.strictEqual(rows[1].atraso, 2); assert.strictEqual(rows[3].atraso, 4);
  assert.deepStrictEqual(rows.map((r) => r.evitada), [true, true, false, false, true, false]);
  assert.strictEqual(by.A.recebidos, 4); assert.strictEqual(by.A.noPrazo, 2); assert.strictEqual(by.A.pontualidade, 0.5);
});

console.log(`\n${ok} testes passaram`);
