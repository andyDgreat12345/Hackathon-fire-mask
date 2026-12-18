// These sources describe public visitor or design material at a named site.
// A drawing label is not an occupied floor, a usable elevation or proof of access.
export const planExamples = [
  {
    id: 'osm-146862823', name: 'Convention & Exhibition Center',
    labels: ['1F', '2F', '5F', '6F'], review: true,
    venue: {above:6, below:2, publisher:'Shenzhen Convention & Exhibition Center', url:'https://www.szcec.com/szcec/cn-brief/about/index.html'},
    note: 'The operator describes the whole venue. The mapped footprint carries a three-storey community tag. The venue publishes drawings for selected levels. Individual floor elevations still need a registered plan.',
    url: 'https://www.szcec.com/szcec/cn-download/download/index.html',
    source: 'Venue drawings and published evacuation diagrams',
    alternative: 'https://intertextile-shenzhen.hk.messefrankfurt.com/shenzhen/zh-cn/planning-preparation/exhibition-ground.html',
    alternateTitle: 'Exhibition organizer’s dated visitor map'
  },
  {
    id: 'osm-456331569', name: 'MOCAPE museum', labels: ['+10 m drawing', '+30 m drawing'], review: true,
    venue: {above:5, below:2, publisher:'Shenzhen municipal gazetteer, pp. 500–501', url:'https://pnr.sz.gov.cn/attachment/1/1285/1285348/10537364.pdf'},
    note: 'Five above-ground storeys and two basements account for seven levels across the venue. The architect’s +10 m and +30 m plans use a design datum. Their alignment with numbered floors is unverified.',
    url: 'https://www.gooood.cn/en/in-progress-museum-of-contemporary-art-planning-exhibition-shenzhen-china-by-coop-himmelblau.htm',
    source: 'Plans and section supplied by Coop Himmelb(l)au',
    alternative: 'https://coophimmelblau.at/projects/museum-of-contemporary-art-planning-exhibition-mocape/',
    alternateTitle: 'Architect’s project record'
  },
  {
    id: 'osm-146867409', name: 'Shenzhen Concert Hall', labels: ['2F auditorium'], review: false,
    note: 'The venue’s ticket guide includes a second-floor auditorium seating diagram. It covers a public room. Total building storeys and vertical elevations remain unconfirmed.',
    url: 'https://www.szyyt.com/performance/instructions.html', source: 'Venue ticket guide and seating diagram'
  }
];
export function floorView(building) {
  if (!building) return { description: 'Select a building', floors: [] };
  if (building.plan_scope_review || building.floor_status === 'conflict') {
    return { description: 'Floor evidence needs review', floors: [] };
  }
  if (building.floor_profile?.length) {
    return { description: 'Uploaded floor labels and elevations', floors: building.floor_profile.map(f => ({ label: f.label, bottom: f.bottom_m, top: f.top_m })) };
  }
  const estimate = building.planning_prediction;
  const count = building.levels ?? (estimate?.state === 'experimental' ? estimate.estimated_storeys : null);
  if (!Number.isInteger(count) || count < 1 || count > 300) return { description: 'Floor count unknown', floors: [] };
  const approximate = !building.levels;
  const source = approximate ? 'AI estimate' : building.user_floor_report ? 'User-confirmed count' : 'Reported count';
  const description = approximate ? source + ' ≈ ' + count + ' · range ' + estimate.range.min + '–' + estimate.range.max : source + ' · ' + count + ' storeys';
  if (!(building.height_m > 0) || building.height_conflict || building.height_count_conflict) return { description: description + ' · elevations unresolved', floors: [] };
  const step = building.height_m / count;
  // Labels alone cannot align basements or mezzanines to above-entry heights.
  const floors = Array.from({length: count}, (_, i) => ({label: 'Storey ' + (i + 1), bottom: i * step, top: (i + 1) * step}));
  return { description: description + ' · schematic spacing', floors };
}

// Rendering only. These visual divisions are never passed to wearer inference.
export function mapDivisions(building) {
  if (!Number.isFinite(building.height_m) || building.height_m <= 0) return null;
  const view = floorView(building);
  if (view.floors.length) {
    const heights = [...new Set(view.floors.flatMap(floor => [floor.bottom, floor.top]))];
    const kind = building.floor_profile?.length ? 'profile' : building.levels ? 'reported' : 'ai';
    return {kind, count: view.floors.length, heights};
  }
  // Keep disputed buildings visible with a neutral height grid. No floor label is inferred.
  const count = Math.max(1, Math.min(300, Math.round(building.height_m / 3.2)));
  const heights = Array.from({length:count + 1}, (_, index) => index * building.height_m / count);
  return {kind:'height-guide', count, heights};
}
