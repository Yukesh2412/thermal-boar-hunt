# Audio Asset Credits & Provenance

All rifle, reload, bolt, and brass-casing recordings added for the realistic
bolt-action audio pass are **CC0 1.0 Universal (Public Domain Dedication)**,
sourced from Freesound. They were trimmed, faded, level-adjusted, and encoded
to OGG Vorbis for web delivery from the public high-quality Freesound preview
files.

| File(s) | Source recording | Author | License |
| :--- | :--- | :--- | :--- |
| `rifle_shot_01.ogg`, `rifle_shot_02.ogg` | [Rifle Shots](https://freesound.org/people/bananplyte/sounds/452154/) — Sako 85 hunting rifle, two shot variants | bananplyte | CC0 1.0 |
| `rifle_shot_sub.ogg` | [Silenced Sniper Rifle](https://freesound.org/people/qubodup/sounds/182815/) — single suppressed shot variant | qubodup | CC0 1.0 |
| `rifle_shot_wild.ogg` | Derived from `rifle_shot_sub.ogg` (same source): pitched **+3 semitones** with rubberband and layered with 7 low-passed, alternating-pan echo copies of the same raw shot to create the approved open-field report. No synthetic bell/ting/crack layers. | qubodup (source) | CC0 1.0 |
| `shell_30_01.ogg`, `shell_30_02.ogg` | [.30 Shell Bouncing](https://freesound.org/people/Danwardvs/sounds/205126/) — two trimmed bounce takes (0.42–1.60 s and 2.84–4.25 s), HP 180 Hz / LP 7 kHz | Danwardvs | CC0 1.0 |
| `rifle_mag_out.ogg`, `rifle_mag_in.ogg` | [Reloading Sauer 404 mag.wav](https://freesound.org/people/moosegravy/sounds/431829/) — magazine release and insertion from a Sauer 404 bolt-action rifle | moosegravy | CC0 1.0 |
| `brass_casing_01.ogg`, `brass_casing_02.ogg` | [Brass bullet shell casing drop onto concrete](https://freesound.org/people/GrayJoy/sounds/210102/) — single casing bounce variants | GrayJoy | CC0 1.0 |
| `bolt_unlock.ogg`, `bolt_pull.ogg`, `bolt_lock.ogg` | [Mosin Nagant Bolt Action Cycle](https://freesound.org/people/Zott820/sounds/370345/) — bolt lift, extraction, and lock slices | Zott820 | CC0 1.0 |

## Audio lab / drafts

All temporary audition renders, rejected experiments (bell ping, source-excited
resonator ting, layered thumb/crack stacks, night-bed sequences), source
candidate previews, and the generator scripts live in `audio-lab/` at the repo
root. They are intentionally **outside `public/`** so they are kept for future
customization without being bundled into the game build. See
`audio-lab/README.md`.

## Existing / legacy files

- `bolt_cycle_hq.ogg` matches the duration of the Zott820 Mosin Nagant cycle
  preview and is kept as a legacy fallback (`bolt_cycle_hq.ogg` is no longer
  preloaded).
- `mag_reload_hq.wav`, `mag_reload.wav`, `bolt_chamber.wav`, and
  `rifle_fire.ogg` predate this audio pass and are retained but unused.
- The YouTube thermal-hunting compilation video referenced during research is
  copyrighted and none of its audio was reused.
