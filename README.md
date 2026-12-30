# @mapconductor/js-map-dsl

The map DSL of MapConductor's Markdown: a ```` ```mapconductor ```` code block that becomes a map.

```mapconductor
MapLibreMapView {
    cameraPosition = MapCameraPosition(position = (35.6812, 139.7671), zoom = 14)
    Marker { position = (35.6812, 139.7671); icon = DefaultMarkerIcon(label = "駅") }
}
```

This package is the part every site integration shares:

- the language: its parser and AST;
- its elements and value types (named as on Android);
- the build-time check of every name in every branch;
- the evaluation: vars, `if` and handlers. The browser runs the same code.
- the Markdown of the bubbles: only the HTML GitHub shows, plus `{{ var.path }}` values;
- `compileBlock`: one block, from source to what an integration writes.

How a block is written into a page is the integration's job:

- [astro-sdk](https://github.com/MapConductor/astro-sdk) writes Custom Elements.
- [docusaurus-sdk](https://github.com/MapConductor/docusaurus-sdk) writes MDX elements drawn with react-sdk.

The language itself is described in astro-sdk's `MAP_DSL.md`.
