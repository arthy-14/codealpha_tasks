/**
 * FreshMart Comprehensive Dynamic Search Engine
 * Matches dynamically against all active SQLite product rows with:
 * - Case-insensitive partial & multi-word matching across name, category, brand, description, origin, unit
 * - Singular/plural morphological normalization
 * - Common grocery spelling variations & Indian supermarket synonyms
 * - Bounded typo tolerance (Levenshtein distance) against actual catalog words
 * - Relevance scoring (never fabricates results)
 */

const SPELLING_AND_SYNONYMS = {
  yoghurt: ['yogurt', 'curd', 'dahi'],
  yogurt: ['yoghurt', 'curd', 'dahi'],
  yogourt: ['yogurt', 'curd'],
  curd: ['dahi', 'yogurt'],
  dahi: ['curd', 'yogurt'],
  veggie: ['vegetable', 'vegetables'],
  veggies: ['vegetable', 'vegetables'],
  veg: ['vegetable', 'vegetables'],
  vegetable: ['vegetables', 'veggie', 'veggies'],
  vegetables: ['vegetable', 'veggie', 'veggies'],
  staple: ['rice', 'dal', 'dals', 'staples', 'atta', 'flour'],
  staples: ['rice', 'dal', 'dals', 'staple', 'atta', 'flour'],
  dal: ['dals', 'lentil', 'lentils', 'toor', 'moong', 'masoor', 'chana', 'urad'],
  dals: ['dal', 'lentil', 'lentils', 'toor', 'moong', 'masoor', 'chana', 'urad'],
  daal: ['dal', 'dals', 'lentil'],
  lentil: ['lentils', 'dal', 'dals', 'masoor', 'moong', 'toor'],
  lentils: ['lentil', 'dal', 'dals', 'masoor', 'moong', 'toor'],
  chawal: ['rice', 'basmati', 'sona'],
  basmathi: ['basmati'],
  basmati: ['basmathi'],
  masuri: ['masoori'],
  masoori: ['masuri'],
  atta: ['flour', 'wheat', 'chakki'],
  flour: ['atta', 'besan', 'wheat'],
  biscuit: ['biscuits', 'cookie', 'cookies'],
  biscuits: ['biscuit', 'cookie', 'cookies'],
  cookie: ['cookies', 'biscuit', 'biscuits'],
  cookies: ['cookie', 'biscuit', 'biscuits'],
  chilli: ['chili', 'chillies', 'mirch'],
  chillies: ['chilli', 'chili', 'mirch'],
  chili: ['chilli', 'chillies', 'mirch'],
  mirch: ['chilli', 'chili', 'pepper'],
  pyaz: ['onion', 'onions'],
  aloo: ['potato', 'potatoes'],
  palak: ['spinach'],
  bhindi: ['okra'],
  dhania: ['coriander'],
  pudina: ['mint'],
  adrak: ['ginger'],
  lahsun: ['garlic'],
  haldi: ['turmeric'],
  jeera: ['cumin'],
  elaichi: ['cardamom'],
  dalchini: ['cinnamon'],
  namkeen: ['snacks', 'bhujia', 'boondi', 'khakhra', 'sev'],
  chai: ['tea', 'masala'],
  kaapi: ['coffee'],
  dishwash: ['dish', 'soap', 'dishwashing'],
  dishwashing: ['dish', 'soap', 'dishwash'],
  detergents: ['detergent', 'laundry'],
  laundry: ['detergent', 'fabric', 'clothespins'],
  cleaner: ['soap', 'detergent', 'sponge', 'sponges', 'floor', 'glass'],
  cleaning: ['soap', 'detergent', 'sponge', 'sponges', 'towels', 'mop', 'broom'],
  beverage: ['beverages', 'juice', 'tea', 'coffee', 'water', 'lassi'],
  beverages: ['beverage', 'juice', 'tea', 'coffee', 'water', 'lassi'],
  drink: ['juice', 'tea', 'coffee', 'beverages', 'water'],
  drinks: ['juice', 'tea', 'coffee', 'beverages', 'water'],
  bakery: ['bread', 'sourdough', 'croissant', 'baguette', 'muffins', 'buns', 'bagels', 'pita', 'rusk', 'pizza'],
  dairy: ['milk', 'cheese', 'yogurt', 'butter', 'paneer', 'curd', 'cream', 'dairy'],
  snack: ['snacks', 'chips', 'cookies', 'popcorn', 'almonds', 'cashews', 'namkeen'],
  snacks: ['snack', 'chips', 'cookies', 'popcorn', 'almonds', 'cashews', 'namkeen'],
  nut: ['nuts', 'almonds', 'cashews', 'pistachios', 'walnuts', 'peanuts'],
  nuts: ['nut', 'almonds', 'cashews', 'pistachios', 'walnuts', 'peanuts'],
  tissue: ['tissues', 'paper', 'towels', 'toilet'],
  tissues: ['tissue', 'paper', 'towels', 'toilet'],
  household: ['soap', 'towels', 'detergent', 'sponges', 'broom', 'mop', 'foil', 'batteries']
};

