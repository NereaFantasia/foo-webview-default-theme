/**
 * 逐项校验从存储读回的 JSON。认不出时答 undefined，由调用方丢掉整份或改用缺省；集合里认不出的项只丢那一项
 */
export function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function textOrNull(value: unknown): string | null | undefined {
  return value === null || typeof value === 'string' ? value : undefined;
}

export function choice<T>(choices: readonly T[], value: unknown): T | undefined {
  return choices.find((item) => item === value);
}

/** 数组读成集合，只留取值表里有的项 */
export function choiceSet<T>(choices: readonly T[], value: unknown): Set<T> | undefined {
  if (!Array.isArray(value)) return undefined;
  return new Set(value.flatMap((item: unknown) => choice(choices, item) ?? []));
}

/** 数组读成字符串集合，不是字符串的项丢掉 */
export function textSet(value: unknown): Set<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  return new Set(value.filter((item: unknown): item is string => typeof item === 'string'));
}
