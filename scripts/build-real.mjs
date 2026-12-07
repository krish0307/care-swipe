import fs from 'node:fs';
const ORIGINS = { 'Newell Farm': [29.5657563, -98.6180476], 'Datapoint Dr': [29.520392, -98.5670855] };
const hav = ([a, b], [c, d]) => { const R = 3958.8, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const drive = mi => Math.round(mi * 1.35 / 28 * 60 + 3);
const now = new Date().toISOString();
const dentalCost = [
  { label: 'cleaning + exam + X-rays', estimateUsd: [0, 15], note: 'Cleanings 100% in-network; exams/X-rays 90–100%; 2026 deductible already met' },
  { label: 'Annual max remaining (2026)', estimateUsd: 1889, note: 'Resets Jan 1' },
];
const visionCost = [
  { label: 'eye exam (WellVision)', estimateUsd: 10, note: 'Covers exam and/or eyewear; ask for a copy of your prescription' },
  { label: 'Frames allowance', estimateUsd: 150, note: '$170 on featured brands; 20% off overage. Can be used for non-prescription sunglasses (LightCare)' },
  { label: 'Contacts allowance (instead of glasses)', estimateUsd: 130 },
  { label: 'Retinal imaging (optional)', estimateUsd: [0, 39] },
  { label: 'Contact lens exam (only if you want contacts)', estimateUsd: [0, 60] },
];
const healthCost = [
  { label: 'annual physical (preventive)', estimateUsd: 0, note: 'Aetna covers preventive care 100% in-network' },
  { label: 'Screening labs (e.g. cholesterol, diabetes, HIV)', estimateUsd: 0, note: 'Free when billed as preventive at an in-network lab (e.g. Quest/Labcorp). Ask the office to code them as preventive' },
  { label: 'Extra labs beyond screening (worst case)', estimateUsd: [0, 1215], note: 'Counts toward your remaining 2026 deductible ($1,215 of $1,800)' },
];
const H = (id, name, practice, specialty, addr, ll, phone, rating, count, docs, aetna) => ({ id, category: 'health', name, practice, specialty, address: addr, ll, phone, rating, count, docs, aetna,
  network: { insurer: 'Aetna', plan: 'Choice POS II', inNetwork: true, verified: 'directory' }, acceptingNew: true, cost: healthCost });
const D = (id, name, addr, ll, phone, rating, count, docs, extra = {}) => ({ id, category: 'dental', name, specialty: 'General dentistry', address: addr, ll, phone, rating, count,
  network: { insurer: 'Delta Dental', plan: 'Delta Dental PPO', inNetwork: true, verified: 'directory' }, acceptingNew: true, cost: dentalCost, docs, ...extra });
const V = (id, name, addr, ll, phone, rating, count, hours, pe, extra = {}) => ({ id, category: 'vision', name, specialty: 'Optometry', address: addr, ll, phone, rating, count, hours, pe,
  network: { insurer: 'VSP', plan: 'VSP Signature', inNetwork: true, verified: 'directory' }, acceptingNew: null, cost: visionCost, ...extra });
const raw = [
  D('d-all-about-smiles', 'All About Smiles', '9480 Huebner Rd Ste 400, San Antonio, TX 78240', [29.5299918, -98.5918424], '(210) 342-2000', 5.0, 474, 1),
  D('d-pearl', 'Pearl Dentistry', '8714 Fredericksburg Rd Ste 106, San Antonio, TX 78240', [29.5238192, -98.5739473], '(210) 910-1111', 4.9, 512, 1),
  D('d-south-texas-smiles', 'South Texas Smiles', '10007 Huebner Rd Ste 103, San Antonio, TX 78240', [29.537018, -98.587402], '(210) 614-3898', 4.9, 311, 5),
  D('d-colony', 'Colony Dental Care', '3740 Colony Dr Ste 254, San Antonio, TX 78230', [29.530311, -98.559329], '(210) 690-5170', 4.9, 400, 2),
  D('d-north-babcock', 'North Babcock Dental Care', '5970 Babcock Rd, San Antonio, TX 78240', [29.5295219, -98.6033425], '(210) 691-1200', 4.9, 368, 3),
  D('d-comfort-babcock', 'Comfort Dental Babcock', '6565 Babcock Rd Ste 1, San Antonio, TX 78249', [29.5560875, -98.6143887], '(210) 904-2888', 4.8, 549, 3),
  V('v-arredondo', 'Arredondo Vision Care', '12730 W Interstate 10 Ste 310A, San Antonio, TX 78230', [29.5623089, -98.5929681], '(210) 690-2002', 4.9, 590, 'Mon–Fri 9–6 · Sat 9–4', false, { practice: 'Dr. Annela Arredondo & Associates' }),
  V('v-wood-vision-source', 'Wood Vision Source', '8910 Bandera Rd Ste 105, San Antonio, TX 78250', [29.5274375, -98.6400081], '(210) 682-4300', 4.9, 572, 'Mon–Thu 9–6 · Fri 9–5', true),
  V('v-in-focus', 'In Focus Eyecare Center', '7213 Bandera Rd, San Antonio, TX 78238', [29.505257, -98.627139], '(210) 520-6548', 4.8, 395, 'Mon–Fri 9–6 · Sat 9:30–3:30', true),
  V('v-bluebonnet', 'Bluebonnet Eye Care', '9823 W Interstate 10, San Antonio, TX 78230', [29.5325573, -98.5619822], '(210) 696-6500', 4.8, 198, 'Mon–Fri 9–5 · Sat 9–2', false),
  V('v-bella-huebner', 'Bella Optical Huebner', '9577 Huebner Rd Ste 3, San Antonio, TX 78240', [29.5320377, -98.5925116], '(210) 641-4999', 4.7, 467, 'Mon–Fri 9–6 · Sat 9–1', false),
  V('v-eyetx-dezavala', 'EyeTX Vision Center – De Zavala', '5230 De Zavala Rd Ste 216, San Antonio, TX 78249', [29.5636446, -98.5879699], '(210) 694-0500', 4.7, 470, 'Call to confirm hours', false),
  H('h-dominion', 'Dominion Health – Medical Center', 'Dr. Yasmeen Agha, MD · Dr. Mojda Sidiqi, MD', 'Family medicine', '9647 Huebner Rd, San Antonio, TX 78240', [29.5331543, -98.591304], '(210) 944-8855', 4.9, 279, 2),
  H('h-health210', 'HEALTH 210 Primary Care – Medical Center', 'Dr. Faraz Fiazuddin, MD', 'Internal medicine', '2128 Babcock Rd Bldg 1, San Antonio, TX 78229', [29.5021335, -98.5819081], '(210) 352-5200', 4.8, 272, 1),
  H('h-shavano', 'Shavano Family Practice', 'Dr. Mitchell Finnie, MD', 'Family medicine', '12000 Huebner Rd Ste 104, San Antonio, TX 78230', [29.5528766, -98.56969], '(210) 561-2422', 4.4, 188, 1, { score: 4.0, count: 12 }),
];
const out = raw.map(p => {
  const d = Object.fromEntries(Object.entries(ORIGINS).map(([k, o]) => [k, hav(o, p.ll)]));
  const worst = Math.max(...Object.values(d)), mins = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, drive(v)]));
  const pros = [], cons = [], flags = ['In directory; coverage and availability not yet phone-verified'];
  if (p.count >= 450) pros.push(`${p.count.toLocaleString()} Google reviews at ${p.rating.toFixed(1)}`);
  if (p.pe) pros.push('VSP Premier Edge: extra rebates and eyewear guarantee');
  if (p.hours?.includes('Sat')) pros.push('Open Saturdays');
  if (p.docs > 1) pros.push(`${p.docs} in-network ${p.category === 'dental' ? 'dentists' : 'doctors'} on staff`);
  if (Object.values(mins).every(m => m <= 12)) pros.push('Close to both Newell Farm and Datapoint');
  if (Math.max(...Object.values(mins)) > 15) cons.push(`~${Math.max(...Object.values(mins))} min from ${Object.entries(mins).sort((a, b) => b[1] - a[1])[0][0]}`);
  if (p.count < 250) cons.push('Fewer reviews than other picks');
  if (!cons.length) cons.push('Review details not yet read');
  return {
    id: p.id, category: p.category, name: p.name, practice: p.practice, specialty: p.specialty,
    address: p.address, lat: p.ll[0], lng: p.ll[1], distanceMi: +worst.toFixed(1), driveMin: Math.max(...Object.values(mins)),
    network: p.network, acceptingNew: p.acceptingNew,
    ratings: [{ source: 'Google', score: p.rating, count: p.count }, ...(p.aetna ? [{ source: 'Aetna', ...p.aetna }] : [])],
    reviewHighlights: { pros, cons }, cost: p.cost,
    availability: { source: 'phone' }, hours: p.hours, phone: p.phone, flags,
    status: 'pending', notes: `Est. drive: ${Object.entries(mins).map(([k, v]) => `${v} min from ${k}`).join(', ')} (straight-line estimate).`, updatedAt: now,
  };
});
fs.writeFileSync(new URL('../data/providers.real.local.json', import.meta.url), JSON.stringify(out, null, 2));
const liveUrl = new URL('../data/providers.json', import.meta.url);
const live = fs.existsSync(liveUrl) ? JSON.parse(fs.readFileSync(liveUrl, 'utf8')) : [];
const keep = Object.fromEntries(live.map(p => [p.id, p]));
const merged = out.map(p => keep[p.id] ? { ...p, status: keep[p.id].status, notes: keep[p.id].notes ?? p.notes, callLog: keep[p.id].callLog, updatedAt: keep[p.id].updatedAt } : p);
const tmp = liveUrl.pathname + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(merged, null, 2)); fs.renameSync(tmp, liveUrl.pathname);
console.log(out.map(p => `${p.category} ${p.name}: ${p.ratings[0].score}/${p.ratings[0].count}, worst ${p.distanceMi}mi ~${p.driveMin}min`).join('\n'));
