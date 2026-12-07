# Stipple

Stipple is a daily colour game for Reddit communities. Each day there are five short cues, such as "banana" or "old brass": house cues, plus up to three community cues a day once they've been read in the Fresh round. You drop a dot where you think each cue lives on a field of colour. When you lock a guess, the target appears and the community's dots stipple in around it, so you can see how everyone else read the same word. Over the days, every revealed dot paints the community's shared field, and the post shows how much of it is painted so far ("N% of the field painted").

## How to play

1. Open the day's Stipple post in the subreddit and press **Play today's five**.
2. For each cue, press and drag on the colour field. A loupe shows the colour under your finger and its name. Release to drop your dot.
3. Press **Lock in**. You get one dot per cue, and it can't be changed.
4. The target appears, along with your match percentage and where everyone else landed. When the crowd divides between two readings, the game says so ("The crowd split").
5. After the fifth cue you get a result card: your score out of 500, your percentile, and your streak.
6. From there you can leave a cue, play fresh cues from other players, or post your score to the comments.

On a keyboard, the arrow keys move the dot, Shift moves it faster, and Enter locks it.

## Daily content

A new palette is posted automatically every day at 00:00 UTC. Difficulty rises through the week: Monday is the gentlest, and the weekend is the hardest.

- House cues are curated by us, with targets taken from a crowd-sourced colour survey.
- Community cues are written by players. Anyone can leave a cue after playing: you are dealt three colours, pick one, and describe it in one or two plain words. Basic colour words (red, blue, teal and so on) are not allowed.
- New community cues appear in the Fresh round first. The ones the crowd reads most clearly are promoted into upcoming daily palettes, up to three a day.
- Moderators can feature or remove cues at any time.

## Community features

- **Cue credits.** A community cue shows "cue by u/name" with the author's avatar. House cues are labelled as such.
- **Cuegivers leaderboard (weekly).** When someone plays your cue in a daily palette, you earn the match they scored on it. The board starts over each week (ISO weeks, UTC).
- **Daily leaderboard.** The day's scores, ranked. Only palettes finished on their own day count.
- **Streak flair.** Optionally show your streak as user flair in the subreddit. It is off until you turn it on.
- **Pinned comment.** Each daily post has one pinned comment. Your score is posted as a reply to it, as you, only when you tap **Post my score as u/yourname**. The exact text is shown above the button first: the day, your total and an emoji strip that gives away no answers.
- **The Atlas.** Every cue that has run is placed where the community put it, so it grows into the community's own colour dictionary. Tap a word to see its crowd, its target, its author and its date.
- **The community painting.** The shared field that every revealed dot adds to.

Every daily post stays playable after its day. A streak counts only when you finish that day's palette on that UTC day. Dots placed after a day has ended count for your own score only: they never join that day's crowd, its leaderboard or the painting. An earlier day's post says so, and links to today's post.

## For moderators

Install Stipple from the Reddit developer platform on the subreddit you moderate. Installing creates the first daily post and a pinned comment on it. After that, a post and its pinned comment appear every day at 00:00 UTC. If that run fails, it is retried every hour until the post and its pinned comment are up.

- Menu item **Stipple: post today's palette** (subreddit menu, moderators only) posts today's palette now if it isn't up yet. It does nothing if the post already exists.
- The **mod desk** is inside the game for moderators. It lists pending and flagged community cues, and you can approve, feature, remove or restore them. You can also add a house cue by choosing a colour, writing the cue and setting its difficulty tier.
- Players can flag a cue from its card. Once it reaches the flag limit, it is pulled from the Fresh round until a moderator reviews it.

Subreddit settings:

| Setting | Default | What it does |
|---|---|---|
| `minPlays` | 5 | Fresh-round dots a community cue needs before it can be featured |
| `requireApproval` | off | Feature community cues only after a moderator approves them |
| `flagLimit` | 3 | Flags that pull a community cue from the Fresh round for review |

## Fair play and privacy

- The target colour stays on the server until you lock your guess, and the server computes every score.
- One dot per cue. A locked guess can't be edited.
- Stipple stores, per subreddit: your Reddit user id and username (for credit and leaderboards); your dots, scores and streak; the cues you write; the cues you flag; whether you turned on streak flair; which days you posted your score to the comments; a cached copy of your avatar URL; and a cached check of whether you moderate the subreddit (refreshed every 10 minutes). Colours dealt to you for a cue, and daily counters, expire on their own.
- Your progress through a palette (started, each dot, finished with the total) is reported to Reddit's own Devvit analytics (Journeys).
- Stipple uses no external services. Fetch Domains: none.

## Credits and data

The house cues and the safe cue dictionary are built from open data. The details, the full notices and the build steps are in [`tools/data/SOURCES.md`](tools/data/SOURCES.md).

- **Colour names**: the [xkcd colour survey](https://xkcd.com/color/rgb.txt) by Randall Munroe, dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Many house-cue targets are its crowd-consensus colours.
- **Word list**: [SCOWL / English Speller Database](http://wordlist.aspell.net/), Copyright 2000-2026 by Kevin Atkinson, used under its permissive licence. The full notice is in `tools/data/SOURCES.md` and at the top of `src/server/content/words.ts`.
- **Blocklist**: the [List of Dirty, Naughty, Obscene, and Otherwise Bad Words](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words) (English), © 2012–2020 Shutterstock, Inc., licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modified: we use its single words and two-word phrases, derive regular word forms and add our own entries.
- **Fonts**: Fraunces and Figtree, under the [SIL Open Font License 1.1](https://openfontlicense.org/). The licence texts are in `src/client/fonts/`.

## Development

Requires Node 24 or newer.

```
npm install
npm run dev:local   # local server with in-memory data
npm test
npm run build
npx devvit upload
```

## Licence

MIT. See `LICENSE`.
