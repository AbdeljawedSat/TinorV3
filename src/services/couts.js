// Coût réel d'un lot, calculé à la lecture (jamais figé : une correction de prix d'achat se répercute sur toute la chaîne).
//  - lot reçu       : coût saisi à la main (lots.cout_unitaire), sinon prix unitaire HT de la ligne d'achat rattachée, sinon coût standard de la fiche produit ;
//  - lot fabriqué   : (Σ quantité utilisée × coût unitaire de chaque lot source + frais d'étape × quantité produite) / quantité produite ;
//    les frais d'étape (main-d'œuvre, énergie…) se règlent dans « Marges & coûts ». Pertes comprises : la quantité utilisée
//    est celle réellement consommée. Le tourteau n'est pas valorisé : tout le coût est porté par l'huile.
//  - un coût est « incomplet » (null) dès qu'un lot source n'a pas de coût connu.
const ETAPE_FRAIS = { PRESSE: 'frais_presse', FILTRATION: 'frais_filtration', MELANGE: 'frais_melange', CONDITIONNEMENT: 'frais_conditionnement' };

async function lireFrais(pool) {
  const s = (await pool.query('SELECT frais_presse, frais_filtration, frais_melange, frais_conditionnement FROM settings WHERE id = 1')).rows[0] || {};
  return Object.fromEntries(Object.values(ETAPE_FRAIS).map(k => [k, Number(s[k] || 0)]));
}

async function coutDuLot(pool, lotId, ctx, profondeur = 0) {
  const { memo, frais } = ctx;
  if (memo.has(lotId)) return memo.get(lotId);
  const inconnu = { cout: null, complet: false, source: 'inconnu', detail: [] };
  if (profondeur > 12) return inconnu;
  const lot = (await pool.query('SELECT id, numero_lot, produit_id, origine, cout_unitaire, quantite_initiale FROM lots WHERE id = $1', [lotId])).rows[0];
  if (!lot) return inconnu;
  let r;
  if (lot.cout_unitaire !== null && lot.cout_unitaire !== undefined) {
    r = { cout: Number(lot.cout_unitaire), complet: true, source: 'manuel', detail: [] };
  } else {
    const origines = (await pool.query('SELECT lot_source_id, quantite_utilisee FROM lot_origines WHERE lot_fils_id = $1', [lot.id])).rows;
    if (origines.length) {
      let total = 0, complet = true;
      const detail = [];
      for (const o of origines) {
        const c = await coutDuLot(pool, o.lot_source_id, ctx, profondeur + 1);
        const src = (await pool.query('SELECT numero_lot FROM lots WHERE id = $1', [o.lot_source_id])).rows[0];
        const q = Number(o.quantite_utilisee || 0);
        detail.push({ numero_lot: src && src.numero_lot, quantite: q, cout_unitaire: c.cout, montant: c.cout === null ? null : q * c.cout });
        if (c.cout === null) complet = false; else total += q * c.cout;
      }
      const qte = Number(lot.quantite_initiale);
      const fraisUnitaire = frais[ETAPE_FRAIS[lot.origine]] || 0;
      r = complet && qte > 0
        ? { cout: (total + fraisUnitaire * qte) / qte, complet: true, source: 'compose', detail, frais_unitaire: fraisUnitaire }
        : { cout: null, complet: false, source: 'compose', detail, frais_unitaire: fraisUnitaire };
    } else {
      const achat = (await pool.query(
        `SELECT al.prix_unitaire FROM reception_lignes rl JOIN receptions re ON re.id = rl.reception_id
         JOIN achat_lignes al ON al.achat_id = re.achat_id AND al.produit_id = rl.produit_id
         WHERE rl.lot_id = $1 ORDER BY al.id LIMIT 1`, [lot.id])).rows[0];
      if (achat && Number(achat.prix_unitaire) > 0) r = { cout: Number(achat.prix_unitaire), complet: true, source: 'achat', detail: [] };
      else {
        // Pas d'achat enregistré : coût standard de la fiche produit (DT par unité, HT).
        const std = (await pool.query('SELECT cout_standard FROM produits WHERE id = $1', [lot.produit_id])).rows[0];
        r = std && Number(std.cout_standard) > 0 ? { cout: Number(std.cout_standard), complet: true, source: 'standard', detail: [] } : inconnu;
      }
    }
  }
  memo.set(lotId, r);
  return r;
}

