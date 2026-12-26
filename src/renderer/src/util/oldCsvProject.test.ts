import { describe, expect, test } from 'vitest';

import { UserFacingError } from '../../errors';
import { parseOldCsvProject } from './oldCsvProject';

describe('parseOldCsvProject', () => {
  test('reads segments, with or without BOM', () => {
    const segments = [{ start: 0, end: 56.9568, name: 'First' }, { start: 70, end: 842.33, name: '進球, "1"' }, { start: 1234, name: '' }];
    const csv = ',56.9568,First\n70,842.33,"進球, ""1"""\n1234,,\n';
    expect(parseOldCsvProject(csv)).toStrictEqual(segments);
    expect(parseOldCsvProject(`\u{FEFF}${csv}`)).toStrictEqual(segments);
  });

  test('an empty file has no segments', () => {
    expect(parseOldCsvProject(' \n')).toStrictEqual([]);
  });

  test('fails instead of losing a time', () => {
    expect(() => parseOldCsvProject('1,2,a\nabc,4,b')).toThrow(UserFacingError);
    expect(() => parseOldCsvProject('1,abc,a')).toThrow(UserFacingError);
  });
});
