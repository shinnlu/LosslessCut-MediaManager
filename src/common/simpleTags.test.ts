// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect } from 'vitest';

import { addSimpleTags, getSimpleTags, isSimpleTagKey, normalizeSimpleTag, parseSimpleTagsInput, removeSimpleTag } from './simpleTags.js';

test('normalizeSimpleTag', () => {
  expect(normalizeSimpleTag('#goal')).toBe('goal');
  expect(normalizeSimpleTag('  ##goal ')).toBe('goal');
  expect(normalizeSimpleTag('進球')).toBe('進球');
  expect(normalizeSimpleTag('#')).toBeUndefined();
  expect(normalizeSimpleTag('  ')).toBeUndefined();
});

test('parseSimpleTagsInput', () => {
  expect(parseSimpleTagsInput('goal, #funny  replay,,#goal')).toStrictEqual(['goal', 'funny', 'replay']);
  expect(parseSimpleTagsInput('')).toStrictEqual([]);
});

test('isSimpleTagKey', () => {
  expect(isSimpleTagKey('#goal')).toBe(true);
  expect(isSimpleTagKey('#')).toBe(false);
  expect(isSimpleTagKey('group')).toBe(false);
});

test('add, get and remove simple tags, keeping other tags', () => {
  const tags = addSimpleTags({ group: 'a' }, ['#goal', 'funny', ' ']);
  expect(tags).toStrictEqual({ group: 'a', '#goal': '', '#funny': '' });
  expect(getSimpleTags(tags)).toStrictEqual(['goal', 'funny']);
  expect(removeSimpleTag(tags, 'goal')).toStrictEqual({ group: 'a', '#funny': '' });
  expect(getSimpleTags(undefined)).toStrictEqual([]);
});
