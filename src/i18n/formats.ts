// 构造一个 Intl 格式化器要几十微秒，逐行排字的地方按语言与选项复用同一个
function reused<O extends object, F>(create: (locale: string, options: O) => F) {
  const made = new Map<string, F>();
  return (locale: string, options: O): F => {
    const key = locale + JSON.stringify(options);
    let format = made.get(key);
    if (format === undefined) made.set(key, (format = create(locale, options)));
    return format;
  };
}

export const dateFormat = reused(
  (locale: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options),
);

export const numberFormat = reused(
  (locale: string, options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options),
);
