/** 通信や履歴読み込みの同時実行数を制限し、空いた枠を待機順に渡す。 */
export function limitConcurrency(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}
