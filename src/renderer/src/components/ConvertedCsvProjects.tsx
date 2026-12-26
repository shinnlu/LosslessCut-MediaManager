import type { MouseEvent } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaChevronDown, FaChevronUp, FaFileCsv, FaTrashAlt } from 'react-icons/fa';

import Button from './Button';
import type { ConvertedCsvProject } from '../hooks/useOldCsvProjects';
import { basename } from '../util/path';

const buttonStyle = { padding: '.2em .8em', flexShrink: 0 };

// A bar that stays at the bottom until the user has chosen what to do with the CSV files that have been converted to project files (.llc)
export default function ConvertedCsvProjects({ projects, onDelete, onKeep }: {
  projects: ConvertedCsvProject[],
  onDelete: (projects: ConvertedCsvProject[]) => Promise<void>,
  onKeep: (projects: ConvertedCsvProject[]) => void,
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (projects.length === 0) return null;

  // Keyboard shortcuts only work when nothing has focus
  const blurAfter = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    fn();
    e.currentTarget.blur();
  };

  const handleDelete = async (toDelete: ConvertedCsvProject[]) => {
    setDeleting(true);
    try {
      await onDelete(toDelete);
    } finally {
      setDeleting(false);
    }
  };

  const Chevron = expanded ? FaChevronDown : FaChevronUp;

  return (
    <div style={{ flexShrink: 0, borderTop: '1px solid var(--amber-8)', backgroundColor: 'var(--amber-3)', color: 'var(--gray-12)', fontSize: '.8em', padding: '.4em .6em' }}>
      {expanded && (
        <div style={{ maxHeight: '10em', overflowY: 'auto', marginBottom: '.4em' }} className="consistent-scrollbar">
          {projects.map((project) => (
            <div key={project.csvPath} style={{ display: 'flex', alignItems: 'center', gap: '.5em', padding: '.15em 0' }}>
              <span style={{ flexGrow: 1, wordBreak: 'break-all' }} title={`${project.csvPath}\n→ ${project.projectPath}`}>{basename(project.csvPath)} → {basename(project.projectPath)}</span>
              <span style={{ opacity: 0.7, whiteSpace: 'nowrap' }}>{t('Segments')}: {project.numSegments}</span>
              <Button style={buttonStyle} disabled={deleting} onClick={blurAfter(() => { handleDelete([project]); })} title={t('Move the CSV file to the trash')}><FaTrashAlt /></Button>
              <Button style={buttonStyle} disabled={deleting} onClick={blurAfter(() => onKeep([project]))}>{t('Keep')}</Button>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '.5em' }}>
        <FaFileCsv style={{ flexShrink: 0 }} />
        <span style={{ flexGrow: 1 }}>{t('Old CSV projects converted to .llc: {{count}}. Check that the segments are correct, then you can delete the CSV files.', { count: projects.length })}</span>
        <Button style={buttonStyle} onClick={blurAfter(() => setExpanded((v) => !v))}><Chevron style={{ verticalAlign: 'middle' }} /> {t('Show files')}</Button>
        <Button style={buttonStyle} disabled={deleting} onClick={blurAfter(() => { handleDelete(projects); })} title={t('Move the CSV files to the trash')}><FaTrashAlt style={{ verticalAlign: 'middle' }} /> {t('Delete CSV files')}</Button>
        <Button style={buttonStyle} disabled={deleting} onClick={blurAfter(() => onKeep(projects))} title={t('Keep the CSV files, and close this message')}>{t('Keep')}</Button>
      </div>
    </div>
  );
}
