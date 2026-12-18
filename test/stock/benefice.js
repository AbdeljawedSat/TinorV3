// Bénéfice net : calcul pur d'une ligne (prix TTC → HT − coût − charges − transport).
const { beneficeLigne } = require('../../src/services/couts');
const { check } = require('./api');
const P = { charges_pct: 5, transport_unite: 0.5, tva: 19 };
// 10 ml à 28 TTC, coût 8 : HT 23,529 ; charges 1,176 ; transport 0,5 → bénéfice 13,853 par flacon
let r = beneficeLigne({ qty: 10, free_units: 0, unit_price: 28 }, 8, 19, P);
check(Math.abs(r.prix_ht - 23.529) < 0.001, `prix HT ${r.prix_ht}`);
check(Math.abs(r.benefice - 138.529) < 0.002, `bénéfice de la ligne ${r.benefice} (attendu 138,529)`);
check(Math.abs(r.benefice_unitaire - 13.853) < 0.002, `bénéfice unitaire ${r.benefice_unitaire}`);
// Unités offertes : elles coûtent et se transportent mais ne rapportent rien.
r = beneficeLigne({ qty: 9, free_units: 1, unit_price: 28 }, 8, 19, P);
check(Math.abs(r.cout - 80) < 0.001 && Math.abs(r.transport - 5) < 0.001, 'offertes : coût et transport sur 10 unités');
// Coût inconnu : pas de bénéfice inventé.
r = beneficeLigne({ qty: 3, free_units: 0, unit_price: 28 }, null, 19, P);
check(r.benefice === null && r.cout === null, 'coût inconnu → bénéfice nul (non calculé)');
// Sans charges ni transport : bénéfice = HT − coût.
r = beneficeLigne({ qty: 1, free_units: 0, unit_price: 119 }, 50, 19, { charges_pct: 0, transport_unite: 0, tva: 19 });
check(r.benefice === 50, `119 TTC − coût 50 = ${r.benefice}`);
