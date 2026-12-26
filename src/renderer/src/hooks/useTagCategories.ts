import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import mainApi from '../mainApi';
import { newTagCategoryDialog } from '../dialogs';
import { errorToast } from '../swal';
import type { ContextMenuTemplate } from '../types';
import { isSameSimpleTag } from '../../../common/simpleTags';
import type { LibraryTag, TagCategory } from '../../../main/mediaLibrary';


// The tags and tag categories of the media library ("Media manager").
// They are loaded again when `version` or `rootDir` changes (each folder has its own library).
export default function useTagCategories({ version, rootDir, onChanged }: {
  version: number,
  rootDir?: string | undefined,
  // Called after categories have been changed here. Must change `version`
  onChanged: () => void,
}) {
  const { t } = useTranslation();
  const [libraryTags, setLibraryTags] = useState<LibraryTag[]>([]);
  const [categories, setCategories] = useState<TagCategory[]>([]);

  useEffect(() => {
    let canceled = false;
    (async () => {
      const [newTags, newCategories] = await Promise.all([mainApi.mediaLibraryListTags(), mainApi.mediaLibraryListTagCategories()]);
      if (canceled) return;
      setLibraryTags(newTags);
      setCategories(newCategories);
    })().catch((err: unknown) => console.error('Failed to list tags', err));
    return () => { canceled = true; };
  }, [version, rootDir]);

  // Runs a change of the categories, and shows an error if it fails
  const change = useCallback(async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      console.error('Failed to change tag categories', err);
      errorToast(t('Unable to change the tag categories. Make sure that a folder has been chosen in the media manager.'));
    }
    onChanged();
  }, [onChanged, t]);

  const getCategoryId = useCallback((tagName: string) => libraryTags.find(({ name }) => isSameSimpleTag(name, tagName))?.categoryId, [libraryTags]);

  // Menu item for choosing the category of a tag
  const getCategoryMenuItem = useCallback((tagName: string): ContextMenuTemplate[number] => {
    const currentId = getCategoryId(tagName);
    return {
      label: t('Category'),
      submenu: [
        // & would be shown as a mnemonic
        ...categories.map(({ id, name }) => ({ label: name.replaceAll('&', '&&'), type: 'checkbox' as const, checked: id === currentId, click: () => { change(() => mainApi.mediaLibrarySetTagCategory(tagName, id)); } })),
        { label: t('Uncategorized'), type: 'checkbox', checked: currentId == null, click: () => { change(() => mainApi.mediaLibrarySetTagCategory(tagName, null)); } },
        { type: 'separator' },
        {
          label: t('New category...'),
          click: async () => {
            const name = await newTagCategoryDialog();
            if (!name) return;
            await change(async () => {
              const { id } = await mainApi.mediaLibraryCreateTagCategory(name);
              await mainApi.mediaLibrarySetTagCategory(tagName, id);
            });
          },
        },
      ],
    };
  }, [categories, change, getCategoryId, t]);

  return { libraryTags, categories, change, getCategoryId, getCategoryMenuItem };
}
