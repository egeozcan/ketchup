# PSDs

What `tests/psd-fixtures.test.ts` opens. `everything.psd` is Ketchup's own: a
drawing with everything there can be in one, exported in Chrome (December 2026).
The block of its "Black and white", which Ketchup keeps as it comes, is that of
`fill_adjustments.psd` of the project below. All others are from the tests of
[psd-tools](https://github.com/psd-tools/psd-tools) (the folder
`tests/psd_files`, December 2026), unchanged, and were published there under the
MIT licence that is in `LICENSE`, "Copyright (c) 2019 Kota Yamaguchi". They were
made for those tests, of plain shapes and fills: files there that show a
photograph, or that the project keeps apart as others' work
(`third-party-psds`), aren't here, since nothing says that the licence covers
those.

| File | What it is for |
|---|---|
| `layer_mask_data.psd` | shapes whose masks have a density and a feather |
| `mask-density-layervectormask.psd` | densities of a layer's two masks, each apart |
| `mask-feather-fill-21.psd`, `mask-feather-user-21-vector-10.psd` | feathered masks, of a fill and of two kinds in one |
| `adjustment_clip_normal.psd`, `adjustment_clip_huesaturation.psd` | a layer clipped to an adjustment |
| `adjustment_clipping.psd`, `passthrough_fill_adjustment.psd` | adjustments clipped to a layer, and in groups |
| `clipping-mask4.psd` | shapes clipped to a group |
| `stroke-outer.psd`, `stroke-color-descriptors-gray.psd` | shapes with a line around them; the second in greyscale |
| `soft-light.psd`, `pass-through.psd` | modes |
| `16bit5x5.psd`, `32bit5x5.psb` | 16 and 32 bits per colour, the second as a PSB |
| `4x4_8bit_grayscale.psd`, `4x4_8bit_duotone.psd` | greyscale by its profile, and duotone |
| `north_america_newspaper.psd` | Adobe RGB |
| `noise-gradient-cmyk.psd` | CMYK |
| `artboard-duplicate.psd` | artboards, texts, shapes and smart objects |
| `everything.psd` | all that Ketchup writes: groups, clipped ones of both kinds, masks, six adjustments, one of Photoshop's, names in several scripts |
