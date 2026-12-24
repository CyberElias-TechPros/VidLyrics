import { readFile } from 'node:fs/promises';
import { openProjectMenu, studioButton } from './helpers/starters';
import { readProjectBundle } from '../apps/web/src/media/projectBundle';
import { expect, test, type Page } from '@playwright/test';

const button = (page: Page, name: string) => studioButton(page, name);
const title = (page: Page) => page.getByRole('textbox', { name: 'Project title', exact: true });
const artist = (page: Page) => page.getByRole('textbox', { name: 'Artist', exact: true });
const saved = (page: Page) => expect(page.getByText('Saved locally', { exact: true })).toBeVisible();
const projects = async (page: Page) => { await openProjectMenu(page); await button(page, 'Projects').click(); return page.getByRole('dialog', { name: 'Projects' }); };
const row = (page: Page, label: string) => page.getByRole('dialog', { name: 'Projects' }).locator('.ed-row').filter({ has: page.getByText(label, { exact: true }) });
const open = (page: Page, name: string) => row(page, name).getByRole('button', { name: 'Open', exact: true }).click();

async function rename(page: Page, value: string) {
  await title(page).fill(value);
  await page.keyboard.press('Control+s');
  await saved(page);
}

test('New and Home flush recent edits; a prior checkpoint opens as a separate recovery copy', async ({ page }) => {
  await page.goto('/app');
  await rename(page, 'Before the change');
  await title(page).fill('Latest title');
  await page.getByText('Saving…', { exact: true }).waitFor();
  await (await projects(page)).getByRole('button', { name: 'New project', exact: true }).click();
  await expect(title(page)).toHaveValue('');
  await projects(page);
  await open(page, 'Latest title');
  await expect(title(page)).toHaveValue('Latest title');
  await title(page).fill('Saved before Home');
  await page.getByRole('link', { name: 'Back to home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('link', { name: 'Make a lyric video', exact: true }).click();
  await expect(title(page)).toHaveValue('Saved before Home');
  await projects(page);
  await row(page, 'Saved before Home').getByRole('button', { name: 'Open previous revision as a copy' }).click();
  await expect(title(page)).toHaveValue('Latest title (previous revision)');
  const dialog = await projects(page);
  await expect(dialog.getByText('Saved before Home', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Latest title (previous revision)', { exact: true })).toBeVisible();
});

test('stale autosave cannot clobber edits in another tab; conflict can be saved as a copy', async ({ context, page }) => {
  await page.goto('/app'); await rename(page, 'Common revision');
  const other = await context.newPage();
  await other.goto('/app'); await projects(other); await open(other, 'Common revision');
  await expect(title(other)).toHaveValue('Common revision');
  await rename(page, 'First tab title');
  await artist(other).fill('Second tab artist');
  await other.keyboard.press('Control+s');
  await expect(other.getByText('Save conflict', { exact: true })).toBeVisible();
  const dialog = await projects(other);
  await dialog.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(title(other)).toHaveValue('Common revision');
  await dialog.getByRole('button', { name: 'Save this edit as a copy', exact: true }).click();
  await expect(title(other)).toHaveValue('Common revision (recovered edit)');
  await expect(artist(other)).toHaveValue('Second tab artist');
  await projects(other); await open(other, 'First tab title');
  await expect(title(other)).toHaveValue('First tab title');
  await expect(artist(other)).toHaveValue('');
});

test('opening an older JSON snapshot creates a copy without replacing the newer cut', async ({ page }) => {
  await page.goto('/app');
  await rename(page, 'Original snapshot');
  await button(page, 'Step 5: Export').click();
  const [json] = await Promise.all([page.waitForEvent('download'), button(page, 'Export project (JSON only)').click()]);
  await rename(page, 'Newer saved draft');
  await page.getByLabel('Open project file').setInputFiles({ name: 'older.vidlyricsproject', mimeType: 'application/json', buffer: await readFile((await json.path())!) });
  await expect(page.getByText('Project opened', { exact: true })).toBeVisible();
  const dialog = await projects(page);
  await expect(dialog.getByText('Original snapshot', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Newer saved draft', { exact: true })).toBeVisible();
});

test('deleting a different project cannot sweep newly imported artwork', async ({ context, page }) => {
  await page.goto('/app'); await rename(page, 'Unrelated disposable cut');
  const dialog = await projects(page);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  const other = await context.newPage();
  await other.goto('/app');
  await other.getByLabel('Open project file').setInputFiles({ name: 'art.spec.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ kind: 'vidlyrics.spec', title: 'Working with artwork', scenes: [{ text: 'Add artwork here.', duration: 2 }] })) });
  await other.getByText('Video spec applied', { exact: true }).waitFor();
  await button(other, 'Storyboard').click();
  await button(other, 'Select scene 1: Add artwork here.').click();
  await other.getByLabel('Add character or prop image').setInputFiles('examples/assets/moonbot.png');
  await other.getByText('Character image added', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await expect(dialog.getByText('No saved projects yet.', { exact: true }).or(dialog.getByText('Working with artwork', { exact: true }))).toBeVisible();
  await saved(other);
  const otherDialog = await projects(other);
  const [backup] = await Promise.all([other.waitForEvent('download'), otherDialog.getByRole('button', { name: 'Save backup with media', exact: true }).click()]);
  expect(backup.suggestedFilename()).toMatch(/\.vidlyricsbundle$/);
  const bundle = await readProjectBundle(new Blob([new Uint8Array(await readFile((await backup.path())!))]));
  const image = bundle.assets.find(asset => asset.record.fileName === 'moonbot.png');
  expect(image && Buffer.from(image.payload instanceof Blob ? await image.payload.arrayBuffer() : image.payload)).toEqual(await readFile('examples/assets/moonbot.png'));
});

test('quota errors keep the edit in place and do not signal saved; a retry can commit it', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === 'projects' && localStorage.getItem('test.quota') === 'full') throw new DOMException('Quota full', 'QuotaExceededError');
      return original.call(this, value, ...args);
    };
  });
  await page.goto('/app'); await rename(page, 'Already saved');
  await page.evaluate(() => localStorage.setItem('test.quota', 'full'));
  await title(page).fill('Retain my unsaved edit');
  await page.keyboard.press('Control+s');
  await expect(page.getByText('Not saved', { exact: true })).toBeVisible();
  const dialog = await projects(page);
  await dialog.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(page.getByText('Opening project', { exact: true })).toBeHidden();
  await expect(title(page)).toHaveValue('Retain my unsaved edit');
  await expect(dialog.getByText(/Browser storage is full/)).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('test.quota'));
  await dialog.getByRole('button', { name: 'Retry save' }).click();
  await saved(page);
  await dialog.getByRole('button', { name: 'New project', exact: true }).click();
  await projects(page); await open(page, 'Retain my unsaved edit');
  await expect(title(page)).toHaveValue('Retain my unsaved edit');
});

test('a rejected edit can explicitly be discarded and the winning revision reopened', async ({ context, page }) => {
  await page.goto('/app'); await rename(page, 'Shared draft');
  const other = await context.newPage();
  await other.goto('/app'); await projects(other); await open(other, 'Shared draft');
  await expect(title(other)).toHaveValue('Shared draft');
  await rename(page, 'Winning revision');
  await renameConflict(other, 'Rejected draft');
  const dialog = await projects(other);
  await dialog.getByRole('button', { name: 'Reopen saved cut…' }).click();
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(title(other)).toHaveValue('Rejected draft');
  await dialog.getByRole('button', { name: 'Reopen saved cut…' }).click();
  await dialog.getByRole('button', { name: 'Discard unsaved edits and reopen' }).click();
  await expect(title(other)).toHaveValue('Winning revision');
  await saved(other);
  await rename(other, 'New edit of the winner'); // uses the loaded revision, not the stale one
});

async function renameConflict(page: Page, value: string) {
  await title(page).fill(value); await page.keyboard.press('Control+s');
  await expect(page.getByText('Save conflict', { exact: true })).toBeVisible();
}

test('an edit during the write stays dirty and is included in a flush before switching', async ({ page }) => {
  await page.goto('/app'); await rename(page, 'Existing revision');
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/state/store.ts');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...arg) {
      if (this.name === 'projects' && value.project.meta.title === 'First edit') {
        IDBObjectStore.prototype.put = put;
        // The write captured the first immutable snapshot; change the active edit before commit.
        useEditor.getState().setMeta({ artist: 'Edited during the write' });
      }
      return put.call(this, value, ...arg);
    };
  });
  await title(page).fill('First edit');
  await page.keyboard.press('Control+s');
  await expect(artist(page)).toHaveValue('Edited during the write');
  await expect(page.getByText('Saving…', { exact: true })).toBeVisible();
  await (await projects(page)).getByRole('button', { name: 'New project', exact: true }).click();
  await expect(title(page)).toHaveValue('');
  await page.reload();
  await projects(page); await open(page, 'First edit');
  await expect(artist(page)).toHaveValue('Edited during the write');
  await saved(page);
});

test('a stale project-list confirmation cannot delete a newer checkpoint', async ({ page, context }) => {
  await page.goto('/app'); await rename(page, 'Older revision');
  const other = await context.newPage();
  await other.goto('/app');
  const dialog = await projects(other);
  await row(other, 'Older revision').getByRole('button', { name: 'Delete', exact: true }).click();
  await rename(page, 'Do not delete this revision');
  await dialog.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await expect(other.getByText('Project deletion failed', { exact: true })).toBeVisible();
  await open(other, 'Do not delete this revision');
  await expect(title(other)).toHaveValue('Do not delete this revision');
});
