export interface ParsedProposedText {
  text: string;
  isProposed: boolean;
  isTbd: boolean;
  raw: string;
}

export interface ParsedCompetitionTrack {
  id: string;
  title: string;
  description: string;
  isProposed: boolean;
  raw: string;
}

export interface ParsedDescriptionContent {
  mainText: string;
  proposedNotice: {
    heading: string;
    body: string;
  } | null;
  isProposed: boolean;
  hasTbd: boolean;
}

// Known technology/domain terms used strictly when a single un-delimited string
// is concatenated end-to-end (e.g. "Artificial IntelligenceMachine LearningIoTReactTypeScript").
// Terms like TypeScript, JavaScript, PostgreSQL, and TensorFlow stay intact.
const KNOWN_TECH_TERMS: readonly string[] = [
  'Natural Language Processing',
  'Artificial Intelligence',
  'Reinforcement Learning',
  'Generative AI',
  'Machine Learning',
  'Computer Vision',
  'Cloud Computing',
  'Digital Twin',
  'Google Cloud',
  'Google Maps',
  'Hugging Face',
  'Raspberry Pi',
  'React Native',
  'Scikit-learn',
  'Tailwind CSS',
  'Data Science',
  'Cyber Security',
  'Cybersecurity',
  'Smart Cities',
  'Deep Learning',
  'WebAssembly',
  'Blockchain',
  'PostgreSQL',
  'TensorFlow',
  'TypeScript',
  'JavaScript',
  'Kubernetes',
  'LangChain',
  'Cloud Run',
  'Firestore',
  'Supabase',
  'Vertex AI',
  'AI Agents',
  'BigQuery',
  'Ethereum',
  'Firebase',
  'GraphQL',
  'MongoDB',
  'PyTorch',
  'Next.js',
  'Node.js',
  'Nuxt.js',
  'Three.js',
  'Arduino',
  'Android',
  'Angular',
  'Drizzle',
  'Edge AI',
  'FastAPI',
  'Flutter',
  'LoRaWAN',
  'Mapbox',
  'OpenCV',
  'OpenAI',
  'Pandas',
  'PayPal',
  'Prisma',
  'Python',
  'Solana',
  'Solidity',
  'Stripe',
  'Svelte',
  'Vue.js',
  'WebRTC',
  'Zigbee',
  'Docker',
  'Gemini',
  'GitHub',
  'GitLab',
  'Kotlin',
  'NoSQL',
  'NumPy',
  'Keras',
  'Redis',
  'React',
  'Swift',
  'WebGL',
  'Azure',
  'DevOps',
  'FinTech',
  'Web3',
  'HTML',
  'Java',
  'LLM',
  'MQTT',
  'Rust',
  'REST',
  'gRPC',
  'AWS',
  'CSS',
  'GCP',
  'GIS',
  'IoT',
  'NLP',
  'PHP',
  'RAG',
  'SQL',
  'iOS',
  'C++',
  'C#',
  '5G',
  'AI',
  'AR',
  'Go',
  'ML',
  'VR',
  'XR'
].sort((a, b) => b.length - a.length);

const KNOWN_TECH_TERMS_LOWER = KNOWN_TECH_TERMS.map((term) => term.toLowerCase());
const SINGLE_KNOWN_TECH_SET = new Set(KNOWN_TECH_TERMS_LOWER);

const PROPOSED_PREFIX_RE = /^(?:proposed|مقترح)\s*[:\-–—]\s*/i;
const PROPOSED_SUFFIX_PAREN_RE = /\s*[([（]\s*(?:proposed|مقترح)\s*[)\]）]\s*$/i;
const PROPOSED_INLINE_PAREN_RE = /\s*[([（]\s*(?:proposed|مقترح)\s*[)\]）]/gi;
const PROPOSED_WORD_BOUNDARY_RE = /(?:\(\s*(?:proposed|مقترح)\s*\)|^(?:proposed|مقترح)\s*[:\-–—]|\[(?:proposed|مقترح)[^\]]*\])/i;
const TBD_RE = /(?:\bTBD\b|\bTBA\b|يُحدد لاحقاً|يحدد لاحقا|قيد التحديد)/i;
const PROPOSED_BLOCK_RE = /\[(Proposed[^\]]*|مقترح[^\]]*)\]\s*\n?([\s\S]*)$/i;

