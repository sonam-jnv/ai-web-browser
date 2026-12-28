// Reads .env and writes services/dev_secrets.js (gitignored) for local Chrome testing.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const envPath = path.join(root, ".env");
const outPath = path.join(root, "services", "dev_secrets.js");

function parseEnv(text) {
  const map = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    map[key] = value;
  }
  return map;
}

if (!fs.existsSync(envPath)) {
  console.error("No .env file found at project root.");
  process.exit(1);
}

const env = parseEnv(fs.readFileSync(envPath, "utf8"));
const gemini = env.GEMINI_API_KEY || env.GIMINI_API_KEY || "";
const groq = env.GROQ_API_KEY || "";

if (!gemini) {
  console.error("No GEMINI_API_KEY (or GIMINI_API_KEY) found in .env");
  process.exit(1);
}

const source = `// AUTO-GENERATED from .env by scripts/sync-env.cjs — do not commit
export const DEV_GEMINI_API_KEY = ${JSON.stringify(gemini)};
export const DEV_GROQ_API_KEY = ${JSON.stringify(groq)};
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, source, "utf8");
console.log(
  `Wrote services/dev_secrets.js (Gemini key length: ${gemini.length}, Groq key length: ${groq.length})`
);
