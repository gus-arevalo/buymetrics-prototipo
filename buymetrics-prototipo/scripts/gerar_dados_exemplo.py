#!/usr/bin/env python3
"""Gera dados FICTÍCIOS para o protótipo BuyMetrics (sem custos, margens ou SKUs reais da Yen).

Uso:  python scripts/gerar_dados_exemplo.py
Saída: dados_exemplo/skus.csv, contagens.csv, validacoes.csv, pedidos.csv e dados_exemplo.json
"""
import csv, json, math, random
from datetime import date, timedelta
from pathlib import Path

random.seed(2026)
OUT = Path(__file__).resolve().parent.parent / "dados_exemplo"
OUT.mkdir(exist_ok=True)

FORNEC = ["Fornecedor Alfa", "Fornecedor Beta", "Fornecedor Gama", "Fornecedor Delta", "Fornecedor Épsilon"]
MOTORES = ["1.0 8V", "1.4 8V", "1.6 16V", "1.8 16V", "2.0 16V", "2.5 TDI", "1.9 TD"]
CATS = {"CABEÇOTE": (900, 2200), "TURBINA": (700, 1800), "VIRABREQUIM": (1100, 2600)}
N_SKUS = 120
sku_n = [9000]
oem_n = [1100200]
skus, fam_pairs = [], []

def novo_sku():
    sku_n[0] += 1
    return f"YEN{sku_n[0]}"

def novo_oem():
    oem_n[0] += random.randint(3, 40)
    return f"OEM{oem_n[0]}"

def cria(cat, forn, custo, oems, motor, escala):
    sku = novo_sku()
    custo = round(custo, 2)
    preco = round(custo * random.uniform(1.35, 1.75), 2)
    vendas = max(0, int(random.lognormvariate(math.log(max(escala, 1)), 0.7)))
    skus.append(dict(sku=sku, descricao=f"{cat} - {forn} - cód. {sku[-4:]}{forn[-2:].upper()}", categoria=cat,
                     fornecedor=forn, custo=custo, preco=preco, vendas_28d=vendas, oem="|".join(oems), motor=motor))
    return sku

# famílias de equivalentes (mesma peça, fornecedores diferentes)
while len(skus) < 80:
    cat = random.choices(list(CATS), weights=[0.7, 0.15, 0.15])[0]
    lo, hi = CATS[cat]
    base = random.uniform(lo, hi)
    motor = random.choice(MOTORES)
    shared = [novo_oem() for _ in range(random.randint(1, 3))]
    escala = random.choice([3, 6, 12, 24, 40])
    forn = random.sample(FORNEC, random.randint(2, 4))
    ids = []
    for f in forn:
        extra = [novo_oem()] if random.random() < 0.4 else []
        ids.append(cria(cat, f, base * random.uniform(0.82, 1.28), shared + extra, motor, escala * random.uniform(0.5, 1.5)))
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            fam_pairs.append((ids[i], ids[j]))
# itens sem equivalente
while len(skus) < N_SKUS:
    cat = random.choices(list(CATS), weights=[0.7, 0.15, 0.15])[0]
    lo, hi = CATS[cat]
    cria(cat, random.choice(FORNEC), random.uniform(lo, hi), [novo_oem()], random.choice(MOTORES), random.choice([1, 2, 4, 8, 16]))

# curva ABC (receita 28d: 80% A, 95% B)
rec = sorted(skus, key=lambda s: -s["vendas_28d"] * s["preco"])
total = sum(s["vendas_28d"] * s["preco"] for s in rec) or 1
acum = 0
curva = {}
for s in rec:
    curva[s["sku"]] = "A" if acum < 0.80 * total else ("B" if acum < 0.95 * total else "C")
    acum += s["vendas_28d"] * s["preco"]

# contagens históricas (acuracidade melhora mais na curva A)
datas = [date(2026, 10, 5) + timedelta(days=7 * i) for i in range(5)]
p_exata = {"A": [0.52, 0.58, 0.64, 0.69, 0.74], "B": [0.50, 0.53, 0.56, 0.58, 0.61], "C": [0.40, 0.42, 0.43, 0.45, 0.46]}
base_sis = {s["sku"]: random.randint(0, max(3, int(s["vendas_28d"] * 1.6))) for s in skus}
contagens = []
for k, d in enumerate(datas):
    for s in skus:
        sis = base_sis[s["sku"]] + random.randint(-1, 2) * (k > 0)
        if random.random() < 0.025:
            sis = -random.randint(1, 4)  # saldo negativo no sistema
        cont = max(0, sis) if random.random() < p_exata[curva[s["sku"]]][k] else max(0, sis + random.choice([-4, -3, -2, -1, 1, 1, 2, 3, 5]))
        contagens.append(dict(data=d.isoformat(), sku=s["sku"], estoque_sistema=sis, estoque_contado=cont))

# validações técnicas: só parte dos pares sugeridos está validada
validacoes = [dict(sku_a=a, sku_b=b, status="VALIDADO") for a, b in fam_pairs if random.random() < 0.55]

# pedidos registrados (monitor)
hoje = date(2026, 11, 9)
cands = [s for s in skus if curva[s["sku"]] in ("A", "B")]
pedidos = []
for i, s in enumerate(random.sample(cands, 30), 1):
    dp = hoje - timedelta(days=random.randint(10, 34))
    plan = max(2, int(s["vendas_28d"] * random.uniform(0.6, 1.2)))
    comprada = plan if random.random() < 0.85 else int(plan * 0.7)
    prev = dp + timedelta(days=7)
    rec_q, rec_d = "", ""
    if random.random() < 0.8:
        atraso = random.choice([0, 0, 0, 0, 0, 0, 1, 2, 4])
        rec_d = (prev + timedelta(days=atraso)).isoformat()
        rec_q = comprada if random.random() < 0.8 else max(1, comprada - random.randint(1, 3))
    pedidos.append(dict(pedido_id=f"P{i:03d}", data_pedido=dp.isoformat(), sku=s["sku"], qtd_planejada=plan, qtd_comprada=comprada,
                        qtd_recebida=rec_q, data_prevista=prev.isoformat(), data_recebimento=rec_d,
                        ruptura_prevista=(dp + timedelta(days=random.randint(6, 12))).isoformat(),
                        ruptura_registrada="S" if random.random() < 0.12 else "N"))

def grava(nome, linhas):
    with open(OUT / nome, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(linhas[0].keys()), delimiter=";")
        w.writeheader(); w.writerows(linhas)

grava("skus.csv", skus); grava("contagens.csv", contagens); grava("validacoes.csv", validacoes); grava("pedidos.csv", pedidos)
(OUT / "dados_exemplo.json").write_text(json.dumps(dict(referencia=hoje.isoformat(), skus=skus, contagens=contagens, validacoes=validacoes, pedidos=pedidos), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(skus), "SKUs;", len(fam_pairs), "pares de família;", len(validacoes), "validados;", len(pedidos), "pedidos;", {c: sum(1 for v in curva.values() if v == c) for c in "ABC"})
