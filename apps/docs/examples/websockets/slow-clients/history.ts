/** A megabyte for each of the last days. */
export function* readHistory(days: number) {
  for (let day = 1; day <= days; day++) yield `${day}:${'z'.repeat(2 ** 20)}`;
}