/**
 * Strips explicit Proposed / مقترح markers for clean display while preserving
 * `isProposed` so the UI always labels unconfirmed metadata transparently.
 */
export function parseProposedText(rawInput: string | null | undefined): ParsedProposedText {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!raw) {
    return { text: '', isProposed: false, isTbd: false, raw: '' };
  }

  const isProposed =
    PROPOSED_PREFIX_RE.test(raw) ||
    PROPOSED_SUFFIX_PAREN_RE.test(raw) ||
    PROPOSED_WORD_BOUNDARY_RE.test(raw);
  const isTbd = TBD_RE.test(raw);

  if (!isProposed) {
    return { text: raw, isProposed: false, isTbd, raw };
  }

  let cleaned = raw
    .replace(PROPOSED_PREFIX_RE, '')
    .replace(PROPOSED_SUFFIX_PAREN_RE, '')
    .replace(PROPOSED_INLINE_PAREN_RE, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned) {
    cleaned = raw;
  }

  return {
    text: cleaned,
    isProposed: true,
    isTbd,
    raw
  };
}

/**
 * Separates an inline `[Proposed Schedule & Guidelines ...]` block from the
 * main description without dropping or silently rewriting any content.
 */
export function parseDescriptionContent(
  rawDescription: string | null | undefined
): ParsedDescriptionContent {
  const raw = typeof rawDescription === 'string' ? rawDescription.replace(/\r\n/g, '\n').trim() : '';
  if (!raw) {
    return { mainText: '', proposedNotice: null, isProposed: false, hasTbd: false };
  }

  const blockMatch = PROPOSED_BLOCK_RE.exec(raw);
  if (blockMatch && typeof blockMatch.index === 'number') {
    const mainText = raw.slice(0, blockMatch.index).trim();
    const heading = blockMatch[1].trim();
    const body = (blockMatch[2] || '').trim();
    return {
      mainText,
      proposedNotice: { heading, body },
      isProposed: true,
      hasTbd: TBD_RE.test(raw)
    };
  }

  const parsed = parseProposedText(raw);
  return {
    mainText: parsed.text,
    proposedNotice: null,
    isProposed: parsed.isProposed,
    hasTbd: parsed.isTbd
  };
}

/**
 * Attempts to segment an un-delimited concatenated technology string strictly
 * when the entire string is covered by 2+ known technology terms.
 * Returns null if the string cannot be cleanly matched so unknown names are preserved intact.
 */
function segmentConcatenatedTechnologies(token: string): string[] | null {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length < 6) return null;
  if (SINGLE_KNOWN_TECH_SET.has(trimmed.toLowerCase())) return null;

  const memo = new Map<number, string[] | null>();
  const lower = trimmed.toLowerCase();

  const solve = (pos: number): string[] | null => {
    let cursor = pos;
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor])) {
      cursor++;
    }
    if (cursor === trimmed.length) return [];
    if (memo.has(cursor)) return memo.get(cursor) ?? null;

    for (let i = 0; i < KNOWN_TECH_TERMS_LOWER.length; i++) {
      const candidate = KNOWN_TECH_TERMS_LOWER[i];
      if (!lower.startsWith(candidate, cursor)) continue;

      const end = cursor + candidate.length;
      // Avoid slicing in the middle of a single lowercase word (e.g., "go" inside "google")
      if (end < trimmed.length) {
        const prevChar = trimmed[end - 1];
        const nextChar = trimmed[end];
        const isLowerToLower = /[a-z]/.test(prevChar) && /[a-z]/.test(nextChar);
        if (isLowerToLower) continue;
      }

      const rest = solve(end);
      if (rest !== null) {
        const result = [trimmed.slice(cursor, end).trim(), ...rest];
        memo.set(cursor, result);
        return result;
      }
    }

    memo.set(cursor, null);
    return null;
  };

  const parts = solve(0);
  if (!parts || parts.length < 2) return null;
  return parts;
}

/**
 * Parses hackathon technologies from either an array or a legacy delimited/concatenated string.
 * Deduplicates case-insensitively while preserving order and display casing.
 */
