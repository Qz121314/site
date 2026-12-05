import { expect, test } from '@playwright/test';
import {
  bootstrap,
  installLocalCustomerServiceCtaFixture,
} from './customer-service-cta-local-fixture';
import {
  installLocalMessagesArticleFixture,
  MESSAGE_CARD_IDS,
  MESSAGE_ARTICLE_IDS,
} from './messages-article-local-fixture';
import { findPublishedProductRoute } from './published-storefront-fixtures';

const useLocalFixture = process.env.E2E_LOCAL_SERVER === '1';

test('home shows every visible published section', async ({ page }) => {
  test.skip(!useLocalFixture, 'Uses the deterministic local fixture.');
  await installLocalCustomerServiceCtaFixture(page);
  const base = bootstrap.sectionsIndex.sections[0]!;
  const extra = { ...base, id: 'extra', slug: 'live-cam', name: 'Live Cam' };
  const unpublished = {
    ...base,
    id: 'unpublished',
    slug: 'unpublished',
    name: 'Unpublished',
  };
  const hidden = { ...base, id: 'hidden', slug: 'hidden', name: 'Hidden' };
  await page.route('**/api/public/storefront/bootstrap', (route) =>
    route.fulfill({
      json: {
        ...bootstrap,
        pointer: {
          ...bootstrap.pointer,
          sections: {
            ...bootstrap.pointer.sections,
            extra: bootstrap.pointer.sections['cta-section'],
          },
        },
        sectionsIndex: {
          ...bootstrap.sectionsIndex,
          sections: [base, extra, unpublished],
          hiddenSections: [hidden],
        },
      },
    }),
  );
  await page.goto('/');
  const cards = page.locator('.browse-section-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Escorts');
  await expect(cards.nth(1)).toContainText('Live Cam');
});

test('homepage section card and CTA enter the conversion route while Browse links stay unchanged', async ({
  page,
}) => {
  test.skip(
    !useLocalFixture,
    'Homepage CTA acceptance uses the deterministic local fixture.',
  );
  await installLocalCustomerServiceCtaFixture(page);

  let conversionRequestType: string | null = null;
  await page.route('**/go/section/cta-section', async (route) => {
    conversionRequestType = route.request().resourceType();
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Conversion route</title>',
    });
  });

  await page.goto('/');
  const card = page.locator('.browse-section-card').first();
  const sectionLink = card.locator('.browse-section-card-copy');
  const cardImageLink = card.locator('.browse-section-card-main');
  const cta = card.getByRole('link', { name: 'Browse Escorts: Escorts' });
  await expect(cardImageLink).toHaveAttribute('href', '/go/section/cta-section');
  await expect(sectionLink).toHaveAttribute('href', '/go/section/cta-section');
  await expect(cta).toHaveAttribute('href', '/go/section/cta-section');

  await page.locator('.bottom-nav').getByRole('link', { name: 'Browse' }).click();
  await expect(page).toHaveURL('/browse/');
  await expect(page.locator('.home-recommendation-heading > a').first()).toHaveAttribute(
    'href',
    '/sections/escorts/',
  );

  await page.locator('.bottom-nav').getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await cardImageLink.click();
  await expect(page).toHaveURL('/go/section/cta-section');
  expect(conversionRequestType).toBe('document');
});

