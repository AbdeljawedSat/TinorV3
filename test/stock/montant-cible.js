// « Même montant que le BC » : calcul pur (sans API) des prix après remise.
const { prixAuMontantCible, computeFactureTotalsDepuisLignes } = require('../../src/services/pricing');
const { check } = require('./api');
const ar = (x) => Math.round(x * 1000) / 1000;
const net = (prix, qty) => ar(computeFactureTotalsDepuisLignes(prix.map((p, i) => ({ unitPrice: p, qty: qty[i] })), 19, 1, 1, 1000).totalTTC);

// Cas 1 : BC-0024 (28 × 10 ml, 27 × 30 ml, remise 38 %) = 1 791,800 → montant exact atteignable.
let r = prixAuMontantCible([{ prix_detail: 28, qty: 28 }, { prix_detail: 78, qty: 27 }], 1791.8, 19, 1, 1, 1000);
check(r && r.net === 1791.8 && r.ecart === 0, `BC 1 791,800 : facture au millime près (net ${r && r.net})`);
check(r && net(r.lignes.map(l => l.unit_price), [28, 27]) === 1791.8, 'le net recalculé avec les prix proposés vaut bien 1 791,800');
check(r && r.lignes.every(l => l.remise_pct > 38 && l.remise_pct < 39), 'remise proche de 38,65 % sur chaque ligne');

// Cas 2 : 36 × 10 ml, 18 × 30 ml = 1 495,440 → écart sous 1 dinar (ici quelques millimes), composants cohérents.
r = prixAuMontantCible([{ prix_detail: 28, qty: 36 }, { prix_detail: 78, qty: 18 }], 1495.44, 19, 1, 1, 1000);
check(r && Math.abs(r.ecart) < 0.02, `BC 1 495,440 : écart ${r && r.ecart} (< 0,02 DT)`);
check(r && r.totaux.droitTimbre === 1, 'timbre appliqué au-dessus du seuil de 1 000 DT');

// Cas 3 : petit montant (sous le seuil) → pas de timbre.
r = prixAuMontantCible([{ prix_detail: 20, qty: 10 }], 124.0, 19, 1, 1, 1000);
check(r && r.totaux.droitTimbre === 0 && Math.abs(r.ecart) < 0.02, `sous le seuil : pas de timbre, écart ${r && r.ecart}`);

// Cas 4 : impossible si unités offertes ou prix catalogue absent.
check(prixAuMontantCible([{ prix_detail: 28, qty: 10, free_units: 2 }], 200, 19, 1, 1, 1000) === null, 'unités offertes → calcul refusé');
check(prixAuMontantCible([{ prix_detail: 0, qty: 10 }], 200, 19, 1, 1, 1000) === null, 'prix catalogue absent → calcul refusé');
