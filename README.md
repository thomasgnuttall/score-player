# Score Player

Open a MusicXML score in the browser, select notes or bars, and play or loop them with piano, guitar or wind sounds.

It is a static site with no build step and no server. The score is read and engraved in the browser and is never uploaded. Only the engraver and the instrument samples are downloaded from public CDNs.

## Features

- **Open scores:** `.musicxml`, `.xml`, compressed `.mxl`, plus MEI and ABC. Use *Load score* or drag a file onto the page. The page opens on Liszt's *Sposalizio* (`examples/161.01_Sposalizio.musicxml`), which *Example* reloads.
- **Sounds per part:** grand piano, electric piano, nylon, steel, clean and jazz guitar, woodwinds (piccolo, flute, recorder, oboe, cor anglais, clarinet, bassoon, saxophones) and brass (trumpet, horn, trombone, tuba). Each part gets a default from its name or MIDI program. You can change it or mute the part.
- **Selection:**
  - Click a note to select it.
  - Shift-click another note to select everything between the two.
  - ⌘/Ctrl-click to add or remove single notes.
  - Drag a box around notes.
  - Click inside a bar, away from the notes, to select the bar. Shift-click another bar to select a range.
  - Type a bar range in the *Bars* boxes.
- **Playback:**
  - Play plays the selection, or the whole piece if nothing is selected. *Repeat* loops it without a gap.
  - With notes selected, *Selected notes only* chooses between hearing just those notes and hearing everything that sounds in the same span.
  - Tempo runs from 25% to 200% and can be changed while playing.
  - *Pedal* (piano sounds only):
    - *Auto*, the default, holds notes and changes pedal with each new note in the lowest staff and at every bar line.
    - *Score* uses the pedal marks written in the file.
    - *Off* plays notes at their written length.
  - *Follow* scrolls one line at a time. If you scroll away, it waits for 3 seconds without scrolling, then returns to the music being played.
  - Written repeats are played. Tied notes sound once.
  - Notes light up as they sound, and the score scrolls to follow.
- **Chord labels:** labels stacked on the same beat are spread into a readable row. *Chord labels* hides them.
- **Themes:** two palettes from the Pitch Visualiser, Academic (default) and NiGHTS. Click the title to switch.
- **Keys:** `Space` play/pause, `R` repeat, `S` stop, `Esc` clear selection, `+`/`-` zoom.

## Run locally

ES modules don't load from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

1. Push this repository to GitHub, with `main` as the default branch.
2. In the repository, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. The workflow in `.github/workflows/pages.yml` deploys on every push to `main`. You can also run it by hand from the Actions tab.

The site works from a project subpath such as `https://<user>.github.io/score-player/`, because every path is relative.

If you'd rather not use Actions, choose **Deploy from a branch** with `main` and `/ (root)` instead. The `.nojekyll` file makes Pages serve the files as they are.

## How it works

| File | Role |
|---|---|
| `js/score.js` | Loads [Verovio](https://www.verovio.org/) (WebAssembly), engraves the score to SVG and builds the playback model from Verovio's timemap: parts, bars, note events with ties merged, and bars in performance order with repeats written out. |
| `js/player.js` | A lookahead scheduler on the Web Audio clock. It handles seamless loops and tempo changes. |
| `js/instruments.js` | Sampled instruments from [smplr](https://github.com/danigb/smplr): the Splendid Grand Piano, plus General MIDI soundfonts for guitar and winds. Wind samples are looped so long notes sustain. |
| `js/app.js` | The UI, selection, highlighting and file handling. |
| `js/themes.js` | The colour themes. |

Library versions are pinned in `js/score.js` (Verovio 6.4.1) and `js/instruments.js` (smplr 1.3.0).

## Limitations

- Playback is sample-based MIDI. Dynamics, articulations, ornaments, grace-note timing and fermatas are not performed. Every note plays at one velocity.
- Tempo follows the tempo markings in the file. Scores without a marking play at Verovio's default of 120 bpm.
- First visit: the engraver is about 7 MB, and each instrument downloads its samples the first time it is used. After that the browser caches them. Downloads start while the page loads, and the score's sounds are preloaded, so Play starts at once.
- Percussion and unpitched parts are skipped.
- MusicXML exported from different notation programs varies. If a file renders oddly, try re-exporting it, or check it against the Verovio editor.

## Third-party code and samples

- Verovio: LGPL-3.0.
- smplr: MIT.
- Instrument samples:
  - General MIDI soundfonts (MusyngKite / FluidR3) from `gleitz/midi-js-soundfonts`.
  - Splendid Grand Piano from `smpldsnds`.
  - Check their licences before any commercial use.
- `examples/161.01_Sposalizio.musicxml` is a MuseScore.com community transcription (score 4907975) of Liszt's *Sposalizio*. The music is public domain, but check the transcription's licence before publishing this repository. The file's internal title and composer fields say "Nocturne No. 1" by Fauré; its printed credits are correct.
