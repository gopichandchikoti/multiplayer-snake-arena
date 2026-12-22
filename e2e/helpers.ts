import { expect, type BrowserContext, type ConsoleMessage, type Page } from '@playwright/test';

/** Chromium's headless software GPU prints this performance note while Phaser builds its textures. */
const KNOWN_NOISE = [/GPU stall due to ReadPixels/];

export interface Problems {
  list: string[];
}

/** Collects console errors, page errors, CSP violations and failed requests for a page. */
export function watchProblems(page: Page): Problems {
  const problems: Problems = { list: [] };
  const record = (text: string): void => {
    if (!KNOWN_NOISE.some((rx) => rx.test(text))) problems.list.push(text);
  };
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error' || m.type() === 'warning') record(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    record(`pageerror: ${e.message}`);
  });
  page.on('requestfailed', (r) => {
    record(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`);
  });
  return problems;
}

export async function newPlayer(context: BrowserContext, name: string): Promise<{ page: Page; problems: Problems }> {
  const page = await context.newPage();
  const problems = watchProblems(page);
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  return { page, problems };
}

export async function openOnlineMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Play online' }).click();
  await page.getByRole('heading', { name: 'Play online' }).waitFor();
}

export async function createRoom(page: Page): Promise<string> {
  await openOnlineMenu(page);
  await page.getByRole('button', { name: 'Create room' }).click();
  const code = page.locator('h1 .code');
  await code.waitFor();
  return (await code.textContent())?.trim() ?? '';
}

export async function joinRoom(page: Page, code: string, watch = false): Promise<void> {
  await openOnlineMenu(page);
  await page.getByLabel('Room code').fill(code);
  await page.getByRole('button', { name: watch ? 'Watch' : 'Join', exact: true }).click();
  await page.locator('h1 .code').waitFor();
}

export const ARENA = '.arena';

/**
 * Steers in small squares until the returned function is called. A snake left alone coasts into a wall within
 * about four seconds, which on a slow machine is shorter than taking a screenshot of the arena.
 */
export async function keepCircling(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
    let turn = 0;
    const timer = setInterval(() => {
      const code = keys[turn++ % keys.length] ?? '';
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    }, 450);
    window.addEventListener('stop-circling', () => clearInterval(timer), { once: true });
  });
  return () => page.evaluate(() => void window.dispatchEvent(new Event('stop-circling')));
}

/**
 * Runs a practice match to just after its countdown, then stops the page's clock there. Practice lives entirely in
 * the browser, so the board can be inspected at leisure; without this a slow machine misses the round altogether.
 * Call `page.clock.install()` before opening the page, and `page.clock.resume()` to let the match go on.
 */
export async function freezeAfterCountdown(page: Page): Promise<void> {
  const countdown = page.getByText('Get ready to steer');
  await expect(countdown).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  for (let step = 0; step < 20 && (await countdown.isVisible()); step++) await page.clock.runFor(250);
  await expect(countdown).toBeHidden();
  await page.clock.runFor(500);
}

/**
 * A rough "is something drawn" check: a blank canvas compresses to 1-3 KB, while the drawn
 * checker board alone is well over 10 KB.
 */
export async function arenaLooksDrawn(page: Page): Promise<boolean> {
  // Not locator.screenshot(): that first waits for the element to hold still, which costs seconds during a match.
  const clip = await page.locator(ARENA).boundingBox();
  if (!clip) return false;
  const png = await page.screenshot({ clip });
  return png.length > 10_000;
}
