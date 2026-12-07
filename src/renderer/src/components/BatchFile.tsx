import type { CSSProperties, MouseEventHandler, SyntheticEvent } from 'react';
import { memo, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { FaExclamationTriangle, FaFile, FaFolderOpen, FaTimes } from 'react-icons/fa';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import useContextMenu from '../hooks/useContextMenu';
import Checkbox from './Checkbox';
import { dangerColor, primaryColor, primaryTextColor, warningColor } from '../colors';
import { showItemInFolder } from '../util';

function BatchFile({ path, index, isOpen, isSelected, name, reason, onSelect, onDelete, dragging, checked, onCheckedChange }: {
  path: string,
  index: number,
  isOpen?: boolean,
  isSelected?: boolean,
  name: string,
  // Why the file has a problem (e.g. it's corrupt). Shown under the name.
  reason?: string | undefined,
  onSelect?: (a: string) => void,
  onDelete?: (a: string) => void,
  dragging?: boolean,
  checked?: boolean,
  onCheckedChange?: (path: string, checked: boolean) => void,
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const { t } = useTranslation();
  const contextMenuTemplate = useMemo(() => [
    { label: t('Show in folder'), click: () => { showItemInFolder(path); } },
    { label: t('Remove'), click: () => onDelete?.(path) },
  ], [t, onDelete, path]);

  useContextMenu(ref, contextMenuTemplate);

  const sortable = useSortable({
    id: path,
    transition: {
      duration: 150,
      easing: 'ease-in-out',
    },
  });

  const setRef = useCallback((node: HTMLDivElement | null) => {
    sortable.setNodeRef(node);
    ref.current = node;
  }, [sortable]);

  const style = useMemo<CSSProperties>(() => ({
    visibility: sortable.isDragging ? 'hidden' : undefined,
    opacity: dragging ? 0.6 : 1,
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    background: isSelected ? 'var(--gray-7)' : undefined,
    cursor: dragging ? 'grabbing' : 'default',
    fontSize: 13,
    padding: '.2em .2em .2em .4em',
    display: 'flex',
    alignItems: 'center',
    alignContent: 'flex-start',
    borderRight: `.3em solid ${isOpen ? primaryColor : 'transparent'}`,
  }), [sortable.isDragging, sortable.transform, sortable.transition, dragging, isSelected, isOpen]);

  const handleClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    onSelect?.(path);
    e.currentTarget.blur();
  }, [onSelect, path]);

  const handleShowInFolderClick = useCallback<MouseEventHandler<SVGElement>>((e) => {
    e.stopPropagation();
    showItemInFolder(path);
  }, [path]);

  const handleCheckedChange = useCallback((value: boolean | 'indeterminate') => {
    onCheckedChange?.(path, value === true);
  }, [onCheckedChange, path]);

  // Don't select the file or start dragging when clicking the checkbox
  const stopPropagation = useCallback((e: SyntheticEvent) => e.stopPropagation(), []);

  const handleDeleteClick = useCallback<MouseEventHandler<SVGElement>>((e) => {
    e.stopPropagation();
    onDelete?.(path);
    e.currentTarget.blur();
  }, [onDelete, path]);

  return (
    <div
      {...sortable.attributes}
      {...sortable.listeners}
      ref={setRef}
      role="button"
      tabIndex={-1}
      style={style}
      title={reason != null ? `${path}\n${reason}` : path}
      onClick={handleClick}
    >
      {onCheckedChange != null && (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div onClick={stopPropagation} onPointerDown={stopPropagation} style={{ flexShrink: 0, marginRight: '.3em' }}>
          <Checkbox checked={checked ?? false} onCheckedChange={handleCheckedChange} aria-label={name} />
        </div>
      )}
      {reason != null
        ? <FaExclamationTriangle style={{ color: warningColor, flexShrink: 0, fontSize: '.9em', marginRight: '.2em' }} />
        : <FaFile style={{ color: isSelected ? primaryTextColor : undefined, flexShrink: 0, fontSize: '1em', marginRight: '.1em' }} />}
      <div style={{ flexShrink: 0, marginRight: '.1em' }}>{index + 1}.</div>
      <div style={{ overflow: 'hidden', minWidth: 0 }}>
        <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', direction: 'rtl' }}>
          <span style={{ direction: 'ltr', unicodeBidi: 'isolate', display: 'inline-block' }}>{name}</span>
        </div>
        {reason != null && <div style={{ fontSize: '.85em', opacity: 0.6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{reason}</div>}
      </div>
      <div style={{ flexGrow: 1 }} />
      <FaFolderOpen style={{ fontSize: '.9em', flexShrink: 0, cursor: 'pointer', padding: '.3em', opacity: 0.7 }} role="button" title={t('Show in folder')} onClick={handleShowInFolderClick} />
      {onDelete && <FaTimes style={{ color: dangerColor, fontSize: '.9em', marginRight: '-.3em', flexShrink: 0, cursor: 'pointer', padding: '.3em' }} role="button" onClick={handleDeleteClick} />}
    </div>
  );
}

export default memo(BatchFile);
