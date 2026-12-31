# PRC Spoken Article (`@prc/spoken-article`)

This plugin makes AI-narrated audio of posts with ElevenLabs and plays it in a floating player. Editors generate the audio in the editor, and readers listen on the site or through a podcast feed.

## Code map

- Bootstrap: `prc-spoken-article.php` loads `includes/class-bootstrap.php`.
- PHP: `includes/`. Blocks: `src/player-block/`, `src/player-trigger-block/`, `src/player-add-to-queue-block/`. Editor and settings apps: `src/document-sidebar/`, `src/parent-sidebar/`, `src/interstitial-admin/`.
- REST (`prc-spoken-article/v1`): `includes/class-rest-api.php`, `includes/class-interstitial-ads.php`. Ability: `includes/ai-experiments/class-generate-spoken-article.php`. WP-CLI (`wp prc spoken-article`): `includes/class-cli-migrate.php`. Podcast feed: `includes/class-podcast-feed.php`.
- Depends on: prc-shared (private REST controller, icons, settings page), `@prc/components`, `@prc/icons`, and the prc-user-accounts listening history route. Content for Agents is optional.
- Used by: prc-user-accounts (saved articles, listening history, content gate) and prc-print-engine (removes the player blocks from print).

## Rules: do not break

- Public output must read audio with `get_audio_for_post()` or a `get_viewable_` method in `includes/class-content-type.php`. For visitors who are not logged in, these need a published spoken article and a published parent with no password. `get_spoken_article_for_post()` can return drafts.
- `includes/class-content-type.php` caches two lookups per parent post. If you add a cache key, delete it in `clear_cache_for_parent()`, or visitors get old audio.
- Keep `Private_Posts_Controller` on the post type in `includes/class-content-type.php`. The type uses `show_in_rest`, and the core controller lets anyone read its published posts. `tests/platform-rest-privacy/phpunit/test-rest-privacy.php` covers this.
- `/elevenlabs/tts` returns raw MP3. `serve_tts_binary()` in `includes/class-rest-api.php` finds the route by the end of its path. If you rename the route, change the check too, or the audio is sent as JSON.
- The model list in `includes/class-elevenlabs-settings.php` must match `src/shared/elevenlabs-models.ts`. PHP replaces a model it does not know with a default or the configured model.
- `includes/class-bootstrap.php` loads block PHP from `src/` on local sites and from the git-ignored `build` folder on other sites. Block metadata comes from `build` on all sites. Build after you change block PHP or block metadata.
- The store name `prc-spoken-article/player` is a contract. `plugins/prc-user-accounts/src/saved-article-action/view.js` and other prc-user-accounts scripts open that store by name, so a rename breaks saved articles and listening history.

## Test

- PHP: standalone scripts in `tests/prc-spoken-article/phpunit/`, with no PHPUnit config. Run one at a time: `php tests/prc-spoken-article/phpunit/test-rest-permissions.php`
- JS unit (Node): `node --test tests/prc-spoken-article/unit/*.test.mjs`
- E2E (dev-env must run): `npx playwright test tests/prc-spoken-article/e2e`
- Build: `npx turbo build --filter=@prc/spoken-article`
- Add a changeset (`npx changeset`) when you change source files.

## Docs

- Developer docs: `docs/plugins/prc-spoken-article/`
- User guide: https://docs.pewresearch.org/plugins/prc-spoken-article/user-guide/ (`docs/plugins/prc-spoken-article/user-guide.md`)