export function parseTechnologies(rawTechnologies: unknown): string[] {
  const rawList: string[] = Array.isArray(rawTechnologies)
    ? rawTechnologies.filter((item): item is string => typeof item === 'string')
    : typeof rawTechnologies === 'string'
      ? [rawTechnologies]
      : [];

  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (value: string) => {
    const cleaned = value
      .replace(/^[\s\-–—•·*]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  for (const entry of rawList) {
    const normalized = entry.replace(/\r\n/g, '\n').trim();
    if (!normalized) continue;

    // Split on explicit delimiters (English/Arabic comma, semicolon, pipe, bullets, newlines)
    const chunks = normalized.split(/[,،;|•·\n]+/);
    for (const chunk of chunks) {
      const trimmed = chunk.trim();
      if (!trimmed) continue;

      const segmented = segmentConcatenatedTechnologies(trimmed);
      if (segmented) {
        for (const part of segmented) {
          pushUnique(part);
        }
      } else {
        pushUnique(trimmed);
      }
    }
  }

  return result;
}

const LIST_BULLET_PREFIX_RE = /^(?:\d+[.)]\s*|[-–—•·*]\s+)/;
const TRACK_INLINE_SEPARATOR_RE = /^(.{2,100}?)\s*(?:[:：]|(?:\s+[—–-]\s+))\s*([\s\S]+)$/;
const TERMINAL_PUNCTUATION_RE = /[.!?؟。]$/;
const CONTINUATION_START_RE = /^(?:[a-z\u0621-\u064A]*[)\]]|and\b|or\b|including\b|such as\b|with\b|for\b|via\b|from\b|plus\b|as well as\b|e\.g\.|i\.e\.|و\s+|أو\s+|مثل\s+|بما في ذلك\s+|بالإضافة\s+)/i;

function isUrlOrTimeSplit(titlePart: string, descPart: string, fullText: string): boolean {
  // Check the exact separator around the colon/dash match
  const isHttpScheme = /(?:^|\s)https?$/i.test(titlePart) && /^\/\//.test(descPart);
  if (isHttpScheme) return true;

  // Guard against times like "18:00" or "Kickoff at 18:00"
  const isTimeLiteral =
    /(?:^|\D)\d{1,2}$/.test(titlePart) &&
    /^\d{2}(?:\s|$|[^\w])/.test(descPart) &&
    fullText.includes(`${titlePart}:${descPart}`);
  if (isTimeLiteral) return true;

  return false;
}

function splitTrackTitleAndDescription(rawLine: string): {
  title: string;
  description: string;
  hasExplicitSeparator: boolean;
} {
  const cleaned = rawLine.replace(/\r\n/g, '\n').trim();
  const strippedBullet = cleaned.replace(LIST_BULLET_PREFIX_RE, '').trim();

  // Multi-line track entry: first line may be either a bare title or "Title: Description"
  const newlineIndex = strippedBullet.indexOf('\n');
  if (newlineIndex !== -1) {
    const firstLine = strippedBullet.slice(0, newlineIndex).trim();
    const rest = strippedBullet.slice(newlineIndex + 1).trim();
    if (firstLine && rest) {
      const firstLineMatch = TRACK_INLINE_SEPARATOR_RE.exec(firstLine);
      if (firstLineMatch) {
        const titlePart = firstLineMatch[1].trim();
        const inlineDesc = firstLineMatch[2].trim();
        if (titlePart && inlineDesc && !isUrlOrTimeSplit(titlePart, inlineDesc, firstLine)) {
          return {
            title: titlePart,
            description: `${inlineDesc}\n${rest}`,
            hasExplicitSeparator: true
          };
        }
      }

      return {
        title: firstLine.replace(/[:：]\s*$/, ''),
        description: rest,
        hasExplicitSeparator: true
      };
    }
  }

  const inlineMatch = TRACK_INLINE_SEPARATOR_RE.exec(strippedBullet);
  if (inlineMatch) {
    const titlePart = inlineMatch[1].trim();
    const descPart = inlineMatch[2].trim();
    if (titlePart && descPart && !isUrlOrTimeSplit(titlePart, descPart, strippedBullet)) {
      return {
        title: titlePart,
        description: descPart,
        hasExplicitSeparator: true
      };
    }
  }

  return {
    title: strippedBullet,
    description: '',
    hasExplicitSeparator: false
  };
}

