/**
 * Colour words a cue may not use: a cue has to evoke its colour, not name it.
 *
 * Object nouns that happen to name a shade (lime, salmon, olive, rust, lavender,
 * coral, mustard, gold) stay allowed: they are the heart of the game. What is
 * banned is a word whose everyday meaning is the colour itself.
 */
const COLOUR_NAMES = [
  // Basic colour terms.
  'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'grey', 'gray',
  // Named shades.
  'teal', 'navy', 'beige', 'mauve', 'magenta', 'cyan', 'turquoise', 'maroon', 'violet', 'indigo', 'lilac', 'tan',
  'crimson', 'scarlet', 'ochre', 'ocher', 'sepia', 'khaki', 'aqua', 'azure', 'cerulean', 'cobalt', 'vermilion',
  'vermillion', 'fuchsia', 'chartreuse', 'burgundy', 'taupe', 'ecru', 'umber', 'sienna', 'puce', 'periwinkle',
  'cerise', 'carmine', 'viridian', 'ultramarine', 'aquamarine', 'celadon', 'russet', 'auburn',
  // Adjectives that only describe a colour.
  'tawny', 'verdant', 'roseate', 'rosy', 'ruddy', 'flaxen', 'dun', 'blond', 'blonde', 'brunette', 'redhead',
  // Colour names borrowed from other languages and heraldry.
  'rouge', 'noir', 'blanc', 'bleu', 'vert', 'verde', 'rojo', 'rosso', 'azul', 'blanco', 'gris', 'jaune', 'rosa',
  'gules', 'argent',
] as const;

/** Inflected and derived forms that still name the colour. */
const COLOUR_FORMS = [
  'reds', 'redder', 'reddest', 'reddish', 'redness', 'redden', 'reddened',
  'oranges', 'orangey', 'orangy', 'orangish',
  'yellows', 'yellower', 'yellowest', 'yellowish', 'yellowy', 'yellowness', 'yellowed',
  'greens', 'greener', 'greenest', 'greenish', 'greeny', 'greenness', 'greenery',
  'blues', 'bluer', 'bluest', 'bluish', 'blueish', 'bluey', 'blueness',
  'purples', 'purplish', 'purpley', 'purply',
  'pinks', 'pinker', 'pinkest', 'pinkish', 'pinky', 'pinkness',
  'browns', 'browner', 'brownest', 'brownish', 'browny', 'browned',
  'blacks', 'blacker', 'blackest', 'blackish', 'blackness', 'blacken', 'blackened',
  'whites', 'whiter', 'whitest', 'whitish', 'whiteness', 'whiten', 'whitened',
  'greys', 'greyer', 'greyest', 'greyish', 'greyness', 'greyed',
  'grays', 'grayer', 'grayest', 'grayish', 'grayness', 'grayed',
  'tans', 'tanned', 'teals', 'navies', 'beiges', 'mauves', 'magentas', 'cyans', 'turquoises', 'maroons',
  'violets', 'indigos', 'lilacs', 'crimsons', 'scarlets', 'ochres', 'khakis', 'aquas', 'burgundies',
  'blonds', 'blondes', 'brunettes', 'redheads', 'rosier', 'rosiest', 'ruddier',
] as const;

export const COLOUR_WORDS: Set<string> = new Set<string>([...COLOUR_NAMES, ...COLOUR_FORMS]);
