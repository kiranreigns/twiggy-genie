/** "10:00-23:00" or overnight "18:00-02:00", evaluated in IST. */
export function withinOpenHours(openHours: string, now: Date = new Date()): boolean {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours);
  if (!m) return true;
  const [, h1, m1, h2, m2] = m.map(Number) as [number, number, number, number, number];
  const ist = new Date(now.getTime() + 330 * 60_000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const start = h1 * 60 + m1;
  const end = h2 * 60 + m2;
  return start <= end ? mins >= start && mins < end : mins >= start || mins < end;
}
