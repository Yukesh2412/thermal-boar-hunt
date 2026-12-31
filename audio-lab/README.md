# Audio Lab — preserved drafts & generators

This folder keeps every temporary draft and experiment from the suppressed
rifle audio pass so they can be auditioned or customized later. It lives
**outside `public/`**, so nothing here is bundled into the game build.

## Layout

- `audition.html` — local audition page (sections 1–9) showing all drafts and
  the approved direction. Serve this folder over HTTP to listen:
  `python3 -m http.server 8765 --bind 127.0.0.1` then open `audition.html`.
  (Note: the page references sibling audio in `drafts/`.)
- `drafts/` — all rendered OGG variants, 48 kHz WAV intermediates, waveform
  PNGs, and the approved dry sequence previews.
- `candidates/` — raw Freesound candidate MP3s and search/metadata JSON used
  during research.
- `scripts/` — Python stdlib + ffmpeg generators:
  - `make_preview.py` — shared decode/filter/mix helpers and first previews.
  - `make_suggested.py` — layered shot/reload sequences with the `.30` shell
    takes and optional night bed (earlier direction; superseded).
  - `make_ting.py` — rejected source-excited metallic ting experiments.
  - `make_wild.py` — RAW-only pitch/echo variants and dry sequences (the
    approved `+3 st balanced echoes` recipe lives here).
  - `export_game_assets.py` — exports the approved production assets into
    `public/sfx/` (`rifle_shot_wild.ogg`, `shell_30_01.ogg`,
    `shell_30_02.ogg`).

## Status of the direction

**Approved (in game):** RAW `rifle_shot_sub.ogg` only → +3 semitone pitch →
7 balanced open-field echoes, baked into `public/sfx/rifle_shot_wild.ogg`.
Full sequence preview: `drafts/wild_sequence_high3_echo_balanced_dry.ogg`
(shot, bolt, `.30` shell, 2.2 s reload, shot 2; **dry**, no ambience).

Alternate kept for later customization:
`drafts/wild_sequence_high45_echo_wide_dry.ogg` (+4.5 st, wider echoes).

**Rejected / reference only:** bell ping, source-excited resonator ting,
synthetic crack, thump, impact synth, and night-ambience-baked gun sequences.
Night crickets/wind belong to the separate environment layer
(`public/sfx/night_crickets.ogg`), not the weapon mix.

## Re-rendering

Requires `ffmpeg` (with `libvorbis` and the `rubberband` filter). From the
repo root:

```bash
python3 audio-lab/scripts/export_game_assets.py
```

See `public/sfx/CREDITS.md` for source attribution/licences (all CC0).
