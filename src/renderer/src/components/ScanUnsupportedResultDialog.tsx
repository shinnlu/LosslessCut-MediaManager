import { useTranslation } from 'react-i18next';
import { FaExclamationCircle, FaExclamationTriangle, FaForward, FaInfoCircle } from 'react-icons/fa';

import * as Dialog from './Dialog';
import { DialogButton } from './Button';
import { ListItem, UnorderedList } from '../dialogs';
import { dangerColor, warningColor } from '../colors';
import type { ScanResult, UnsupportedFile } from '../util/scanUnsupported';
import { basename } from '../util/path';


function FileList({ files }: { files: UnsupportedFile[] }) {
  return (
    <ul style={{ margin: '.3em 0 1em 0', paddingLeft: '1.5em', maxHeight: '30vh', overflowY: 'auto' }}>
      {files.map(({ path, reason }) => (
        <li key={path} title={path} style={{ marginBottom: '.3em', wordBreak: 'break-all' }}>
          <span style={{ fontWeight: 'bold' }}>{basename(path)}</span>
          <div style={{ fontSize: '.85em', opacity: 0.7 }}>{reason}</div>
        </li>
      ))}
    </ul>
  );
}

export type ScanResultWithRecord = ScanResult & {
  // Folders that were completed in an earlier scan (from the scan record), and not scanned again
  numPreviouslyCompletedDirs: number,
};

export default function ScanUnsupportedResultDialog({ unsupportedFiles, skippedFiles, unreadableFiles, aborted, numPreviouslyCompletedDirs }: ScanResultWithRecord) {
  const { t } = useTranslation();

  return (
    <Dialog.Content aria-describedby={undefined} style={{ width: '50em' }}>
      <Dialog.Title>{t('Scan results')}</Dialog.Title>

      <UnorderedList>
        {aborted && <ListItem icon={<FaInfoCircle />}>{t('The scan was aborted, so not all files were checked. The completed folders are saved in the scan record, so you can continue later.')}</ListItem>}
        {numPreviouslyCompletedDirs > 0 && <ListItem icon={<FaInfoCircle />}>{t('{{count}} folders were completed in an earlier scan and were not scanned again. Their results are included.', { count: numPreviouslyCompletedDirs })}</ListItem>}

        <ListItem icon={<FaExclamationTriangle />} {...(unsupportedFiles.length > 0 && { iconColor: warningColor })} style={{ fontWeight: 'bold' }}>
          {unsupportedFiles.length > 0
            ? t('Found {{count}} unsupported files. They have been added to the batch list, from where you can convert them to a supported format.', { count: unsupportedFiles.length })
            : t('No unsupported files found')}
        </ListItem>
      </UnorderedList>
      {unsupportedFiles.length > 0 && <FileList files={unsupportedFiles} />}

      {unreadableFiles.length > 0 && (
        <>
          <UnorderedList>
            <ListItem icon={<FaExclamationCircle />} iconColor={dangerColor} style={{ fontWeight: 'bold' }}>
              {t('{{count}} media files could not be read (they may be corrupt)', { count: unreadableFiles.length })}
            </ListItem>
          </UnorderedList>
          <FileList files={unreadableFiles} />
        </>
      )}

      {skippedFiles.length > 0 && (
        <>
          <UnorderedList>
            <ListItem icon={<FaForward />} style={{ fontWeight: 'bold' }}>
              {t('{{count}} files were skipped or could not be checked', { count: skippedFiles.length })}
            </ListItem>
          </UnorderedList>
          <FileList files={skippedFiles} />
        </>
      )}

      {(unreadableFiles.length > 0 || skippedFiles.length > 0) && (
        <UnorderedList>
          <ListItem icon={<FaInfoCircle />}>{t('The files above that could not be read or were skipped have been added to the "Problem files" list, next to the batch file list.')}</ListItem>
        </UnorderedList>
      )}

      <Dialog.ButtonRow>
        <Dialog.Close asChild>
          <DialogButton primary>{t('Close')}</DialogButton>
        </Dialog.Close>
      </Dialog.ButtonRow>
    </Dialog.Content>
  );
}
