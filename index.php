<?php
// Defence in depth: the app needs no third-party origins, inline scripts or inline styles, so say so.
// (A CSP header can also carry frame-ancestors, which a <meta> CSP cannot.)
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');
header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
// TaskFlow application shell (Phase 2, Stage 3). All task data lives in the browser.
// Routes must match assets/js/ui/router.js (a unit test checks this).
$routes = [
  ['id' => 'dashboard', 'title' => 'Dashboard', 'icon' => 'layout-dashboard', 'count' => null],
  ['id' => 'my-day', 'title' => 'My Day', 'icon' => 'clock', 'count' => 'myDay'],
  ['id' => 'upcoming', 'title' => 'Upcoming', 'icon' => 'calendar', 'count' => 'upcoming'],
  ['id' => 'all', 'title' => 'All Tasks', 'icon' => 'list-checks', 'count' => 'all'],
  ['id' => 'completed', 'title' => 'Completed', 'icon' => 'check-circle', 'count' => 'completed'],
];
$ic = static fn(string $n, string $extra = ''): string =>
  '<svg class="icon' . $extra . '" aria-hidden="true" focusable="false"><use href="assets/icons/sprite.svg#i-' . $n . '"/></svg>';
$nav = static function (array $routes, bool $badges) use ($ic): string {
  $out = '';
  foreach ($routes as $r) {
    $out .= '<li><a class="nav__link" href="#/' . $r['id'] . '" data-route="' . $r['id'] . '" title="' . $r['title'] . '">'
      . $ic($r['icon']) . '<span class="nav__label">' . $r['title'] . '</span>';
    if ($badges && $r['count']) $out .= '<span class="nav__badge" data-count="' . $r['count'] . '" hidden></span>';
    $out .= '</a></li>';
  }
  return $out;
};
$dialog = static function (string $id, string $titleId, string $title, string $msgId, string $cancelId, string $buttons) use ($ic): string {
  return '<div id="' . $id . '" class="dialog-backdrop" hidden><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="' . $titleId . '" aria-describedby="' . $msgId . '">'
    . '<div class="dialog__head"><h2 id="' . $titleId . '">' . $title . '</h2>'
    . '<button type="button" id="' . $cancelId . '" class="icon-btn" aria-label="Close">' . $ic('x') . '</button></div>'
    . '<p id="' . $msgId . '"></p><div class="dialog__actions">' . $buttons . '</div></div></div>';
};
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fbfbfa">
  <meta name="description" content="TaskFlow: plan, act, achieve.">
  <script src="assets/js/theme-init.js"></script>
  <title>All Tasks · TaskFlow</title>
  <link rel="icon" type="image/svg+xml" href="assets/icons/favicon.svg">
  <link rel="stylesheet" href="assets/css/tokens.css">
  <link rel="stylesheet" href="assets/css/base.css">
  <link rel="stylesheet" href="assets/css/layout.css">
  <link rel="stylesheet" href="assets/css/components.css">
  <link rel="stylesheet" href="assets/css/shell.css">
  <link rel="stylesheet" href="assets/css/dashboard.css">
  <script type="module" src="assets/js/app.js"></script>
