/**
 * Runs every test as if it were TEST_DAYS_AHEAD days from now (D-158), so a
 * test with today's date written into it fails in its own pull request and not
 * on main weeks later. Does nothing without the variable.
 */
const days = Number(process.env.TEST_DAYS_AHEAD ?? "0");
if (!Number.isInteger(days) || days < 0) throw new Error("TEST_DAYS_AHEAD needs a whole number of days.");
if (days > 0) {
  const Real = Date;
  const now = () => Real.now() + days * 86_400_000;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new Real(now()).toString(),
    get: (target, key, receiver) => (key === "now" ? now : Reflect.get(target, key, receiver)),
  });
}
