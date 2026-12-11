const maxFilters = 32;
export const autoEqMaxFileSize = 64 * 1024;

export interface AutoEqFilter {
  readonly type: "PK" | "LSC" | "HSC";
  readonly frequency: number;
  readonly gain: number;
  readonly q: number;
}

export interface AutoEqProfile {
  readonly name: string;
  readonly preampDb: number;
  readonly filters: readonly AutoEqFilter[];
}

type ImportError = "empty" | "invalid" | "unsupported" | "out_of_range" | "too_large";
type ImportResult = { profile: AutoEqProfile } | { error: ImportError; line?: number };

const numberPattern = "([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))";
const preampPattern = new RegExp("^Preamp\\s*:\\s*" + numberPattern + "\\s+dB$", "i");
const filterPattern = new RegExp(
  "^(PK|LSC|HSC)\\s+Fc\\s+" +
    numberPattern +
    "\\s+Hz\\s+Gain\\s+" +
    numberPattern +
    "\\s+dB\\s+Q\\s+" +
    numberPattern +
    "$",
  "i",
);

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && value >= min && value <= max;

const isType = (type: unknown): type is AutoEqFilter["type"] =>
  type === "PK" || type === "LSC" || type === "HSC";

function isFilter(value: unknown): value is AutoEqFilter {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    isType(value.type) &&
    "frequency" in value &&
    inRange(value.frequency, 1, 24000) &&
    "gain" in value &&
    inRange(value.gain, -30, 30) &&
    "q" in value &&
    inRange(value.q, 0.05, 30)
  );
}

export function isAutoEqProfile(value: unknown): value is AutoEqProfile {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    value.name.length <= 180 &&
    "preampDb" in value &&
    inRange(value.preampDb, -40, 40) &&
    "filters" in value &&
    Array.isArray(value.filters) &&
    value.filters.length > 0 &&
    value.filters.length <= maxFilters &&
    value.filters.every(isFilter)
  );
}

/** 只导入 AutoEq 的参数，不执行 Equalizer APO 的其它指令。 */
export function parseAutoEq(text: string, fileName: string): ImportResult {
  if (text.length > autoEqMaxFileSize) return { error: "too_large" };
  const name = fileName
    .replace(/(?:[ _-]+parametriceq)?\.txt$/i, "")
    .trim()
    .slice(0, 180);
  let preampDb: number | undefined;
  const filters: AutoEqFilter[] = [];
  for (const [index, source] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const row = source.split("#", 1)[0].trim();
    if (!row) continue;
    const preamp = row.match(preampPattern);
    if (preamp) {
      if (preampDb !== undefined) return { error: "invalid", line };
      preampDb = Number(preamp[1]);
      if (!inRange(preampDb, -40, 40)) return { error: "out_of_range", line };
      continue;
    }
    const entry = row.match(/^Filter(?:\s+\d+)?\s*:\s*(ON|OFF)(?:\s+(.+))?$/i);
    if (!entry) return { error: "invalid", line };
    if (entry[1].toUpperCase() === "OFF") continue;
    const spec = entry[2];
    if (!spec) return { error: "invalid", line };
    const type = spec.split(/\s/, 1)[0].toUpperCase();
    if (!isType(type)) return { error: "unsupported", line };
    const match = spec.match(filterPattern);
    if (!match) return { error: "invalid", line };
    const [, , frequency, gain, q] = match;
    const filter = { type, frequency: Number(frequency), gain: Number(gain), q: Number(q) };
    if (!isFilter(filter) || filters.length >= maxFilters) return { error: "out_of_range", line };
    filters.push(filter);
  }
  if (!filters.length) return { error: "empty" };
  return { profile: { name: name || "AutoEq", preampDb: preampDb ?? 0, filters } };
}