function startsWithLowercaseAscii(text: string): boolean {
  const first = text.trim().charAt(0);
  return first >= 'a' && first <= 'z';
}

function looksLikeSentenceFragment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    startsWithLowercaseAscii(trimmed) ||
    CONTINUATION_START_RE.test(trimmed) ||
    TERMINAL_PUNCTUATION_RE.test(trimmed)
  );
}

/**
 * Parses competition tracks from array or legacy string formats.
 * Preserves full titles, descriptions, line breaks, and punctuation,
 * and safely reconstructs descriptions that were split by naive comma splitting.
 */
export function parseCompetitionTracks(rawTracks: unknown): ParsedCompetitionTrack[] {
  const rawItems: string[] = [];

  if (Array.isArray(rawTracks)) {
    for (const item of rawTracks) {
      if (typeof item !== 'string') continue;
      const normalized = item.replace(/\r\n/g, '\n').trim();
      if (!normalized) continue;
      // Split single string entries containing multiple bulleted/numbered track lines
      const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
      const looksLikeMultiTrackList =
        lines.length > 1 &&
        lines.filter((line) => LIST_BULLET_PREFIX_RE.test(line) || TRACK_INLINE_SEPARATOR_RE.test(line))
          .length >= 2;
      if (looksLikeMultiTrackList) {
        rawItems.push(...lines);
      } else {
        rawItems.push(normalized);
      }
    }
  } else if (typeof rawTracks === 'string') {
    const normalized = rawTracks.replace(/\r\n/g, '\n').trim();
    if (normalized) {
      const lines = normalized.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1) {
        rawItems.push(...lines);
      } else {
        rawItems.push(...normalized.split(/\s*[;|•]\s*/).map((s) => s.trim()).filter(Boolean));
      }
    }
  }

  if (rawItems.length === 0) return [];

  const parsedParts = rawItems.map((item) => ({
    raw: item,
    ...splitTrackTitleAndDescription(item)
  }));

  const hasAnyStructuredTrack = parsedParts.some((p) => p.hasExplicitSeparator);
  const grouped: { title: string; description: string; rawParts: string[] }[] = [];

  for (const part of parsedParts) {
    const prev = grouped.length > 0 ? grouped[grouped.length - 1] : null;
    const prevNeedsContinuation = Boolean(
      prev &&
        hasAnyStructuredTrack &&
        !part.hasExplicitSeparator &&
        prev.description &&
        (!TERMINAL_PUNCTUATION_RE.test(prev.description.trim()) ||
          looksLikeSentenceFragment(part.raw))
    );

    if (prev && prevNeedsContinuation) {
      const fragment = part.raw.trim();
      prev.description = `${prev.description.replace(/,\s*$/, '')}, ${fragment}`;
      prev.rawParts.push(fragment);
      continue;
    }

    if (!part.title && !part.description) continue;
    grouped.push({
      title: part.title,
      description: part.description,
      rawParts: [part.raw]
    });
  }

  const seen = new Set<string>();
  const finalTracks: ParsedCompetitionTrack[] = [];

  for (let i = 0; i < grouped.length; i++) {
    const g = grouped[i];
    const parsedTitle = parseProposedText(g.title);
    const parsedDesc = parseProposedText(g.description);
    const isProposed = parsedTitle.isProposed || parsedDesc.isProposed;
    const dedupeKey = `${parsedTitle.text.toLowerCase()}|${parsedDesc.text.toLowerCase()}`;
    if (!parsedTitle.text || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    finalTracks.push({
      id: `track_${i + 1}`,
      title: parsedTitle.text,
      description: parsedDesc.text,
      isProposed,
      raw: g.rawParts.join(', ')
    });
  }

  return finalTracks;
}

/**
 * Normalizes a prize or sponsor list while preserving Proposed / TBD markers.
 */
export function parseMetadataList(rawItems: unknown): ParsedProposedText[] {
  const list: string[] = Array.isArray(rawItems)
    ? rawItems.filter((item): item is string => typeof item === 'string')
    : typeof rawItems === 'string'
      ? rawItems.split(/[\n;|•]+/)
      : [];

  const result: ParsedProposedText[] = [];
  const seen = new Set<string>();

  for (const entry of list) {
    const trimmed = entry.replace(/\r\n/g, '\n').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(parseProposedText(trimmed));
  }

  return result;
}
