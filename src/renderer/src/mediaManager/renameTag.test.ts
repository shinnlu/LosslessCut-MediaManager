import JSON5 from 'json5';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect } from 'vitest';

import { renameTagInLlcProjectText } from './renameTag';


test('renames the tag, and keeps everything else', () => {
  const project = {
    version: 1,
    mediaFileName: '#goal.mp4',
    unknown: { '#goal': 1 },
    cutSegments: [{ name: '#goal', tags: { '#goal': '', group: '#goal' } }, { start: 1, end: 2, name: '' }, { start: 3, tags: { '#other': '' } }],
  };
  const { text, changed } = renameTagInLlcProjectText(JSON5.stringify(project), 'goal', '進球');
  expect(changed).toBe(true);
  expect(JSON5.parse(text)).toStrictEqual({ ...project, cutSegments: [{ name: '#goal', tags: { '#進球': '', group: '#goal' } }, ...project.cutSegments.slice(1)] });
});

test('does not change a file without the tag', () => {
  for (const text of ['{version:2, cutSegments: [{start:0,name:"",tags:{"#other":""}}]}', '{}', 'null']) {
    expect(renameTagInLlcProjectText(text, 'goal', 'x')).toStrictEqual({ text, changed: false });
  }
});