// Fiche de coût d'un produit (DT par unité vendue, HT) : tout est éditable produit par produit.
const FICHE_CHAMPS = ['matiere', 'transport_achat', 'ouvrier', 'electricite', 'amortissement', 'emballage', 'conditionnement'];
function lireFiche(brut) {
  if (!brut) return null;
  let f; try { f = typeof brut === 'string' ? JSON.parse(brut) : brut; } catch (e) { return null; }
  const n = (k) => { const v = Number(f && f[k]); return Number.isFinite(v) && v > 0 ? v : 0; };
  const cout = FICHE_CHAMPS.reduce((t, k) => t + n(k), 0), vente = n('vente');
  return cout > 0 || vente > 0 ? { cout, vente } : null;
}
// Valide et normalise la fiche reçue du client ; renvoie { json, cout } (cout = coût de revient, hors frais de vente).
function normaliserFiche(entree) {
  if (entree === null || entree === undefined) return { json: null, cout: null };
  const sortie = {};
  for (const k of [...FICHE_CHAMPS, 'vente']) {
    const v = entree[k] === '' || entree[k] === null || entree[k] === undefined ? 0 : Number(entree[k]);
    if (!Number.isFinite(v) || v < 0 || v > 1e6) { const { Invalide } = require('./regles'); throw new Invalide(`Fiche de coût invalide (${k}).`); }
    sortie[k] = Math.round(v * 10000) / 10000;
  }
  const cout = FICHE_CHAMPS.reduce((t, k) => t + sortie[k], 0);
  return Object.values(sortie).some(v => v > 0) ? { json: JSON.stringify(sortie), cout: Math.round(cout * 1000) / 1000 } : { json: null, cout: null };
}

// Charges (% du CA HT) et transport (DT par unité vendue) à déduire de la marge — réservé à l'administrateur côté API.
async function lireChargesTransport(pool) {
  const s = (await pool.query('SELECT charges_pct, transport_unite, tva FROM settings WHERE id = 1')).rows[0] || {};
  return { charges_pct: Number(s.charges_pct || 0), transport_unite: Number(s.transport_unite || 0), tva: Number(s.tva ?? 19) };
}

// Coût unitaire (HT) de la marchandise d'une ligne de commande : lot de la ligne, sinon lots des bons de livraison émis, sinon coût standard du produit, sinon inconnu. La fiche de coût du produit, si elle est remplie, passe avant le coût du lot.
async function coutUnitaireLigne(pool, ligne, ctx) {
  if (ligne.produit_id) {
    const f = lireFiche((await pool.query('SELECT cout_fiche FROM produits WHERE id = $1', [ligne.produit_id])).rows[0]?.cout_fiche);
    if (f && f.cout > 0) { ligne.vente_unite = f.vente; return f.cout; }
    if (f) ligne.vente_unite = f.vente;
  }
  if (ligne.lot_id) { const c = await coutDuLot(pool, ligne.lot_id, ctx); if (c.cout !== null) return c.cout; }
  const bl = (await pool.query(`SELECT bll.lot_id, bll.qty FROM bl_lignes bll JOIN bons_livraison b ON b.id = bll.bl_id AND b.statut = 'emis' WHERE bll.commande_ligne_id = $1`, [ligne.id])).rows;
  let q = 0, tot = 0;
  for (const b of bl) { if (!b.lot_id) return null; const c = await coutDuLot(pool, b.lot_id, ctx); if (c.cout === null) return null; q += Number(b.qty); tot += Number(b.qty) * c.cout; }
  if (q > 0) return tot / q;
  // Pas encore de lot (BC non livré) : coût standard de la fiche produit, à défaut inconnu.
  if (ligne.produit_id) {
    const std = (await pool.query('SELECT cout_standard FROM produits WHERE id = $1', [ligne.produit_id])).rows[0];
    if (std && Number(std.cout_standard) > 0) return Number(std.cout_standard);
  }
  return null;
}

// Bénéfice net d'une ligne : prix TTC → HT, moins coût, charges et transport. Les unités offertes coûtent mais ne rapportent rien.
function beneficeLigne(ligne, coutUnitaire, tva, params) {
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const qty = Number(ligne.qty), offertes = Number(ligne.free_units || 0), unites = qty + offertes;
  const prixTtc = Number(ligne.unit_price), prixHt = prixTtc / (1 + tva / 100);
  const ca = qty * prixHt, charges = ca * params.charges_pct / 100, transport = unites * (params.transport_unite + Number(ligne.vente_unite || 0));
  if (coutUnitaire === null) return { qty, free_units: offertes, prix_ttc: r3(prixTtc), prix_ht: r3(prixHt), ca_ht: r3(ca), cout_unitaire: null, cout: null, charges: r3(charges), transport: r3(transport), benefice: null, benefice_unitaire: null };
  const cout = unites * coutUnitaire, benefice = ca - cout - charges - transport;
  return { qty, free_units: offertes, prix_ttc: r3(prixTtc), prix_ht: r3(prixHt), ca_ht: r3(ca), cout_unitaire: Math.round(coutUnitaire * 10000) / 10000, cout: r3(cout), charges: r3(charges), transport: r3(transport), benefice: r3(benefice), benefice_unitaire: qty > 0 ? r3(benefice / qty) : null };
}

const nouveauContexte = async (pool) => ({ memo: new Map(), frais: await lireFrais(pool) });

module.exports = { coutDuLot, nouveauContexte, lireFrais, ETAPE_FRAIS, lireChargesTransport, coutUnitaireLigne, beneficeLigne, lireFiche, normaliserFiche, FICHE_CHAMPS };
