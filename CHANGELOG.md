# @prc/spoken-article

## 1.8.0

### Minor Changes

- 566f5f1: Add cross-device resume to the spoken article player behind the `user-accounts/spoken-article-resume` flag (default off). With the flag on, a signed-in reader's player saves the position to the listening history (`playProgress`) on pause, at most every 10 seconds, and at once on page hide while audio plays. When an article loads, the player starts from the newer of the tab's session position and the history position. It ignores positions under 5 seconds or within 5 seconds of the end, seeks after `loadedmetadata`, and never starts playback by itself. A history that arrives after the load moves a player the reader has not touched, and a paused tab reads the history again when it returns to the foreground. Logged-out readers keep session-only resume.

    The listening-history `POST` route now writes through `Reader_Lists_Repository::put_newest()`. A play older than the stored play of its post is skipped, so a late or retried batch cannot undo a newer position from another device. The write holds the read's update time and reads again, three times at most, when the row changes under it.

## 1.5.4

### Patch Changes

- c4ed0fa: Admin lists, data forms, and settings screens now run on DataViews 22.1, the version that ships with Gutenberg 24.5. Row and bulk actions in admin lists show text labels such as "Edit" and "Move to trash" instead of icons.
