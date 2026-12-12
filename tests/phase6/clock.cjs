// Loaded only by the isolated Phase 6 Nest process. No host or database clock changes.
const { readFileSync } = require('node:fs');
const NativeDate = Date;
const file = process.env.PHASE6_CLOCK_FILE;
if (!file)
  throw Error('Set PHASE6_CLOCK_FILE to a private temporary offset file');
class TestDate extends NativeDate {
  static now() {
    return NativeDate.now() + Number(readFileSync(file, 'utf8'));
  }
  constructor(...args) {
    super(...(args.length ? args : [TestDate.now()]));
  }
}
global.Date = TestDate;
