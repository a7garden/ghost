# Terminal symbols

`symbols-nerd-font-mono.woff2` is the regular `SymbolsNerdFontMono-Regular.ttf` from the [Nerd Fonts v3.5.1 Symbols Only archive](https://github.com/ryanoasis/nerd-fonts/releases/tag/v3.5.1), converted to WOFF2 without subsetting or redrawing glyphs. The terminal's CSS uses it only for private-use characters. Upstream and icon-source notices ship in [`public/licenses/nerd-fonts-symbols/`](../../../public/licenses/nerd-fonts-symbols/).

To reproduce, extract `NerdFontsSymbolsOnly.tar.xz` (SHA-256 `01172f37db8543edb102e5cb5c64101c9f4686630804d49b419aa07b23a69996`) and run:

```sh
uvx --from fonttools==4.60.2 --with brotli==1.2.0 fonttools ttLib.woff2 compress \
  SymbolsNerdFontMono-Regular.ttf -o symbols-nerd-font-mono.woff2
```

The TTF SHA-256 is `fe471e538392f51910faab985fa8e192a39dd3426125edd15b71b3680df0e749`; the WOFF2 SHA-256 is `b9e4e6812ea40d1a4679ecc349a74d38792acc8382f235c30b69a820bfef4109`.
