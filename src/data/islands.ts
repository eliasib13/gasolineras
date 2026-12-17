export type IslandId =
  | 'tenerife'
  | 'la-palma'
  | 'la-gomera'
  | 'el-hierro'
  | 'gran-canaria'
  | 'fuerteventura'
  | 'lanzarote'
  | 'mallorca'
  | 'menorca'
  | 'ibiza'
  | 'formentera';

interface Box {
  south: number;
  west: number;
  north: number;
  east: number;
}

export const ISLAND_BOXES: Readonly<Record<IslandId, Box>> = {
  tenerife: { south: 27.95, west: -16.95, north: 28.65, east: -16.1 },
  'la-palma': { south: 28.4, west: -18.05, north: 28.9, east: -17.7 },
  'la-gomera': { south: 28.0, west: -17.4, north: 28.25, east: -17.05 },
  'el-hierro': { south: 27.6, west: -18.2, north: 27.9, east: -17.85 },
  'gran-canaria': { south: 27.7, west: -15.9, north: 28.25, east: -15.3 },
  fuerteventura: { south: 28.0, west: -14.55, north: 28.8, east: -13.8 },
  lanzarote: { south: 28.82, west: -13.95, north: 29.45, east: -13.35 },
  mallorca: { south: 39.2, west: 2.25, north: 40.0, east: 3.55 },
  menorca: { south: 39.75, west: 3.75, north: 40.15, east: 4.4 },
  ibiza: { south: 38.8, west: 1.1, north: 39.15, east: 1.7 },
  formentera: { south: 38.6, west: 1.3, north: 38.8, east: 1.65 },
};

const MUNICIPALITIES: Readonly<Record<IslandId, readonly string[]>> = {
  tenerife: [
    '5691',
    '5694',
    '5695',
    '5696',
    '5700',
    '5701',
    '5702',
    '5705',
    '5707',
    '5708',
    '5709',
    '5710',
    '5712',
    '5714',
    '5715',
    '5717',
    '5720',
    '5721',
    '5723',
    '5724',
    '5725',
    '5728',
    '5729',
    '5730',
    '5731',
    '5732',
    '5733',
    '5734',
    '5736',
    '5741',
    '5742',
  ],
  'la-palma': ['5697', '5698', '5704', '5706', '5713', '5716', '5718', '5719', '5722', '5727', '5735', '5743'],
  'la-gomera': ['5693', '5711', '5726', '5738', '5739'],
  'el-hierro': ['5703', '5740'],
  'gran-canaria': [
    '5233',
    '5234',
    '5235',
    '5238',
    '5239',
    '5241',
    '5242',
    '5244',
    '5245',
    '5246',
    '5249',
    '5252',
    '5253',
    '5254',
    '5255',
    '5257',
    '5258',
    '5259',
    '5263',
    '5264',
    '5265',
  ],
  fuerteventura: ['5236', '5247', '5248', '5250', '5262'],
  lanzarote: ['5237', '5243', '5251', '5256', '5260', '5261', '5266'],
  mallorca: [
    '795',
    '796',
    '797',
    '798',
    '800',
    '802',
    '804',
    '805',
    '806',
    '807',
    '808',
    '815',
    '816',
    '818',
    '822',
    '824',
    '825',
    '826',
    '827',
    '831',
    '834',
    '835',
    '836',
    '837',
    '838',
    '839',
    '840',
    '842',
    '844',
    '847',
    '849',
    '851',
    '852',
    '853',
    '855',
    '856',
    '857',
    '858',
    '859',
    '860',
  ],
  menorca: ['794', '810', '819', '829', '832', '848'],
  ibiza: ['814', '843', '845', '846', '850'],
  formentera: ['820'],
};

const BY_MUNICIPALITY: ReadonlyMap<string, IslandId> = new Map(
  (Object.keys(MUNICIPALITIES) as IslandId[]).flatMap((island) =>
    MUNICIPALITIES[island].map((id): [string, IslandId] => [id, island]),
  ),
);

export function islandOf(s: { municipalityId: string; lat: number; lon: number }): IslandId | null {
  const byId = BY_MUNICIPALITY.get(s.municipalityId);
  if (byId) return byId;
  for (const island of Object.keys(ISLAND_BOXES) as IslandId[]) {
    const b = ISLAND_BOXES[island];
    if (s.lat >= b.south && s.lat <= b.north && s.lon >= b.west && s.lon <= b.east) return island;
  }
  return null;
}
