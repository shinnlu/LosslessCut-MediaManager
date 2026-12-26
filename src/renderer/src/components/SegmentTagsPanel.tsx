import type { KeyboardEvent, MouseEvent } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { FaPlus } from 'react-icons/fa';

import useContextMenu from '../hooks/useContextMenu';
import useUserSettings from '../hooks/useUserSettings';
import mainApi from '../mainApi';
import TextInput from './TextInput';
import { controlsBackground, darkModeTransition } from '../colors';
import type { ContextMenuTemplate, StateSegment } from '../types';
import { getSimpleTags, parseSimpleTagsInput } from '../../../common/simpleTags';

export const segmentTagsPanelWidth = 150;

// Keyboard shortcuts only work when nothing has focus, so give it back after a click.
// Otherwise e.g. Space would click the tag again instead of pausing, and other shortcuts would do nothing
const blurAfter = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
  fn();
  e.currentTarget.blur();
};

function TagChip({ name, count, active, disabled, onToggle, onAddToSelected, onRemoveFromAll }: {
  name: string,
  count: number,
  active: boolean,
  disabled: boolean,
  onToggle: () => void,
  onAddToSelected: () => void,
  onRemoveFromAll: () => void,
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);

  const toggleLabel = active ? 'remove' : 'add';
  const toggleLabels = useMemo(() => ({ add: t('Add to current segment'), remove: t('Remove from current segment') }), [t]);
  const toggleTitles = useMemo(() => ({ add: t('Click to add to the current segment. Right click for more'), remove: t('Click to remove from the current segment. Right click for more') }), [t]);

  const contextMenuTemplate = useMemo<ContextMenuTemplate>(() => [
    { label: toggleLabels[toggleLabel], click: onToggle, enabled: !disabled },
    { label: t('Add to all selected segments'), click: onAddToSelected },
    { type: 'separator' },
    { label: t('Remove from all segments ({{count}})', { count }), click: onRemoveFromAll, enabled: count > 0 },
  ], [count, disabled, onAddToSelected, onRemoveFromAll, onToggle, t, toggleLabel, toggleLabels]);
  useContextMenu(ref, contextMenuTemplate);

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      onClick={blurAfter(onToggle)}
      title={toggleTitles[toggleLabel]}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '.3em',
        width: '100%',
        textAlign: 'left',
        border: '1px solid transparent',
        borderRadius: '1em',
        padding: '.15em .6em',
        marginBottom: '.25em',
        fontSize: '.8em',
        fontFamily: 'inherit',
        cursor: disabled ? 'default' : 'pointer',
        backgroundColor: active ? 'var(--cyan-9)' : 'var(--gray-5)',
        color: active ? 'white' : 'var(--gray-12)',
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <span style={{ flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>#{name}</span>
      {count > 0 && <span style={{ opacity: 0.7, fontSize: '.9em' }}>{count}</span>}
    </button>
  );
}

// A list of all tags next to the segment list: click a tag to add it to (or remove it from) the current segment
export default function SegmentTagsPanel({ cutSegments, currentSegIndex, onToggleTag, onAddTags, onAddTagToSelected, onRemoveTagFromAll }: {
  cutSegments: StateSegment[],
  currentSegIndex: number,
  onToggleTag: (index: number, name: string) => void,
  onAddTags: (index: number, names: string[]) => void,
  onAddTagToSelected: (name: string) => void,
  onRemoveTagFromAll: (name: string) => void,
}) {
  const { t } = useTranslation();
  const { springAnimation } = useUserSettings();
  const datalistId = useId();

  const [libraryTags, setLibraryTags] = useState<string[]>([]);
  const [newTagsInput, setNewTagsInput] = useState('');

  // Tags of all files in the media library
  useEffect(() => {
    let canceled = false;
    (async () => {
      const tags = await mainApi.mediaLibraryListTags();
      if (!canceled) setLibraryTags(tags.map(({ name }) => name));
    })().catch((err: unknown) => console.error('Failed to list tags', err));
    return () => { canceled = true; };
  }, []);

  const currentSegment = cutSegments[currentSegIndex];
  const currentSegmentTags = useMemo(() => new Set(getSimpleTags(currentSegment?.tags)), [currentSegment]);

  // How many segments of this file have each tag
  const countsInFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const segment of cutSegments) {
      for (const tag of getSimpleTags(segment.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return counts;
  }, [cutSegments]);

  // Tags of this file first, then the other tags of the library (which come sorted by how many segments have them).
  // The tags used the most come first
  const allTags = useMemo(() => {
    const fileTags = countsInFile.entries().toArray()
      .toSorted(([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB))
      .map(([name]) => name);
    const known = new Set(fileTags.map((tag) => tag.toLowerCase()));
    return [...fileTags, ...libraryTags.filter((tag) => !known.has(tag.toLowerCase()))];
  }, [countsInFile, libraryTags]);

  const noCurrentSegment = currentSegment == null;

  const addNewTags = () => {
    const names = parseSimpleTagsInput(newTagsInput);
    if (names.length === 0 || noCurrentSegment) return;
    onAddTags(currentSegIndex, names);
    setNewTagsInput('');
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Don't add while typing with an input method (e.g. Chinese), where Enter picks a character
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      addNewTags();
      // Give focus back, so that keyboard shortcuts work again (e.g. to pause or to jump to the next segment)
      e.currentTarget.blur();
    }
  };

  return (
    <motion.div
      style={{ width: segmentTagsPanelWidth, flexShrink: 0, background: controlsBackground, borderLeft: '1px solid var(--gray-7)', color: 'var(--gray-11)', transition: darkModeTransition, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      initial={{ x: segmentTagsPanelWidth }}
      animate={{ x: 0 }}
      exit={{ x: segmentTagsPanelWidth }}
      transition={springAnimation}
    >
      <div style={{ padding: '.2em .5em', color: 'var(--gray-12)', fontSize: '.8em', minHeight: '1.9em', display: 'flex', alignItems: 'center' }} className="no-user-select">
        {t('Tags')}
        {currentSegment != null && <span style={{ opacity: 0.6, marginLeft: '.4em' }}>({t('Segment {{index}}', { index: currentSegIndex + 1 })})</span>}
      </div>

      <div style={{ display: 'flex', gap: '.2em', padding: '0 .4em .4em .4em' }}>
        <TextInput
          style={{ padding: '.2em .4em', minWidth: 0 }}
          value={newTagsInput}
          onChange={(e) => setNewTagsInput(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder={t('New tag')}
          list={datalistId}
          disabled={noCurrentSegment}
          title={t('Add tags to the current segment (separate several tags with spaces or commas)')}
        />
        <datalist id={datalistId}>
          {allTags.map((tag) => <option key={tag} value={tag} />)}
        </datalist>
        <button type="button" onClick={blurAfter(addNewTags)} disabled={noCurrentSegment || newTagsInput.trim() === ''} title={t('Add')} style={{ flexShrink: 0, cursor: 'pointer', background: 'none', border: 'none', color: 'var(--gray-12)', padding: '0 .2em' }}>
          <FaPlus />
        </button>
      </div>

      <div style={{ overflowY: 'auto', flexGrow: 1, padding: '0 .4em' }} className="consistent-scrollbar">
        {allTags.length === 0 && <div style={{ fontSize: '.75em', opacity: 0.7 }}>{t('No tags yet. Type a tag above to add it to the current segment.')}</div>}
        {allTags.map((tag) => (
          <TagChip
            key={tag}
            name={tag}
            count={countsInFile.get(tag) ?? 0}
            active={currentSegmentTags.has(tag)}
            disabled={noCurrentSegment}
            onToggle={() => onToggleTag(currentSegIndex, tag)}
            onAddToSelected={() => onAddTagToSelected(tag)}
            onRemoveFromAll={() => onRemoveTagFromAll(tag)}
          />
        ))}
      </div>
    </motion.div>
  );
}