test('customer-service CTA opens the chat shell before the Worker handoff resolves', async ({
  page,
  request,
}) => {
  const productHref = useLocalFixture
    ? await installLocalCustomerServiceCtaFixture(page, 'template-a')
    : (await findPublishedProductRoute(request))?.productHref;
  test.skip(!productHref, 'No published product is available for CTA verification.');

  await page.route('**/api/public/storefront/cta/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        label: 'Contact',
        mode: 'customer_service',
        path: '/go/__cta-navigation-test__',
      }),
    });
  });
  await page.route('https://media.test/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>',
    });
  });

  let releaseHandoff!: () => void;
  const holdHandoff = new Promise<void>((resolve) => {
    releaseHandoff = resolve;
  });
  let conversionRequestType: string | null = null;
  let conversionAcceptHeader: string | null = null;
  let conversionRequestCount = 0;
  await page.route('**/go/__cta-navigation-test__', async (route) => {
    conversionRequestCount += 1;
    conversionRequestType = route.request().resourceType();
    conversionAcceptHeader = route.request().headers().accept ?? null;
    await holdHandoff;
    await route.abort();
  });

  await page.goto(productHref!);
  if (useLocalFixture) {
    await expect(page.getByRole('heading', { name: 'CTA Test Product' })).toBeVisible();
    await expect(page.getByText(/Category\s*·/u)).toHaveCount(0);
    await expect(
      page.getByText('Location: Downtown Studio', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('.product-detail-address')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next image' })).toBeVisible();
    await page.getByRole('button', { name: 'Next image' }).click();
    await expect(page.locator('.detail-mobile-media-count')).toHaveText('2 / 2');
  }
  const cta = page.locator(
    '.storefront-route-action-host .product-detail-route-action .cta-button',
  );
  await expect(cta).toBeVisible();
  await expect(cta).toContainText('Contact');

  await cta.click();

  await expect(page).toHaveURL(/\/messages\/new\/\?/u);
  if (useLocalFixture) {
    await expect(page.locator('html')).toHaveAttribute(
      'data-storefront-transition',
      'message-drawer',
    );
  }
  await expect(page.locator('.chat-page')).toBeVisible();
  if (useLocalFixture) {
    await expect(page.locator('.chat-page')).toHaveCSS(
      'animation-name',
      'storefront-message-drawer-enter',
    );
  }
  await expect(page.locator('.chat-header')).toBeVisible();
  await expect(page.locator('.chat-product-card')).toBeVisible();
  await expect(page.locator('.chat-composer')).toBeVisible();
  const connectionStatus = page.getByRole('log').getByRole('status');
  await expect(connectionStatus).toBeVisible();
  await expect(connectionStatus).toHaveText('');
  await page.locator('.chat-page').evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
  });
  const chatViewportContract = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const visualHeight = viewport?.height ?? window.innerHeight;
    const chat = document.querySelector<HTMLElement>('.chat-page');
    const timeline = document.querySelector<HTMLElement>('.chat-timeline');
    const composer = document.querySelector<HTMLElement>('.chat-composer');
    const routeView = document.querySelector<HTMLElement>('.storefront-route-view');
    const chatRect = chat?.getBoundingClientRect();
    const routeRect = routeView?.getBoundingClientRect();
    const composerRect = composer?.getBoundingClientRect();
    return {
      chatHeight: chatRect?.height ?? 0,
      routeHeight: routeRect?.height ?? 0,
      visualHeight,
      timelineHeight: timeline?.getBoundingClientRect().height ?? 0,
      composerBottomGap: composerRect
        ? Math.abs((routeRect?.bottom ?? visualHeight) - composerRect.bottom)
        : Infinity,
      mainPadding: getComputedStyle(document.querySelector('main')!).padding,
    };
  });
  expect(chatViewportContract.chatHeight).toBeGreaterThanOrEqual(
    chatViewportContract.routeHeight - 1.5,
  );
  expect(chatViewportContract.timelineHeight).toBeGreaterThan(300);
  expect(chatViewportContract.composerBottomGap).toBeLessThanOrEqual(1.5);
  expect(chatViewportContract.mainPadding).toBe('0px');
  await expect.poll(() => conversionRequestType).toBe('fetch');
  expect(conversionAcceptHeader).toContain('application/json');
  expect(conversionRequestCount).toBe(1);

  releaseHandoff();
});

test('a second customer-service CTA click starts a distinct handoff', async ({
  page,
}) => {
  test.skip(!useLocalFixture, 'Repeated handoff uses the local product fixture.');
  const productHref = await installLocalCustomerServiceCtaFixture(page, 'template-a');
  await page.route('**/api/public/storefront/cta/*', (route) =>
    route.fulfill({
      json: {
        available: true,
        label: 'Contact',
        mode: 'customer_service',
        path: '/go/__repeat-handoff-test__',
      },
    }),
  );
  await page.route('**/api/public/storefront/support/route/*', (route) =>
    route.fulfill({ json: { available: false } }),
  );
  let handoffRequests = 0;
  await page.route('**/go/__repeat-handoff-test__', (route) => {
    handoffRequests += 1;
    const handoffId = `11111111-1111-4111-8111-${String(handoffRequests).padStart(12, '0')}`;
    return route.fulfill({
      json: {
        path: `/messages/new/?productId=cta-product&sectionId=cta-section&handoffId=${handoffId}`,
      },
    });
  });
  await page.goto(productHref);
  const cta = page.locator('.storefront-route-action-host .cta-button');
  await cta.click();
  await expect(page).toHaveURL(/handoffId=/u);
  const first = new URL(page.url()).searchParams.get('handoffId');
  await page.goBack();
  await cta.click();
  await expect(page).toHaveURL(/handoffId=/u);
  const second = new URL(page.url()).searchParams.get('handoffId');
  expect(handoffRequests).toBe(2);
  expect(second).not.toBe(first);
});

