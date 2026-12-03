export type Environment = Record<string, string | undefined>;

export function readText(env: Environment, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}

export function readBoolean(env: Environment, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (value === undefined || value === "") {
    return fallback;
  }
  if (value === "true" || value === "1") {
    return true;
  }
  if (value === "false" || value === "0") {
    return false;
  }
  throw new Error(`${name} must be true or false, not "${env[name]}".`);
}

export function readInteger(env: Environment, name: string, fallback: number, min: number, max: number): number {
  const value = env[name]?.trim();
  if (value === undefined || value === "") {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, not "${value}".`);
  }
  return number;
}

/** A time of day written HH:mm, returned as minutes after midnight. */
export function readTimeOfDay(env: Environment, name: string, fallback: string): number {
  const value = readText(env, name, fallback);
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) {
    throw new Error(`${name} must be a time written HH:mm, not "${value}".`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}
