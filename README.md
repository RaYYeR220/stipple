# Stipple

A daily colour game for Reddit communities. Every day: five short cues written by players, one colour field, and everyone's dots.

## Credits & data

The house cues and the safe cue dictionary are built from open data. The details, the full
notices and the build steps are in [`tools/data/SOURCES.md`](tools/data/SOURCES.md).

- **Colour names**: the [xkcd colour survey](https://xkcd.com/color/rgb.txt) by Randall
  Munroe, dedicated to the public domain under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Many house-cue targets are
  its crowd-consensus colours.
- **Word list**: [SCOWL / English Speller Database](http://wordlist.aspell.net/),
  Copyright 2000-2026 by Kevin Atkinson, used under its permissive licence. The full notice
  is in `tools/data/SOURCES.md` and at the top of `src/server/content/words.ts`.
- **Blocklist**: the
  [List of Dirty, Naughty, Obscene, and Otherwise Bad Words](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words)
  (English), © 2012–2020 Shutterstock, Inc., licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modified: we use its single words
  and two-word phrases, derive regular word forms and add our own entries.

Stipple's own code and data are released under the MIT licence (see `LICENSE`).