function expandTokenVariants(rawToken) {
  const token = rawToken.toLowerCase().trim();
  if (!token) return [];

  const variants = new Set([token]);

  if (token.endsWith('ies') && token.length > 4) {
    variants.add(token.slice(0, -3) + 'y');
  } else if (token.endsWith('y') && token.length > 3 && !/[aeiou]y$/.test(token)) {
    variants.add(token.slice(0, -1) + 'ies');
  }

  if (token.endsWith('ves') && token.length > 4) {
    variants.add(token.slice(0, -3) + 'f');
    variants.add(token.slice(0, -3) + 'fe');
  }

  if (token.endsWith('oes') && token.length > 4) {
    variants.add(token.slice(0, -2));
    variants.add(token.slice(0, -1));
  } else if (token.endsWith('o') && token.length > 3) {
    variants.add(token + 'es');
    variants.add(token + 's');
  }

  if (token.endsWith('es') && token.length > 4) {
    variants.add(token.slice(0, -2));
    variants.add(token.slice(0, -1));
  }

  if (token.endsWith('s') && token.length > 3 && !token.endsWith('ss')) {
    variants.add(token.slice(0, -1));
  } else if (!token.endsWith('s')) {
    variants.add(token + 's');
  }

  for (const v of [...variants]) {
    const mapped = SPELLING_AND_SYNONYMS[v];
    if (mapped) {
      for (const m of mapped) variants.add(m);
    }
  }

  return [...variants];
}

function editDistanceWithin(a, b, maxDist) {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return false;
  if (a === b) return true;

  let prev = new Array(lenB + 1);
  let curr = new Array(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return false;
    [prev, curr] = [curr, prev];
  }

  return prev[lenB] <= maxDist;
}

function tokenizeText(text) {
  return (text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function scoreProductMatch(product, rawQuery) {
  const query = (rawQuery || '').trim().toLowerCase();
  if (!query) return 1;

  const name = (product.name || '').toLowerCase();
  const category = (product.category || '').toLowerCase();
  const brand = (product.brand || '').toLowerCase();
  const origin = (product.origin || '').toLowerCase();
  const unit = (product.unit || '').toLowerCase();
  const description = (product.description || '').toLowerCase();

  const nameWords = tokenizeText(name);
  const allFieldWords = tokenizeText(`${name} ${brand} ${category} ${origin} ${unit} ${description}`);

  let phraseBonus = 0;
  if (name === query) phraseBonus = 140;
  else if (name.startsWith(query)) phraseBonus = 100;
  else if (name.includes(query)) phraseBonus = 75;
  else if (brand.includes(query)) phraseBonus = 60;
  else if (category.includes(query)) phraseBonus = 50;
  else if (description.includes(query)) phraseBonus = 30;

  const queryTokens = tokenizeText(query);
  if (queryTokens.length === 0) return phraseBonus;

  let totalScore = phraseBonus;

  for (const token of queryTokens) {
    const variants = expandTokenVariants(token);
    let tokenBest = 0;

    for (const variant of variants) {
      const weight = variant === token ? 1.0 : 0.85;

      if (nameWords.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(55 * weight));
      } else if (name.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(42 * weight));
      } else if (brand.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(35 * weight));
      } else if (category.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(30 * weight));
      } else if (origin.includes(variant) || unit.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(24 * weight));
      } else if (description.includes(variant)) {
        tokenBest = Math.max(tokenBest, Math.round(18 * weight));
      }
    }

    if (tokenBest === 0 && token.length >= 4) {
      const maxEdits = token.length >= 7 ? 2 : 1;
      for (const variant of variants) {
        if (variant.length < 4) continue;
        for (const word of nameWords) {
          if (word.length >= 4 && editDistanceWithin(variant, word, maxEdits)) {
            tokenBest = Math.max(tokenBest, 24);
            break;
          }
        }
        if (tokenBest > 0) break;
      }
      if (tokenBest === 0) {
        for (const variant of variants) {
          if (variant.length < 4) continue;
          for (const word of allFieldWords) {
            if (word.length >= 4 && editDistanceWithin(variant, word, maxEdits)) {
              tokenBest = Math.max(tokenBest, 12);
              break;
            }
          }
          if (tokenBest > 0) break;
        }
      }
    }

    if (tokenBest === 0) {
      return 0;
    }

    totalScore += tokenBest;
  }

  return totalScore;
}

module.exports = {
  expandTokenVariants,
  scoreProductMatch
};
