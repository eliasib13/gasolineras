// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { islandOf, type IslandId } from './islands';

// Appendix B of the specs.
const IDS: Record<IslandId, string[]> = {
  tenerife: '5691 5694 5695 5696 5700 5701 5702 5705 5707 5708 5709 5710 5712 5714 5715 5717 5720 5721 5723 5724 5725 5728 5729 5730 5731 5732 5733 5734 5736 5741 5742'.split(' '),
  'la-palma': '5697 5698 5704 5706 5713 5716 5718 5719 5722 5727 5735 5743'.split(' '),
  'la-gomera': '5693 5711 5726 5738 5739'.split(' '),
  'el-hierro': '5703 5740'.split(' '),
  'gran-canaria': '5233 5234 5235 5238 5239 5241 5242 5244 5245 5246 5249 5252 5253 5254 5255 5257 5258 5259 5263 5264 5265'.split(' '),
  fuerteventura: '5236 5247 5248 5250 5262'.split(' '),
  lanzarote: '5237 5243 5251 5256 5260 5261 5266'.split(' '),
  mallorca: '795 796 797 798 800 802 804 805 806 807 808 815 816 818 822 824 825 826 827 831 834 835 836 837 838 839 840 842 844 847 849 851 852 853 855 856 857 858 859 860'.split(' '),
  menorca: '794 810 819 829 832 848'.split(' '),
  ibiza: '814 843 845 846 850'.split(' '),
  formentera: ['820'],
};

describe('islandOf by municipality', () => {
  it('has no municipality id twice in the expected tables', () => {
    const all = Object.values(IDS).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('maps every municipality id to its island, whatever the position', () => {
    for (const [island, ids] of Object.entries(IDS)) {
      for (const id of ids) {
        expect(islandOf({ municipalityId: id, lat: 0, lon: 0 }), `${island} ${id}`).toBe(island);
      }
    }
  });

  it('prefers a known municipality over a position in another island', () => {
    // Alajero is in La Gomera; the position is inside the Tenerife box.
    expect(islandOf({ municipalityId: '5693', lat: 28.3, lon: -16.5 })).toBe('la-gomera');
    expect(islandOf({ municipalityId: '820', lat: 39.5, lon: 3.0 })).toBe('formentera');
  });
});

describe('islandOf by position', () => {
  const at = (lat: number, lon: number) => islandOf({ municipalityId: 'unknown', lat, lon });

  it('uses the box for an unknown municipality', () => {
    expect(at(28.3, -16.5)).toBe('tenerife');
    expect(at(28.65, -17.9)).toBe('la-palma');
    expect(at(28.1, -17.2)).toBe('la-gomera');
    expect(at(27.75, -18.0)).toBe('el-hierro');
    expect(at(28.0, -15.6)).toBe('gran-canaria');
    expect(at(28.4, -14.0)).toBe('fuerteventura');
    expect(at(29.0, -13.6)).toBe('lanzarote');
    expect(at(39.6, 2.9)).toBe('mallorca');
    expect(at(39.95, 4.1)).toBe('menorca');
    expect(at(38.95, 1.4 + 0.1)).toBe('ibiza');
    expect(at(38.7, 1.5)).toBe('formentera');
  });

  it('includes the box edges and corners', () => {
    expect(at(27.95, -16.95)).toBe('tenerife');
    expect(at(28.65, -16.1)).toBe('tenerife');
    expect(at(27.95, -16.1)).toBe('tenerife');
    expect(at(28.65, -16.95)).toBe('tenerife');
    expect(at(39.2, 2.25)).toBe('mallorca');
    expect(at(40.0, 3.55)).toBe('mallorca');
    expect(at(38.6, 1.3)).toBe('formentera');
  });

  it('excludes positions just outside the edges', () => {
    expect(at(27.949, -16.5)).toBeNull();
    expect(at(28.651, -16.5)).toBeNull();
    expect(at(28.3, -16.951)).toBeNull();
    expect(at(28.3, -16.099)).toBeNull();
  });

  it('gives ibiza for latitude 38.8 at longitude 1.4, where ibiza and formentera touch', () => {
    expect(at(38.8, 1.4)).toBe('ibiza');
  });

  it('gives null for the mainland', () => {
    expect(at(40.4, -3.7)).toBeNull();
    expect(at(41.39, 2.17)).toBeNull();
    expect(islandOf({ municipalityId: '28079', lat: 40.4, lon: -3.7 })).toBeNull();
  });
});
