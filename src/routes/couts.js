// Coût réel par lot et marges par produit / client / mois.
const express = require('express');
const { coutDuLot, nouveauContexte, lireFrais, ETAPE_FRAIS, lireChargesTransport, coutUnitaireLigne, beneficeLigne, lireFiche } = require('../services/couts');
const { requireRole } = require('../middleware/auth');

const arrondi = (x, n = 3) => (x === null || x === undefined ? null : Math.round(Number(x) * 10 ** n) / 10 ** n);

module.exports = function (pool) {
  const router = express.Router();

  router.get('/frais', async (req, res) => {
    const f = await lireFrais(pool);
    if (req.user && req.user.role === 'gerant') { const c = await lireChargesTransport(pool); Object.assign(f, { charges_pct: c.charges_pct, transport_unite: c.transport_unite, tva: c.tva }); }
    res.json(f);
  });
  router.put('/frais', requireRole('gerant'), async (req, res) => {
    const valeurs = {};
    for (const k of Object.values(ETAPE_FRAIS)) {
      const v = Number(req.body[k] ?? 0);
      if (Number.isNaN(v) || v < 0 || v > 100000) return res.status(400).json({ error: `Frais invalides (${k}).` });
      valeurs[k] = v;
    }
    for (const [k, max] of [['charges_pct', 100], ['transport_unite', 100000]]) {
      if (req.body[k] === undefined) continue;
      const v = Number(req.body[k] || 0);
      if (Number.isNaN(v) || v < 0 || v > max) return res.status(400).json({ error: `Valeur invalide (${k}).` });
      valeurs[k] = v;
    }
    await pool.query(`UPDATE settings SET ${Object.keys(valeurs).map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = 1`, Object.values(valeurs));
    res.json({ ...(await lireFrais(pool)), ...(await lireChargesTransport(pool)) });
  });

  // Coût détaillé d'un lot.
  router.get('/lot/:numero', async (req, res) => {
    const lot = (await pool.query('SELECT l.id, l.numero_lot, l.cout_unitaire, p.nom AS produit_nom FROM lots l LEFT JOIN produits p ON p.id = l.produit_id WHERE l.numero_lot = $1', [req.params.numero])).rows[0];
    if (!lot) return res.status(404).json({ error: 'Lot introuvable.' });
    const c = await coutDuLot(pool, lot.id, await nouveauContexte(pool));
    res.json({ numero_lot: lot.numero_lot, produit_nom: lot.produit_nom, cout_saisi: lot.cout_unitaire === null ? null : Number(lot.cout_unitaire), ...c, cout: arrondi(c.cout, 4) });
  });
  // Coût saisi à la main (matière première sans achat, correction). null/vide : retour au calcul automatique.
  router.put('/lot/:id', async (req, res) => {
    const brut = req.body.cout_unitaire;
    const v = brut === null || brut === '' || brut === undefined ? null : Number(brut);
    if (v !== null && (Number.isNaN(v) || v < 0 || v > 1e6)) return res.status(400).json({ error: 'Coût unitaire invalide.' });
    const r = await pool.query('UPDATE lots SET cout_unitaire = $1 WHERE id = $2', [v, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Lot introuvable.' });
    res.json({ ok: true, cout_unitaire: v });
  });

  // Bénéfice net d'un BC, ligne par ligne (prix TTC → HT, coût du lot, charges, transport). Administrateur seulement.
  const lignesCommande = (id) => pool.query(`SELECT cl.id, cl.commande_id, cl.produit_id, cl.lot_id, cl.qty, cl.free_units, cl.unit_price, p.nom AS produit_nom, COALESCE(p.tva, $2) AS tva
       FROM commande_lignes cl LEFT JOIN produits p ON p.id = cl.produit_id WHERE cl.commande_id = $1 ORDER BY cl.id`, [id, 19]);
  async function beneficeCommande(id, params, ctx) {
    const lignes = [];
    for (const l of (await lignesCommande(id)).rows) {
      const c = await coutUnitaireLigne(pool, l, ctx);
      lignes.push({ produit_nom: l.produit_nom, ...beneficeLigne(l, c, Number(l.tva ?? params.tva), params) });
    }
    const connues = lignes.filter(l => l.benefice !== null);
    const somme = (k) => arrondi(lignes.reduce((t, l) => t + (l[k] || 0), 0));
    const ca = connues.reduce((t, l) => t + l.ca_ht, 0), benefice = connues.reduce((t, l) => t + l.benefice, 0);
    return { lignes, total: { ca_ht: somme('ca_ht'), cout: somme('cout'), charges: somme('charges'), transport: somme('transport'), benefice: arrondi(benefice),
      benefice_pct: ca > 0 ? arrondi(benefice / ca * 100, 1) : null, lignes_sans_cout: lignes.length - connues.length } };
  }
  router.get('/benefice-commande/:id', requireRole('gerant'), async (req, res) => {
    const c = (await pool.query('SELECT id, numero FROM commandes WHERE id = $1', [req.params.id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Commande introuvable.' });
    const params = await lireChargesTransport(pool);
    res.json({ numero: c.numero, ...params, ...(await beneficeCommande(c.id, params, await nouveauContexte(pool))) });
  });
  // Total du bénéfice de chaque BC (colonne « Bénéfice » de la liste des commandes).
  router.get('/benefices-commandes', requireRole('gerant'), async (req, res) => {
    const params = await lireChargesTransport(pool), ctx = await nouveauContexte(pool), sortie = {};
    for (const c of (await pool.query("SELECT id FROM commandes WHERE statut <> 'annulee'")).rows) {
      const b = await beneficeCommande(c.id, params, ctx);
      sortie[c.id] = { benefice: b.total.benefice, sans_cout: b.total.lignes_sans_cout };
    }
    res.json(sortie);
  });

  // Marges sur les marchandises livrées (bons de livraison émis + anciennes commandes livrées sans bon).
  // Chiffre d'affaires = prix de vente TTC converti en HT (FODEC et timbre sont des taxes collectées, pas du chiffre d'affaires).
  router.get('/marges', requireRole('gerant'), async (req, res) => {
    const { du, au } = req.query;
    const params = await lireChargesTransport(pool);
    const par = ['produit', 'client', 'mois', 'lot', 'commande'].includes(req.query.par) ? req.query.par : 'produit';
    const bornes = [], p = [];
    const borne = (col) => { if (du) { p.push(du); bornes.push(`${col} >= $${p.length}`); } if (au) { p.push(au); bornes.push(`${col} <= $${p.length}`); } };
    borne('bl.date_livraison');
    const sqlBl = `SELECT bll.lot_id, c.id AS commande_id, c.numero AS commande_numero, bll.qty AS quantite, bl.date_livraison AS date, cl.unit_price, c.client_id, cli.nom AS client_nom, pr.id AS produit_id, pr.nom AS produit_nom, COALESCE(pr.tva, 19) AS tva
       FROM bl_lignes bll JOIN bons_livraison bl ON bl.id = bll.bl_id AND bl.statut = 'emis' JOIN commande_lignes cl ON cl.id = bll.commande_ligne_id
       JOIN commandes c ON c.id = cl.commande_id JOIN clients cli ON cli.id = c.client_id LEFT JOIN produits pr ON pr.id = bll.produit_id
       ${bornes.length ? 'WHERE ' + bornes.join(' AND ') : ''}`;
    const p2 = []; const b2 = [];
    if (du) { p2.push(du); b2.push(`DATE(c.date_iso) >= $${p2.length}`); }
    if (au) { p2.push(au); b2.push(`DATE(c.date_iso) <= $${p2.length}`); }
    const sqlAnciennes = `SELECT cll.lot_id, c.id AS commande_id, c.numero AS commande_numero, cll.qty_livree AS quantite, DATE(c.date_iso) AS date, cll.unit_price, c.client_id, cli.nom AS client_nom, pr.id AS produit_id, pr.nom AS produit_nom, COALESCE(pr.tva, 19) AS tva
       FROM commande_lignes cll JOIN commandes c ON c.id = cll.commande_id AND c.statut <> 'annulee' JOIN clients cli ON cli.id = c.client_id LEFT JOIN produits pr ON pr.id = cll.produit_id
       WHERE cll.qty_livree > 0 AND NOT EXISTS (SELECT 1 FROM bl_lignes b WHERE b.commande_ligne_id = cll.id) ${b2.length ? 'AND ' + b2.join(' AND ') : ''}`;
    const lignes = [...(await pool.query(sqlBl, p)).rows, ...(await pool.query(sqlAnciennes, p2)).rows];
    const ctx = await nouveauContexte(pool);
    const groupes = new Map();
    const numerosLots = par === 'lot' ? new Map((await pool.query('SELECT id, numero_lot FROM lots')).rows.map(x => [x.id, x.numero_lot])) : null;
    const total = { ca_ht: 0, cout: 0, quantite: 0, quantite_sans_cout: 0, ca_sans_cout: 0, charges: 0, transport: 0 };
    for (const l of lignes) {
      const q = Number(l.quantite), ca = q * Number(l.unit_price) / (1 + Number(l.tva) / 100);
      let c = l.lot_id ? await coutDuLot(pool, l.lot_id, ctx) : { cout: null };
      const fiche = l.produit_id ? lireFiche((await pool.query('SELECT cout_fiche FROM produits WHERE id = $1', [l.produit_id])).rows[0]?.cout_fiche) : null;
      if (fiche && fiche.cout > 0) c = { cout: fiche.cout }; // la fiche de coût du produit passe avant le coût du lot
      const cle = par === 'client' ? `c${l.client_id}` : par === 'mois' ? String(l.date instanceof Date ? l.date.toISOString() : l.date).slice(0, 7)
        : par === 'lot' ? `l${l.lot_id || 0}` : par === 'commande' ? `b${l.commande_id}` : `p${l.produit_id}`;
      const nom = par === 'client' ? l.client_nom : par === 'mois' ? cle
        : par === 'lot' ? (l.lot_id ? `${numerosLots.get(l.lot_id) || 'Lot ' + l.lot_id} — ${l.produit_nom || ''}` : `Sans lot — ${l.produit_nom || ''}`)
        : par === 'commande' ? `${l.commande_numero} — ${l.client_nom}` : l.produit_nom;
      const g = groupes.get(cle) || { cle, nom, quantite: 0, ca_ht: 0, cout: 0, ca_sans_cout: 0, quantite_sans_cout: 0, charges: 0, transport: 0 };
      g.quantite += q; g.ca_ht += ca; total.quantite += q; total.ca_ht += ca;
      if (c.cout === null) { g.quantite_sans_cout += q; g.ca_sans_cout += ca; total.quantite_sans_cout += q; total.ca_sans_cout += ca; }
      else {
        g.cout += q * c.cout; total.cout += q * c.cout;
        const ch = ca * params.charges_pct / 100, tr = q * (params.transport_unite + (fiche ? fiche.vente : 0));
        g.charges += ch; g.transport += tr; total.charges += ch; total.transport += tr;
      }
      groupes.set(cle, g);
    }
    const sortie = [...groupes.values()].map(g => {
      const caConnu = g.ca_ht - g.ca_sans_cout;
      return { ...g, ca_ht: arrondi(g.ca_ht), cout: arrondi(g.cout), marge: arrondi(caConnu - g.cout), charges: arrondi(g.charges), transport: arrondi(g.transport),
        benefice_net: arrondi(caConnu - g.cout - g.charges - g.transport), benefice_net_pct: caConnu > 0 ? arrondi((caConnu - g.cout - g.charges - g.transport) / caConnu * 100, 1) : null,
        marge_pct: caConnu > 0 ? arrondi((caConnu - g.cout) / caConnu * 100, 1) : null, ca_sans_cout: arrondi(g.ca_sans_cout), quantite: arrondi(g.quantite, 2), quantite_sans_cout: arrondi(g.quantite_sans_cout, 2) };
    }).sort((a, b) => par === 'mois' ? a.cle.localeCompare(b.cle) : b.ca_ht - a.ca_ht);
    const caConnu = total.ca_ht - total.ca_sans_cout;
    // Avoirs émis sur la période : à déduire du chiffre d'affaires.
    const pa = [], ba = [];
    if (du) { pa.push(du); ba.push(`DATE(a.date_emission) >= $${pa.length}`); }
    if (au) { pa.push(au); ba.push(`DATE(a.date_emission) <= $${pa.length}`); }
    const avoirs = (await pool.query(`SELECT COALESCE(SUM(a.total_ht), 0) AS t FROM avoirs a ${ba.length ? 'WHERE ' + ba.join(' AND ') : ''}`, pa)).rows[0];
    res.json({
      par, du: du || null, au: au || null, groupes: sortie,
      total: { ca_ht: arrondi(total.ca_ht), cout: arrondi(total.cout), marge: arrondi(caConnu - total.cout), charges: arrondi(total.charges), transport: arrondi(total.transport),
        benefice_net: arrondi(caConnu - total.cout - total.charges - total.transport), benefice_net_pct: caConnu > 0 ? arrondi((caConnu - total.cout - total.charges - total.transport) / caConnu * 100, 1) : null, marge_pct: caConnu > 0 ? arrondi((caConnu - total.cout) / caConnu * 100, 1) : null,
        quantite: arrondi(total.quantite, 2), ca_sans_cout: arrondi(total.ca_sans_cout), quantite_sans_cout: arrondi(total.quantite_sans_cout, 2), avoirs_ht: arrondi(avoirs.t) },
      note: 'Marge et bénéfice net calculés sur les lignes dont le coût est connu ; les autres sont signalées « sans coût ». Bénéfice net = marge − charges − transport.',
    });
  });

  return router;
};