</head>
<body>
  <a class="skip-link" href="#main" id="skipLink">Skip to main content</a>

  <div class="l-app" id="app" data-sidebar="expanded">
    <aside class="l-app__sidebar sidebar" aria-label="Sidebar">
      <div class="brand">
        <span class="brand__mark"><?= $ic('check') ?></span><span class="brand__name">TaskFlow</span>
      </div>
      <nav aria-label="Primary"><ul class="nav" role="list"><?= $nav($routes, true) ?></ul></nav>
      <div class="sidebar__footer">
        <button type="button" id="sidebarToggle" class="btn sidebar__toggle" aria-expanded="true" aria-label="Collapse sidebar">
          <?= $ic('panel-left') ?><span class="sidebar__toggle-label">Collapse</span>
        </button>
      </div>
    </aside>

    <div class="l-app__main">
      <header class="topbar">
        <div class="topbar__title">
          <span class="brand__mark topbar__brand" aria-hidden="true"><?= $ic('check') ?></span>
          <h1 id="page-title" tabindex="-1">All Tasks</h1>
        </div>
        <div class="topbar__search">
          <label class="visually-hidden" for="searchBar">Search tasks</label>
          <div class="search">
            <?= $ic('search') ?>
            <input class="input" type="search" id="searchBar" placeholder="Search tasks" autocomplete="off">
          </div>
        </div>
        <div class="topbar__actions">
          <fieldset class="seg" id="theme-switcher">
            <legend class="visually-hidden">Theme</legend>
            <?php foreach (['light' => 'sun', 'dark' => 'moon', 'system' => 'monitor'] as $value => $iconName): ?>
              <input type="radio" name="theme" id="theme-<?= $value ?>" value="<?= $value ?>" class="visually-hidden">
              <label for="theme-<?= $value ?>" title="<?= ucfirst($value) ?> theme"><?= $ic($iconName) ?><span class="visually-hidden"><?= ucfirst($value) ?></span></label>
            <?php endforeach; ?>
          </fieldset>
          <button type="button" id="newTaskBtn" class="btn btn--primary btn--new"><?= $ic('plus') ?><span class="btn__label">New task</span></button>
        </div>
      </header>

      <main id="main" class="page" tabindex="-1">
        <div class="l-container">

          <!-- All Tasks: fully functional -->
          <section data-view="all" class="l-stack" aria-label="All tasks">
            <form id="addForm" class="card" novalidate>
              <h2 id="maintitle" class="text-lg">Add a task</h2>
              <div class="form-grid form-grid--spaced">
                <div class="field span-2"><label for="item">Title</label>
                  <input class="input" type="text" id="item" placeholder="What needs doing?" autocomplete="off"></div>
                <div class="field span-2"><label for="description">Description</label>
                  <textarea class="textarea" id="description" placeholder="Optional details"></textarea></div>
                <div class="field"><label for="priority">Priority</label>
                  <select class="select" id="priority">
                    <option value="" selected disabled hidden>Select priority</option>
                    <option value="Low">Low</option><option value="Medium">Medium</option><option value="High">High</option>
                  </select></div>
                <div class="field"><label for="dueDate">Due date</label>
                  <input class="input" type="date" id="dueDate"></div>
              </div>
              <div class="form-actions form-actions--spaced">
                <button type="submit" class="btn btn--primary" id="submitBtn" disabled>Add</button>
                <button type="submit" class="btn btn--primary is-initially-hidden" id="editTask">Save changes</button>
                <button type="button" class="btn is-initially-hidden" id="cancelEdit">Cancel</button>
              </div>
            </form>

            <div class="list-toolbar">
              <div class="list-toolbar__group">
                <div class="sort-field"><label class="text-sm text-muted" for="sortSelect">Sort</label>
                  <select class="select" id="sortSelect">
                    <option value="manual">Manual</option>
                    <option value="priorityDesc">High to low priority</option>
                    <option value="priorityAsc">Low to high priority</option>
                    <option value="dueAsc">Earliest due</option>
                    <option value="dueDesc">Latest due</option>
                  </select></div>
                <p id="resultCount" class="text-sm text-muted" role="status"></p>
              </div>
              <div class="list-toolbar__group">
                <button type="button" id="exportBtn" class="btn"><?= $ic('download') ?>Export</button>
                <button type="button" id="importBtn" class="btn"><?= $ic('upload') ?>Import</button>
                <input type="file" id="importFile" accept="application/json,.json" hidden aria-label="Import tasks from a JSON file">
              </div>
            </div>

            <div id="taskActions" class="l-stack is-initially-hidden">
              <ul id="taskList" class="task-list" role="list"></ul>
              <div><button id="clearAllTasks" type="button" class="btn btn--danger"><?= $ic('trash') ?>Clear all tasks</button></div>
            </div>
            <div id="emptyState" class="empty">
              <?= $ic('inbox', ' icon--lg') ?><strong>No tasks yet</strong><span>Add your first task above, or press the button.</span>
              <div class="empty__actions"><button type="button" class="btn btn--primary" data-new-task>Add a task</button></div>
            </div>
            <div id="noMatches" class="empty" hidden>
              <?= $ic('search', ' icon--lg') ?><strong>No matching tasks</strong><span>Try a different search.</span>
            </div>
          </section>

          <!-- My Day, Upcoming, Completed: rendered by assets/js/ui/views.js -->
          <?php foreach ($routes as $r): if (!in_array($r['id'], ['my-day', 'upcoming', 'completed'], true)) continue; ?>
            <section data-view="<?= $r['id'] ?>" hidden class="l-stack" aria-label="<?= $r['title'] ?>">
              <p class="text-sm text-muted" id="summary-<?= $r['id'] ?>" role="status"></p>
              <div id="body-<?= $r['id'] ?>" class="l-stack"></div>
            </section>
          <?php endforeach; ?>

          <!-- Dashboard: rendered by assets/js/ui/dashboard.js -->
          <section data-view="dashboard" hidden class="l-stack" aria-label="Dashboard">
            <div id="body-dashboard" class="l-stack"></div>
          </section>
        </div>
      </main>
    </div>

    <nav class="l-app__bottom-nav bottom-nav" aria-label="Primary mobile"><ul class="nav" role="list"><?= $nav($routes, false) ?></ul></nav>
  </div>

  <p id="syncStatus" class="visually-hidden" role="status" aria-live="polite"></p>

  <div class="toasts">
    <div id="lblsuccess" class="toast toast--success is-initially-hidden" role="status"></div>
    <div id="lblerror" class="toast toast--error is-initially-hidden" role="alert"></div>
  </div>

  <?= $dialog('custom-confirm', 'confirm-title', 'Delete task?', 'confirm-msg', 'confirm-cancel',
    '<button type="button" id="confirm-no" class="btn">No</button><button type="button" id="confirm-yes" class="btn btn--danger">Yes, delete</button>') ?>
  <?= $dialog('duplicate-task', 'duplicate-title', 'Duplicate task', 'duplicate-msg', 'duplicate-cancel',
    '<button type="button" id="duplicate-ok" class="btn btn--primary">OK</button>') ?>
  <?= $dialog('custom-confirm-all', 'confirm-all-title', 'Delete all tasks?', 'confirm-msg-all', 'confirm-cancel-all',
    '<button type="button" id="confirm-no-all" class="btn">No</button><button type="button" id="confirm-yes-all" class="btn btn--danger">Yes, delete all</button>') ?>
</body>
</html>
