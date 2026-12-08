import type { Page } from '@playwright/test';

export const projectTitle = (page: Page) => page.locator('.project-title__trigger');
export const projectMenu = (page: Page) => page.getByRole('dialog', { name: '프로젝트 메뉴', exact: true });

export async function openProjectView(page: Page, label: '대화' | '맡긴 일' | '프로젝트 설정') {
  await projectTitle(page).click();
  await projectMenu(page).getByRole('navigation', { name: '프로젝트 화면' }).getByRole('button', { name: label, exact: true }).click();
}
