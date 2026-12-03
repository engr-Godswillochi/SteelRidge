// Battlefields. A run starts in Green Valley and moves on every MAP_WAVES waves.

export type MapId = 'valley' | 'dust' | 'frost' | 'ash';
export type TreeStyle = 'leafy' | 'rock' | 'pine' | 'dead';

export interface Biome {
  id: MapId;
  name: string;
  tagline: string;
  ground: string;
  patches: string[];
  specks: [string, string];
  road: { edge: string; fill: string; dash: string };
  wall: { fill: string; hurt: string; edge: string };
  building: { fill: string; hurt: string; edge: string };
  rubble: string[];
  trees: { style: TreeStyle; dark: string; light: string; trim: string };
  stump: { scatter: string; core: string };
  crater: { inner: string; mid: string };
  track: string;
  counts: { buildings: number; walls: number; groves: number };
  mini: { ground: string; tree: string };
}

export const MAP_WAVES = 10;

export const MAPS: Biome[] = [
  {
    id: 'valley', name: 'Green Valley', tagline: 'Farmland, hedgerows and a crossroads village',
    ground: '#3D4A2B', patches: ['#45522F', '#36421F', '#4A5634', '#3A4628', '#424A2A'], specks: ['#2A331C', '#5A6640'],
    road: { edge: '#5A4B33', fill: '#6B5A3E', dash: 'rgba(70,58,40,0.5)' },
    wall: { fill: '#8C8A7E', hurt: '#76746A', edge: '#5E5C52' },
    building: { fill: '#7A6F5E', hurt: '#6A604F', edge: '#4F473A' },
    rubble: ['#8C8A7E', '#77756A', '#6B675C'],
    trees: { style: 'leafy', dark: '#24391B', light: '#4E7A3A', trim: '' },
    stump: { scatter: 'rgba(36,57,27,0.6)', core: '#4A3A26' },
    crater: { inner: 'rgba(35,30,20,0.9)', mid: 'rgba(58,51,34,0.7)' },
    track: 'rgba(30,26,18,0.16)',
    counts: { buildings: 11, walls: 30, groves: 50 },
    mini: { ground: '#2F3A21', tree: '#22361A' },
  },
  {
    id: 'dust', name: 'Dust Bowl', tagline: 'Open desert, sandstone walls and boulder fields',
    ground: '#C4A86E', patches: ['#B8995E', '#CDB27A', '#AD9058', '#D4BC88'], specks: ['#9C8050', '#E2D0A0'],
    road: { edge: '#4E4A44', fill: '#5E5A52', dash: 'rgba(230,220,190,0.45)' },
    wall: { fill: '#CBB98F', hurt: '#B3A27A', edge: '#94835E' },
    building: { fill: '#DCD2BA', hurt: '#C4B99E', edge: '#9F9278' },
    rubble: ['#CBB98F', '#B3A27A', '#DCD2BA'],
    trees: { style: 'rock', dark: '#6F6A60', light: '#9A958A', trim: '#B5B0A4' },
    stump: { scatter: 'rgba(110,104,94,0.55)', core: '#6F6A60' },
    crater: { inner: 'rgba(70,52,28,0.85)', mid: 'rgba(140,110,66,0.6)' },
    track: 'rgba(90,66,32,0.22)',
    counts: { buildings: 9, walls: 22, groves: 34 },
    mini: { ground: '#9C8550', tree: '#6F6A60' },
  },
  {
    id: 'frost', name: 'Frozen Pass', tagline: 'Snowfields, pine forest and stone farmsteads',
    ground: '#D3DCE1', patches: ['#C5D0D7', '#E2E9EC', '#B9C5CD', '#DCE4E8'], specks: ['#A6B4BD', '#F4F7F8'],
    road: { edge: '#8C99A2', fill: '#A3AFB7', dash: 'rgba(80,92,102,0.4)' },
    wall: { fill: '#7F878C', hurt: '#6C7378', edge: '#565D62' },
    building: { fill: '#6E655C', hurt: '#5E564E', edge: '#433D37' },
    rubble: ['#7F878C', '#6C7378', '#9AA3A8'],
    trees: { style: 'pine', dark: '#1D3A2E', light: '#2E5644', trim: '#EEF3F5' },
    stump: { scatter: 'rgba(40,64,52,0.45)', core: '#4A3A2C' },
    crater: { inner: 'rgba(52,58,62,0.85)', mid: 'rgba(120,132,140,0.55)' },
    track: 'rgba(70,84,96,0.26)',
    counts: { buildings: 10, walls: 24, groves: 56 },
    mini: { ground: '#A9B6BE', tree: '#1D3A2E' },
  },
  {
    id: 'ash', name: 'Ash City', tagline: 'Burnt-out streets and broken blocks',
    ground: '#4A4744', patches: ['#53504C', '#3F3C39', '#57534E', '#44413D'], specks: ['#2E2C2A', '#6A6660'],
    road: { edge: '#2A2927', fill: '#353432', dash: 'rgba(214,180,70,0.55)' },
    wall: { fill: '#8E8A84', hurt: '#77736D', edge: '#5C5853' },
    building: { fill: '#66615B', hurt: '#57524D', edge: '#3A3632' },
    rubble: ['#8E8A84', '#77736D', '#5C5853'],
    trees: { style: 'dead', dark: '#2A2420', light: '#3D3530', trim: '#55493F' },
    stump: { scatter: 'rgba(30,26,22,0.5)', core: '#2A2420' },
    crater: { inner: 'rgba(18,16,14,0.9)', mid: 'rgba(40,37,34,0.7)' },
    track: 'rgba(16,14,12,0.24)',
    counts: { buildings: 19, walls: 34, groves: 14 },
    mini: { ground: '#3A3836', tree: '#2A2420' },
  },
];

export function mapForWave(wave: number): number {
  return Math.floor(Math.max(0, wave - 1) / MAP_WAVES) % MAPS.length;
}
