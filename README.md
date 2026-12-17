# Score Player

Open a MusicXML score in the browser, select notes or bars, and play or loop them with piano, guitar or wind sounds.

It is a static site with no build step and no server. The score is read and engraved in the browser and is never uploaded. Only the engraver and the instrument samples are downloaded from public CDNs.

## How to use

### Open a score

- The page opens on Liszt's *Sposalizio* (`examples/161.01_Sposalizio.musicxml`). *Example* reloads it.
- To open your own score, use *Load score* or drag a file onto the page. It accepts `.musicxml`, `.xml`, compressed `.mxl`, MEI and ABC.

### Select

- **Click a note** to select it.
- **Shift-click** another note to select everything between the two.
- **⌘/Ctrl-click** to add or remove single notes.
- **Drag** a box around notes.
- **Click inside a bar**, away from the notes, to select the bar. **Shift-click** another bar to select a range.
- Or type a range in the *Bars* boxes and press *Select*.
- **Esc** or *Clear* removes the selection.

### Play

- **Play** (or `Space`) plays the selection, or the whole piece if nothing is selected. Press it again to pause.
- **Repeat** (or `R`) loops the selection, or the whole piece, without a gap.
- **Double-click** a note, or a point in a bar, to play from there to the end of the piece. This never loops and leaves your selection as it was. Press **Stop** (or `S`), then Play, to go back to the selection.
- **Selected notes only:** with notes selected, choose between hearing just those notes and hearing everything that sounds in the same span.
- **Tempo** runs from 25% to 200% and can be changed while playing. **Volume** sets the overall level.
- Written repeats are played. Tied notes sound once. Notes light up as they sound.

### Pedal

The *Pedal* menu controls the sustain pedal for parts played with a piano sound. Other sounds always play notes at their written length.

- **Auto** (default): holds each note and changes pedal at every new note in the lowest staff and at every bar line. Notes ring into each other, but the pedal clears when the bass moves, which suits most piano music. A note can ring for at most 8 seconds beyond its written length.
- **Score:** uses only the pedal marks written in the file (*Ped.* … *✱*). Many files have few or none. If there are none, the status line says so.
- **Off:** every note stops at its written length.

The pedal changes only how long notes sound. Notes still light up for their written length, and when a loop restarts, notes ringing past the loop point are cut off.

### Follow and view

- **Follow** scrolls the score one line at a time as it plays. If you scroll away yourself, following pauses. After 3 seconds without scrolling, it returns to the music being played.
- **Chord labels:** when a file stacks several labels on one beat, they are spread out into a readable row. Untick *Chord labels* to hide them.
- **Zoom** with the − and + buttons, or the `-` and `+` keys.
- **Themes:** click the title to switch between Academic (default) and NiGHTS, the palettes from the Pitch Visualiser.

### Sounds per part

The *Parts* panel lists each instrument in the score. Choose its sound, or mute it:

- **Piano:** grand piano, a lighter piano or electric piano.
- **Guitar:** nylon, steel, clean electric or jazz.
- **Woodwinds:** piccolo, flute, recorder, oboe, cor anglais, clarinet, bassoon, soprano, alto, tenor and baritone sax.
- **Brass:** trumpet, horn, trombone or tuba.

Each part starts with a sound guessed from its name or MIDI program. *Set all parts to…* changes every part at once.

### Keys

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `R` | Repeat on / off |
| `S` | Stop |
| `Esc` | Clear selection |
| `+` / `-` | Zoom |

## Run locally

ES modules don't load from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

1. Commit and push to a **public** GitHub repository, with `main` as the default branch:
   ```bash
   git add -A
   git commit -m "Score player"
   git remote add origin https://github.com/<your-username>/score-player.git
   git push -u origin main
   ```
2. On GitHub, open **Settings → Pages**. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Open the **Actions** tab in the row of tabs at the top of the repository (Code, Issues, Pull requests, **Actions**, …). Select **Deploy to GitHub Pages**, then click **Run workflow** on `main`. This first run is needed because the first push happened before Pages was switched on.
4. When the run shows a green tick, the site is live at `https://<your-username>.github.io/score-player/`.

After that, **every push to `main` redeploys the site automatically**, usually within a couple of minutes. If a deploy fails, the previous version stays live, and the Actions tab shows a red ✗. If your browser shows an old version, press ⌘⇧R.

If there is no Actions tab, go to **Settings → Actions → General**, allow all actions, and save.

The site works from a project subpath such as `/score-player/`, because every path is relative. If you'd rather not use Actions, choose **Deploy from a branch** with `main` and `/ (root)` in step 2 instead. The `.nojekyll` file makes Pages serve the files as they are.

## How it works

| File | Role |
|---|---|
| `js/score.js` | Loads [Verovio](https://www.verovio.org/) (WebAssembly), engraves the score to SVG and builds the playback model from Verovio's timemap: parts, bars, note events with ties merged, bars in performance order with repeats written out, and pedal intervals. |
| `js/player.js` | A lookahead scheduler on the Web Audio clock. It handles seamless loops and tempo changes. |
| `js/instruments.js` | Sampled instruments from [smplr](https://github.com/danigb/smplr): the Splendid Grand Piano, plus General MIDI soundfonts for guitar and winds. Wind samples are looped so long notes sustain. |
| `js/app.js` | The UI, selection, playback controls, highlighting, follow and file handling. |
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
- `examples/161.01_Sposalizio.musicxml`: Liszt's *Sposalizio*, a MuseScore.com community transcription (score 4907975).
