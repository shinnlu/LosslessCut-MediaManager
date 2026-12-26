// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect } from 'vitest';

import { addSimpleTags, getSimpleTags, groupTagsByCategory, isSimpleTagKey, normalizeSimpleTag, parseSimpleTagsInput, removeSimpleTag, renameSimpleTag } from './simpleTags.js';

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

test('renameSimpleTag', () => {
  const tags = { '#a': '', group: 'a', '#Goal': '', '#z': '' };
  const renamed = renameSimpleTag(tags, 'goal', '進球');
  expect(Object.entries(renamed)).toStrictEqual([['#a', ''], ['group', 'a'], ['#進球', ''], ['#z', '']]);
  // Merged
  expect(Object.keys(renameSimpleTag(tags, 'a', 'z'))).toStrictEqual(['#z', 'group', '#Goal']);
  expect(Object.keys(renameSimpleTag(tags, 'z', 'a'))).toStrictEqual(['#a', 'group', '#Goal']);
  // Only the case
  expect(renameSimpleTag({ '#Goal': '' }, 'Goal', 'goal')).toStrictEqual({ '#goal': '' });
  // Unchanged. Other tags are not renamed
  expect(renameSimpleTag(tags, 'group', 'x')).toBe(tags);
  expect(renameSimpleTag(tags, 'a', 'a')).toBe(tags);
});

test('groupTagsByCategory', () => {
  const a = { name: 'a', categoryId: 1 };
  const b = { name: 'b', categoryId: undefined };
  const c = { name: 'c', categoryId: 2 };
  const d = { name: 'd', categoryId: 1 };
  const categories = [{ id: 2, name: 'two' }, { id: 3, name: 'empty' }, { id: 1, name: 'one' }];
  expect(groupTagsByCategory([a, b, c, d], categories)).toStrictEqual([
    { category: categories[0], tags: [c] },
    { category: categories[2], tags: [a, d] },
    { category: undefined, tags: [b] },
  ]);
  // The category doesn't exist
  expect(groupTagsByCategory([a], [])).toStrictEqual([{ category: undefined, tags: [a] }]);
});
