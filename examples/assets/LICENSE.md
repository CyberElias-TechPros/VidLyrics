# Moonbot sample artwork license

`moonbot.png` is an original pixel-style character created for the VidLyrics sample project by the VidLyrics contributors. It was drawn algorithmically by `draw_moonbot.py` using only the Python standard library; no third-party artwork, character, logo, or font was traced or included.

The artwork and its regeneration script are dedicated to the public domain under **CC0 1.0 Universal**. You may copy, modify, redistribute, and use them commercially without attribution. A copy of the license text is available at <https://creativecommons.org/publicdomain/zero/1.0/>.

The project generator is `examples/generate-moonbot-project.ts`. Regenerate the PNG and sample project from the repository root with:

```sh
python examples/assets/draw_moonbot.py
./node_modules/.bin/vite-node examples/generate-moonbot-project.ts
```

The `.vidlyricsproject` stores an asset manifest and references the PNG by content hash; it does not embed the image bytes. Import `moonbot.png` into the same browser's local art library before opening the project to see the character immediately.
