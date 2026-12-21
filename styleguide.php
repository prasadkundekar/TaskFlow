<?php
// Developer-only design foundation preview (Phase 2 / Stage 2).
// Served on localhost only; returns 404 anywhere else so it never ships to users.
$remote = $_SERVER['REMOTE_ADDR'] ?? '';
if (!in_array($remote, ['127.0.0.1', '::1'], true)) {
  http_response_code(404);
  exit('Not found');
}
$sprite = (string) file_get_contents(__DIR__ . '/assets/icons/sprite.svg');
preg_match_all('/<symbol id="i-([a-z0-9-]+)"/', $sprite, $m);
$icons = $m[1];

$groups = [
  'Surfaces' => ['bg', 'surface', 'surface-sunken', 'surface-raised', 'border', 'border-strong'],
  'Text' => ['text', 'text-muted', 'text-subtle'],
  'Accent' => ['accent', 'accent-hover', 'accent-soft', 'accent-text', 'on-accent', 'focus-ring'],
  'Feedback' => ['danger', 'danger-text', 'danger-soft', 'warning', 'warning-text', 'warning-soft', 'success', 'success-text', 'success-soft'],
  'Priority' => ['priority-high', 'priority-high-soft', 'priority-high-solid', 'priority-medium', 'priority-medium-soft', 'priority-medium-solid', 'priority-low', 'priority-low-soft', 'priority-low-solid'],
];
$spaces = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16];
$sizes = ['xs' => 'Caption 12px', 'sm' => 'Meta 13px', 'base' => 'Body 14px', 'md' => 'Emphasis 16px', 'lg' => 'Section 20px', 'xl' => 'Page title 24px', '2xl' => 'Stat 30px'];
$ic = static fn(string $n, string $extra = ''): string =>
  '<svg class="icon' . $extra . '" aria-hidden="true" focusable="false"><use href="assets/icons/sprite.svg#i-' . htmlspecialchars($n) . '"/></svg>';
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#fbfbfa">
  <script src="assets/js/theme-init.js"></script>
  <title>TaskFlow design foundation</title>
  <link rel="stylesheet" href="assets/css/tokens.css">
  <link rel="stylesheet" href="assets/css/base.css">
  <link rel="stylesheet" href="assets/css/layout.css">
  <link rel="stylesheet" href="assets/css/styleguide.css">
  <script type="module" src="assets/js/styleguide.js"></script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>

  <header class="sg-header">
    <div class="l-container l-cluster l-cluster--between">
      <div>
        <h1>Design foundation</h1>
        <p class="text-muted text-sm">Tokens, type, icons and layout primitives. Developer preview only.</p>
      </div>
      <fieldset class="sg-seg" id="theme-switcher">
        <legend class="visually-hidden">Theme</legend>
        <?php foreach (['light' => 'sun', 'dark' => 'moon', 'system' => 'monitor'] as $value => $iconName): ?>
          <input type="radio" name="theme" id="theme-<?= $value ?>" value="<?= $value ?>" class="visually-hidden">
          <label for="theme-<?= $value ?>"><?= $ic($iconName) ?><span><?= ucfirst($value) ?></span></label>
        <?php endforeach; ?>
      </fieldset>
    </div>
  </header>

  <main id="main" class="l-container l-stack" style="--stack-gap: var(--space-10); padding-block: var(--space-8);">
    <p class="text-sm text-muted" id="theme-status" role="status">
      Preference: <strong id="status-pref">-</strong> &middot; Rendered: <strong id="status-resolved">-</strong>
      &middot; Layout: <strong id="status-layout">-</strong>
    </p>

    <section aria-labelledby="h-colour" class="l-stack">
      <h2 id="h-colour">Colour</h2>
      <?php foreach ($groups as $title => $names): ?>
        <div class="l-stack" style="--stack-gap: var(--space-2)">
          <h3><?= $title ?></h3>
          <ul role="list" class="sg-swatches">
            <?php foreach ($names as $n): ?>
              <li class="sg-swatch">
                <span class="sg-swatch__chip" style="background: var(--color-<?= $n ?>)"></span>
                <span class="sg-swatch__name">--color-<?= $n ?></span>
                <span class="sg-swatch__value text-subtle" data-token="--color-<?= $n ?>"></span>
              </li>
            <?php endforeach; ?>
          </ul>
        </div>
      <?php endforeach; ?>
    </section>

    <section aria-labelledby="h-text" class="l-stack">
      <h2 id="h-text">Text on surfaces</h2>
      <div class="l-grid l-grid--panels">
        <?php foreach (['bg' => 'Page', 'surface' => 'Surface', 'surface-sunken' => 'Sunken'] as $s => $label): ?>
          <div class="sg-panel" style="background: var(--color-<?= $s ?>)">
            <p><strong><?= $label ?></strong> - primary text</p>
            <p class="text-muted">Muted text for secondary information</p>
            <p class="text-subtle">Subtle text for hints and placeholders</p>
            <p><a href="#main">Accent link text</a></p>
          </div>
        <?php endforeach; ?>
      </div>
      <ul role="list" class="l-cluster">
        <li><span class="sg-chip sg-chip--high"><?= $ic('flag', ' icon--sm') ?>High</span></li>
        <li><span class="sg-chip sg-chip--medium"><?= $ic('flag', ' icon--sm') ?>Medium</span></li>
        <li><span class="sg-chip sg-chip--low"><?= $ic('flag', ' icon--sm') ?>Low</span></li>
        <li><span class="sg-chip sg-chip--danger"><?= $ic('alert-triangle', ' icon--sm') ?>Overdue</span></li>
        <li><span class="sg-chip sg-chip--accent"><?= $ic('clock', ' icon--sm') ?>Today</span></li>
        <li><button type="button" class="sg-btn"><?= $ic('plus') ?>New task</button></li>
      </ul>
    </section>

    <section aria-labelledby="h-type" class="l-stack">
      <h2 id="h-type">Typography</h2>
      <p class="text-sm text-muted">System font stack (no downloads). Sizes are rem-based so they follow the browser's font-size setting.</p>
      <?php foreach ($sizes as $key => $label): ?>
        <p style="font-size: var(--text-<?= $key ?>)"><?= $label ?> - The quick brown fox jumps over the lazy dog 0123456789</p>
      <?php endforeach; ?>
      <p class="tabular text-2xl" id="tabular-sample">1,111 / 8,888</p>
    </section>

    <section aria-labelledby="h-shape" class="l-stack">
      <h2 id="h-shape">Spacing, radius, shadow, motion</h2>
      <ul role="list" class="l-stack" style="--stack-gap: var(--space-1)">
        <?php foreach ($spaces as $n): ?>
          <li class="l-cluster text-sm"><span class="sg-space" style="width: var(--space-<?= $n ?>)"></span><code>--space-<?= $n ?></code></li>
        <?php endforeach; ?>
      </ul>
      <ul role="list" class="l-cluster" style="--cluster-gap: var(--space-4)">
        <li class="sg-demo" style="border-radius: var(--radius-sm)">radius-sm</li>
        <li class="sg-demo" style="border-radius: var(--radius-md)">radius-md</li>
        <li class="sg-demo" style="border-radius: var(--radius-lg)">radius-lg</li>
        <li class="sg-demo" style="border-radius: var(--radius-full)">full</li>
        <li class="sg-demo" style="box-shadow: var(--shadow-sm)">shadow-sm</li>
        <li class="sg-demo" style="box-shadow: var(--shadow-md)">shadow-md</li>
        <li class="sg-demo" style="box-shadow: var(--shadow-lg)">shadow-lg</li>
      </ul>
      <button type="button" class="sg-motion" id="sg-motion-box">Hover or focus: moves unless reduced motion is on</button>
    </section>

    <section aria-labelledby="h-icons" class="l-stack">
      <h2 id="h-icons">Icons (<?= count($icons) ?>)</h2>
      <ul role="list" class="sg-icons" id="icon-grid">
        <?php foreach ($icons as $n): ?>
          <li><?= $ic($n, ' icon--lg') ?><span class="text-xs text-muted"><?= $n ?></span></li>
        <?php endforeach; ?>
      </ul>
    </section>

    <section aria-labelledby="h-layout" class="l-stack">
      <h2 id="h-layout">Responsive layout primitives</h2>
      <p class="text-sm text-muted">Resize the window: stat grid 2 / 3 / 6 columns; panels 1 / 2; sidebar none (bottom bar) / 64px rail / 248px.</p>
      <div class="l-grid l-grid--stats" id="stat-grid">
        <?php for ($i = 1; $i <= 6; $i++): ?><div class="sg-box">Stat <?= $i ?></div><?php endfor; ?>
      </div>
      <div class="l-grid l-grid--panels" id="panel-grid">
        <div class="sg-box">Panel A</div><div class="sg-box">Panel B</div>
      </div>
      <div class="l-app l-app--demo sg-frame" id="app-demo">
        <aside class="l-app__sidebar sg-box" aria-label="Sidebar wireframe">Sidebar</aside>
        <div class="l-app__main sg-box">Main content area</div>
        <nav class="l-app__bottom-nav sg-box" aria-label="Bottom navigation wireframe">Bottom nav</nav>
      </div>
    </section>
  </main>
</body>
</html>
