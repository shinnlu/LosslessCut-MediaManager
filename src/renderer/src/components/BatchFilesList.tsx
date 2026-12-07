import type { CSSProperties, DragEventHandler, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { FaTimes, FaHatWizard, FaSortAlphaDown, FaSortAlphaUp } from 'react-icons/fa';
import { AiOutlineMergeCells } from 'react-icons/ai';
import { MdDriveFileMove } from 'react-icons/md';
import type { DragEndEvent, DragStartEvent, UniqueIdentifier } from '@dnd-kit/core';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import BatchFile from './BatchFile';
import { controlsBackground, darkModeTransition, primaryColor, warningColor } from '../colors';
import type { BatchFile as BatchFileType, ProblemFile } from '../types';
import useUserSettings from '../hooks/useUserSettings';
import Checkbox from './Checkbox';

const widthStorageKey = 'batchFilesListWidth';
const minWidth = 160;
const maxWidth = 900;
const clampWidth = (w: number) => Math.round(Math.min(maxWidth, Math.max(minWidth, w)));

function getStoredWidth(defaultWidth: number) {
  const stored = Number(localStorage.getItem(widthStorageKey));
  return Number.isFinite(stored) && stored > 0 ? clampWidth(stored) : defaultWidth;
}

export type FileListTab = 'batch' | 'problems';


const iconStyle = {
  flexShrink: 0,
  color: 'var(--gray-12)',
  cursor: 'pointer',
  padding: '.2em .3em',
};

// Checked files, e.g. for moving them to another folder (separate from the selected file, which is the one to open)
function useCheckedPaths(files: BatchFileType[]) {
  const [checkedSet, setCheckedSet] = useState<ReadonlySet<string>>(() => new Set());
  // Files that were removed from the list are no longer checked
  const checkedPaths = useMemo(() => files.map((f) => f.path).filter((path) => checkedSet.has(path)), [files, checkedSet]);
  const allChecked = files.length > 0 && checkedPaths.length === files.length;

  const onCheckedChange = useCallback((path: string, checked: boolean) => {
    setCheckedSet((existing) => {
      const newSet = new Set(existing);
      if (checked) newSet.add(path);
      else newSet.delete(path);
      return newSet;
    });
  }, []);

  const onCheckAllChange = useCallback((value: boolean | 'indeterminate') => {
    setCheckedSet(value === true ? new Set(files.map((f) => f.path)) : new Set());
  }, [files]);

  return { checkedSet, checkedPaths, allChecked, onCheckedChange, onCheckAllChange };
}

// A list of files that can be reordered by dragging, with a checkbox for each file
function SortableFileList<T extends BatchFileType & { reason?: string }>({ files, setFiles, selectedPaths, openPath, onSelect, onDelete, checkedSet, onCheckedChange }: {
  files: T[],
  setFiles: (files: T[]) => void,
  selectedPaths: string[],
  openPath?: string | undefined,
  onSelect: (path: string) => void,
  onDelete: (path: string) => void,
  checkedSet: ReadonlySet<string>,
  onCheckedChange: (path: string, checked: boolean) => void,
}) {
  const [draggingId, setDraggingId] = useState<UniqueIdentifier | undefined>();

  const sortableList = useMemo(() => files.map((file) => ({ id: file.path, file })), [files]);

  const sensors = useSensors(useSensor(PointerSensor, {
    activationConstraint: {
      distance: 10,
    },
  }));

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(undefined);
    const { active, over } = event;
    if (over != null && active.id !== over?.id) {
      const ids = sortableList.map((s) => s.id);
      const oldIndex = ids.indexOf(active.id as string);
      const newIndex = ids.indexOf(over.id as string);
      const newList = arrayMove(sortableList, oldIndex, newIndex);
      setFiles(newList.map((item) => item.file));
    }
  };

  const draggingFile = useMemo(() => sortableList.find((s) => s.id === draggingId), [sortableList, draggingId]);

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} onDragStart={handleDragStart} modifiers={[restrictToVerticalAxis]}>
      <SortableContext items={sortableList} strategy={verticalListSortingStrategy}>
        <div style={{ overflowX: 'hidden', overflowY: 'auto' }}>
          {sortableList.map(({ file: { path, name, reason } }, index) => (
            <BatchFile key={path} index={index} path={path} name={name} reason={reason} isSelected={selectedPaths.includes(path)} isOpen={openPath === path} onSelect={onSelect} onDelete={onDelete} checked={checkedSet.has(path)} onCheckedChange={onCheckedChange} />
          ))}
        </div>
      </SortableContext>

      <DragOverlay>
        {draggingFile ? <BatchFile dragging index={sortableList.indexOf(draggingFile)} path={draggingFile.file.path} name={draggingFile.file.name} reason={draggingFile.file.reason} /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Tab({ active, onClick, children, style }: { active: boolean, onClick: () => void, children: ReactNode, style?: CSSProperties }) {
  return (
    <button
      type="button"
      className="button-unstyled"
      onClick={onClick}
      style={{ flexGrow: 1, fontSize: '.8em', padding: '.4em .3em', cursor: 'pointer', textAlign: 'center', borderBottom: `2px solid ${active ? primaryColor : 'transparent'}`, opacity: active ? 1 : 0.6, whiteSpace: 'nowrap', ...style }}
    >
      {children}
    </button>
  );
}

function BatchFilesList({ selectedBatchFiles, filePath, width: defaultWidth, batchFiles, setBatchFiles, onBatchFileSelect, batchListRemoveFile, closeBatch, onMergeFilesClick, onBatchConvertToSupportedFormatClick, onMoveFilesClick, problemFiles, setProblemFiles, activeTab: activeTabIn, onActiveTabChange, onDrop }: {
  selectedBatchFiles: string[],
  filePath: string | undefined,
  width: number,
  batchFiles: BatchFileType[],
  setBatchFiles: (f: BatchFileType[]) => void,
  onBatchFileSelect: (f: string) => void,
  batchListRemoveFile: (path: string | undefined) => void,
  closeBatch: () => void,
  onMergeFilesClick: () => void,
  onBatchConvertToSupportedFormatClick: () => void,
  onMoveFilesClick: (paths: string[], list: FileListTab) => void,
  // Files with problems (e.g. corrupt files) found by a scan, shown in a separate tab
  problemFiles: ProblemFile[],
  setProblemFiles: (f: ProblemFile[]) => void,
  activeTab: FileListTab,
  onActiveTabChange: (tab: FileListTab) => void,
  onDrop: DragEventHandler<HTMLDivElement>,
}) {
  const { t } = useTranslation();
  const { springAnimation, simpleMode } = useUserSettings();

  const [sortDesc, setSortDesc] = useState<boolean>();

  // Don't show an empty tab if the other one has files
  let activeTab = activeTabIn;
  if (activeTab === 'problems' && problemFiles.length === 0) activeTab = 'batch';
  else if (activeTab === 'batch' && batchFiles.length === 0 && problemFiles.length > 0) activeTab = 'problems';

  // The user can drag the right edge to make the list wider, e.g. to see long file names
  const [width, setWidth] = useState(() => getStoredWidth(defaultWidth));
  const resizeStartRef = useRef<{ x: number, width: number }>(undefined);

  const handleResizePointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeStartRef.current = { x: e.clientX, width };
  }, [width]);

  const handleResizePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (start == null) return;
    setWidth(clampWidth(start.width + e.clientX - start.x));
  }, []);

  const handleResizePointerUp = useCallback(() => {
    if (resizeStartRef.current == null) return;
    resizeStartRef.current = undefined;
    localStorage.setItem(widthStorageKey, String(width));
  }, [width]);

  const handleResizeDoubleClick = useCallback(() => {
    setWidth(defaultWidth);
    localStorage.removeItem(widthStorageKey);
  }, [defaultWidth]);

  const batchChecked = useCheckedPaths(batchFiles);
  const problemChecked = useCheckedPaths(problemFiles);
  const checked = activeTab === 'batch' ? batchChecked : problemChecked;
  const numFiles = activeTab === 'batch' ? batchFiles.length : problemFiles.length;

  const handleMoveClick = useCallback(() => {
    if (checked.checkedPaths.length > 0) onMoveFilesClick(checked.checkedPaths, activeTab);
  }, [activeTab, checked.checkedPaths, onMoveFilesClick]);

  const onSortClick = useCallback(() => {
    const newSortDesc = sortDesc == null ? false : !sortDesc;
    const order = newSortDesc ? -1 : 1;
    // natural language sort (numeric) https://github.com/mifi/lossless-cut/issues/844
    const compare = (a: BatchFileType, b: BatchFileType) => order * a.name.localeCompare(b.name, 'en-US', { numeric: true });
    if (activeTab === 'batch') setBatchFiles(batchFiles.toSorted(compare));
    else setProblemFiles(problemFiles.toSorted(compare));
    setSortDesc(newSortDesc);
  }, [activeTab, batchFiles, problemFiles, setBatchFiles, setProblemFiles, sortDesc]);

  const SortIcon = sortDesc ? FaSortAlphaDown : FaSortAlphaUp;

  // Problem files can't be opened, so selecting one only highlights it
  const [selectedProblemFiles, setSelectedProblemFiles] = useState<string[]>([]);
  const onProblemFileSelect = useCallback((path: string) => setSelectedProblemFiles([path]), []);
  const onProblemFileDelete = useCallback((path: string) => setProblemFiles(problemFiles.filter((f) => f.path !== path)), [problemFiles, setProblemFiles]);
  const onBatchFileDelete = useCallback((path: string) => batchListRemoveFile(path), [batchListRemoveFile]);
  const clearProblemFiles = useCallback(() => setProblemFiles([]), [setProblemFiles]);

  return (
    <motion.div
      className="no-user-select"
      style={{ width, background: controlsBackground, color: 'var(--gray-12)', borderRight: '1px solid var(--gray-7)', transition: darkModeTransition, display: 'flex', flexDirection: 'column', overflowY: 'hidden', overflowX: 'hidden', position: 'relative', flexShrink: 0 }}
      initial={{ x: -width }}
      animate={{ x: 0 }}
      exit={{ x: -width }}
      transition={springAnimation}
      onDrop={onDrop}
    >
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        title={t('Drag to resize. Double click to reset.')}
        style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: 6, cursor: 'col-resize', zIndex: 1 }}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        onDoubleClick={handleResizeDoubleClick}
      />

      {problemFiles.length > 0 && (
        <div style={{ display: 'flex', marginBottom: '.3em', borderBottom: '1px solid var(--gray-6)' }}>
          <Tab active={activeTab === 'batch'} onClick={() => onActiveTabChange('batch')}>{t('Batch file list')} ({batchFiles.length})</Tab>
          <Tab active={activeTab === 'problems'} onClick={() => onActiveTabChange('problems')} style={{ color: warningColor }}>{t('Problem files')} ({problemFiles.length})</Tab>
        </div>
      )}

      <div style={{ paddingBottom: '.5em', paddingTop: 0, paddingLeft: '.5em', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '.2em' }}>
        {numFiles > 0 && (
          <Checkbox
            checked={checked.allChecked || (checked.checkedPaths.length > 0 && 'indeterminate')}
            onCheckedChange={checked.onCheckAllChange}
            aria-label={t('Check all')}
            title={t('Check all')}
            style={{ marginRight: '.2em' }}
          />
        )}
        {/* With tabs, the tab already shows the name of the list */}
        <div style={{ fontSize: '.8em' }}>
          {problemFiles.length === 0 && t('Batch file list')}
          {numFiles > 0 && ` (${checked.checkedPaths.length > 0 ? `${checked.checkedPaths.length}/` : ''}${numFiles})`}
        </div>
        <div style={{ flexGrow: 1 }} />
        {activeTab === 'batch' && <FaHatWizard role="button" title={`${t('Convert to supported format')}...`} style={iconStyle} onClick={onBatchConvertToSupportedFormatClick} />}
        <MdDriveFileMove role="button" title={`${t('Move checked files to folder')}...`} style={{ ...iconStyle, fontSize: '1.2em', opacity: checked.checkedPaths.length > 0 ? 1 : 0.4, cursor: checked.checkedPaths.length > 0 ? 'pointer' : 'default' }} onClick={handleMoveClick} />
        <SortIcon role="button" title={t('Sort items')} style={iconStyle} onClick={onSortClick} />
        {activeTab === 'batch' && <AiOutlineMergeCells className={simpleMode ? 'export-animation' : undefined} role="button" title={`${t('Merge/concatenate files')}...`} style={{ ...iconStyle, color: 'white', background: primaryColor, borderRadius: '.5em' }} onClick={onMergeFilesClick} />}
        {activeTab === 'batch'
          ? <FaTimes role="button" title={t('Close batch')} style={{ ...iconStyle, fontSize: '1.1em', color: 'var(--gray-11)' }} onClick={closeBatch} />
          : <FaTimes role="button" title={t('Clear the problem files list')} style={{ ...iconStyle, fontSize: '1.1em', color: 'var(--gray-11)' }} onClick={clearProblemFiles} />}
      </div>

      {activeTab === 'batch' ? (
        <SortableFileList files={batchFiles} setFiles={setBatchFiles} selectedPaths={selectedBatchFiles} openPath={filePath} onSelect={onBatchFileSelect} onDelete={onBatchFileDelete} checkedSet={batchChecked.checkedSet} onCheckedChange={batchChecked.onCheckedChange} />
      ) : (
        <SortableFileList files={problemFiles} setFiles={setProblemFiles} selectedPaths={selectedProblemFiles} onSelect={onProblemFileSelect} onDelete={onProblemFileDelete} checkedSet={problemChecked.checkedSet} onCheckedChange={problemChecked.onCheckedChange} />
      )}
    </motion.div>
  );
}

export default memo(BatchFilesList);
