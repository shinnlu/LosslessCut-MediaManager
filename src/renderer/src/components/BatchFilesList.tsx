import type { DragEventHandler, PointerEvent as ReactPointerEvent } from 'react';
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
import { controlsBackground, darkModeTransition, primaryColor } from '../colors';
import type { BatchFile as BatchFileType } from '../types';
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


const iconStyle = {
  flexShrink: 0,
  color: 'var(--gray-12)',
  cursor: 'pointer',
  padding: '.2em .3em',
};

function BatchFilesList({ selectedBatchFiles, filePath, width: defaultWidth, batchFiles, setBatchFiles, onBatchFileSelect, batchListRemoveFile, closeBatch, onMergeFilesClick, onBatchConvertToSupportedFormatClick, onMoveFilesClick, onDrop }: {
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
  onMoveFilesClick: (paths: string[]) => void,
  onDrop: DragEventHandler<HTMLDivElement>,
}) {
  const { t } = useTranslation();
  const { springAnimation, simpleMode } = useUserSettings();

  const [sortDesc, setSortDesc] = useState<boolean>();
  const [draggingId, setDraggingId] = useState<UniqueIdentifier | undefined>();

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

  // Checked files, e.g. for moving them to another folder (separate from the selected file, which is the one to open)
  const [checkedPathsRaw, setCheckedPaths] = useState<ReadonlySet<string>>(() => new Set());
  // Files that were removed from the list are no longer checked
  const checkedPaths = useMemo(() => batchFiles.map((f) => f.path).filter((path) => checkedPathsRaw.has(path)), [batchFiles, checkedPathsRaw]);
  const allChecked = batchFiles.length > 0 && checkedPaths.length === batchFiles.length;

  const handleCheckedChange = useCallback((path: string, checked: boolean) => {
    setCheckedPaths((existing) => {
      const newSet = new Set(existing);
      if (checked) newSet.add(path);
      else newSet.delete(path);
      return newSet;
    });
  }, []);

  const handleCheckAllChange = useCallback((value: boolean | 'indeterminate') => {
    setCheckedPaths(value === true ? new Set(batchFiles.map((f) => f.path)) : new Set());
  }, [batchFiles]);

  const handleMoveClick = useCallback(() => {
    if (checkedPaths.length > 0) onMoveFilesClick(checkedPaths);
  }, [checkedPaths, onMoveFilesClick]);

  const sortableList = batchFiles.map((batchFile) => ({ id: batchFile.path, batchFile }));

  const onSortClick = useCallback(() => {
    const newSortDesc = sortDesc == null ? false : !sortDesc;
    const sortedFiles = [...batchFiles];
    const order = newSortDesc ? -1 : 1;
    // natural language sort (numeric) https://github.com/mifi/lossless-cut/issues/844
    sortedFiles.sort((a, b) => order * a.name.localeCompare(b.name, 'en-US', { numeric: true }));
    setBatchFiles(sortedFiles);
    setSortDesc(newSortDesc);
  }, [batchFiles, setBatchFiles, sortDesc]);

  const SortIcon = sortDesc ? FaSortAlphaDown : FaSortAlphaUp;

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
      setBatchFiles(newList.map((item) => item.batchFile));
    }
  };

  const draggingFile = useMemo(() => sortableList.find((s) => s.id === draggingId), [sortableList, draggingId]);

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

      <div style={{ paddingBottom: '.5em', paddingTop: 0, paddingLeft: '.5em', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '.2em' }}>
        {batchFiles.length > 0 && (
          <Checkbox
            checked={allChecked || (checkedPaths.length > 0 && 'indeterminate')}
            onCheckedChange={handleCheckAllChange}
            aria-label={t('Check all')}
            title={t('Check all')}
            style={{ marginRight: '.2em' }}
          />
        )}
        <div style={{ fontSize: '.8em' }}>{t('Batch file list')}{batchFiles.length > 0 && ` (${checkedPaths.length > 0 ? `${checkedPaths.length}/` : ''}${batchFiles.length})`}</div>
        <div style={{ flexGrow: 1 }} />
        <FaHatWizard role="button" title={`${t('Convert to supported format')}...`} style={iconStyle} onClick={onBatchConvertToSupportedFormatClick} />
        <MdDriveFileMove role="button" title={`${t('Move checked files to folder')}...`} style={{ ...iconStyle, fontSize: '1.2em', opacity: checkedPaths.length > 0 ? 1 : 0.4, cursor: checkedPaths.length > 0 ? 'pointer' : 'default' }} onClick={handleMoveClick} />
        <SortIcon role="button" title={t('Sort items')} style={iconStyle} onClick={onSortClick} />
        <AiOutlineMergeCells className={simpleMode ? 'export-animation' : undefined} role="button" title={`${t('Merge/concatenate files')}...`} style={{ ...iconStyle, color: 'white', background: primaryColor, borderRadius: '.5em' }} onClick={onMergeFilesClick} />
        <FaTimes role="button" title={t('Close batch')} style={{ ...iconStyle, fontSize: '1.1em', color: 'var(--gray-11)' }} onClick={closeBatch} />
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} onDragStart={handleDragStart} modifiers={[restrictToVerticalAxis]}>
        <SortableContext items={sortableList} strategy={verticalListSortingStrategy}>
          <div style={{ overflowX: 'hidden', overflowY: 'auto' }}>
            {sortableList.map(({ batchFile: { path, name } }, index) => (
              <BatchFile key={path} index={index} path={path} name={name} isSelected={selectedBatchFiles.includes(path)} isOpen={filePath === path} onSelect={onBatchFileSelect} onDelete={batchListRemoveFile} checked={checkedPathsRaw.has(path)} onCheckedChange={handleCheckedChange} />
            ))}
          </div>
        </SortableContext>

        <DragOverlay>
          {draggingFile ? <BatchFile dragging index={sortableList.indexOf(draggingFile)} path={draggingFile.batchFile.path} name={draggingFile.batchFile.name} /> : null}
        </DragOverlay>
      </DndContext>
    </motion.div>
  );
}

export default memo(BatchFilesList);
