import assert from 'node:assert/strict';
import test from 'node:test';
import { compileBlock, insertValues, sanitizeMarkdown, codeOf, type MapViewDefinition, type MdNode } from '../src/index';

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