test('message-card compose resolves the card selected support route', async ({
  page,
}) => {
  test.skip(!useLocalFixture, 'Message-card handoff uses the local section fixture.');
  await installLocalCustomerServiceCtaFixture(page);
  let cardRouteRequests = 0;
  await page.route(
    '**/api/public/storefront/support/route/section/cta-section?cardId=card-a',
    (route) => {
      cardRouteRequests += 1;
      return route.fulfill({ json: { available: false } });
    },
  );
  await page.goto(
    '/messages/new/?sectionId=cta-section&cardId=card-a&handoffId=11111111-1111-4111-8111-000000000001',
  );
  await expect(page.locator('.chat-page')).toBeVisible();
  await expect.poll(() => cardRouteRequests).toBe(1);
});

test('default product CTA keeps the existing route transition', async ({ page }) => {
  test.skip(
    !useLocalFixture,
    'Default product CTA transition acceptance uses the deterministic local fixture.',
  );
  const productHref = await installLocalCustomerServiceCtaFixture(page);

  await page.route('**/api/public/storefront/cta/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        label: 'Contact',
        mode: 'customer_service',
        path: '/go/__default-cta-transition-test__',
      }),
    });
  });
  await page.route('**/go/__default-cta-transition-test__', (route) => route.abort());

  await page.goto(productHref);
  await page
    .locator('.storefront-route-action-host .product-detail-route-action .cta-button')
    .click();

  await expect(page).toHaveURL(/\/messages\/new\/\?/u);
  await expect(page.locator('html')).toHaveAttribute(
    'data-storefront-transition',
    'push',
  );
  await expect(page.locator('.chat-page')).toBeVisible();
  await expect(page.locator('.chat-page')).toHaveCSS('animation-name', 'none');
});

