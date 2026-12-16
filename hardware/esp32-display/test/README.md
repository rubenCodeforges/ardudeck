# Page check against the desktop preview

`render-scene.cpp` draws all 24 pages on the host with the board's own drawing code and the
preview's reference values, as PPM files:

```sh
c++ -O2 -std=c++17 test/render-scene.cpp -o /tmp/render-scene && mkdir -p /tmp/pages && /tmp/render-scene /tmp/pages
```

On a board, `#AD SHOT <page> sample` over USB returns the same picture as raw RGB565, so both can be
compared with a render of the preview.

After a change to the preview art run `tools/make-pages.py`. After a change to a preview binder
(`instrument-displays/depth/binders/*.ts`) make the same change in `src/scene-binders.inc`.
