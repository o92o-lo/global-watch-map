// A quiet night-time basemap built on OpenFreeMap vector tiles
// (OpenMapTiles schema, OpenStreetMap data). Geography stays in the
// background so the live layers carry the colour.

const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];
const FONT_ITALIC = ['Noto Sans Italic'];

export const COLORS = {
  land: '#1b2436',
  water: '#090f1a',
  ice: '#243046',
  border: '#56678a',
  borderState: '#2f3b55',
  road: '#273247',
  labelCountry: '#a9b6cd',
  labelCity: '#7f8ca6',
  labelState: '#59667f',
  labelWater: '#3a4f74',
  halo: '#090f1a',
};

export function nameField(lang) {
  return lang === 'en'
    ? ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]
    : ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name_en'], ['get', 'name']];
}

/** Layer ids whose text follows the label-language setting. */
export const LABEL_LAYERS = ['water-name', 'place-state', 'place-town', 'place-city-minor', 'place-city', 'place-city-major', 'place-country'];

/** Raster overlays are inserted below this layer so borders and labels stay readable. */
export const RASTER_ANCHOR = 'boundary-state';

export function buildStyle(lang = 'zh') {
  const name = nameField(lang);
  const C = COLORS;
  return {
    version: 8,
    name: 'night-watch',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': C.land } },
      { id: 'ice', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'ice'], paint: { 'fill-color': C.ice, 'fill-opacity': 0.7 } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': C.water } },
      {
        id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 6,
        filter: ['==', ['get', 'class'], 'river'],
        paint: { 'line-color': C.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.4, 12, 2] },
      },
      {
        id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 6.5,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.road, 'line-width': ['interpolate', ['linear'], ['zoom'], 6.5, 0.3, 12, 1.8] },
      },
      {
        id: 'boundary-state', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 3.2,
        filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': C.borderState, 'line-width': 0.6, 'line-dasharray': [3, 2] },
      },
      {
        id: 'boundary-country', type: 'line', source: 'omt', 'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]],
        layout: { 'line-join': 'round' },
        paint: { 'line-color': C.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 5, 0.9, 10, 1.6] },
      },
      {
        id: 'boundary-disputed', type: 'line', source: 'omt', 'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['==', ['get', 'disputed'], 1]],
        paint: { 'line-color': C.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 5, 0.9, 10, 1.4], 'line-dasharray': [2, 2] },
      },
      {
        id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name',
        filter: ['match', ['get', 'class'], ['ocean', 'sea'], true, false],
        layout: { 'text-field': name, 'text-font': FONT_ITALIC, 'text-size': ['interpolate', ['linear'], ['zoom'], 1, 10, 5, 14], 'text-letter-spacing': 0.12, 'text-max-width': 7 },
        paint: { 'text-color': C.labelWater, 'text-halo-color': C.halo, 'text-halo-width': 1 },
      },
      {
        id: 'place-state', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 4.5, maxzoom: 9,
        filter: ['==', ['get', 'class'], 'state'],
        layout: { 'text-field': name, 'text-font': FONT, 'text-size': 10.5, 'text-letter-spacing': 0.08, 'text-max-width': 8 },
        paint: { 'text-color': C.labelState, 'text-halo-color': C.halo, 'text-halo-width': 1 },
      },
      {
        id: 'place-town', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 8.5,
        filter: ['==', ['get', 'class'], 'town'],
        layout: { 'text-field': name, 'text-font': FONT, 'text-size': 11, 'text-max-width': 8 },
        paint: { 'text-color': C.labelCity, 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-city-minor', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 6.5,
        filter: ['all', ['==', ['get', 'class'], 'city'], ['>', ['coalesce', ['get', 'rank'], 99], 6]],
        layout: { 'text-field': name, 'text-font': FONT, 'text-size': 11.5, 'text-max-width': 8 },
        paint: { 'text-color': C.labelCity, 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-city', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 4.5,
        filter: ['all', ['==', ['get', 'class'], 'city'], ['>', ['coalesce', ['get', 'rank'], 99], 3], ['<=', ['coalesce', ['get', 'rank'], 99], 6]],
        layout: { 'text-field': name, 'text-font': FONT, 'text-size': 12, 'text-max-width': 8 },
        paint: { 'text-color': C.labelCity, 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-city-major', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 3,
        filter: ['all', ['==', ['get', 'class'], 'city'], ['<=', ['coalesce', ['get', 'rank'], 99], 3]],
        layout: { 'text-field': name, 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10.5, 8, 14], 'text-max-width': 8 },
        paint: { 'text-color': C.labelCity, 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-country', type: 'symbol', source: 'omt', 'source-layer': 'place', maxzoom: 8,
        filter: ['==', ['get', 'class'], 'country'],
        layout: {
          'text-field': name,
          'text-font': FONT_BOLD,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['step', ['coalesce', ['get', 'rank'], 6], 11, 2, 10, 4, 9], 5, ['step', ['coalesce', ['get', 'rank'], 6], 16, 2, 14, 4, 12]],
          'text-letter-spacing': 0.06,
          'text-max-width': 7,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 6],
        },
        paint: { 'text-color': C.labelCountry, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
      },
    ],
  };
}
