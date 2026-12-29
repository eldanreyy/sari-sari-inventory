"""Writes golden.json: what server.py answers, for logic.test.js to compare public/logic.js with.

Only needed again if the matching in server.py changes. Run with: python tests/golden.py
"""
import itertools
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True
import server

NAMES = """Coke 290ml|coke 290 ML|Coke 1.5L|Coca Cola 1L|Coca-Cola 1000 ml|Diet Coke|Coke Zero 290 ml|Koke|cocacola|Pepsi (1L)
Lucky Me Pancit Canton|Lucky Me! Pancit Canton 80g|CANTON   lucky|lucky me beef|Lucky Strike|Bear Brand 33g|bear brnad|Bear Brand 33 grams
Nescafe 3-in-1 20g|Nescafé 3 in 1|nescafe 3in1 20 g|Lay's Classic 50g|Lays|Mega Sardines 155g|sardine|Ligo Sardines in Tomato Sauce|Dried Sardines
Century Tuna 180g|century tuna 420g|Tuna|Royal 290ml|Salt and Pepper|Bread and Butter|Shampoo 12ml|Jalapeño Chips|jalapeno chips|Egg 1pc|Eggs 12 pcs
Hany|co|c|7-Up 8oz|7 up 8 oz|Rice 1kg|Rice 1000g|Milk 1.5 liters|Marlboro Red 20 pcs|!!!|220|Joy 40ml Lemon|joy lemon 40ml""".replace("\n", "|").split("|")
WORDS = "coke coca cola koke lucky luck brnad brand 290 291 sardine sardines jalapeno 3in1 can canton tuna tnua a ab abc abcd xabcdx".split()
CATEGORIES = ["Drinks", "Noodles", "Milk", "Canned", ""]
QUANTITIES = ["500mL", "1 Liter", "100g.", "4.6 oz (130 g)", "50 pcs", "12 x 15 ml", "1L x2", "22h", "1,5 L", "3", "", "175 g", "2 kg"]
PRODUCTS = [("Corned Beef", "Argentina, CDO"), ("Lucky Me! Pancit Canton 80g", "Lucky Me!"), ("Milk", ""), ("Milk " * 30, ""),
            ("Coke", "Coca-Cola"), ("X" * 100, "Y"), ("Tuna", "Century")]


def sizes(found):
    # logic.js writes the sizes as text: 290ml, 33g, 12p and 8o.
    return sorted(f"{amount:g}{unit}" for amount, unit in found)


items = [{"id": f"i{n}", "name": name, "category": CATEGORIES[n % 5]} for n, name in enumerate(NAMES)]
golden = {
    "wordsAndSizes": [[n, sorted(server.words_and_sizes(n)[0]), sizes(server.words_and_sizes(n)[1])] for n in NAMES],
    "likeness": [[a, b, server.likeness(a, b)] for a, b in itertools.product(NAMES, NAMES)],
    "wordMatch": [[a, b, server.word_match(a, b)] for a, b in itertools.product(WORDS, WORDS)],
    "fillName": [[p, b, q, server.fill_name(p, b, q)] for (p, b), q in itertools.product(PRODUCTS, QUANTITIES)],
    "isClear": [[n, p, b, q, server.is_clear(n, p, b, q)]
                for n, (p, b), q in itertools.product(NAMES[:20] + ["Century Tuna 175g", "Argentina Corned Beef 175g"], PRODUCTS, ("175 g", "", "80g"))],
    "items": items,
    "suggestItems": [[n, *server.suggest_items(n, items)] for n in NAMES],
}
(HERE / "golden.json").write_text(json.dumps(golden, ensure_ascii=False, separators=(",", ":")), "utf-8")
print({key: len(value) for key, value in golden.items()})
