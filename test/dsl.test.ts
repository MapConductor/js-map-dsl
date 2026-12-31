import assert from 'node:assert/strict';
import test from 'node:test';
import { compileBlock, extraValue, parseMarkerData, parseCsv, runHandler, valueText, insertValues, sanitizeMarkdown, codeOf, clusterIconProviderOf, type ClusterIconSpec, type ElementDef, type MapViewDefinition, type MdNode } from '../src/index';

const mapViews: MapViewDefinition[] = [
  {
    name: 'MapLibreMapView',
    tag: 'mc-maplibre-map-view',
    client: 'x',
    designs: { namespace: 'MapLibreDesign', values: { OsmBrightJa: { $mc: 'MapLibreDesign', v: { id: 'osm-bright-ja' } } } },
    envParams: { apiKey: 'PUBLIC_KEY' },
  },
];
const where = { path: '/d/p.md', fenceLine: 10, defaultMapId: 'mc-map-0' };

test('compileBlock: map params (design, env), elements, bubbles, the program for the browser', () => {
  const block = [
    'MapLibreMapView {',
    '    cameraPosition = MapCameraPosition(position = (35.68, 139.76), zoom = 14)',
    '    mapDesign = MapLibreDesign.OsmBrightJa',
    '    var selected = null',
    '    Marker {',
    '        id = "a"',
    '        position = (35.68, 139.76)',
    '        icon = ImageIcon("./pin.png")',
    '        onClick { m -> selected = m }',
    '    }',
    '    if (selected != null) {',
    '        InfoBubble {',
    '            marker = selected',
    '            content { **{{ selected.id }}** }',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const c = compileBlock(block, where, { mapViews, env: { PUBLIC_KEY: 'k' }, resolveAsset: (p) => `/served/${p.slice(2)}` });
  assert.equal(c.mapId, 'mc-map-0');
  assert.deepEqual(c.mapParams.mapDesignType, { $mc: 'MapLibreDesign', v: { id: 'osm-bright-ja' } });
  assert.equal(c.mapParams.apiKey, 'k');
  assert.deepEqual(c.children.map((r) => r.name), ['Marker']);
  assert.equal(c.bubbles.length, 1);
  assert.equal(c.interactive, true);
  const shipped = JSON.stringify(c.shipped);
  assert.ok(shipped.includes('/served/pin.png') && !shipped.includes('./pin.png'), 'files as served');
  assert.ok(!shipped.includes('{{ selected.id }}'), 'bubble Markdown is not shipped');
});

test('compileBlock: an error names the file and the line in it', () => {
  assert.throws(() => compileBlock('MapLibreMapView {\n    Markr {}\n}', where, { mapViews }), /\/d\/p\.md:12:5: .*Markr/);
});

test('bubble Markdown: GitHub HTML only, values by the integration, the block as code', () => {
  const nodes: MdNode[] = [{ type: 'paragraph', children: [{ type: 'text', value: 'a {{ x.y }} b' }, { type: 'html', value: '<script>x</script><b>ok</b>' }] }];
  const out = insertValues(sanitizeMarkdown(nodes), (path) => ({ type: 'value', value: path }));
  assert.deepEqual(out[0]!.children!.map((n) => [n.type, n.value]), [['text', 'a '], ['value', 'x.y'], ['text', ' b'], ['html', '<b>ok</b>']]);
  assert.equal(codeOf('A {\n}\n').value, '```mapconductor\nA {\n}\n```');
});

test('MarkerClusterGroup clusterIcons: steps by minCount, the count as the label, one icon per count', () => {
  const elements: Record<string, ElementDef> = {
    MarkerClusterGroup: {
      tag: 'mc-marker-cluster-group',
      client: 'x',
      props: { id: 'string', clusterIcons: 'clusterIcons' },
      required: [],
      events: {},
      children: ['Marker'],
      mapScope: true,
    },
  };
  const block = [
    'MapLibreMapView {',
    '    MarkerClusterGroup {',
    '        clusterIcons = [',
    '            ClusterIcon(minCount = 10, icon = ImageIcon("./m.png", iconSize = 44.dp)),',
    '            ClusterIcon(minCount = 2, icon = ImageIcon("./s.png")),',
    '            ClusterIcon(minCount = 50, icon = DefaultMarkerIcon(fillColor = Color.Red, label = "")),',
    '        ]',
    '        Marker { id = "a"; position = (35.68, 139.76) }',
    '    }',
    '}',
  ].join('\n');
  const c = compileBlock(block, where, { mapViews, elements, resolveAsset: (p) => `/served/${p.slice(2)}` });
  const steps = c.children[0]!.params.clusterIcons as { minCount: number; icon: ClusterIconSpec }[];
  assert.deepEqual(steps.map((s) => s.minCount), [2, 10, 50]);
  assert.deepEqual(steps[1]!.icon, { kind: 'ImageIcon', imageUrl: '/served/m.png', options: { iconSize: 44 } });

  let made = 0;
  const provider = clusterIconProviderOf<{ n: number; spec: ClusterIconSpec | null }>(
    steps,
    (spec) => ({ n: ++made, spec }),
    () => ({ n: 0, spec: null }),
  );
  assert.equal(provider(1).n, 0, 'below every step: the default');
  assert.deepEqual(provider(3).spec, { kind: 'ImageIcon', imageUrl: '/served/s.png', options: { label: '3' } });
  assert.deepEqual(provider(12).spec, { kind: 'ImageIcon', imageUrl: '/served/m.png', options: { iconSize: 44, label: '12' } });
  assert.equal(provider(60).spec!.options.label, '', 'a label the block wrote stays');
  assert.equal(provider(12), provider(12), 'made once per count');

  assert.throws(
    () => compileBlock(block.replace('minCount = 2', 'minCount = 0'), where, { mapViews, elements }),
    /minCount is a number of markers/,
  );
});

test('HeatmapPoints states: a list of HeatmapPointState as plain points', () => {
  const elements: Record<string, ElementDef> = {
    HeatmapOverlay: { tag: 'mc-heatmap-overlay', client: 'x', props: { id: 'string' }, required: [], events: {}, children: ['HeatmapPoints'] },
    HeatmapPoints: { tag: 'mc-heatmap-points', client: 'x', props: { id: 'string', states: 'heatmapPointStates' }, required: [['states']], events: {} },
  };
  const block = [
    'MapLibreMapView {',
    '    HeatmapOverlay {',
    '        HeatmapPoints {',
    '            states = [',
    '                HeatmapPointState(position = (35.68, 139.76)),',
    '                HeatmapPointState((35.69, 139.77), 2.5),',
    '                HeatmapPointState(position = (35.70, 139.78), weight = 0.5, id = "p3"),',
    '            ]',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const c = compileBlock(block, where, { mapViews, elements });
  assert.deepEqual(c.children[0]!.children[0]!.params.states, [
    { position: { latitude: 35.68, longitude: 139.76 } },
    { position: { latitude: 35.69, longitude: 139.77 }, weight: 2.5 },
    { position: { latitude: 35.7, longitude: 139.78 }, weight: 0.5, id: 'p3' },
  ]);
  assert.throws(
    () => compileBlock(block.replace('HeatmapPointState(position = (35.68, 139.76))', 'HeatmapPointState(weight = 1.0)'), where, { mapViews, elements }),
    /position/,
  );
});

test('Marker extra { … }: named values as plain JSON, read as marker.extra.name', () => {
  const block = [
    'MapLibreMapView {',
    '    var selected = null',
    '    Marker {',
    '        id = "coit"',
    '        position = (37.8024, -122.4058)',
    '        extra {',
    '            name = "Coit Tower"',
    '            rating = 4.6',
    '            open = true',
    '            tags = ["view", "art"]',
    '            address {',
    '                city = "San Francisco"',
    '            }',
    '        }',
    '        onClick { marker -> selected = marker }',
    '    }',
    '    if (selected != null) {',
    '        InfoBubble {',
    '            marker = selected',
    '            content { **{{ selected.extra.name }}** {{ selected.extra.address.city }} }',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const c = compileBlock(block, where, { mapViews });
  const extra = { name: 'Coit Tower', rating: 4.6, open: true, tags: ['view', 'art'], address: { city: 'San Francisco' } };
  assert.deepEqual(c.children[0]!.params.extra, extra);

  // In the browser: the state the handler gets, its extra read through the integration.
  const state = { id: 'coit', extra };
  c.ctx.states = { read: (_k, s, prop) => (prop === 'extra' ? extraValue((s as typeof state).extra) : null), write: () => {} };
  const event = c.program.root.children[0]!.t === 'element' ? c.program.root.children[0]!.events[0]! : null;
  runHandler(event!, { k: 'state', kind: 'Marker', id: 'coit', ref: state }, c.ctx);
  assert.equal(valueText('selected.extra.name', c.ctx), 'Coit Tower');
  assert.equal(valueText('selected.extra.address.city', c.ctx), 'San Francisco');
  assert.equal(valueText('selected.extra.missing', c.ctx), '', 'a name the extra does not have shows nothing');

  assert.throws(() => compileBlock(block.replace('rating = 4.6', 'rating = 4.6\n            rating = 5'), where, { mapViews }), /rating is given twice/);
  assert.throws(() => compileBlock(block.replace('rating = 4.6', 'rating = MarkerAnimation.Drop'), where, { mapViews }), /extra holds/);
});

test('Markers { source }: a file, every marker\'s properties, events handing over the marker', () => {
  const elements: Record<string, ElementDef> = {
    MarkerClusterGroup: { tag: 'mc-marker-cluster-group', client: 'x', props: { id: 'string' }, required: [], events: {}, children: ['Marker', 'Markers'], mapScope: true },
  };
  const block = [
    'MapLibreMapView {',
    '    var selected = null',
    '    MarkerClusterGroup {',
    '        Markers {',
    '            source = "./stations.csv"',
    '            icon = DefaultMarkerIcon(fillColor = "#0ea5e9")',
    '            onClick { marker -> selected = marker }',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const c = compileBlock(block, where, { mapViews, elements, resolveAsset: (p) => `/served/${p.slice(2)}` });
  const markers = c.children[0]!.children[0]!;
  assert.equal(markers.tag, 'mc-markers');
  assert.equal(markers.params.source, '/served/stations.csv');
  assert.throws(() => compileBlock(block.replace('marker -> selected = marker', 'marker -> marker.radius = 3'), where, { mapViews, elements }), /Marker has no property "radius"/);
  assert.throws(() => compileBlock(block.replace('            source = "./stations.csv"\n', ''), where, { mapViews, elements }), /Markers needs source/);
});

test('parseMarkerData: GeoJSON points, CSV rows and JSON objects', () => {
  const geojson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', id: 7, geometry: { type: 'Point', coordinates: [139.76, 35.68] }, properties: { name: 'Tokyo' } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: {} },
    ],
  });
  assert.deepEqual(parseMarkerData(geojson, '/x/stations.geojson'), {
    markers: [{ id: '7', position: { latitude: 35.68, longitude: 139.76 }, extra: { name: 'Tokyo' } }],
    skipped: 1,
  });

  const csv = '\ufeffid,name,lat,lng,code,note\r\na1,"Shinjuku, West",35.69,139.70,012,"say ""hi""\nthere"\nb2,Nowhere,,,1,\n\n';
  assert.deepEqual(parseMarkerData(csv, '/x/s.csv?v=1'), {
    markers: [{ id: 'a1', position: { latitude: 35.69, longitude: 139.7 }, extra: { name: 'Shinjuku, West', code: '012', note: 'say "hi"\nthere' } }],
    skipped: 1,
  });

  const json = JSON.stringify([
    { name: 'A', latitude: 35, longitude: 139, rank: 1 },
    { name: 'B', position: { latitude: 36, longitude: 140 } },
    { name: 'C' },
  ]);
  assert.deepEqual(parseMarkerData(json, '/x/s.json'), {
    markers: [
      { id: null, position: { latitude: 35, longitude: 139 }, extra: { name: 'A', rank: 1 } },
      { id: null, position: { latitude: 36, longitude: 140 }, extra: { name: 'B' } },
    ],
    skipped: 1,
  });
  assert.deepEqual(parseCsv('a\tb\n1\t2', '\t'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => parseMarkerData('{"a":1}', '/x/s.json'), /GeoJSON object or an array/);
});
