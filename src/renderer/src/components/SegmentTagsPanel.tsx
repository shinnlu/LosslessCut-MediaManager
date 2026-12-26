import type { KeyboardEvent, MouseEvent } from 'react';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { FaCog, FaPlus } from 'react-icons/fa';

import { popupNativeMenu } from '../hooks/useNativeMenu';
import useTagCategories from '../hooks/useTagCategories';
import useUserSettings from '../hooks/useUserSettings';
import TextInput from './TextInput';
import { controlsBackground, darkModeTransition } from '../colors';
import type { ContextMenuTemplate, StateSegment } from '../types';
import { getSimpleTags, groupTagsByCategory, parseSimpleTagsInput } from '../../../common/simpleTags';

export const segmentTagsPanelWidth = 150;

// Keyboard shortcuts only work when nothing has focus, so give it back after a click.
// Otherwise e.g. Space would click the tag again instead of pausing, and other shortcuts would do nothing
const blurAfter = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
  fn();
  e.currentTarget.blur();
};

function TagChip({ name, count, active, disabled, onToggle, onAddToSelected, onRemoveFromAll, onRenameInFile, onRenameInAllFiles, onManageCategories, getCategoryMenuItem }: {
  name: string,
  count: number,
  active: boolean,
  disabled: boolean,
  onToggle: () => void,
  onAddToSelected: () => void,
  onRemoveFromAll: () => void,
  onRenameInFile: () => void,
  onRenameInAllFiles: () => void,
  onManageCategories: () => void,
  getCategoryMenuItem: (name: string) => ContextMenuTemplate[number],
}) {
  const { t } = useTranslation();

  const toggleLabel = active ? 'remove' : 'add';
  const toggleLabels = useMemo(() => ({ add: t('Add to current segment'), remove: t('Remove from current segment') }), [t]);
  const toggleTitles = useMemo(() => ({ add: t('Click to add to the current segment. Right click for more'), remove: t('Click to remove from the current segment. Right click for more') }), [t]);

  const onContextMenu = () => popupNativeMenu([
    { label: toggleLabels[toggleLabel], click: onToggle, enabled: !disabled },
    { label: t('Add to all selected segments'), click: onAddToSelected },
    { type: 'separator' },
    { label: t('Remove from all segments ({{count}})', { count }), click: onRemoveFromAll, enabled: count > 0 },
    { type: 'separator' },
    getCategoryMenuItem(name),
    { label: t('Manage categories...'), click: onManageCategories },
    { type: 'separator' },
    { label: t('Rename in this video...'), click: onRenameInFile, enabled: count > 0 },
    { label: t('Rename in all videos...'), click: onRenameInAllFiles },
  ]);

  return (
    <button
      type="button"
      onContextMenu={onContextMenu}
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
export default function SegmentTagsPanel({ cutSegments, currentSegIndex, onToggleTag, onAddTags, onAddTagToSelected, onRemoveTagFromAll, onRenameTagInFile, onRenameTagInAllFiles, onManageCategories, tagsVersion, onCategoriesChanged }: {
  cutSegments: StateSegment[],
  currentSegIndex: number,
  onToggleTag: (index: number, name: string) => void,
  onAddTags: (index: number, names: string[]) => void,
  onAddTagToSelected: (name: string) => void,
  onRemoveTagFromAll: (name: string) => void,
  onRenameTagInFile: (name: string) => void,
  onRenameTagInAllFiles: (name: string) => void,
  onManageCategories: () => void,
  // Changes when the tags or categories of the media library have changed
  tagsVersion: number,
  onCategoriesChanged: () => void,
}) {
  const { t } = useTranslation();
  const { springAnimation } = useUserSettings();
  const datalistId = useId();

  const [newTagsInput, setNewTagsInput] = useState('');

  // Tags of all files in the media library
  const { libraryTags, categories, getCategoryId, getCategoryMenuItem } = useTagCategories({ version: tagsVersion, onChanged: onCategoriesChanged });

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
    return [...fileTags, ...libraryTags.map(({ name }) => name).filter((tag) => !known.has(tag.toLowerCase()))];
  }, [countsInFile, libraryTags]);

  const tagGroups = useMemo(() => groupTagsByCategory(allTags.map((name) => ({ name, categoryId: getCategoryId(name) })), categories), [allTags, categories, getCategoryId]);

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
        <span style={{ flexGrow: 1 }} />
        <button type="button" onClick={blurAfter(onManageCategories)} title={t('Manage categories...')} style={{ flexShrink: 0, cursor: 'pointer', background: 'none', border: 'none', color: 'var(--gray-11)', padding: '0 .2em' }}>
          <FaCog />
        </button>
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
        {tagGroups.map(({ category, tags }) => (
          <div key={category?.id ?? 'uncategorized'} style={{ marginBottom: '.4em' }}>
            {categories.length > 0 && (
              <div style={{ fontSize: '.75em', opacity: 0.8, margin: '.2em 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={category?.name} className="no-user-select">
                {category?.name ?? t('Uncategorized')}
              </div>
            )}
            {tags.map(({ name: tag }) => (
              <TagChip
                key={tag}
                name={tag}
                count={countsInFile.get(tag) ?? 0}
                active={currentSegmentTags.has(tag)}
                disabled={noCurrentSegment}
                onToggle={() => onToggleTag(currentSegIndex, tag)}
                onAddToSelected={() => onAddTagToSelected(tag)}
                onRemoveFromAll={() => onRemoveTagFromAll(tag)}
                onRenameInFile={() => onRenameTagInFile(tag)}
                onRenameInAllFiles={() => onRenameTagInAllFiles(tag)}
                onManageCategories={onManageCategories}
                getCategoryMenuItem={getCategoryMenuItem}
              />
            ))}
          </div>
        ))}
      </div>
    </motion.div>
  );
}
