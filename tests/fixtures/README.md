# Audiobook validation OGG fixture

`audiobook-validation.ogg` is a short synthetic Opus/Ogg tone generated locally
with FFmpeg 6.2.1 and libopus 1.5.2 using:

```sh
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i 'sine=frequency=440:duration=0.25' \
  -c:a libopus -f ogg audiobook-validation.ogg
```

It was generated for this test suite and is not copied from a recording or
other external copyrighted source. The fixture is used only as decoder input;
tests mutate/truncate copies to verify rejection of damaged streams.
