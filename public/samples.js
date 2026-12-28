/* Example documents with prepared readings and invented prices. */
const SAMPLE_PRICES = [
  // code, name, unit, cost, waste %, sold in packs of, stock
  ['BET-C2025', 'Betón C20/25 s dovozom', 'm3', 98, 3], ['KARI-6150', 'Kari sieť 6/150', 'm2', 3.1, 15],
  ['TV-P300', 'Pórobetónová tvárnica hr. 300 mm, murivo', 'm2', 31.5, 5], ['TV-P200', 'Pórobetónová tvárnica hr. 200 mm, murivo', 'm2', 22, 5],
  ['PREK-1300', 'Preklad pórobetónový 1300 mm', 'pcs', 24], ['OKN-1212', 'Okno plastové 1200×1200, trojsklo', 'pcs', 215], ['DV-9021', 'Dvere vchodové 900×2100', 'pcs', 390],
  ['PR-MUR', 'Práca: murovanie', 'm2', 17], ['PR-BET', 'Práca: betonáž dosky', 'm3', 42], ['PR-HOD', 'Práca: pomocné práce', 'h', 13],
  ['JK-4040-3', 'Jokel 40×40×3 S235', 'm', 3.4, 5, 6], ['JK-6040-3', 'Jokel 60×40×3 S235', 'm', 4.3, 5, 6], ['PL-3', 'Plech oceľový 3 mm S235', 'm2', 27, 10],
  ['PL-5', 'Plech oceľový 5 mm S235', 'm2', 45, 10], ['KOMAX', 'Prášková farba (komaxit) RAL', 'm2', 8.5], ['ZINOK', 'Žiarové zinkovanie', 'kg', .95],
  ['NOHA-M10', 'Nastaviteľná noha M10', 'pcs', 1.3, 0, 0, 400], ['PR-ZVAR', 'Práca: rezanie a zváranie', 'h', 19], ['PR-CNC', 'Práca: CNC obrábanie', 'h', 38],
  ['OSB-18', 'OSB 3 doska 18 mm 2500×1250', 'pcs', 17.2, 0, 0, 160], ['OSB-22', 'OSB 3 doska 22 mm 2500×1250', 'pcs', 21.4, 0, 0, 90],
  ['LEP-FLEX', 'Flexibilné lepidlo C2TE 25 kg', 'bag', 7.9, 0, 0, 20], ['SKR-580', 'Skrutka do dreva 5×80 TX', 'pcs', .06, 0, 200, 12000],
  ['SKR-6120', 'Skrutka do dreva 6×120 TX', 'pcs', .11, 0, 100, 8000], ['VATA-150', 'Minerálna vata 150 mm', 'm2', 6.8, 5], ['DOPR-KM', 'Doprava nákladným autom', 'km', .95]
].map(([code, name, unit, cost, waste, pack, stock]) => ({ code, name, unit, cost, price: null, waste: waste || 0, pack: pack || 0, stock: stock ?? null }));

