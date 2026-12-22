# The Cat Clearly Did Not Knock Over That Mug

[![make.fun bounty](https://img.shields.io/badge/make.fun-u--bryanphan--the--cat--clearly--did--not--knock--over--that--f5637f22-2e8f86)](https://make.fun/bounty/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22)
[![repo](https://img.shields.io/badge/github-rma--wav%2Fcat--mug--20261223-black)](https://github.com/rma-wav/cat-mug-20261223)

Entry for the make.fun bounty
[`u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22`](https://make.fun/bounty/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22).

One square picture, drawn entirely from code: a ginger tabby sits bolt
upright beside a freshly tipped teal mug, coffee pooling across the rug.
Enormous dilated eyes stare straight at the viewer, brows raised, mouth a
tiny shocked "o", halo tilted, one paw still suspiciously close to the
mug — just being withdrawn, obviously. It was merely pointing at the mess.

## How it works

`main.ts` is a self-contained Node program with no dependencies and no
image assets:

- A small signed-distance-field (SDF) rasterizer paints every shape —
  cat, mug, spill, rug, crooked picture frame — with antialiased edges
  onto a 1024×1024 canvas.
- A hand-written PNG encoder (CRC32 + `node:zlib` DEFLATE) writes the
  final file.
- Output is fully deterministic: same code, same pixels, every run.

## Run

Requires Node.js 22+ (native TypeScript type stripping).

```sh
node main.ts
```

This writes `entry.png` (1024×1024) into `$MAKEFUN_OUTPUT_DIR`
(default `/output`). To render somewhere else:

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
