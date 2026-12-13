const COUNTRY_CODES = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS",
  "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN",
  "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM", "DO", "DZ", "EC", "EE",
  "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR", "GA", "GB", "GD", "GE", "GF",
  "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY", "HK", "HM",
  "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT", "JE", "JM",
  "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC",
  "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK",
  "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA",
  "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG",
  "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW",
  "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS",
  "ST", "SV", "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO",
  "TR", "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
  "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW"
];

const COUNTRY_DISPLAY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_NAMES = COUNTRY_CODES
  .map((code) => COUNTRY_DISPLAY_NAMES.of(code))
  .filter((name) => typeof name === "string" && name !== "Unknown Region")
  .sort((a, b) => a.localeCompare(b));

const COUNTRY_PATTERNS = COUNTRY_NAMES.map((name) => ({
  name,
  pattern: new RegExp(
    `(^|[^\\p{L}])(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=$|[^\\p{L}])`,
    "giu"
  )
}));

function normalizeCountryName(value) {
  const country = String(value ?? "").trim();
  const aliases = {
    "czech republic": "CZ",
    "korea, republic of": "KR",
    "republic of korea": "KR",
    "russian federation": "RU",
    "türkiye": "TR",
    "turkiye": "TR",
    "united republic of tanzania": "TZ",
    "viet nam": "VN"
  };
  const aliasCode = aliases[country.toLowerCase()];
  if (aliasCode) return COUNTRY_DISPLAY_NAMES.of(aliasCode);
  return COUNTRY_NAMES.find((name) => name.toLowerCase() === country.toLowerCase()) || country;
}

function findCountriesInText(value) {
  const text = String(value ?? "");
  const matches = [];
  for (const { name, pattern } of COUNTRY_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) matches.push(name);
  }
  return matches;
}

function findCountryOccurrences(value) {
  const text = String(value ?? "");
  const occurrences = [];
  for (const { name, pattern } of COUNTRY_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const start = match.index + match[1].length;
      occurrences.push({ name, start, end: start + match[2].length });
    }
  }
  return occurrences.sort((a, b) => a.start - b.start || b.end - a.end);
}