test('Messages Articles stay title-only and mark read only on the reading page', async ({
  page,
}) => {
  test.skip(
    !useLocalFixture,
    'Messages Article acceptance uses the deterministic local fixture.',
  );
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const fixture = await installLocalMessagesArticleFixture(page);

  await page.goto('/messages/');

  const listFlow = page.locator('[data-messages-list="conversation-flow"]');
  await expect(listFlow).toBeVisible();
  const flowLinks = listFlow.getByRole('link');
  await expect(flowLinks).toHaveCount(4);
  await expect(flowLinks.nth(0)).toContainText('Alpha guide');
  await expect(flowLinks.nth(1)).toContainText('Beta guide');
  await expect(flowLinks.nth(2)).toContainText('Gamma guide');
  await expect(flowLinks.nth(3)).toContainText('Support');
  await expect(
    page.getByText('The first recommended article from bootstrap metadata.'),
  ).toHaveCount(0);
  await expect(page.getByText('A neutral card without background media.')).toHaveCount(0);
  await expect(page.getByText('Malformed placement')).toHaveCount(0);
  await expect(page.getByText('Recommended articles', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Conversations', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Article', { exact: true })).toHaveCount(0);

  const alphaRow = page.getByRole('link', { name: /Unread article.*Alpha guide/u });
  const betaRow = page.getByRole('link', { name: /Unread article.*Beta guide/u });
  const gammaRow = page.getByRole('link', { name: /Unread article.*Gamma guide/u });
  await expect(alphaRow).toHaveAttribute(
    'href',
    `/articles/${encodeURIComponent(MESSAGE_ARTICLE_IDS.alpha)}/`,
  );
  await expect(alphaRow).toHaveAttribute('data-read-state', 'unread');
  await expect(alphaRow.locator('[data-unread-indicator]')).toHaveCount(1);
  await expect(betaRow.locator('[data-unread-indicator]')).toHaveCount(1);
  await expect(gammaRow.locator('[data-unread-indicator]')).toHaveCount(1);
  await expect(betaRow.locator('img')).toHaveCount(0);
  await expect(alphaRow.locator('img')).toHaveAttribute(
    'src',
    'https://media.example.test/messages/alpha.svg',
  );
  await expect(alphaRow.locator('img')).toBeVisible();
  await expect(gammaRow.locator('img')).toHaveCount(0);

  const rowPresentation = await page.evaluate(() => {
    const alphaTitle = document.querySelector<HTMLElement>(
      '[data-article-id="card-alpha"] h3',
    );
    const betaTitle = document.querySelector<HTMLElement>(
      '[data-article-id="card-beta"] h3',
    );
    const gammaTitle = document.querySelector<HTMLElement>(
      '[data-article-id="card-gamma"] h3',
    );
    if (!alphaTitle || !betaTitle || !gammaTitle) return null;

    const alphaColor = getComputedStyle(alphaTitle).color;
    const betaColor = getComputedStyle(betaTitle).color;
    const gammaColor = getComputedStyle(gammaTitle).color;
    const colorChannels = alphaColor.match(/[\d.]+/gu)?.map(Number) ?? [];
    const lineHeight = Number.parseFloat(getComputedStyle(alphaTitle).lineHeight);
    const titleHeight = alphaTitle.getBoundingClientRect().height;
    const mediaTitleIsLight =
      colorChannels.length >= 3 &&
      colorChannels[0] + colorChannels[1] + colorChannels[2] > 650;
    const titleFitsTwoLines =
      Number.isFinite(lineHeight) && titleHeight <= lineHeight * 2.1;

    return {
      mediaTitleIsLight,
      mediaTitleDiffersFromNeutral: alphaColor !== betaColor,
      failedMediaMatchesNeutral: gammaColor === betaColor,
      titleFitsTwoLines,
    };
  });
  expect(rowPresentation).toEqual({
    mediaTitleIsLight: true,
    mediaTitleDiffersFromNeutral: true,
    failedMediaMatchesNeutral: true,
    titleFitsTwoLines: true,
  });

  const nativeListGeometry = await page.evaluate(() => {
    const list = document.querySelector('[data-messages-list="conversation-flow"]');
    const article = document.querySelector('.messages-article-row');
    const conversation = document.querySelector('.conversation-row');
    const sidebar = document.querySelector('.messages-sidebar');
    if (!list || !article || !conversation || !sidebar) return null;

    const listRect = list.getBoundingClientRect();
    const articleRect = article.getBoundingClientRect();
    const conversationRect = conversation.getBoundingClientRect();
    const sidebarRect = sidebar.getBoundingClientRect();
    const rootStyles = getComputedStyle(document.documentElement);
    const appGutter = Number.parseFloat(rootStyles.getPropertyValue('--app-gutter'));
    const tolerance = 1;

    return {
      articleKeepsNativeFullBleed:
        Math.abs(articleRect.left - listRect.left) < tolerance &&
        Math.abs(articleRect.right - listRect.right) < tolerance,
      conversationUsesContentRail:
        conversationRect.left - articleRect.left > tolerance &&
        articleRect.right - conversationRect.right > tolerance,
      conversationListPadding: [
        getComputedStyle(conversation.parentElement!).paddingLeft,
        getComputedStyle(conversation.parentElement!).paddingRight,
      ],
      listPreservesNativeFullBleed:
        Number.isFinite(appGutter) &&
        Math.abs(listRect.left - (sidebarRect.left - appGutter)) < tolerance &&
        Math.abs(listRect.right - (sidebarRect.right + appGutter)) < tolerance,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(nativeListGeometry).toEqual({
    articleKeepsNativeFullBleed: true,
    conversationUsesContentRail: true,
    conversationListPadding: ['24px', '24px'],
    listPreservesNativeFullBleed: true,
    noHorizontalOverflow: true,
  });

  expect(
    await page.evaluate(() => localStorage.getItem('site:messages:read-articles')),
  ).toBe(null);
  expect(fixture.articleDetailRequests()).toBe(0);
  expect(fixture.supportMutationRequests()).toBe(0);
  const supportRequestsBeforeArticle = fixture.supportHttpRequests();

  const messagesNav = page
    .getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Messages' });
  await expect(messagesNav.getByText('6')).toBeVisible();

  await alphaRow.click();
  await expect(page).toHaveURL(`/articles/${MESSAGE_ARTICLE_IDS.alpha}/`);
  const articleTitle = page.getByRole('heading', { name: /Alpha guide/u, level: 1 });
  await expect(articleTitle).toBeVisible();
  await expect(page.getByText('Article', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Reading section', level: 2 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Details', level: 3 })).toBeVisible();
  await expect(page.getByText('First unordered point')).toBeVisible();
  await expect(page.getByText('First ordered step')).toBeVisible();
  await expect(
    page.getByText(
      'A concise quoted note that should remain visually distinct from the body copy.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'a reference' })).toHaveAttribute(
    'href',
    'https://example.com/reference',
  );
  await expect(page.getByText('inline code', { exact: true })).toBeVisible();
  await expect(page.locator('article pre code')).toContainText('article-reading-code');
  await expect(page.getByRole('img', { name: 'Reading diagram' })).toBeVisible();
  await expect(page.locator('article hr')).toHaveCount(1);
  expect(fixture.articleDetailRequests()).toBe(1);

  const readingLayout = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('.article-reading-navigation');
    const title = document.querySelector<HTMLElement>('#article-title');
    const body = document.querySelector<HTMLElement>('.article-reading-body');
    const image = document.querySelector<HTMLImageElement>(
      '.article-reading-body img[alt="Reading diagram"]',
    );
    const codeBlock = document.querySelector<HTMLElement>('.article-reading-body pre');
    if (!nav || !title || !body || !image || !codeBlock) return null;

    const titleRect = title.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const stickyHeader = getComputedStyle(nav).position === 'sticky';
    const titleFitsViewport =
      titleRect.left >= -1 && titleRect.right <= window.innerWidth + 1;

    return {
      stickyHeader,
      titleFitsViewport,
      imageFitsReadingWidth: imageRect.width <= bodyRect.width + 1,
      codeContainedByReadingWidth: codeBlock.clientWidth <= body.clientWidth + 1,
      codeCanScrollInternally: codeBlock.scrollWidth >= codeBlock.clientWidth,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(readingLayout).toEqual({
    stickyHeader: true,
    titleFitsViewport: true,
    imageFitsReadingWidth: true,
    codeContainedByReadingWidth: true,
    codeCanScrollInternally: true,
    noHorizontalOverflow: true,
  });
  expect(
    await page.evaluate(() => localStorage.getItem('site:messages:read-articles')),
  ).toBe(JSON.stringify([MESSAGE_CARD_IDS.alpha]));

  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL('/messages/');
  const readAlphaRow = page.getByRole('link', { name: /Read article.*Alpha guide/u });
  const betaUnreadIndicator = page
    .getByRole('link', { name: /Unread article.*Beta guide/u })
    .locator('[data-unread-indicator]');
  await expect(readAlphaRow).toHaveAttribute('data-read-state', 'read');
  await expect(readAlphaRow.locator('[data-unread-indicator]')).toHaveCount(0);
  await expect(betaUnreadIndicator).toHaveCount(1);
  await expect(messagesNav.getByText('5')).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem('site:messages:read-articles')),
  ).toBe(JSON.stringify([MESSAGE_CARD_IDS.alpha]));
  expect(fixture.supportHttpRequests()).toBe(supportRequestsBeforeArticle);
  expect(fixture.supportMutationRequests()).toBe(0);
  expect(pageErrors).toEqual([]);
});

test('desktop viewport keeps Messages compact and Article reading width bounded', async ({
  page,
}) => {
  test.skip(
    !useLocalFixture,
    'Messages Article acceptance uses the deterministic local fixture.',
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await installLocalMessagesArticleFixture(page);

  await page.goto('/messages/');
  const alphaRow = page.getByRole('link', { name: /Unread article.*Alpha guide/u });
  await expect(alphaRow).toBeVisible();
  await expect(page.locator('.messages-detail-placeholder')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await alphaRow.click();
  await expect(page).toHaveURL(`/articles/${MESSAGE_ARTICLE_IDS.alpha}/`);
  await expect(
    page.getByRole('heading', { name: /Alpha guide/u, level: 1 }),
  ).toBeVisible();

  const desktopReading = await page.evaluate(() => {
    const article = document.querySelector<HTMLElement>('.article-reading-page');
    if (!article) return null;
    const rect = article.getBoundingClientRect();
    const horizontallyCentered =
      Math.abs(rect.left - (window.innerWidth - rect.right)) < 2;

    return {
      boundedReadingWidth: rect.width <= 760,
      horizontallyCentered,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(desktopReading).toEqual({
    boundedReadingWidth: true,
    horizontallyCentered: true,
    noHorizontalOverflow: true,
  });
});

test('zero Articles leaves the support list unchanged', async ({ page }) => {
  test.skip(
    !useLocalFixture,
    'Messages Article acceptance uses the deterministic local fixture.',
  );
  await installLocalMessagesArticleFixture(page, { messageArticles: [] });

  await page.goto('/messages/');

  const listFlow = page.locator('[data-messages-list="conversation-flow"]');
  await expect(listFlow).toBeVisible();
  const flowLinks = listFlow.getByRole('link');
  await expect(flowLinks).toHaveCount(1);
  await expect(flowLinks.nth(0)).toContainText('Support');
  await expect(page.getByText('Recommended articles', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Conversations', { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem('site:messages:read-articles')),
  ).toBe(null);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});