const M = (id, label, value, unit, seen, sure = .96, source = 'written', page = 1) => ({ id, label, value, unit, seen, sure, source, page });
const L = (group, text, code, unit, formula, basis = 'document', note = '') => ({ group, text, code, unit, formula, basis, note });
const SAMPLES = [
  { id: 'plan', name: 'Hand-drawn building plan', img: '/s/sample-plan.jpg', reading: {
    kind: 'construction', title: 'Záhradný domček 6,00 × 4,00 m', summary: '',
    customer: { name: 'p. Kováč', phone: '', email: '', address: 'Dolný Kubín' },
    measures: [M('len', 'Outside length', 6, 'm', '6,00'), M('wid', 'Outside width', 4, 'm', '4,00'), M('thk', 'Wall thickness', 300, 'mm', 'múr 300'),
      M('hgt', 'Wall height', 2.6, 'm', 'výška múrov 2,60'), M('slab', 'Slab thickness', 15, 'cm', 'doska 15 cm'),
      M('a1', 'Front wall, left part', 1.5, 'm', '1,50'), M('win_w', 'Window width', 1.2, 'm', '1,20'), M('a2', 'Front wall, right part', 3.3, 'm', '3,30'),
      M('win_h', 'Window height', 1.2, 'm', 'could be 1,2 or 1,7', .55), M('win_n', 'Number of windows', 2, 'pcs', '2 ks'),
      M('b1', 'Side wall beside the door', 1.55, 'm', '1,55'), M('door_w', 'Door width', .9, 'm', '0,90'), M('door_h', 'Door height', 2.1, 'm', 'dvere 0,9 × 2,1')],
    checks: [{ label: 'Front wall parts add up to the length', left: 'a1 + win_w + a2', right: 'len' }, { label: 'Side wall parts add up to the width', left: '2*b1 + door_w', right: 'wid' }],
    lines: [L('Základová doska', 'Betón C20/25 s dovozom', 'BET-C2025', 'm3', 'len*wid*slab'), L('Základová doska', 'Kari sieť 6/150', 'KARI-6150', 'm2', 'len*wid'),
      L('Základová doska', 'Betonáž dosky', 'PR-BET', 'm3', 'len*wid*slab'),
      L('Murivo', 'Obvodové murivo, pórobetón 300 mm', 'TV-P300', 'm2', '(2*len + 2*(wid - 2*thk))*hgt - win_n*win_w*win_h - door_w*door_h'),
      L('Murivo', 'Murovanie', 'PR-MUR', 'm2', '(2*len + 2*(wid - 2*thk))*hgt - win_n*win_w*win_h - door_w*door_h'),
      L('Murivo', 'Preklady nad otvory', 'PREK-1300', 'pcs', 'win_n + 1', 'assumed', 'The plan does not show lintels. One per opening was assumed.'),
      L('Výplne otvorov', 'Okno plastové 1200×1200', 'OKN-1212', 'pcs', 'win_n'), L('Výplne otvorov', 'Vchodové dvere 900×2100', 'DV-9021', 'pcs', '1')],
    questions: ['Aká má byť strecha (sedlová, pultová, plochá) a má byť súčasťou ponuky?', 'Je základová pôda pripravená, alebo máme naceniť aj výkop a podsyp?'] } },
  { id: 'part', name: 'Workshop sketch', img: '/s/sample-part.jpg', reading: {
    kind: 'manufacturing', title: 'Pracovný stôl 1800 × 800 × 900, 6 ks', summary: '',
    customer: { name: 'Dielňa Hruška s.r.o.', phone: '', email: '', address: '' },
    measures: [M('len', 'Table length', 1800, 'mm', '1800'), M('dep', 'Table depth', 800, 'mm', '800'), M('hgt', 'Table height', 900, 'mm', '900'),
      M('prof', 'Profile side', 40, 'mm', 'jokel 40×40×3'), M('n', 'Number of tables', 6, 'pcs', '6 ks'), M('legs', 'Legs per table', 4, 'pcs', '4 legs drawn', .97, 'calculated')],
    checks: [],
    lines: [L('Materiál', 'Jokel 40×40×3: horný rám, dolný rám, nohy', 'JK-4040-3', 'm', 'n*(2*2*(len + dep) + legs*hgt)'), L('Materiál', 'Plech 3 mm, pracovná doska', 'PL-3', 'm2', 'n*len*dep'),
      L('Materiál', 'Nastaviteľné nohy M10', 'NOHA-M10', 'pcs', 'n*legs'), L('Práca', 'Rezanie a zváranie', 'PR-ZVAR', 'h', 'n*2.5', 'rules', 'Shop rule: 2.5 h per welded table.'),
      L('Povrchová úprava', 'Komaxit RAL 7016', 'KOMAX', 'm2', 'n*((2*2*(len + dep) + legs*hgt)*4*prof + 2*len*dep)')],
    questions: ['Má byť dolný rám otvorený, alebo s policou z plechu?'] } },
  { id: 'mail', name: 'Warehouse enquiry', text: 'Dobrý deň,\n\nprosím o cenovú ponuku na tento tovar:\n- OSB dosky 18 mm 2500x1250 ... 40 ks\n- flexi lepidlo 25 kg ... 25 vriec\n- skrutky do dreva 5x80 ... 1 500 ks\n- purpena pištoľová ... 24 ks\n\nDodanie na stavbu do Žiliny, je to asi 85 km od vás.\n\nĎakujem,\nMarek Vrabec\nStavby Vrabec', reading: {
    kind: 'warehouse', title: 'Dodávka materiálu, Žilina', summary: '', customer: { name: 'Marek Vrabec, Stavby Vrabec', phone: '', email: '', address: 'Žilina' },
    measures: [M('q1', 'OSB boards', 40, 'pcs', '40 ks', .99), M('q2', 'Bags of adhesive', 25, 'bag', '25 vriec', .99), M('q3', 'Wood screws', 1500, 'pcs', '1 500 ks', .99), M('q4', 'Gun foam', 24, 'pcs', '24 ks', .99), M('km', 'Delivery distance', 85, 'km', 'asi 85 km', .9)],
    checks: [], lines: [L('Tovar', 'OSB 3 doska 18 mm 2500×1250', 'OSB-18', 'pcs', 'q1'), L('Tovar', 'Flexibilné lepidlo C2TE 25 kg', 'LEP-FLEX', 'bag', 'q2'), L('Tovar', 'Skrutka do dreva 5×80 TX', 'SKR-580', 'pcs', 'q3'),
      L('Tovar', 'Purpena pištoľová', null, 'pcs', 'q4', 'document', 'Not in the price list.'), L('Doprava', 'Doprava na stavbu, tam a späť', 'DOPR-KM', 'km', '2*km', 'rules', 'Shop rule: delivery is charged both ways.')],
    questions: ['Akú značku a objem purpeny požadujete (napr. 750 ml)?'] } }
];
if (typeof module === 'object') module.exports = { SAMPLE_PRICES, SAMPLES };
