// Preloaded with --import when FAKE_NOW is set: moves Date to FAKE_NOW (an ISO instant)
// and lets it run on from there. Timers are untouched. TZ is set by the caller.
const target = process.env.FAKE_NOW;
if (target) {
  const RealDate = Date;
  const offset = new RealDate(target).getTime() - RealDate.now();
  class MovedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string]));
    }
    static now(): number {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = MovedDate as DateConstructor;
}
