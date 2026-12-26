import type { SubmitEvent } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaArrowDown, FaArrowUp, FaTrashAlt } from 'react-icons/fa';

import * as Dialog from './Dialog';
import Button, { DialogButton } from './Button';
import TextInput from './TextInput';
import useTagCategories from '../hooks/useTagCategories';
import mainApi from '../mainApi';
import { errorToast } from '../swal';
import type { TagCategory } from '../../../main/mediaLibrary';

const inputStyle = { padding: '.3em .5em', fontSize: '1em', minWidth: 0 };

function CategoryNameInput({ category, isNameTaken, onRename }: {
  category: TagCategory,
  isNameTaken: (name: string) => boolean,
  onRename: (name: string) => void,
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(category.name);

  const save = () => {
    const trimmed = name.trim();
    if (trimmed === category.name) return;
    if (trimmed === '' || isNameTaken(trimmed)) {
      if (trimmed !== '') errorToast(t('There is already a category with this name'));
      setName(category.name);
      return;
    }
    onRename(trimmed);
  };

  return (
    <TextInput
      style={inputStyle}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
      aria-label={t('Category name')}
    />
  );
}

function TagCategories({ version, onChanged }: { version: number, onChanged: () => void }) {
  const { t } = useTranslation();
  const { libraryTags, categories, change } = useTagCategories({ version, onChanged });
  const [newName, setNewName] = useState('');

  const isNameTaken = (name: string, exceptId?: number) => categories.some((category) => category.id !== exceptId && category.name.toLowerCase() === name.toLowerCase());

  const add = (e: SubmitEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (name === '') return;
    if (isNameTaken(name)) {
      errorToast(t('There is already a category with this name'));
      return;
    }
    change(() => mainApi.mediaLibraryCreateTagCategory(name));
    setNewName('');
  };

  const move = (index: number, direction: 1 | -1) => {
    const ids = categories.map(({ id }) => id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + direction, 0, id!);
    change(() => mainApi.mediaLibraryReorderTagCategories(ids));
  };

  return (
    <>
      {categories.map((category, index) => {
        const tags = libraryTags.filter(({ categoryId }) => categoryId === category.id);
        return (
          <div key={category.id} style={{ marginBottom: '.7em' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '.3em' }}>
              <CategoryNameInput key={category.name} category={category} isNameTaken={(name) => isNameTaken(name, category.id)} onRename={(name) => change(() => mainApi.mediaLibraryRenameTagCategory(category.id, name))} />
              <Button style={{ padding: '.3em .5em' }} disabled={index === 0} onClick={() => move(index, -1)} title={t('Move up')}><FaArrowUp /></Button>
              <Button style={{ padding: '.3em .5em' }} disabled={index === categories.length - 1} onClick={() => move(index, 1)} title={t('Move down')}><FaArrowDown /></Button>
              <Button style={{ padding: '.3em .5em' }} onClick={() => change(() => mainApi.mediaLibraryDeleteTagCategory(category.id))} title={t('Delete category (its tags become uncategorized)')}><FaTrashAlt /></Button>
            </div>
            <div style={{ fontSize: '.85em', opacity: 0.7, marginTop: '.2em', wordBreak: 'break-word' }}>{tags.map(({ name }) => `#${name}`).join(' ')}</div>
          </div>
        );
      })}

      <form onSubmit={add} style={{ display: 'flex', gap: '.3em', marginTop: '1em' }}>
        <TextInput style={inputStyle} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('New category')} />
        <Button type="submit" style={{ padding: '.3em 1em' }} disabled={newName.trim() === ''}>{t('Add')}</Button>
      </form>
    </>
  );
}

// Add, rename, delete and reorder the tag categories of the media library
export default function TagCategoriesDialog({ open, onOpenChange, version, onChanged }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  version: number,
  onChanged: () => void,
}) {
  const { t } = useTranslation();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content style={{ width: '32em' }}>
          <Dialog.Title>{t('Tag categories')}</Dialog.Title>
          <Dialog.Description>{t('Right click a tag to choose its category. The categories are kept in the folder that is opened in the media manager.')}</Dialog.Description>
          <TagCategories version={version} onChanged={onChanged} />
          <Dialog.ButtonRow>
            <Dialog.Close asChild><DialogButton>{t('Close')}</DialogButton></Dialog.Close>
          </Dialog.ButtonRow>
          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
