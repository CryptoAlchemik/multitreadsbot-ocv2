# Сессия: список сессий всех Git worktree

Дата: 2026-11-23

## Цель

Изменить `/sessions`, чтобы он показывал все корневые OpenCode-сессии из всех Git worktree выбранного проекта в едином списке. Показывать путь/короткое имя worktree, сохранять общую сортировку, пагинацию и фильтр archived. При выборе привязывать topic к исходной директории сессии, не переносить сессию в текущий worktree.

## Контекст и причина

Текущий `src/bot/commands/sessions.ts` вызывает `client.session.list({ directory: currentProject.worktree, parentID: null, ... })`; OpenCode directory filter точный, поэтому сессии из linked worktree не возвращаются. В проекте уже есть `getGitWorktreeContext` из `src/git/worktree.ts`, парсер списка и механизм выбора worktree. Использовать существующие компоненты, не добавлять отдельный registry.

## Согласованное решение

- Собирать результаты из всех worktree текущего Git-репозитория, объединять и сортировать по `time.created` по убыванию перед пагинацией.
- Подписывать каждый пункт кратким каталогом worktree; при наличии места показывать branch.
- Сохранять directory каждой сессии, чтобы выбор/привязка topic продолжали маршрутизировать к правильному worktree.
- При не-Git директории оставлять текущую выборку одной директории.
- Не допускать callback arbitrary session IDs: выбранная сессия должна существовать в одном из каталогов текущего repo.
- Явно обработать частично недоступный worktree, не скрывая остальные результаты молча.

## Проверки

- unit: multi-worktree merge/sort/page, archived filtering, duplicate IDs, empty/non-Git, partial failure, callback path validation;
- integration/e2e: `/sessions` показывает записи двух worktree и выбранная запись сохраняет origin directory при привязке;
- `npm test`, `npm run lint`, `npm run build`.
- Только изолированная feature-ветка; deployment/restart не разрешены этим ТЗ.

Подробная спецификация: `docs/specs/sessions-all-worktrees-2026-11-23.md`.
