export interface GeneratorOptions {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
  mode: "random" | "passphrase";
  wordCount: number;
  separator: string;
}

export const DEFAULT_GEN_OPTIONS: GeneratorOptions = {
  length: 8,
  lowercase: true,
  uppercase: false,
  digits: true,
  symbols: false,
  excludeAmbiguous: true,
  mode: "random",
  wordCount: 3,
  separator: "-",
};

export interface PasswordPreset {
  id: string;
  label: string;
  hint: string;
  options: Partial<GeneratorOptions>;
}

export const PASSWORD_PRESETS: PasswordPreset[] = [
  {
    id: "pin",
    label: "PIN",
    hint: "6 цифр",
    options: {
      mode: "random",
      length: 6,
      lowercase: false,
      uppercase: false,
      digits: true,
      symbols: false,
      excludeAmbiguous: false,
    },
  },
  {
    id: "simple",
    label: "Простой",
    hint: "8 символов",
    options: {
      mode: "random",
      length: 8,
      lowercase: true,
      uppercase: false,
      digits: true,
      symbols: false,
      excludeAmbiguous: true,
    },
  },
  {
    id: "medium",
    label: "Средний",
    hint: "12 символов",
    options: {
      mode: "random",
      length: 12,
      lowercase: true,
      uppercase: true,
      digits: true,
      symbols: false,
      excludeAmbiguous: true,
    },
  },
  {
    id: "strong",
    label: "Сложный",
    hint: "18 + спец.",
    options: {
      mode: "random",
      length: 18,
      lowercase: true,
      uppercase: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: true,
    },
  },
];

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{}.,?";
const AMBIGUOUS = new Set(["0", "O", "o", "1", "l", "I", "|"]);

const WORDS = [
  "volna", "bereg", "sever", "luch", "karta", "more", "sokol", "yantar",
  "veter", "zakat", "ostrov", "kamen", "polus", "tuman", "izumrud", "mayak",
  "gorod", "park", "les", "reka", "gora", "step", "oblako", "iskra",
  "klyuch", "most", "kompas", "parus", "luna", "zvezda", "kvarts", "topaz",
  "amber", "cedar", "cloud", "delta", "ember", "forest", "harbor", "horizon",
  "island", "jasper", "lagoon", "meadow", "north", "orbit", "pebble", "quartz",
  "ridge", "river", "signal", "silver", "spruce", "summit", "timber", "valley",
  "willow", "zenith", "atlas", "breeze", "canyon", "drift", "flint", "grove",
];

function randomInt(max: number): number {
  const arr = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / max) * max;
  let val = 0;
  do {
    crypto.getRandomValues(arr);
    val = arr[0];
  } while (val >= limit);
  return val % max;
}

function filterAmbiguous(chars: string, exclude: boolean): string {
  if (!exclude) return chars;
  return [...chars].filter((c) => !AMBIGUOUS.has(c)).join("");
}

export function generatePassword(opts: GeneratorOptions): string {
  if (opts.mode === "passphrase") {
    const count = Math.max(2, Math.min(8, opts.wordCount));
    const chosen: string[] = [];
    for (let i = 0; i < count; i++) {
      const w = WORDS[randomInt(WORDS.length)];
      chosen.push(i === 0 ? w[0].toUpperCase() + w.slice(1) : w);
    }
    const suffix = opts.digits ? String(randomInt(90) + 10) : "";
    return chosen.join(opts.separator || "-") + suffix;
  }

  const pools: string[] = [];
  if (opts.lowercase) pools.push(filterAmbiguous(LOWER, opts.excludeAmbiguous));
  if (opts.uppercase) pools.push(filterAmbiguous(UPPER, opts.excludeAmbiguous));
  if (opts.digits) pools.push(filterAmbiguous(DIGITS, opts.excludeAmbiguous));
  if (opts.symbols) pools.push(filterAmbiguous(SYMBOLS, opts.excludeAmbiguous));

  const validPools = pools.filter((p) => p.length > 0);
  if (validPools.length === 0) {
    validPools.push(filterAmbiguous(LOWER + DIGITS, opts.excludeAmbiguous));
  }

  const combined = validPools.join("");
  const len = Math.max(4, Math.min(64, opts.length));
  const chars: string[] = [];

  // Guarantee at least one char from each selected pool
  for (const pool of validPools) {
    if (chars.length < len) {
      chars.push(pool[randomInt(pool.length)]);
    }
  }
  while (chars.length < len) {
    chars.push(combined[randomInt(combined.length)]);
  }

  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

export interface PasswordStrength {
  bits: number;
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
}

export function evaluatePassword(password: string): PasswordStrength {
  if (!password) {
    return { bits: 0, score: 0, label: "Пустой" };
  }
  let charset = 0;
  if (/[a-zа-яё]/.test(password)) charset += 26;
  if (/[A-ZА-ЯЁ]/.test(password)) charset += 26;
  if (/[0-9]/.test(password)) charset += 10;
  if (/[^a-zA-Zа-яА-ЯёЁ0-9]/.test(password)) charset += 32;
  if (charset === 0) charset = 26;

  const bits = Math.round(password.length * Math.log2(charset));
  if (bits < 35) return { bits, score: 1, label: "Слабый" };
  if (bits < 55) return { bits, score: 2, label: "Средний" };
  if (bits < 80) return { bits, score: 3, label: "Хороший" };
  return { bits, score: 4, label: "Отличный" };
}
