# Content sources

Stipple's house cues and its safe cue dictionary are built from the files in this folder:

```
npm run build:bank          # tools/build-bank.ts
```

It writes `src/server/content/bank.json`, `words.ts` and `blocked.ts`. Those outputs are
committed, and the build is deterministic, so re-running it on unchanged inputs gives no diff.

## Files and licences

| File | What it is | Source | Licence |
|---|---|---|---|
| `xkcd-rgb.txt` | 949 colour names with crowd-consensus hex values, from the xkcd colour survey (Randall Munroe, 2010) | <https://xkcd.com/color/rgb.txt>, downloaded 2026-12-07, header kept | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `words.txt` | Common English words: SCOWL/ESDB size 35 ("small"), US and British (-ise) spellings, variant level 1, diacritics stripped | <http://app.aspell.net/create?max_size=35&spelling=US&spelling=GBs&max_variant=0&diacritic=strip&special=hacker&download=wordlist&encoding=utf-8&format=inline>, downloaded 2026-12-07, licence header kept | SCOWL/ESDB licence (permissive, notice below) |
| `ldnoobw-en.txt` | The English "List of Dirty, Naughty, Obscene, and Otherwise Bad Words", © 2012–2020 Shutterstock, Inc. | <https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words> (file `en`), downloaded 2026-12-07 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), modified |
| `house-cues.json` | The curated house cues | Written for Stipple | MIT, as the rest of this repository |
| `vocab-extra.txt` | Colour vocabulary added to the dictionary | Written for Stipple | MIT |
| `blocked-extra.txt`, `blocked-bigrams.txt` | Additions to the blocklist, and innocent word pairs that combine badly | Written for Stipple | MIT |

The SCOWL/ESDB notice, which must travel with the word list (it is also repeated at the top
of the generated `words.ts`):

> Copyright 2000-2026 by Kevin Atkinson
>
> Permission to use, copy, modify, distribute, and sell any part of the English Speller
> Database (ESDB, previously known as SCOWLv2), or word lists created from it, is hereby
> granted without fee, provided that the above copyright notice appears in all copies and
> that both the above copyright notice and this notice appear in supporting documentation.
> Kevin Atkinson makes no representations about the suitability of this database for any
> purpose. It is provided "as is" without express or implied warranty.

The LDNOOBW list is used under the Creative Commons Attribution 4.0 International licence
(<https://creativecommons.org/licenses/by/4.0/>), with changes: only its single words and
two-word phrases are read (longer phrases cannot fit a two-word cue), regular word forms are
derived from it, and our own entries are added. The result ships as `src/server/content/blocked.ts`.

## House cues

Each entry in `house-cues.json` names its target colour one of two ways:

- **`"xkcd": "<name>"`, crowd consensus.** The hex comes from `xkcd-rgb.txt`: the survey's
  consensus colour for that name, from hundreds of thousands of answers. The cue drops the colour word
  ("avocado green" → *avocado*, "fire engine red" → *fire truck*, "robin egg blue" → *robin egg*).
- **`"hex": "#rrggbb"`, curated.** Picked by hand where xkcd has no entry for the object, and
  checked against neighbouring xkcd names. Curated values are also used where the xkcd value
  would make an unfair or broken target:
  - *banana*: xkcd's very pale banana lands on the same field point as *lemon*; the curated
    value is the warmer yellow of a banana skin.
  - *grape*, *eggplant*: the plain xkcd entries are too grey to sit on the field, so the
    targets come from xkcd's "grape purple" and "eggplant purple".
  - *rose*, *orchid*, *amethyst*, *heather*, *bruise*: the xkcd entries (where they exist) are
    too muted for the field; the curated values keep the hue with more colour.
  - *apple*: xkcd's "apple" is apple green; most people picture a red apple, so the target is
    red and the green readers form the visible split.
  - *tea* is left out: xkcd's "tea" is green, but most people picture brown tea.

The build applies these rules:

- **On the field.** The field holds only saturated colours, so a target is projected to its
  nearest field point, and a cue is dropped if the OKLab distance between its colour and
  that point exceeds 0.06 (greys, dull browns).
- **Distinct within a tier.** Two cues of the same tier must be at least ΔE 0.03 apart.
- **Spread.** No 30° hue window holds more than 15% of the bank, and each third of the
  field's height (pale, mid, deep) holds at least 15%. These are checked by the tests.
- **Writable.** Every cue is one or two lower-case dictionary words, at most 24 characters,
  with no colour word, no brand, character or franchise, and nothing political or religious.

Tiers set the difficulty:

1. **One object, one colour, near-universal**: *banana*, *lime*, *tomato*, *sapphire*.
2. **Familiar but variable or subtler**: *moss*, *terracotta*, *peach*, *old denim*, *glow stick*.
3. **Evocative, ambiguous or divisive**: *sea*, *dentist office*, *storm cloud*, *old money*.
   Tier 3 is where the crowd splits, and the split is part of the reveal.

Within each tier the bank is stored in rotation order: the cues are walked in hue order with
a golden-ratio stride, so any three consecutive cues of a tier sit far apart on the wheel and
a day that draws several cues from one tier never repeats a colour.

## Safe cue dictionary

`words.ts` holds SCOWL size 35 (lower-case words of two or more letters, about 39,700) plus
`vocab-extra.txt`, minus the colour words in `src/server/content/colours.ts` and minus
anything blocked. `blocked-extra.txt` supports exact words with their regular forms
(-s, -es, -ed, -d, -ing), `stem*` prefixes, `*root*` substrings for the strongest profanity,
and `!word` exceptions for innocent words a rule would catch (*wristwatch*, *spices*,
*heroine*). Cue checks also block two words that spell a blocked word once joined
("tea bagging") and the pairs in `blocked-bigrams.txt` ("camel toe").
